import { sameEtag, type RemoteEntry } from '../webdav/propfind';
import { isExcluded, type Excluder } from './exclude';
import type { Action, LocalFile, SyncRecord } from './types';

/** True when only a content hash can tell whether the local file changed since P. */
export function needsHash(l: LocalFile, p: SyncRecord): boolean {
	return l.size === p.localSize && l.mtime !== p.localMtime;
}

type LocalState = 'unchanged' | 'touched' | 'changed';

function localState(l: LocalFile, p: SyncRecord): LocalState {
	if (l.size !== p.localSize) return 'changed';
	if (l.mtime === p.localMtime) return 'unchanged';
	// Without a hash we can't prove it is unchanged, so assume it changed (the safe side).
	return l.hash !== undefined && l.hash === p.hash ? 'touched' : 'changed';
}

function remoteChanged(r: RemoteEntry, p: SyncRecord): boolean {
	if (r.etag && p.remoteEtag) return !sameEtag(r.etag, p.remoteEtag);
	return r.size !== p.remoteSize || r.lastModified !== p.remoteMtime;
}

/**
 * Decides what to do with every path, from the local files (L), the records of the
 * last sync (P) and the remote files (R). Pure: no I/O. Without P nothing is ever deleted.
 */
export function plan(
	local: Map<string, LocalFile>,
	prev: Map<string, SyncRecord>,
	remote: Map<string, RemoteEntry>,
	excluded: Excluder = isExcluded,
): Action[] {
	const paths = new Set([...local.keys(), ...prev.keys(), ...remote.keys()]);
	const actions: Action[] = [];

	for (const path of [...paths].sort()) {
		if (excluded(path)) continue;
		const l = local.get(path);
		const p = prev.get(path);
		const r = remote.get(path);
		const add = (type: Action['type']) => actions.push({ type, path });

		if (!p) {
			if (l && r) add('compare');
			else if (l) add('upload');
			else if (r) add('download');
			continue;
		}

		const ls = l ? localState(l, p) : undefined;
		const lChanged = ls === 'changed';
		const rChanged = r ? remoteChanged(r, p) : false;

		if (l && r) {
			if (lChanged && rChanged) add('conflict');
			else if (lChanged) add('upload');
			else if (rChanged) add('download');
			else if (ls === 'touched') add('updateRecord');
		} else if (l) {
			add(lChanged ? 'upload' : 'deleteLocal');
		} else if (r) {
			add(rChanged ? 'download' : 'deleteRemote');
		} else {
			add('forget');
		}
	}
	return actions;
}
