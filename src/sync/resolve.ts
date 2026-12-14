import { sameEtag, type RemoteEntry } from '../webdav/propfind';
import { uploadFile } from '../remote';
import { combineVersions } from './combine';
import { sha256 } from './hash';
import type { LocalStat } from './local';
import {
	moveRemoteToTrash,
	recordOf,
	sameStat,
	trashDirFor,
	uploadAndRecord,
	writeAndRecord,
	type SyncContext,
} from './ops';

/** Both versions of a conflicted file, as shown to the user. */
export interface ConflictVersions {
	path: string;
	local: ArrayBuffer;
	localStat: LocalStat;
	remote: ArrayBuffer;
	remoteEntry: RemoteEntry;
}

export type Resolution =
	| { kind: 'keepLocal' }
	| { kind: 'keepRemote' }
	| { kind: 'keepBoth' }
	| { kind: 'merged'; content: ArrayBuffer };

/** One side changed after the versions were shown; nothing was done. */
export class ConflictChangedError extends Error {
	constructor(side: 'local' | 'remote') {
		super(
			side === 'local'
				? 'The file changed on this device after the versions were shown. Nothing was changed; sync again.'
				: 'The file changed on the server after the versions were shown. Nothing was changed; sync again.',
		);
		this.name = 'ConflictChangedError';
	}
}

export async function loadConflict(ctx: SyncContext, path: string): Promise<ConflictVersions> {
	const localStat = await ctx.local.stat(path);
	const local = await ctx.local.read(path);
	if (!localStat || !sameStat(await ctx.local.stat(path), localStat)) throw new ConflictChangedError('local');
	// Stat before reading: if the file changes in between, the check in resolveConflict refuses.
	const remoteEntry = await ctx.client.stat(path);
	if (!remoteEntry) throw new ConflictChangedError('remote');
	const remote = await ctx.client.get(path);
	return { path, local, localStat, remote, remoteEntry };
}

function sameRemote(a: RemoteEntry | null, b: RemoteEntry): boolean {
	if (!a) return false;
	if (a.etag && b.etag) return sameEtag(a.etag, b.etag);
	return a.size === b.size && a.lastModified === b.lastModified;
}

/** Applies the user's choice. Whatever is dropped goes to a trash, never deleted outright. */
export async function resolveConflict(ctx: SyncContext, v: ConflictVersions, choice: Resolution): Promise<void> {
	const { path } = v;
	if (!sameStat(await ctx.local.stat(path), v.localStat)) throw new ConflictChangedError('local');
	if (!sameRemote(await ctx.client.stat(path), v.remoteEntry)) throw new ConflictChangedError('remote');
	const at = (ctx.now ?? (() => new Date()))();

	switch (choice.kind) {
		case 'keepLocal':
			await moveRemoteToTrash(ctx.client, path, trashDirFor(at));
			return uploadAndRecord(ctx, path);
		case 'keepRemote':
			await ctx.local.trash(path);
			return writeAndRecord(ctx, path, v.remote, v.remoteEntry);
		case 'keepBoth': {
			const localText = decodeText(v.local);
			const remoteText = decodeText(v.remote);
			if (localText === null || remoteText === null) {
				throw new Error('Keep both works only for text files; choose one version instead.');
			}
			const combined = combineVersions(localText, remoteText, ctx.deviceName, at);
			return replaceBothSides(ctx, path, new TextEncoder().encode(combined).buffer, at);
		}
		case 'merged':
			return replaceBothSides(ctx, path, choice.content, at);
	}
}

function decodeText(data: ArrayBuffer): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		return null;
	}
}

/** Puts new content at path on both sides; both old versions go to their trash. */
async function replaceBothSides(ctx: SyncContext, path: string, content: ArrayBuffer, at: Date) {
	await ctx.local.trash(path);
	await ctx.local.write(path, content);
	await moveRemoteToTrash(ctx.client, path, trashDirFor(at));
	await uploadFile(ctx.client, path, content);
	const st = await ctx.local.stat(path);
	if (!st) throw new Error('file missing right after writing it');
	await ctx.state.put(recordOf(path, st, await sha256(content), await ctx.client.stat(path)));
}
