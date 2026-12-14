import type { LocalFs, LocalStat } from './local';
import type { LocalFile } from './types';

/** One folder of a vault, seen as a vault of its own. */
export class PrefixedFs implements LocalFs {
	constructor(
		private readonly inner: LocalFs,
		/** Without trailing slash. */
		private readonly folder: string,
	) {}

	private full(path: string) {
		return `${this.folder}/${path}`;
	}

	async list(): Promise<LocalFile[]> {
		const prefix = `${this.folder}/`;
		return (await this.inner.list())
			.filter((f) => f.path.startsWith(prefix))
			.map((f) => ({ ...f, path: f.path.slice(prefix.length) }));
	}

	stat(path: string): Promise<LocalStat | null> {
		return this.inner.stat(this.full(path));
	}

	read(path: string): Promise<ArrayBuffer> {
		return this.inner.read(this.full(path));
	}

	write(path: string, data: ArrayBuffer): Promise<void> {
		return this.inner.write(this.full(path), data);
	}

	trash(path: string): Promise<void> {
		return this.inner.trash(this.full(path));
	}
}
