import { Notice, Plugin } from 'obsidian';
import { defaultDeviceName } from './device';
import { describeError, SettingsError } from './errors';
import { listVaultFolders } from './remote';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';
import { runSync, SyncAbortedError } from './sync/engine';
import { sha256 } from './sync/hash';
import { ObsidianFs } from './sync/obsidian-local';
import { openStateStore } from './sync/state';
import { summarize } from './sync/summary';
import { checkServerUrl, encodePath } from './url';
import { WebDavClient } from './webdav/client';
import { obsidianTransport } from './webdav/obsidian-transport';

/** The NAS shared folder; every folder directly under it is one vault. */
const REMOTE_ROOT = 'obsidian';

export default class ObsyncPlugin extends Plugin {
	settings!: ObsyncSettings;
	private syncing = false;
	/** Shown in the settings tab, since mobile has no status bar. */
	lastSyncStatus = 'Not synced yet.';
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
		// The status bar exists on desktop only.
		this.statusEl = this.addStatusBarItem();
	}

	/**
	 * A client rooted at the shared folder (no vault) or at the bound vault folder.
	 * Throws a SettingsError whose message tells the user what to fix in the settings.
	 */
	createClient(scope: 'root' | 'vault'): WebDavClient {
		const { serverUrl, username, password, remoteVault } = this.settings;
		const urlProblem = checkServerUrl(serverUrl);
		if (urlProblem) throw new SettingsError(urlProblem);
		if (!username) throw new SettingsError('Enter a username in the Obsync settings.');
		let baseUrl = `${serverUrl}/${REMOTE_ROOT}`;
		if (scope === 'vault') {
			if (!remoteVault) throw new SettingsError('Choose a remote vault folder in the Obsync settings.');
			baseUrl += `/${encodePath(remoteVault)}`;
		}
		return new WebDavClient({ baseUrl, username, password, transport: obsidianTransport });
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
			const client = this.createClient('vault');
			const state = await openStateStore(await this.stateDbName());
			try {
				const result = await runSync({
					local: new ObsidianFs(this.app.vault),
					client,
					state,
					deviceName: this.settings.deviceName || defaultDeviceName(),
				});
				const summary = summarize(result);
				this.lastSyncStatus = `${new Date().toLocaleString()}: ${summary}`;
				new Notice(`Obsync: ${summary}`, result.errors.length ? 0 : undefined);
				this.statusEl?.setText(
					`Obsync: ${result.errors.length ? 'errors' : 'synced'} ${new Date().toLocaleTimeString()}`,
				);
			} finally {
				state.close();
			}
		} catch (e) {
			const message = e instanceof SyncAbortedError ? e.message : describeError(e);
			this.lastSyncStatus = `${new Date().toLocaleString()}: sync stopped. ${message}`;
			new Notice(`Obsync: sync stopped. ${message}`, 0);
			this.statusEl?.setText('Obsync: sync failed');
		} finally {
			this.syncing = false;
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
