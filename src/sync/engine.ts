import type { RemoteEntry } from '../webdav/propfind';
import { isExcluded, type Excluder } from './exclude';
import { sha256 } from './hash';
import { DEFAULT_DELETE_LIMITS, needsDeleteConfirmation, type DeleteLimits } from './delete-limit';
import { acquireLock, type Lock } from './lock';
import {
	assertRemoteUnchanged,
	moveRemoteToTrash,
	SyncAbortedError,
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

export { SyncAbortedError } from './ops';
export type { SyncContext } from './ops';

export interface DeleteInfo {
	/** Files that would go to this device's trash. */
	local: string[];
	/** Files that would go to the server's .sync/trash. */
	remote: string[];
	/** Files synced before this run. */
	synced: number;
}

export interface SyncOptions extends SyncContext {
	/** Plan only: change nothing, take no lock. */
	dryRun?: boolean;
	/** Asked before a run with unusually many deletions; without it such a run is refused. */
	confirmDeletes?: (info: DeleteInfo) => Promise<boolean>;
	deleteLimits?: DeleteLimits;
	/** Random per installation, for the sync lock; defaults to deviceName. */
	deviceId?: string;
	lockTimeoutMs?: number;
	/** Paths left alone on both sides; defaults to the built-in rules. */
	exclude?: Excluder;
	onProgress?: (progress: SyncProgress) => void;
}

export interface SyncProgress {
	/** listing: server folders read (done); checking: local files compared; transferring: actions run. */
	phase: 'listing' | 'checking' | 'transferring';
	done: number;
	/** Unknown while listing. */
	total?: number;
	/** The file being worked on, while transferring. */
	path?: string;
}

const LOCK_REFRESH_MS = 2 * 60_000;

export interface SyncResult {
	/** Everything planned, including actions that failed. */
	actions: Action[];
	/** Actions that failed; their records are unchanged, so the next sync retries them. */
	errors: { path: string; message: string }[];
	/** Paths changed on both sides, left untouched until the user decides (see resolve.ts). */
	conflicts: string[];
}

export async function runSync(ctx: SyncOptions): Promise<SyncResult> {
	const clock = () => (ctx.now ?? (() => new Date()))().getTime();
	let lock: Lock | undefined;
	if (!ctx.dryRun) {
		lock = await acquireLock(
			ctx.client,
			{ deviceId: ctx.deviceId ?? ctx.deviceName, deviceName: ctx.deviceName },
			clock,
			ctx.lockTimeoutMs,
		);
	}
	try {
		return await syncLocked(ctx, clock, lock);
	} finally {
		await lock?.release().catch(() => undefined);
	}
}

async function syncLocked(ctx: SyncOptions, clock: () => number, lock: Lock | undefined): Promise<SyncResult> {
	const { local, client, state } = ctx;
	const trashDir = trashDirFor(new Date(clock()));
	// From when the lock was taken: listing, hashing and the delete question count too.
	let lastRefresh = clock();

	const excluded = ctx.exclude ?? isExcluded;
	const progress = ctx.onProgress ?? (() => undefined);
	const prev = await state.loadAll();
	progress({ phase: 'listing', done: 0 });
	const remote = await listRemoteFiles(client, excluded, (done) => progress({ phase: 'listing', done }));
	const localFiles = new Map<string, LocalFile>();
	for (const f of await local.list()) if (!excluded(f.path)) localFiles.set(f.path, f);

	let checked = 0;
	progress({ phase: 'checking', done: 0, total: localFiles.size });
	for (const l of localFiles.values()) {
		if (++checked % 50 === 0) progress({ phase: 'checking', done: checked, total: localFiles.size });
		const p = prev.get(l.path);
		if (p && needsHash(l, p)) {
			try {
				l.hash = await sha256(await local.read(l.path));
			} catch {
				// Unknown hash counts as changed: the safe side.
			}
		}
	}

	const actions = plan(localFiles, prev, remote, excluded);
	const result: SyncResult = { actions, errors: [], conflicts: [] };
	if (ctx.dryRun) {
		result.conflicts = actions.filter((a) => a.type === 'conflict').map((a) => a.path);
		return result;
	}

	const deleteInfo: DeleteInfo = {
		local: actions.filter((a) => a.type === 'deleteLocal').map((a) => a.path),
		remote: actions.filter((a) => a.type === 'deleteRemote').map((a) => a.path),
		synced: [...prev.keys()].filter((p) => !excluded(p)).length,
	};
	const emptiesASide =
		(deleteInfo.local.length > 0 && deleteInfo.local.length === localFiles.size) ||
		(deleteInfo.remote.length > 0 && deleteInfo.remote.length === remote.size);
	const deletes = deleteInfo.local.length + deleteInfo.remote.length;
	if (needsDeleteConfirmation({ deletes, synced: deleteInfo.synced, emptiesASide }, ctx.deleteLimits ?? DEFAULT_DELETE_LIMITS)) {
		const ok = ctx.confirmDeletes ? await ctx.confirmDeletes(deleteInfo) : false;
		if (!ok) {
			throw new SyncAbortedError(
				`This sync would delete ${deleteInfo.local.length} file(s) on this device and ${deleteInfo.remote.length} on the server ` +
					`(${deleteInfo.synced} synced before). It was not confirmed, so nothing was changed.`,
			);
		}
	}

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
				return uploadAndRecord(ctx, path, remote.get(path) ?? null);
			case 'download': {
				const data = await client.get(path);
				await assertLocalUnchanged(path);
				return writeAndRecord(ctx, path, data, r);
			}
			case 'deleteRemote':
				await assertRemoteUnchanged(client, path, r);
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

	let done = 0;
	for (const action of actions) {
		progress({ phase: 'transferring', done: done++, total: actions.length, path: action.path });
		if (lock && clock() - lastRefresh > LOCK_REFRESH_MS) {
			await lock.refresh();
			lastRefresh = clock();
		}
		try {
			await execute(action);
		} catch (e) {
			result.errors.push({ path: action.path, message: e instanceof Error ? e.message : String(e) });
		}
	}
	progress({ phase: 'transferring', done, total: actions.length });
	return result;
}
