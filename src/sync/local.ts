import type { LocalFile } from './types';

export interface LocalStat {
	size: number;
	mtime: number;
}

/** The local vault as the sync engine sees it. Paths are vault-relative with "/". */
export interface LocalFs {
	list(): Promise<LocalFile[]>;
	stat(path: string): Promise<LocalStat | null>;
	read(path: string): Promise<ArrayBuffer>;
	/** Creates or overwrites; creates missing parent folders. */
	write(path: string, data: ArrayBuffer): Promise<void>;
	/** Moves the file to the trash rather than deleting it. */
	trash(path: string): Promise<void>;
}
