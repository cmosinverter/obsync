// An in-memory vault standing in for Obsidian's, so the sync engine can be tested without Obsidian.
import type { LocalFs, LocalStat } from '../../src/sync/local';
import type { LocalFile } from '../../src/sync/types';

const enc = new TextEncoder();
const dec = new TextDecoder();

export class MemoryFs implements LocalFs {
	files = new Map<string, { data: ArrayBuffer; mtime: number }>();
	trashed: string[] = [];
	private clock = 1_000;
	/** Runs right after list(), to simulate the user editing while a sync is running. */
	afterList?: () => void;

	set(path: string, text: string) {
		this.files.set(path, { data: enc.encode(text).buffer as ArrayBuffer, mtime: (this.clock += 1000) });
	}

	text(path: string): string | undefined {
		const f = this.files.get(path);
		return f && dec.decode(f.data);
	}

	remove(path: string) {
		this.files.delete(path);
	}

	/** path -> text, for whole-vault comparisons. */
	snapshot(): Record<string, string> {
		return Object.fromEntries([...this.files.keys()].sort().map((p) => [p, this.text(p)!]));
	}

	async list(): Promise<LocalFile[]> {
		const out = [...this.files].map(([path, f]) => ({ path, size: f.data.byteLength, mtime: f.mtime }));
		this.afterList?.();
		return out;
	}

	async stat(path: string): Promise<LocalStat | null> {
		const f = this.files.get(path);
		return f ? { size: f.data.byteLength, mtime: f.mtime } : null;
	}

	async read(path: string): Promise<ArrayBuffer> {
		const f = this.files.get(path);
		if (!f) throw new Error(`no such file: ${path}`);
		return f.data;
	}

	async write(path: string, data: ArrayBuffer): Promise<void> {
		this.files.set(path, { data: data.slice(0), mtime: (this.clock += 1000) });
	}

	async trash(path: string): Promise<void> {
		this.files.delete(path);
		this.trashed.push(path);
	}
}
