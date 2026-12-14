import { App, PluginSettingTab, Setting } from 'obsidian';
import { defaultDeviceName } from './device';
import type ObsyncPlugin from './main';
import { normalizeServerUrl } from './url';

/** The settings this plugin saves in its data.json. */
export interface ObsyncSettings {
	/** WebDAV server root, e.g. https://nas.example.com:5006 */
	serverUrl: string;
	username: string;
	/** Stored in plain text in data.json for now; see the plan's credentials section. */
	password: string;
	/**
	 * Folder under /obsidian/ this vault syncs with. Typed in by hand for now;
	 * stage 5 replaces this with a picker that also checks .vault.json.
	 */
	remoteVault: string;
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
			.setDesc('Saved in plain text in this plugin\'s data.json.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text.setValue(this.plugin.settings.password).onChange(
					async (value) => {
						this.plugin.settings.password = value;
						await this.plugin.saveSettings();
					},
				);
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

		new Setting(containerEl)
			.setName('Remote vault folder')
			.setDesc('Name of the folder under /obsidian/ that this vault syncs with.')
			.addText((text) =>
				text.setValue(this.plugin.settings.remoteVault).onChange(async (value) => {
					this.plugin.settings.remoteVault = value.trim().replace(/^\/+|\/+$/g, '');
					await this.plugin.saveSettings();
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
						await this.plugin.syncNow();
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
