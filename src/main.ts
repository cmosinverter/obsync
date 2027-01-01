import { apiVersion, FuzzySuggestModal, Modal, Notice, Platform, Plugin, Setting, TAbstractFile, TFolder } from 'obsidian';
import { DebugLog } from './debug-log';
import { AutoSync, type SyncReason } from './auto-sync';
import { makeExcluder } from './sync/exclude';
import { adoptFolder, checkVaultIdentity, createVault } from './sync/vault-identity';
import { runSelfTest } from './selftest';
import { formatDiagnostics, runMoveDiagnostics } from './diagnose';
import { defaultDeviceName } from './device';
import { describeError, SettingsError } from './errors';
import { listVaultFolders } from './remote';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';
import { runSync, SyncAbortedError, type SyncContext, type SyncProgress, type SyncResult } from './sync/engine';
import { formatLogEntry, logPath } from './sync/sync-log';
import { confirmDeletes } from './ui/confirm-deletes-modal';
import { loadConflict, resolveConflict, type Resolution } from './sync/resolve';
import { ConflictModal } from './ui/conflict-modal';
import { ApplySetupModal, PasteSetupModal, ShowSetupModal } from './ui/setup-modals';
import { SETUP_ACTION, type SharedSettings } from './setup-link';
import { sha256 } from './sync/hash';
import { ObsidianFs } from './sync/obsidian-local';
import { deleteStateStore, openStateStore } from './sync/state';
import { summarize } from './sync/summary';
import { checkServerUrl, encodePath } from './url';
import { WebDavClient } from './webdav/client';
import { obsidianTransport, obsidianTransportPlain } from './webdav/obsidian-transport';

/** The part of Obsidian's SecretStorage (1.11.4+) this plugin uses. */
interface SecretStore {
	getSecret(id: string): string | null;
	setSecret(id: string, secret: string): void;
}

/** The NAS shared folder; every folder directly under it is one vault. */
const REMOTE_ROOT = 'obsidian';

export default class ObsyncPlugin extends Plugin {
	settings!: ObsyncSettings;
	private syncing = false;
	/** Shown in the settings tab, since mobile has no status bar. */
	lastSyncStatus = 'Not synced yet.';
	/** Conflicts found by the last sync and not resolved since. */
	pendingConflicts: string[] = [];
	private statusEl?: HTMLElement;
	private auto?: AutoSync;
	private settingTab?: ObsyncSettingTab;
	/** The last message an automatic sync showed, so the same problem isn't shown every few minutes. */
	private lastAutoMessage = '';
	/** Copied by the user from the settings when something goes wrong. */
	log!: DebugLog;

	async onload() {
		await this.loadSettings();
		await this.startLog();
		this.settingTab = new ObsyncSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addRibbonIcon('refresh-cw', 'Obsync: sync now', () => void this.syncNow());
		this.addCommand({
			id: 'sync-now',
			name: 'Sync now',
			callback: () => void this.syncNow(),
		});
		this.addCommand({
			id: 'preview-sync',
			name: 'Preview sync (dry run: show what would happen, change nothing)',
			callback: () => void this.syncNow({ dryRun: true }),
		});
		this.addCommand({
			id: 'resolve-conflicts',
			name: 'Resolve conflicts',
			callback: () => this.chooseConflict(),
		});
		this.addCommand({
			id: 'self-test',
			name: 'Run self-test (syncs test files in temporary folders)',
			callback: () => void this.selfTest(),
		});
		this.addCommand({
			id: 'copy-debug-log',
			name: 'Copy debug log',
			callback: () => this.showDebugLog(),
		});
		this.addCommand({
			id: 'diagnose-server',
			name: 'Diagnose server (tries moves in a temporary folder)',
			callback: () => void this.diagnoseServer(),
		});
		this.addCommand({
			id: 'set-up-another-device',
			name: 'Set up another device (show QR code)',
			callback: () => this.showSetup(),
		});
		this.addCommand({
			id: 'use-setup-link',
			name: 'Use a setup link from another device',
			callback: () => this.pasteSetup(),
		});
		this.registerObsidianProtocolHandler(SETUP_ACTION, (data) => {
			this.log.info('opened a setup link');
			new ApplySetupModal(this, { d: data.d, e: data.e }).open();
		});
		// The status bar exists on desktop only.
		this.statusEl = this.addStatusBarItem();

		this.app.workspace.onLayoutReady(() => {
			const auto = new AutoSync(
				{ sync: (reason) => this.syncNow({ auto: reason }), isBusy: () => this.syncing },
				this.autoSettings(),
			);
			this.auto = auto;
			auto.start();
			this.register(() => auto.stop());
			// Registered only now: while the vault loads, Obsidian reports every file as created.
			const changed = (file: TAbstractFile) => {
				if (!makeExcluder(this.settings.excludePatterns)(file.path)) auto.noteLocalChange();
			};
			this.registerEvent(this.app.vault.on('create', changed));
			this.registerEvent(this.app.vault.on('modify', changed));
			this.registerEvent(this.app.vault.on('delete', changed));
			this.registerEvent(this.app.vault.on('rename', changed));
			this.registerDomEvent(document, 'visibilitychange', () => {
				if (document.visibilityState === 'visible') auto.noteResumed();
			});
		});
	}

