import { Modal, Notice, Setting } from 'obsidian';
import type ObsyncPlugin from '../main';
import {
	createEncryptedSetupLink,
	createSetupLink,
	needsCode,
	newSetupCode,
	parseSetupLink,
	readSetup,
	SetupLinkError,
	type Setup,
	type SetupParams,
} from '../setup-link';
import { drawQr } from './qr';

/** On the device that is set up already: the settings as a QR code and a link. */
export class ShowSetupModal extends Modal {
	private withPassword = false;
	private output!: HTMLElement;
	/** Counts redraws, so a slow encryption can't overwrite a newer choice. */
	private drawing = 0;

	constructor(private readonly plugin: ObsyncPlugin) {
		super(plugin.app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.titleEl.setText('Set up another device');
		const steps = contentEl.createEl('ol');
		steps.createEl('li', { text: 'On the other device, install and enable Obsync, and leave the vault to sync open in Obsidian.' });
		steps.createEl('li', { text: 'Scan this code with its camera and open the link in Obsidian.' });

		new Setting(contentEl)
			.setName('Include the password')
			.setDesc('The link is then encrypted, and the other device asks for the code shown here.')
			.addToggle((t) =>
				t.setValue(this.withPassword).onChange((v) => {
					this.withPassword = v;
					void this.draw();
				}),
			);
		this.output = contentEl.createDiv();
		void this.draw();
	}

	private async draw(): Promise<void> {
		const turn = ++this.drawing;
		const { output, plugin } = this;
		output.empty();
		let link: string;
		let code: string | undefined;
		if (this.withPassword) {
			output.createEl('p', { text: 'Encrypting…' });
			code = newSetupCode();
			link = await createEncryptedSetupLink(plugin.settings, plugin.password, code);
			if (turn !== this.drawing) return;
			output.empty();
		} else {
			link = createSetupLink(plugin.settings);
		}

		const box = output.createDiv({ cls: 'obsync-qr' });
		if (!drawQr(box, link)) {
			box.remove();
			output.createEl('p', { text: 'These settings are too long for a QR code (the exclusion patterns, most likely). Copy the link instead.' });
		}
		if (code !== undefined) {
			output.createEl('p', { text: 'Code to type on the other device:' });
			output.createEl('p', { cls: 'obsync-setup-code', text: code });
		} else {
			output.createEl('p', { text: 'The password is not included. Whoever scans this sees the server address and username.' });
		}
		new Setting(output)
			.setDesc('If scanning does not work, send the link to the other device and paste it in its Obsync settings.')
			.addButton((b) =>
				b.setButtonText('Copy link').onClick(async () => {
					await navigator.clipboard.writeText(link);
					b.setButtonText('Copied');
				}),
			);
	}

	onClose(): void {
		this.drawing++;
		this.contentEl.empty();
	}
}

/** Asks for a setup link, for when the camera can't open it. */
export class PasteSetupModal extends Modal {
	constructor(private readonly plugin: ObsyncPlugin) {
		super(plugin.app);
	}

	onOpen(): void {
		let text = '';
		this.titleEl.setText('Use a setup link');
		const area = new Setting(this.contentEl)
			.setName('Setup link')
			.setDesc('From "Set up another device" on a device that syncs already.')
			.addTextArea((t) => t.setPlaceholder('obsidian://obsync-setup?…').onChange((v) => (text = v)));
		area.settingEl.addClass('obsync-setup-paste');
		const status = this.contentEl.createDiv({ cls: 'obsync-conflict-status' });
		new Setting(this.contentEl).addButton((b) =>
			b
				.setButtonText('Continue')
				.setCta()
				.onClick(() => {
					try {
						const params = parseSetupLink(text);
						this.close();
						new ApplySetupModal(this.plugin, params).open();
					} catch (e) {
						status.setText(e instanceof Error ? e.message : String(e));
					}
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/**
 * On the new device: unlocks the link if needed, shows what it would set and asks before
 * changing anything, since any web page or QR code can open such a link.
 */
export class ApplySetupModal extends Modal {
	constructor(
		private readonly plugin: ObsyncPlugin,
		private readonly params: SetupParams,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		this.titleEl.setText('Set up Obsync from another device');
		if (needsCode(this.params)) this.askCode();
		else void this.read('');
	}

	private askCode(): void {
		let code = '';
		new Setting(this.contentEl)
			.setName('Code')
			.setDesc('Shown under the QR code on the other device.')
			.addText((t) => t.setPlaceholder('XXXX-XXXX-XXXX').onChange((v) => (code = v)));
		const status = this.contentEl.createDiv({ cls: 'obsync-conflict-status' });
		new Setting(this.contentEl).addButton((b) =>
			b
				.setButtonText('Continue')
				.setCta()
				.onClick(async () => {
					b.setDisabled(true);
					status.setText('Checking…');
					await this.read(code, (message) => status.setText(message));
					b.setDisabled(false);
				}),
		);
	}

	private async read(code: string, onError?: (message: string) => void): Promise<void> {
		try {
			this.confirm(await readSetup(this.params, code));
		} catch (e) {
			const message = e instanceof SetupLinkError ? e.message : `The link could not be read: ${String(e)}`;
			if (onError) onError(message);
			else this.contentEl.createEl('p', { text: message });
		}
	}

	private confirm(setup: Setup): void {
		const { contentEl, plugin } = this;
		const s = setup.settings;
		contentEl.empty();
		contentEl.createEl('p', {
			text: 'Only continue if you made this code yourself. This vault will sync with the server below, which then gets its files.',
		});
		const list = contentEl.createEl('ul');
		list.createEl('li', { text: `This vault: ${plugin.app.vault.getName()}` });
		list.createEl('li', { text: `Server: ${s.serverUrl}` });
		list.createEl('li', { text: `Username: ${s.username}` });
		list.createEl('li', { text: `Remote vault: ${s.remoteVault}` });
		const now = plugin.settings;
		if (now.remoteVault && (now.serverUrl !== s.serverUrl || now.remoteVault !== s.remoteVault)) {
			contentEl.createEl('p', {
				cls: 'obsync-conflict-status',
				text: `This vault already syncs with ${now.remoteVault} on ${now.serverUrl}. Continuing replaces that.`,
			});
		}

		let password = setup.password;
		if (password === undefined) {
			password = '';
			new Setting(contentEl).setName('Password').addText((t) => {
				t.inputEl.type = 'password';
				t.onChange((v) => (password = v));
			});
		}
		const status = contentEl.createDiv({ cls: 'obsync-conflict-status' });
		new Setting(contentEl)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText('Use these settings')
					.setCta()
					.onClick(async () => {
						b.setDisabled(true);
						status.setText('Connecting…');
						const error = await plugin.applySetup(s, password ?? '');
						b.setDisabled(false);
						if (error) {
							status.setText(error);
							return;
						}
						this.close();
						new Notice('Obsync is set up. Press sync to start.', 10_000);
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
