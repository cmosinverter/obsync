import { FuzzySuggestModal, Modal, Notice, Plugin, Setting } from 'obsidian';
import { formatDiagnostics, runMoveDiagnostics } from './diagnose';
import { defaultDeviceName } from './device';
import { describeError, SettingsError } from './errors';
import { listVaultFolders } from './remote';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';
import { runSync, SyncAbortedError, type SyncContext } from './sync/engine';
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
			id: 'resolve-conflicts',
			name: 'Resolve conflicts',
			callback: () => this.chooseConflict(),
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
	createClient(scope: 'root' | 'vault', plain = false): WebDavClient {
		const { serverUrl, username, password, remoteVault } = this.settings;
		const urlProblem = checkServerUrl(serverUrl);
		if (urlProblem) throw new SettingsError(urlProblem);
		if (!username) throw new SettingsError('Enter a username in the Obsync settings.');
		let baseUrl = `${serverUrl}/${REMOTE_ROOT}`;
		if (scope === 'vault') {
			if (!remoteVault) throw new SettingsError('Choose a remote vault folder in the Obsync settings.');
			baseUrl += `/${encodePath(remoteVault)}`;
		}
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

	async syncNow(): Promise<void> {
		if (this.syncing) {
			new Notice('Obsync: a sync is already running.');
			return;
		}
		this.syncing = true;
		this.statusEl?.setText('Obsync: syncing…');
		try {
			await this.withContext(async (ctx) => {
				const result = await runSync(ctx);
				this.pendingConflicts = result.conflicts;
				let summary = summarize(result);
				if (result.conflicts.length) {
					summary += ". Resolve them in the Obsync settings or with the command 'Obsync: Resolve conflicts'.";
				}
				this.lastSyncStatus = `${new Date().toLocaleString()}: ${summary}`;
				const sticky = result.errors.length > 0 || result.conflicts.length > 0;
				new Notice(`Obsync: ${summary}`, sticky ? 0 : undefined);
				this.statusEl?.setText(
					`Obsync: ${sticky ? 'needs attention' : 'synced'} ${new Date().toLocaleTimeString()}`,
				);
			});
		} catch (e) {
			const message = e instanceof SyncAbortedError ? e.message : describeError(e);
			this.lastSyncStatus = `${new Date().toLocaleString()}: sync stopped. ${message}`;
			new Notice(`Obsync: sync stopped. ${message}`, 0);
			this.statusEl?.setText('Obsync: sync failed');
		} finally {
			this.syncing = false;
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