	private get logPath() {
		return `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/debug.log`;
	}

	private async startLog() {
		const adapter = this.app.vault.adapter;
		this.log = new DebugLog({
			secrets: () => [this.password],
			save: (text) => adapter.write(this.logPath, text),
		});
		try {
			if (await adapter.exists(this.logPath)) this.log.restore(await adapter.read(this.logPath));
		} catch (e) {
			console.error('Obsync: could not read the debug log', e);
		}
		this.log.info(`loaded Obsync ${this.manifest.version} on ${this.platformName()}, Obsidian API ${apiVersion}`);
		const flush = () => void this.log.flush().catch((e) => console.error('Obsync: could not save the debug log', e));
		this.registerInterval(window.setInterval(flush, 30_000));
		this.register(flush);
	}

	private platformName(): string {
		if (Platform.isIosApp) return Platform.isTablet ? 'iPad' : 'iPhone';
		if (Platform.isAndroidApp) return 'Android';
		if (Platform.isMacOS) return 'macOS';
		if (Platform.isWin) return 'Windows';
		if (Platform.isLinux) return 'Linux';
		return 'unknown platform';
	}

	/** The debug log with the settings in force (never the password), for the user to send. */
	debugReport(): string {
		const { password: _password, ...settings } = this.settings;
		return [
			`Obsync ${this.manifest.version}, ${this.platformName()}, Obsidian API ${apiVersion}`,
			`Settings: ${JSON.stringify(settings)}`,
			`Password stored: ${this.password ? 'yes' : 'no'} (${this.hasSecretStorage() ? 'secret storage' : 'data.json'})`,
			`Last sync: ${this.lastSyncStatus}`,
			`Pending conflicts: ${this.pendingConflicts.join(', ') || '-'}`,
			'',
			this.log.text() || '(the log is empty)',
		].join('\n');
	}

	showDebugLog(): void {
		new TextModal(this.app, 'Obsync debug log', this.debugReport()).open();
	}

	private autoSettings() {
		return {
			onOpen: this.settings.syncOnOpen,
			intervalMinutes: this.settings.syncIntervalMinutes,
			afterEditSeconds: this.settings.syncAfterEditSeconds,
		};
	}

	/** Obsidian's secret storage, from 1.11.4; older versions keep the password in data.json. */
	private get secrets(): SecretStore | undefined {
		return (this.app as unknown as { secretStorage?: SecretStore }).secretStorage;
	}

	hasSecretStorage(): boolean {
		return this.secrets !== undefined;
	}

