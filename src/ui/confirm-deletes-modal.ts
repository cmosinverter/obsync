import { App, Modal, Setting } from 'obsidian';
import type { DeleteInfo } from '../sync/engine';

/** Asks before a sync deletes unusually many files. Resolves true to go ahead. */
export function confirmDeletes(app: App, info: DeleteInfo): Promise<boolean> {
	return new Promise((resolve) => new ConfirmDeletesModal(app, info, resolve).open());
}

class ConfirmDeletesModal extends Modal {
	private answered = false;

	constructor(
		app: App,
		private readonly info: DeleteInfo,
		private readonly resolve: (ok: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, info } = this;
		const total = info.local.length + info.remote.length;
		this.titleEl.setText(`Sync wants to delete ${total} file${total === 1 ? '' : 's'}`);
		contentEl.createEl('p', {
			text:
				`That is more than usual (${info.synced} files were synced before). ` +
				'If you did not delete these on purpose, for example if the vault or the server folder was emptied by mistake, cancel. ' +
				'Deleted files go to a trash and can be restored.',
		});
		const list = (heading: string, paths: string[]) => {
			if (paths.length === 0) return;
			contentEl.createEl('h4', { text: `${heading} (${paths.length})` });
			contentEl.createEl('pre', { cls: 'obsync-merge-reference', text: paths.join('\n') });
		};
		list('On this device', info.local);
		list('On the server', info.remote);
		new Setting(contentEl)
			.addButton((b) => b.setButtonText('Cancel sync').setCta().onClick(() => this.answer(false)))
			.addButton((b) => b.setButtonText(`Delete ${total} files`).setWarning().onClick(() => this.answer(true)));
	}

	private answer(ok: boolean) {
		this.answered = true;
		this.resolve(ok);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.answered) this.resolve(false);
	}
}
