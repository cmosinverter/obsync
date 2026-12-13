import { Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, ObsyncSettings, ObsyncSettingTab } from './settings';

export default class ObsyncPlugin extends Plugin {
	settings!: ObsyncSettings;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new ObsyncSettingTab(this.app, this));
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
