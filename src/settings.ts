import { App, PluginSettingTab, Setting } from 'obsidian';
import { defaultDeviceName } from './device';
import type ObsyncPlugin from './main';
import { normalizeServerUrl } from './url';

/** The settings this plugin saves in its data.json. */
export interface ObsyncSettings {
	/** WebDAV server root, e.g. https://nas.example.com:5006 */
	serverUrl: string;
	username: string;
	/** Only used where Obsidian has no secret storage (before 1.11.4); see ObsyncPlugin.password. */
	password: string;
	/** Folder under /obsidian/ this vault syncs with; chosen in the settings. */
	remoteVault: string;
	/** The id in that folder's .vault.json; empty until linked (also after upgrading from 0.4). */
	vaultId: string;
	syncOnOpen: boolean;
	/** Minutes; 0 = off. */
	syncIntervalMinutes: number;
	/** Sync once edits have been quiet this many seconds; 0 = off. */
	syncAfterEditSeconds: number;
	/** One pattern per line; see makeExcluder. */
	excludePatterns: string;
	/** Named in conflict dividers; empty = a default from the platform (iPad, Windows, ...). */
	deviceName: string;
	/** Random per installation, for the sync lock. Generated on first load. */
	deviceId: string;
	/** Plan only, change nothing. */
	dryRun: boolean;
	/** Append a summary of each sync to _sync-log/<date>.md in the vault. */
	syncLog: boolean;
	/** Ask before a sync deleting more than this % of synced files (and more than 5)... */
	deletePercent: number;
	/** ...or more than this many. */
	deleteCount: number;
}

export const DEFAULT_SETTINGS: ObsyncSettings = {
	serverUrl: '',
	username: '',
	password: '',
	remoteVault: '',
	vaultId: '',
	syncOnOpen: true,
	syncIntervalMinutes: 10,
	syncAfterEditSeconds: 60,
	excludePatterns: '',
	deviceName: '',
	deviceId: '',
	dryRun: false,
	syncLog: true,
	deletePercent: 20,
	deleteCount: 50,
};

export class ObsyncSettingTab extends PluginSettingTab {
	plugin: ObsyncPlugin;

