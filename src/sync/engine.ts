import type { RemoteEntry } from '../webdav/propfind';
import { isExcluded } from './exclude';
import { sha256 } from './hash';
import {
	moveRemoteToTrash,
	recordOf,
	sameStat,
	SkipError,
	trashDirFor,
	uploadAndRecord,
	writeAndRecord,
	type SyncContext,
} from './ops';
import { needsHash, plan } from './plan';
import { listRemoteFiles } from './remote-walk';
import type { Action, LocalFile } from './types';

export type { SyncContext } from './ops';

/** The sync stopped before changing anything, because going on looked dangerous. */
export class SyncAbortedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SyncAbortedError';
	}
}

export interface SyncResult {
	/** Everything planned, including actions that failed. */
	actions: Action[];
	/** Actions that failed; their records are unchanged, so the next sync retries them. */
	errors: { path: string; message: string }[];
	/** Paths changed on both sides, left untouched until the user decides (see resolve.ts). */
	conflicts: string[];
}

export async function runSync(ctx: SyncContext): Promise<SyncResult> {
	const { local, client, state } = ctx;
	const trashDir = trashDirFor((ctx.now ?? (() => new Date()))());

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
		if (!sameStat(await local.stat(path), localFiles.get(path))) {
			throw new SkipError('changed locally during the sync; will retry next time');
		}
	}

	async function execute(action: Action) {
		const { path } = action;
		const r = remote.get(path) as RemoteEntry;
		switch (action.type) {
			case 'upload':
				return uploadAndRecord(ctx, path);
			case 'download': {
				const data = await client.get(path);
				await assertLocalUnchanged(path);
				return writeAndRecord(ctx, path, data, r);
			}
			case 'deleteRemote':
				await moveRemoteToTrash(client, path, trashDir);
				return state.delete(path);
			case 'deleteLocal':
				await assertLocalUnchanged(path);
				await local.trash(path);
				return state.delete(path);
			case 'conflict':
				result.conflicts.push(path);
				return;
			case 'compare': {
				const localHash = await sha256(await local.read(path));
				if (localHash !== (await sha256(await client.get(path)))) {
					result.conflicts.push(path);
					return;
				}
				const st = await local.stat(path);
				if (st) await state.put(recordOf(path, st, localHash, r));
				return;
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
