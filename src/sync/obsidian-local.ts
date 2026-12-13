import { normalizePath, TFile, TFolder, type Vault } from 'obsidian';
import type { LocalFs, LocalStat } from './local';
import type { LocalFile } from './types';

/**
 * The vault through Obsidian's API. Sizes and mtimes all come from Obsidian's file cache,
 * so listings and later checks compare like with like.
 */
export class ObsidianFs implements LocalFs {
	constructor(private readonly vault: Vault) {}

	async list(): Promise<LocalFile[]> {
		return this.vault.getFiles().map((f) => ({ path: f.path, size: f.stat.size, mtime: f.stat.mtime }));
	}

	async stat(path: string): Promise<LocalStat | null> {
		const file = this.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) return { size: file.stat.size, mtime: file.stat.mtime };
		const st = await this.vault.adapter.stat(path);
		return st && st.type === 'file' ? { size: st.size, mtime: st.mtime } : null;
	}

	read(path: string): Promise<ArrayBuffer> {
		return this.vault.adapter.readBinary(path);
	}

	async write(path: string, data: ArrayBuffer): Promise<void> {
		const existing = this.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			await this.vault.modifyBinary(existing, data);
			return;
		}
		const slash = path.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(path.slice(0, slash));
		await this.vault.createBinary(path, data);
	}

	async trash(path: string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`not a file: ${path}`);
		// false = the vault's own .trash folder, which is excluded from sync.
		await this.vault.trash(file, false);
	}

	private async ensureFolder(path: string): Promise<void> {
		const parts = normalizePath(path).split('/');
		for (let i = 1; i <= parts.length; i++) {
			const sub = parts.slice(0, i).join('/');
			const existing = this.vault.getAbstractFileByPath(sub);
			if (existing instanceof TFolder) continue;
			if (existing) throw new Error(`a file is in the way of folder ${sub}`);
			await this.vault.createFolder(sub);
		}
	}
}
