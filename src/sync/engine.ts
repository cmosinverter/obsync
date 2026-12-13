import { uploadFile } from '../remote';
import type { WebDavClient } from '../webdav/client';
import type { RemoteEntry } from '../webdav/propfind';
import { conflictPath, timestamp } from './conflict-name';
import { isExcluded } from './exclude';
import { sha256 } from './hash';
import type { LocalFs, LocalStat } from './local';
import { needsHash, plan } from './plan';
import { listRemoteFiles } from './remote-walk';
import type { StateStore } from './state';
import type { Action, LocalFile, SyncRecord } from './types';

/** The sync stopped before changing anything, because going on looked dangerous. */
export class SyncAbortedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SyncAbortedError';
	}
}

export interface SyncOptions {
	local: LocalFs;
	client: WebDavClient;
	state: StateStore;
	/** Goes into conflict file names. */
	deviceName: string;
	now?: () => Date;
}

export interface SyncResult {
	/** Everything planned, including actions that failed. */
	actions: Action[];
	/** Actions that failed; their records are unchanged, so the next sync retries them. */
	errors: { path: string; message: string }[];
	/** Conflict copies created in this run. */
	conflicts: string[];
}

class SkipError extends Error {}

const sameStat = (a: LocalStat | null, b: LocalStat | undefined) =>
	a === null ? b === undefined : b !== undefined && a.size === b.size && a.mtime === b.mtime;

export async function runSync(options: SyncOptions): Promise<SyncResult> {
	const { local, client, state, deviceName } = options;
	const runAt = (options.now ?? (() => new Date()))();
	const trashDir = `.sync/trash/${timestamp(runAt)}`;

	const prev = await state.loadAll();
	const remote = await listRemoteFiles(client);
	const localFiles = new Map<string, LocalFile>();
	for (const f of await local.list()) if (!isExcluded(f.path)) localFiles.set(f.path, f);

	const synced = [...prev.keys()].filter((p) => !isExcluded(p));
	if (synced.length > 0 && remote.size === 0 && localFiles.size > 0) {
		throw new SyncAbortedError(
			'The remote vault folder is empty, but this vault was synced with it before. Nothing was changed. Check that the right folder is selected.',
		);
	}
	if (synced.length > 0 && localFiles.size === 0 && remote.size > 0) {
		throw new SyncAbortedError(
			'This vault is empty, but it was synced before. Nothing was changed, so the remote files are not deleted.',
		);
	}

	for (const l of localFiles.values()) {
		const p = prev.get(l.path);
		if (p && needsHash(l, p)) {
			try {
				l.hash = await sha256(await local.read(l.path));
			} catch {
				// Unknown hash counts as changed: the safe side.
			}
		}
	}

	const actions = plan(localFiles, prev, remote);
	const result: SyncResult = { actions, errors: [], conflicts: [] };

	/** Fails unless the local file still looks as it did when listed (the user may be typing). */
	async function assertLocalUnchanged(path: string) {
		const listed = localFiles.get(path);
		if (!sameStat(await local.stat(path), listed)) {
			throw new SkipError('changed locally during the sync; will retry next time');
		}
	}

	function record(path: string, l: LocalStat, hash: string, r: RemoteEntry | null): SyncRecord {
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

	async function upload(path: string) {
		const before = await local.stat(path);
		const data = await local.read(path);
		if (!sameStat(await local.stat(path), before ?? undefined) || !before) {
			throw new SkipError('changed locally during the sync; will retry next time');
		}
		await uploadFile(client, path, data);
		await state.put(record(path, before, await sha256(data), await client.stat(path)));
	}

	/** Writes downloaded bytes to a path that is new or unchanged since listing, then records it. */
	async function writeDownloaded(path: string, data: ArrayBuffer, r: RemoteEntry) {
		await assertLocalUnchanged(path);
		await local.write(path, data);
		const st = await local.stat(path);
		if (!st) throw new Error('file missing right after writing it');
		await state.put(record(path, st, await sha256(data), r));
	}

	async function keepRemoteAsConflictCopy(path: string, remoteData: ArrayBuffer) {
		let copy = conflictPath(path, deviceName, runAt);
		for (let i = 2; (await local.stat(copy)) !== null; i++) {
			copy = conflictPath(path, `${deviceName}-${i}`, runAt);
		}
		await local.write(copy, remoteData);
		await uploadFile(client, copy, remoteData);
		const st = await local.stat(copy);
		if (st) await state.put(record(copy, st, await sha256(remoteData), await client.stat(copy)));
		result.conflicts.push(copy);
	}

	async function execute(action: Action) {
		const { path } = action;
		switch (action.type) {
			case 'upload':
				return upload(path);
			case 'download':
				return writeDownloaded(path, await client.get(path), remote.get(path)!);
			case 'deleteRemote': {
				const slash = path.lastIndexOf('/');
				await client.ensureDir(slash < 0 ? trashDir : `${trashDir}/${path.slice(0, slash)}`);
				await client.move(path, `${trashDir}/${path}`, { overwrite: true });
				return state.delete(path);
			}
			case 'deleteLocal':
				await assertLocalUnchanged(path);
				await local.trash(path);
				return state.delete(path);
			case 'conflict':
				await assertLocalUnchanged(path);
				await keepRemoteAsConflictCopy(path, await client.get(path));
				return upload(path);
			case 'compare': {
				const localData = await local.read(path);
				const remoteData = await client.get(path);
				const localHash = await sha256(localData);
				if (localHash === (await sha256(remoteData))) {
					const st = await local.stat(path);
					if (st) await state.put(record(path, st, localHash, remote.get(path)!));
					return;
				}
				await assertLocalUnchanged(path);
				await keepRemoteAsConflictCopy(path, remoteData);
				return upload(path);
			}
			case 'forget':
				return state.delete(path);
			case 'updateRecord': {
				const l = localFiles.get(path)!;
				return state.put({ ...prev.get(path)!, localMtime: l.mtime, localSize: l.size });
			}
		}
	}

	for (const action of actions) {
		try {
			await execute(action);
		} catch (e) {
			result.errors.push({ path: action.path, message: e instanceof Error ? e.message : String(e) });
		}
	}
	return result;
}
