import { Notice, Plugin, TFile } from 'obsidian';
import { describeError, SettingsError } from './errors';
import { listVaultFolders, uploadFile } from './remote';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';
import { checkServerUrl, encodePath } from './url';
import { WebDavClient } from './webdav/client';
import { obsidianTransport } from './webdav/obsidian-transport';

/** The NAS shared folder; every folder directly under it is one vault. */
const REMOTE_ROOT = 'obsidian';

export default class ObsyncPlugin extends Plugin {
	settings!: ObsyncSettings;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new ObsyncSettingTab(this.app, this));

		this.addCommand({
			id: 'upload-current-file',
			name: 'Upload current file to the server',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) void this.uploadCurrentFile(file);
				return true;
			},
		});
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

	private async uploadCurrentFile(file: TFile) {
		try {
			const client = this.createClient('vault');
			const data = await this.app.vault.readBinary(file);
			await uploadFile(client, file.path, data);
			new Notice(`Uploaded ${file.path}`);
		} catch (e) {
			new Notice(`Obsync: upload failed. ${describeError(e)}`);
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
