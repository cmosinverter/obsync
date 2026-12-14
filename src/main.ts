import { FuzzySuggestModal, Modal, Notice, Plugin, Setting, TFolder } from 'obsidian';
import { runSelfTest } from './selftest';
import { formatDiagnostics, runMoveDiagnostics } from './diagnose';
import { defaultDeviceName } from './device';
import { describeError, SettingsError } from './errors';
import { listVaultFolders } from './remote';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';
import { runSync, SyncAbortedError, type SyncContext, type SyncResult } from './sync/engine';
import { formatLogEntry, logPath } from './sync/sync-log';
import { confirmDeletes } from './ui/confirm-deletes-modal';
import { loadConflict, resolveConflict, type Resolution } from './sync/resolve';
import { ConflictModal } from './ui/conflict-modal';
import { sha256 } from './sync/hash';
import { ObsidianFs } from './sync/obsidian-local';
import { openStateStore } from './sync/state';
import { summarize } from './sync/summary';
import { checkServerUrl, encodePath } from './url';
import { WebDavClient } from './webdav/client';
import { obsidianTransport, obsidianTransportPlain } from './webdav/obsidian-transport';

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

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new ObsyncSettingTab(this.app, this));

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
			id: 'diagnose-server',
			name: 'Diagnose server (tries moves in a temporary folder)',
			callback: () => void this.diagnoseServer(),
		});
		// The status bar exists on desktop only.
		this.statusEl = this.addStatusBarItem();
	}

	/**
	 * A client rooted at the shared folder (no vault) or at the bound vault folder.
	 * Throws a SettingsError whose message tells the user what to fix in the settings.
	 */
	createClient(scope: 'root' | 'vault', plain = false, subdir?: string): WebDavClient {
		const { serverUrl, username, password, remoteVault } = this.settings;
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
			new Notice(`Obsync: ${describeError(e)}`);
			return null;
		}
	}

	/**
	 * One state database per (this local vault, server, remote folder), so pointing the
	 * vault at another folder never reuses records meant for a different one.
	 * Stage 5 switches this to the vault id from .vault.json.
	 */
	private async stateDbName(): Promise<string> {
		const appId = (this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName();
		const key = `${appId}\n${this.settings.serverUrl}\n${this.settings.remoteVault}`;
		const hash = await sha256(new TextEncoder().encode(key).buffer);
		return `obsync-state-${hash.slice(0, 16)}`;
	}

	async syncNow(options: { dryRun?: boolean } = {}): Promise<void> {
		if (this.syncing) {
			new Notice('Obsync: a sync is already running.');
			return;
		}
		const dryRun = options.dryRun ?? this.settings.dryRun;
		this.syncing = true;
		this.statusEl?.setText(dryRun ? 'Obsync: previewing…' : 'Obsync: syncing…');
		const startedAt = new Date();
		let outcome: SyncResult | Error;
		try {
			outcome = await this.withContext((ctx) =>
				runSync({
					...ctx,
					dryRun,
					deviceId: this.settings.deviceId,
					deleteLimits: { percent: this.settings.deletePercent, count: this.settings.deleteCount },
					confirmDeletes: (info) => confirmDeletes(this.app, info),
				}),
			);
		} catch (e) {
			outcome = e instanceof Error ? e : new Error(String(e));
		} finally {
			this.syncing = false;
		}
		await this.writeLog(outcome, startedAt, dryRun);

		if (outcome instanceof Error) {
			const message = outcome instanceof SyncAbortedError ? outcome.message : describeError(outcome);
			this.lastSyncStatus = `${new Date().toLocaleString()}: sync stopped. ${message}`;
			new Notice(`Obsync: sync stopped. ${message}`, 0);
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
		new Notice(`Obsync: ${summary}`, sticky ? 0 : undefined);
		this.statusEl?.setText(`Obsync: ${sticky ? 'needs attention' : 'synced'} ${new Date().toLocaleTimeString()}`);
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
		const state = await openStateStore(await this.stateDbName());
		try {
			return await fn({
				local: new ObsidianFs(this.app.vault),
				client,
				state,
				deviceName: this.settings.deviceName || defaultDeviceName(),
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
					return e instanceof Error && e.name === 'ConflictChangedError' ? e.message : describeError(e);
				}
				this.pendingConflicts = this.pendingConflicts.filter((p) => p !== path);
				new Notice(`Obsync: resolved ${path}`);
				onResolved?.();
				return null;
			}).open();
		} catch (e) {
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
			new TextModal(this.app, title, `Obsync ${this.manifest.version}\n${formatDiagnostics(lines)}`).open();
		} catch (e) {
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
			new TextModal(this.app, 'Obsync server diagnostics', formatDiagnostics(lines)).open();
		} catch (e) {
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
		if (!this.settings.deviceId) {
			this.settings.deviceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			await this.saveSettings();
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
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
