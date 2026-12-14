// Steps shared by the sync engine and conflict resolution.
import { uploadFile } from '../remote';
import type { WebDavClient } from '../webdav/client';
import type { RemoteEntry } from '../webdav/propfind';
import { timestamp } from './timestamp';
import { sha256 } from './hash';
import type { LocalFs, LocalStat } from './local';
import type { StateStore } from './state';
import type { SyncRecord } from './types';

export interface SyncContext {
	local: LocalFs;
	client: WebDavClient;
	state: StateStore;
	/** Named in the divider when both versions of a conflict are kept in one file. */
	deviceName: string;
	now?: () => Date;
}

/** The sync stopped before changing anything, because going on looked dangerous or was declined. */
export class SyncAbortedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SyncAbortedError';
	}
}

/** A file changed while we were working on it; nothing more was done to it. */
export class SkipError extends Error {}

export const sameStat = (a: LocalStat | null | undefined, b: LocalStat | null | undefined) =>
	!a || !b ? !a && !b : a.size === b.size && a.mtime === b.mtime;

export function recordOf(path: string, l: LocalStat, hash: string, r: RemoteEntry | null): SyncRecord {
	return {
		path,
		localSize: l.size,
		localMtime: l.mtime,
		hash,
		remoteEtag: r?.etag,
		remoteSize: r?.size,
		remoteMtime: r?.lastModified,
	};
}

/** Uploads the local file and records it; skips if it changes while being read. */
export async function uploadAndRecord(ctx: SyncContext, path: string): Promise<void> {
	const before = await ctx.local.stat(path);
	const data = await ctx.local.read(path);
	if (!before || !sameStat(await ctx.local.stat(path), before)) {
		throw new SkipError('changed locally during the sync; will retry next time');
	}
	await uploadFile(ctx.client, path, data);
	await ctx.state.put(recordOf(path, before, await sha256(data), await ctx.client.stat(path)));
}

/** Writes bytes to a local path and records it against the given remote entry. */
export async function writeAndRecord(ctx: SyncContext, path: string, data: ArrayBuffer, r: RemoteEntry | null) {
	await ctx.local.write(path, data);
	const st = await ctx.local.stat(path);
	if (!st) throw new Error('file missing right after writing it');
	await ctx.state.put(recordOf(path, st, await sha256(data), r));
}

export function trashDirFor(at: Date): string {
	return `.sync/trash/${timestamp(at)}`;
}

/** Soft-deletes a remote file into the trash folder of this run. */
export async function moveRemoteToTrash(client: WebDavClient, path: string, trashDir: string): Promise<void> {
	const slash = path.lastIndexOf('/');
	await client.ensureDir(slash < 0 ? trashDir : `${trashDir}/${path.slice(0, slash)}`);
	await client.move(path, `${trashDir}/${path}`, { overwrite: true });
}