	constructor(app: App, plugin: ObsyncPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('obsync-settings');

		new Setting(containerEl)
			.setName('Set up with a QR code')
			.setDesc('Carry these settings to another device, or take them over from one that syncs already.')
			.addButton((b) => b.setButtonText('Show QR code').onClick(() => this.plugin.showSetup()))
			.addButton((b) => b.setButtonText('Paste link').onClick(() => this.plugin.pasteSetup()));

		new Setting(containerEl).setName('Connection').setHeading();

		new Setting(containerEl)
			.setName('Server URL')
			.setDesc('WebDAV server root, for example https://nas.example.com:5006')
			.addText((text) =>
				text
					.setPlaceholder('https://nas.example.com:5006')
					.setValue(this.plugin.settings.serverUrl)
					.onChange(async (value) => {
						this.plugin.settings.serverUrl = normalizeServerUrl(value);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName('Username').addText((text) =>
			text
				.setValue(this.plugin.settings.username)
				.onChange(async (value) => {
					this.plugin.settings.username = value.trim();
					await this.plugin.saveSettings();
				}),
		);

		new Setting(containerEl)
			.setName('Password')
			.setDesc(
				this.plugin.hasSecretStorage()
					? 'Kept in Obsidian\'s secret storage on this device, not in the plugin settings file.'
					: 'Saved in plain text in this plugin\'s data.json (this Obsidian version has no secret storage).',
			)
			.addText((text) => {
				text.inputEl.type = 'password';
				text.setValue(this.plugin.password).onChange(async (value) => {
					await this.plugin.setPassword(value);
				});
			});

		new Setting(containerEl).setName('Remote vault').setHeading();

		new Setting(containerEl)
			.setName('Test connection')
			.setDesc('Lists the vault folders under /obsidian/ on the server.')
			.addButton((button) =>
				button.setButtonText('Test').onClick(async () => {
					button.setDisabled(true);
					await this.plugin.testConnection();
					button.setDisabled(false);
				}),
			);

		const { remoteVault, vaultId } = this.plugin.settings;
		new Setting(containerEl)
			.setName('Remote vault')
			.setDesc(
				remoteVault
					? `This vault syncs with /obsidian/${remoteVault}/${vaultId ? '' : ' (linked on the next sync)'}.`
					: 'Not chosen yet: choose an existing folder on the server, or create a new vault.',
			)
			.addButton((button) =>
				button.setButtonText(remoteVault ? 'Change…' : 'Choose…').onClick(async () => {
					button.setDisabled(true);
					await this.plugin.chooseRemoteVault(() => this.display());
					button.setDisabled(false);
				}),
			);

		new Setting(containerEl)
			.setName('Sync now')
			.setDesc(`Last sync: ${this.plugin.lastSyncStatus}`)
			.addButton((button) =>
				button
					.setButtonText('Sync')
					.setCta()
					.onClick(async () => {
						button.setDisabled(true).setButtonText('Syncing…');
						await this.plugin.syncNow({
							onProgress: (text) => {
								button.setButtonText(text.length > 24 ? `${text.slice(0, 23)}…` : text);
							},
						});
						button.setDisabled(false).setButtonText('Sync');
						// Redraw: the conflict list may have changed.
						this.display();
					}),
			);

		new Setting(containerEl).setName('Conflicts').setHeading();
		if (this.plugin.pendingConflicts.length === 0) {
			new Setting(containerEl).setDesc('No conflicts found by the last sync.');
		}
		for (const path of this.plugin.pendingConflicts) {
			new Setting(containerEl)
				.setName(path)
				.setDesc('Changed on this device and on the server.')
				.addButton((button) =>
					button.setButtonText('Resolve').onClick(() => {
						void this.plugin.openConflict(path, () => this.display());
					}),
				);
		}

		new Setting(containerEl).setName('Automatic sync').setHeading();

		new Setting(containerEl)
			.setName('Sync when Obsidian opens')
			.setDesc('A few seconds after start-up, and when you come back to the app after a minute or more.')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.syncOnOpen).onChange(async (v) => {
					this.plugin.settings.syncOnOpen = v;
					await this.plugin.saveSettings();
				}),
			);
		const autoNumber = (name: string, desc: string, key: 'syncIntervalMinutes' | 'syncAfterEditSeconds') =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText((text) => {
					text.inputEl.type = 'number';
					text.setValue(String(this.plugin.settings[key])).onChange(async (value) => {
						const n = Number(value);
						if (!Number.isFinite(n) || n < 0) return;
						this.plugin.settings[key] = n;
						await this.plugin.saveSettings();
					});
				});
		autoNumber('Sync every (minutes)', '0 turns it off. Only while Obsidian is open in the foreground.', 'syncIntervalMinutes');
		autoNumber('Sync after editing stops (seconds)', 'Waits until you have not changed anything for this long. 0 turns it off.', 'syncAfterEditSeconds');

		new Setting(containerEl).setName('Exclusions').setHeading();
		new Setting(containerEl)
			.setName('Do not sync')
			.setDesc(
				'One pattern per line. "Private/" is that folder at the vault root; "*.pdf" matches at any depth; "**" spans folders. ' +
					'Matching files are left alone on both sides, never deleted. Dot files and folders are never synced.',
			)
			.addTextArea((area) => {
				area.inputEl.rows = 5;
				area.setPlaceholder('Private/\n*.mp4').setValue(this.plugin.settings.excludePatterns).onChange(async (v) => {
					this.plugin.settings.excludePatterns = v;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl).setName('Safety').setHeading();

		new Setting(containerEl)
			.setName('Dry run')
			.setDesc('Syncs only show what they would do, and change nothing.')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.dryRun).onChange(async (v) => {
					this.plugin.settings.dryRun = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Sync log')
			.setDesc('Write what each sync did to _sync-log/ in this vault (not synced).')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.syncLog).onChange(async (v) => {
					this.plugin.settings.syncLog = v;
					await this.plugin.saveSettings();
				}),
			);

		const numberSetting = (name: string, desc: string, key: 'deletePercent' | 'deleteCount') =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText((text) => {
					text.inputEl.type = 'number';
					text.setValue(String(this.plugin.settings[key])).onChange(async (value) => {
						const n = Number(value);
						if (!Number.isFinite(n) || n < 0) return;
						this.plugin.settings[key] = n;
						await this.plugin.saveSettings();
					});
				});
		numberSetting(
			'Ask before deleting more than this % of files',
			'Applies once more than 5 files would be deleted. Emptying this vault or the server folder always asks.',
			'deletePercent',
		);
		numberSetting('Ask before deleting more than this many files', 'Whatever the percentage.', 'deleteCount');

		new Setting(containerEl).setName('Troubleshooting').setHeading();
		new Setting(containerEl)
			.setName('Debug log')
			.setDesc('What Obsync did recently and any errors, without your password. Copy it and send it when something goes wrong.')
			.addButton((b) => b.setButtonText('Copy debug log').onClick(() => this.plugin.showDebugLog()))
			.addButton((b) =>
				b.setButtonText('Clear').onClick(async () => {
					this.plugin.log.clear();
					await this.plugin.log.flush();
					b.setButtonText('Cleared');
				}),
			);

		new Setting(containerEl).setName('This device').setHeading();

		new Setting(containerEl)
			.setName('Device name')
			.setDesc('Named in the divider when a conflict keeps both versions in one file.')
			.addText((text) =>
				text
					.setPlaceholder(defaultDeviceName())
					.setValue(this.plugin.settings.deviceName)
					.onChange(async (value) => {
						this.plugin.settings.deviceName = value.trim();
						await this.plugin.saveSettings();
					}),
			);
	}
}
