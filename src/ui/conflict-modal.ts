import { App, Modal, Setting } from 'obsidian';
import { diffLines } from '../sync/diff';
import type { ConflictVersions, Resolution } from '../sync/resolve';

/** Decodes as UTF-8 text, or null for binary content. */
function asText(data: ArrayBuffer): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		return null;
	}
}

/**
 * Shows both versions of a conflicted file and lets the user pick what to keep.
 * onChoose does the work and returns an error message, or null when done.
 */
export class ConflictModal extends Modal {
	constructor(
		app: App,
		private readonly versions: ConflictVersions,
		private readonly onChoose: (choice: Resolution) => Promise<string | null>,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const { path, local, remote } = this.versions;
		this.titleEl.setText(`Conflict: ${path}`);
		contentEl.addClass('obsync-conflict');

		const localText = asText(local);
		const remoteText = asText(remote);
		const isText = localText !== null && remoteText !== null;

		contentEl.createEl('p', {
			text: 'This file was changed on this device and on the server since the last sync. Nothing is synced for it until you choose. The version you drop goes to the trash.',
		});

		if (isText) {
			const diff = diffLines(remoteText, localText);
			const legend = contentEl.createDiv({ cls: 'obsync-diff-legend' });
			legend.createSpan({ cls: 'obsync-diff-local', text: '+ only on this device' });
			legend.createSpan({ cls: 'obsync-diff-remote', text: '− only on the server' });
			const box = contentEl.createDiv({ cls: 'obsync-diff' });
			if (diff) {
				for (const line of diff) {
					const prefix = line.side === 'local' ? '+ ' : line.side === 'remote' ? '− ' : '  ';
					box.createDiv({ cls: `obsync-diff-${line.side}`, text: prefix + line.text });
				}
			} else {
				box.createDiv({ text: 'The file is too large to compare line by line.' });
			}
		} else {
			contentEl.createEl('p', {
				text: `Binary file. This device: ${local.byteLength} bytes. Server: ${remote.byteLength} bytes.`,
			});
		}

		const status = contentEl.createDiv({ cls: 'obsync-conflict-status' });
		const choose = async (choice: Resolution) => {
			status.setText('Working…');
			const error = await this.onChoose(choice);
			if (error) status.setText(error);
			else this.close();
		};

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Keep this device's").setCta().onClick(() => void choose({ kind: 'keepLocal' })))
			.addButton((b) => b.setButtonText("Keep the server's").onClick(() => void choose({ kind: 'keepRemote' })));

		if (isText) {
			new Setting(contentEl)
				.setDesc("Keep both: puts this device's version, a divider, then the server's version into this one file.")
				.addButton((b) => b.setButtonText('Keep both in this file').onClick(() => void choose({ kind: 'keepBoth' })))
				.addButton((b) => b.setButtonText('Merge by hand…').onClick(() => this.showMergeEditor(localText, remoteText)));
		}
	}

	private showMergeEditor(localText: string, remoteText: string) {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText(`Merge: ${this.versions.path}`);
		contentEl.createEl('p', { text: "Edit this device's version below into the final text. The server's version is shown underneath for reference." });
		const editor = contentEl.createEl('textarea', { cls: 'obsync-merge-editor' });
		editor.value = localText;
		const status = contentEl.createDiv({ cls: 'obsync-conflict-status' });
		new Setting(contentEl)
			.addButton((b) =>
				b
					.setButtonText('Save merged version')
					.setCta()
					.onClick(async () => {
						status.setText('Working…');
						const content = new TextEncoder().encode(editor.value).buffer;
						const error = await this.onChoose({ kind: 'merged', content });
						if (error) status.setText(error);
						else this.close();
					}),
			)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
		contentEl.createEl('h4', { text: "Server's version" });
		contentEl.createEl('pre', { cls: 'obsync-merge-reference', text: remoteText });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