	private get secretId(): string {
		const appId = (this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName();
		return `obsync-password-${appId.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`;
	}

	get password(): string {
		const secrets = this.secrets;
		if (secrets) return secrets.getSecret(this.secretId) ?? '';
		return this.settings.password;
	}

	async setPassword(value: string): Promise<void> {
		const secrets = this.secrets;
		if (secrets) {
			secrets.setSecret(this.secretId, value);
			if (this.settings.password) {
				this.settings.password = '';
				await this.saveSettings();
			}
			return;
		}
		this.settings.password = value;
		await this.saveSettings();
	}

	/**
	 * A client rooted at the shared folder (no vault) or at the bound vault folder.
	 * Throws a SettingsError whose message tells the user what to fix in the settings.
	 */
	createClient(scope: 'root' | 'vault', plain = false, subdir?: string): WebDavClient {
		const { serverUrl, username, remoteVault } = this.settings;
		const password = this.password;
		const urlProblem = checkServerUrl(serverUrl);
		if (urlProblem) throw new SettingsError(urlProblem);
		if (!username) throw new SettingsError('Enter a username in the Obsync settings.');
		let baseUrl = `${serverUrl}/${REMOTE_ROOT}`;
		if (scope === 'vault') {
			if (!remoteVault) throw new SettingsError('Choose a remote vault folder in the Obsync settings.');
			baseUrl += `/${encodePath(remoteVault)}`;
		}
		if (subdir) baseUrl += `/${encodePath(subdir)}`;
		const transport = plain ? obsidianTransportPlain : obsidianTransport;
		return new WebDavClient({ baseUrl, username, password, transport });
	}

	/** Lists the vault folders on the server; shows the result in a notice. */
	async testConnection(): Promise<string[] | null> {
		try {
			const folders = await listVaultFolders(this.createClient('root'));
			new Notice(
				folders.length
					? `Connected. Vault folders: ${folders.join(', ')}`
					: `Connected. /${REMOTE_ROOT}/ has no folders yet.`,
			);
			return folders;
		} catch (e) {
			this.log.error('test connection failed', e);
			new Notice(`Obsync: ${describeError(e)}`);
			return null;
		}
	}

	/**
	 * One state database per (this local vault, remote vault id), so pointing the vault at
	 * another remote vault never reuses records meant for a different one, while the same
	 * vault reached through another URL (LAN or outside) keeps its records.
	 */
	private async stateDbName(vaultId: string): Promise<string> {
		const appId = (this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName();
		const hash = await sha256(new TextEncoder().encode(`${appId}\n${vaultId}`).buffer);
		return `obsync-state-${hash.slice(0, 16)}`;
	}

	/** Where 0.4 and earlier kept the records: per server URL and folder name. */
	private async legacyStateDbName(): Promise<string> {
		const appId = (this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName();
		const key = `${appId}\n${this.settings.serverUrl}\n${this.settings.remoteVault}`;
		const hash = await sha256(new TextEncoder().encode(key).buffer);
		return `obsync-state-${hash.slice(0, 16)}`;
	}

	/**
	 * Makes sure the remote folder is the vault this one is linked to. A vault set up before
	 * .vault.json existed gets linked to its folder now, keeping its sync records.
	 */
	private async ensureLinked(client: WebDavClient): Promise<string> {
		if (this.settings.vaultId) {
			await checkVaultIdentity(client, this.settings.vaultId);
			return this.settings.vaultId;
		}
		const info = await adoptFolder(client, this.settings.remoteVault, this.deviceName(), new Date());
		const legacy = await this.legacyStateDbName();
		const from = await openStateStore(legacy);
		const to = await openStateStore(await this.stateDbName(info.id));
		try {
			for (const record of (await from.loadAll()).values()) await to.put(record);
		} finally {
			from.close();
			to.close();
		}
		await deleteStateStore(legacy).catch(() => undefined);
		this.settings.vaultId = info.id;
		await this.saveSettings();
		this.log.info(`linked existing folder ${this.settings.remoteVault} as vault ${info.id}; records moved from the 0.4 database`);
		return info.id;
	}

	private deviceName(): string {
		return this.settings.deviceName || defaultDeviceName();
	}

	/** Lets the user pick a remote vault folder or create one, and links this vault to it. */
	async chooseRemoteVault(onDone: () => void): Promise<void> {
		let root: WebDavClient;
		let folders: string[];
		try {
			root = this.createClient('root');
			folders = await listVaultFolders(root);
		} catch (e) {
			new Notice(`Obsync: ${describeError(e)}`);
			return;
		}
		new VaultPicker(this, folders, async (choice) => {
			try {
				let name: string;
				let id: string;
				if (choice.kind === 'new') {
					const info = await createVault(root, choice.name, this.deviceName(), new Date());
					name = info.name;
					id = info.id;
				} else {
					name = choice.name;
					id = (await adoptFolder(this.createClient('root', false, name), name, this.deviceName(), new Date())).id;
				}
				this.settings.remoteVault = name;
				this.settings.vaultId = id;
				this.pendingConflicts = [];
				await this.saveSettings();
				new Notice(`Obsync: this vault now syncs with /${REMOTE_ROOT}/${name}/. The first sync compares both sides and deletes nothing.`);
				this.log.info(`linked to remote vault ${name} (${id})`);
			} catch (e) {
				this.log.error('choosing the remote vault failed', e);
				new Notice(`Obsync: ${describeError(e)}`, 0);
			}
			onDone();
		}).open();
	}

	/** Shows this device's settings as a QR code for another device. */
	showSetup(): void {
		if (!this.settings.serverUrl || !this.settings.remoteVault) {
			new Notice('Obsync: set up this device first, including the remote vault.');
			return;
		}
		new ShowSetupModal(this).open();
	}

	pasteSetup(): void {
		new PasteSetupModal(this).open();
	}

	/**
	 * Takes over settings from another device once they work: signs in and checks the vault
	 * before saving anything. Returns an error message, or null when done.
	 */
	async applySetup(shared: SharedSettings, password: string): Promise<string | null> {
		if (this.syncing) return 'A sync is running; try again when it finishes.';
		// Keeps automatic syncs away while the settings change.
		this.syncing = true;
		try {
			if (!password) return 'Enter the password.';
			const client = new WebDavClient({
				baseUrl: `${shared.serverUrl}/${REMOTE_ROOT}/${encodePath(shared.remoteVault)}`,
				username: shared.username,
				password,
				transport: obsidianTransport,
			});
			if (shared.vaultId) await checkVaultIdentity(client, shared.vaultId);
			else await client.list('');
			await this.setPassword(password);
			Object.assign(this.settings, shared);
			this.pendingConflicts = [];
			await this.saveSettings();
			// The settings may be open behind the dialog, still showing the old values.
			if (this.settingTab?.containerEl.isShown()) this.settingTab.display();
			this.log.info(`set up from another device: remote vault ${shared.remoteVault} (${shared.vaultId || 'not linked yet'})`);
			return null;
		} catch (e) {
			this.log.error('setting up from another device failed', e);
			return e instanceof SyncAbortedError ? e.message : describeError(e);
		} finally {
			this.syncing = false;
		}
	}

	async syncNow(
		options: { dryRun?: boolean; auto?: SyncReason; onProgress?: (text: string) => void } = {},
	): Promise<void> {
		const auto = options.auto;
		if (auto) {
			// Automatic syncs stay out of the way: not before setup, not as dry runs.
			if (!this.settings.serverUrl || !this.settings.remoteVault || this.settings.dryRun || this.syncing) return;
		}
		if (this.syncing) {
			new Notice('Obsync: a sync is already running.');
			return;
		}
		const dryRun = auto ? false : (options.dryRun ?? this.settings.dryRun);
		this.syncing = true;
		this.statusEl?.setText(dryRun ? 'Obsync: previewing…' : 'Obsync: syncing…');
		const startedAt = new Date();
		this.log.info(`sync started (${auto ? `automatic: ${auto}` : 'manual'}${dryRun ? ', dry run' : ''})`);
		// Manual syncs show progress in a notice; automatic ones only in the status bar (desktop).
		const progressNotice = auto ? undefined : new Notice('Obsync: starting…', 0);
		const onProgress = (p: SyncProgress) => {
			const text = progressText(p);
			progressNotice?.setMessage(`Obsync: ${text}`);
			this.statusEl?.setText(`Obsync: ${text}`);
			options.onProgress?.(text);
		};
		let outcome: SyncResult | Error;
		try {
			outcome = await this.withContext((ctx) =>
				runSync({
					...ctx,
					dryRun,
					deviceId: this.settings.deviceId,
					deleteLimits: { percent: this.settings.deletePercent, count: this.settings.deleteCount },
					confirmDeletes: (info) => confirmDeletes(this.app, info),
					exclude: makeExcluder(this.settings.excludePatterns),
					onProgress,
				}),
			);
		} catch (e) {
			outcome = e instanceof Error ? e : new Error(String(e));
		} finally {
			this.syncing = false;
			this.auto?.noteSynced();
			progressNotice?.hide();
		}
		this.logOutcome(outcome, Date.now() - startedAt.getTime());
		// Automatic syncs that found nothing to do would only fill the log.
		if (!(auto && !(outcome instanceof Error) && outcome.actions.length === 0)) {
			await this.writeLog(outcome, startedAt, dryRun);
		}

		if (outcome instanceof Error) {
			const message = outcome instanceof SyncAbortedError ? outcome.message : describeError(outcome);
			this.lastSyncStatus = `${new Date().toLocaleString()}: sync stopped. ${message}`;
			this.notify(`Obsync: sync stopped. ${message}`, true, auto);
			this.statusEl?.setText('Obsync: sync failed');
			return;
		}
		if (dryRun) {
			const plan = outcome.actions.map((a) => `${a.type}: ${a.path}`).join('\n') || 'Nothing to do.';
			this.lastSyncStatus = `${new Date().toLocaleString()}: dry run, ${outcome.actions.length} planned actions, nothing changed.`;
			new TextModal(this.app, 'Obsync dry run: nothing was changed', plan).open();
			this.statusEl?.setText('Obsync: dry run');
			return;
		}
		this.pendingConflicts = outcome.conflicts;
		let summary = summarize(outcome);
		if (outcome.conflicts.length) {
			summary += ". Resolve them in the Obsync settings or with the command 'Obsync: Resolve conflicts'.";
		}
		this.lastSyncStatus = `${new Date().toLocaleString()}: ${summary}`;
		const sticky = outcome.errors.length > 0 || outcome.conflicts.length > 0;
		this.notify(`Obsync: ${summary}`, sticky, auto);
		this.statusEl?.setText(`Obsync: ${sticky ? 'needs attention' : 'synced'} ${new Date().toLocaleTimeString()}`);
	}

	private logOutcome(outcome: SyncResult | Error, ms: number) {
		const took = `${(ms / 1000).toFixed(1)} s`;
		if (outcome instanceof Error) {
			this.log.error(`sync stopped after ${took}`, outcome);
		} else {
			const counts = new Map<string, number>();
			for (const a of outcome.actions) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
			const planned = [...counts].map(([t, n]) => `${t} ${n}`).join(', ') || 'nothing';
			this.log.info(`sync finished in ${took}: ${planned}; conflicts ${outcome.conflicts.length}, failed ${outcome.errors.length}`);
			for (const e of outcome.errors) this.log.error(`  ${e.path}`, e.message);
			for (const c of outcome.conflicts) this.log.info(`  conflict: ${c}`);
		}
		void this.log.flush().catch(() => undefined);
	}

	/**
	 * Manual syncs always report; automatic ones only report problems, and the same
	 * problem only once in a row.
	 */
	private notify(message: string, problem: boolean, auto: SyncReason | undefined) {
		if (!auto) {
			new Notice(message, problem ? 0 : undefined);
			return;
		}
		if (!problem) {
			this.lastAutoMessage = '';
			return;
		}
		if (message === this.lastAutoMessage) return;
		this.lastAutoMessage = message;
		new Notice(message, 10_000);
	}

	/** Appends this run to today's file in _sync-log/; never fails the sync. */
	private async writeLog(outcome: SyncResult | Error, at: Date, dryRun: boolean) {
		if (!this.settings.syncLog) return;
		try {
			const adapter = this.app.vault.adapter;
			const path = logPath(at);
			const folder = path.slice(0, path.lastIndexOf('/'));
			if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
			const entry = formatLogEntry(outcome, {
				at,
				device: this.settings.deviceName || defaultDeviceName(),
				dryRun,
			});
			if (await adapter.exists(path)) await adapter.append(path, entry);
			else await adapter.write(path, `# Obsync log ${path.slice(10, 20)}\n\n${entry}`);
		} catch (e) {
			console.error('Obsync: could not write the sync log', e);
		}
	}

	/** Runs fn with everything a sync step needs; closes the state database afterwards. */
	private async withContext<T>(fn: (ctx: SyncContext) => Promise<T>): Promise<T> {
		const client = this.createClient('vault');
		const vaultId = await this.ensureLinked(client);
		const state = await openStateStore(await this.stateDbName(vaultId));
		try {
			return await fn({
				local: new ObsidianFs(this.app.vault),
				client,
				state,
				deviceName: this.deviceName(),
			});
		} finally {
			state.close();
		}
	}

	/** Lets the user pick one of the pending conflicts, or opens the only one. */
	chooseConflict(): void {
		if (this.pendingConflicts.length === 0) {
			new Notice('Obsync: no conflicts. Conflicts are found when you sync.');
			return;
		}
		if (this.pendingConflicts.length === 1) {
			void this.openConflict(this.pendingConflicts[0]!);
			return;
		}
		new ConflictPicker(this).open();
	}

	/** Shows both versions of a conflicted file and applies the user's choice. */
	async openConflict(path: string, onResolved?: () => void): Promise<void> {
		if (this.syncing) {
			new Notice('Obsync: wait for the running sync to finish.');
			return;
		}
		try {
			const versions = await this.withContext((ctx) => loadConflict(ctx, path));
			new ConflictModal(this.app, versions, async (choice: Resolution) => {
				if (this.syncing) return 'A sync is running; try again when it finishes.';
				try {
					await this.withContext((ctx) => resolveConflict(ctx, versions, choice));
				} catch (e) {
					this.log.error(`resolving ${path} (${choice.kind}) failed`, e);
					return e instanceof Error && e.name === 'ConflictChangedError' ? e.message : describeError(e);
				}
				this.log.info(`resolved ${path}: ${choice.kind}`);
				this.pendingConflicts = this.pendingConflicts.filter((p) => p !== path);
				new Notice(`Obsync: resolved ${path}`);
				onResolved?.();
				return null;
			}).open();
		} catch (e) {
			this.log.error(`opening the conflict for ${path} failed`, e);
			const message = e instanceof Error && e.name === 'ConflictChangedError' ? e.message : describeError(e);
			new Notice(`Obsync: cannot open the conflict for ${path}. ${message}`, 0);
		}
	}

	/** Runs sync scenarios on this device against the server, in temporary folders. */
	async selfTest(): Promise<void> {
		if (this.syncing) {
			new Notice('Obsync: a sync is running; try the self-test when it is done.');
			return;
		}
		this.syncing = true;
		const notice = new Notice('Obsync: running the self-test, about 30 seconds…', 0);
		try {
			const vault = this.app.vault;
			const lines = await runSelfTest({
				local: () => new ObsidianFs(vault),
				client: (dir) => this.createClient('root', false, dir),
				root: this.createClient('root'),
				removeLocalFolder: async (folder) => {
					const f = vault.getAbstractFileByPath(folder);
					// Test files, not the user's: removed for good rather than trashed.
					if (f instanceof TFolder) await vault.delete(f, true);
				},
			});
			const failed = lines.filter((l) => l.result !== undefined && l.result !== 'ok').length;
			const passed = lines.filter((l) => l.result === 'ok').length;
			const title = failed ? `Obsync self-test: ${failed} failed, ${passed} passed` : `Obsync self-test: all ${passed} passed`;
			this.log.info(`${title}\n${formatDiagnostics(lines.filter((l) => l.result !== 'ok'))}`);
			new TextModal(this.app, title, `Obsync ${this.manifest.version}\n${formatDiagnostics(lines)}`).open();
		} catch (e) {
			this.log.error('self-test could not start', e);
			new Notice(`Obsync: self-test could not start. ${describeError(e)}`, 0);
		} finally {
			this.syncing = false;
			notice.hide();
		}
	}

	/** Runs the move diagnostics against the server and shows the results. */
	async diagnoseServer(): Promise<void> {
		const notice = new Notice('Obsync: diagnosing the server, about 20 seconds…', 0);
		try {
			const lines = await runMoveDiagnostics({
				plain: this.createClient('root', true),
				noCache: this.createClient('root'),
			});
			this.log.info(`server diagnostics\n${formatDiagnostics(lines)}`);
			new TextModal(this.app, 'Obsync server diagnostics', formatDiagnostics(lines)).open();
		} catch (e) {
			this.log.error('server diagnostics failed', e);
			new Notice(`Obsync: diagnostics failed. ${describeError(e)}`, 0);
		} finally {
			notice.hide();
		}
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<ObsyncSettings>,
		);
		// Before secret storage: move a password kept in data.json into it.
		if (this.hasSecretStorage() && this.settings.password) {
			await this.setPassword(this.settings.password);
		}
		if (!this.settings.deviceId) {
			this.settings.deviceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			await this.saveSettings();
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.auto?.update(this.autoSettings());
	}
}

class ConflictPicker extends FuzzySuggestModal<string> {
	constructor(private readonly plugin: ObsyncPlugin) {
		super(plugin.app);
		this.setPlaceholder('Choose a conflicted file');
	}

	getItems(): string[] {
		return this.plugin.pendingConflicts;
	}

	getItemText(path: string): string {
		return path;
	}

	onChooseItem(path: string): void {
		void this.plugin.openConflict(path);
	}
}

/** Shows text the user can copy. */
class TextModal extends Modal {
	constructor(app: ObsyncPlugin['app'], private readonly heading: string, private readonly text: string) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.heading);
		this.contentEl.createEl('pre', { cls: 'obsync-merge-reference', text: this.text });
		new Setting(this.contentEl).addButton((b) =>
			b.setButtonText('Copy').onClick(async () => {
				await navigator.clipboard.writeText(this.text);
				b.setButtonText('Copied');
			}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

type VaultChoice = { kind: 'existing'; name: string } | { kind: 'new'; name: string };

/** The vault folders on the server, plus "New vault…". */
class VaultPicker extends FuzzySuggestModal<VaultChoice | 'new'> {
	constructor(
		private readonly plugin: ObsyncPlugin,
		private readonly folders: string[],
		private readonly onChoose: (choice: VaultChoice) => Promise<void>,
	) {
		super(plugin.app);
		this.setPlaceholder('Choose the remote vault this vault syncs with');
	}

	getItems(): (VaultChoice | 'new')[] {
		return ['new', ...this.folders.map((name): VaultChoice => ({ kind: 'existing', name }))];
	}

	getItemText(item: VaultChoice | 'new'): string {
		return item === 'new' ? '+ New vault…' : item.name;
	}

	onChooseItem(item: VaultChoice | 'new'): void {
		if (item !== 'new') {
			void this.onChoose(item);
			return;
		}
		new NameModal(this.plugin, (name) => void this.onChoose({ kind: 'new', name })).open();
	}
}

/** Asks for the name of a new remote vault. */
class NameModal extends Modal {
	private name = '';

	constructor(
		plugin: ObsyncPlugin,
		private readonly onSubmit: (name: string) => void,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		this.titleEl.setText('New remote vault');
		new Setting(this.contentEl)
			.setName('Folder name on the server')
			.addText((t) => t.onChange((v) => (this.name = v)));
		new Setting(this.contentEl).addButton((b) =>
			b
				.setButtonText('Create')
				.setCta()
				.onClick(() => {
					this.close();
					this.onSubmit(this.name);
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** One line for the progress notice and status bar. */
function progressText(p: SyncProgress): string {
	switch (p.phase) {
		case 'listing':
			return p.done ? `reading the server… ${p.done} folders` : 'reading the server…';
		case 'checking':
			return `checking local files… ${p.done}/${p.total ?? '?'}`;
		case 'transferring':
			return p.path ? `${p.done + 1}/${p.total} · ${p.path}` : `${p.done}/${p.total} done`;
	}
}
