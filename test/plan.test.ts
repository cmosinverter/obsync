import { describe, expect, it } from 'vitest';
import { needsHash, plan } from '../src/sync/plan';
import type { LocalFile, SyncRecord } from '../src/sync/types';
import type { RemoteEntry } from '../src/webdav/propfind';

// P: what both sides looked like after the last successful sync of "n.md".
const P: SyncRecord = {
	path: 'n.md',
	localSize: 10,
	localMtime: 1000,
	hash: 'h-old',
	remoteEtag: '"e1"',
	remoteSize: 10,
	remoteMtime: 5000,
};
const L_SAME: LocalFile = { path: 'n.md', size: 10, mtime: 1000 };
const L_CHANGED: LocalFile = { path: 'n.md', size: 12, mtime: 2000 };
const R_SAME: RemoteEntry = { path: 'n.md', isDir: false, size: 10, etag: '"e1"', lastModified: 5000 };
const R_CHANGED: RemoteEntry = { path: 'n.md', isDir: false, size: 10, etag: '"e2"', lastModified: 6000 };

const map = <T extends { path: string }>(...items: (T | undefined)[]) =>
	new Map(items.filter((i): i is T => !!i).map((i) => [i.path, i]));

function run(l?: LocalFile, p?: SyncRecord, r?: RemoteEntry) {
	return plan(map(l), map(p), map(r));
}

describe('plan: the comparison table', () => {
	it('L changed, P, R unchanged -> upload', () => {
		expect(run(L_CHANGED, P, R_SAME)).toEqual([{ type: 'upload', path: 'n.md' }]);
	});

	it('L unchanged, P, R changed -> download', () => {
		expect(run(L_SAME, P, R_CHANGED)).toEqual([{ type: 'download', path: 'n.md' }]);
	});

	it('L changed, P, R changed -> conflict', () => {
		expect(run(L_CHANGED, P, R_CHANGED)).toEqual([{ type: 'conflict', path: 'n.md' }]);
	});

	it('L missing, P, R unchanged -> delete remote', () => {
		expect(run(undefined, P, R_SAME)).toEqual([{ type: 'deleteRemote', path: 'n.md' }]);
	});

	it('L unchanged, P, R missing -> delete local', () => {
		expect(run(L_SAME, P, undefined)).toEqual([{ type: 'deleteLocal', path: 'n.md' }]);
	});

	it('L missing, P, R changed -> download (the deletion loses to the edit)', () => {
		expect(run(undefined, P, R_CHANGED)).toEqual([{ type: 'download', path: 'n.md' }]);
	});

	it('L changed, P, R missing -> upload (the deletion loses to the edit)', () => {
		expect(run(L_CHANGED, P, undefined)).toEqual([{ type: 'upload', path: 'n.md' }]);
	});

	it('L only -> upload', () => {
		expect(run(L_SAME, undefined, undefined)).toEqual([{ type: 'upload', path: 'n.md' }]);
	});

	it('R only -> download', () => {
		expect(run(undefined, undefined, R_SAME)).toEqual([{ type: 'download', path: 'n.md' }]);
	});

	it('L and R without P -> compare contents', () => {
		expect(run(L_SAME, undefined, R_SAME)).toEqual([{ type: 'compare', path: 'n.md' }]);
	});

	it('P only (deleted on both sides) -> forget the record', () => {
		expect(run(undefined, P, undefined)).toEqual([{ type: 'forget', path: 'n.md' }]);
	});

	it('nothing changed -> no action', () => {
		expect(run(L_SAME, P, R_SAME)).toEqual([]);
	});
});

describe('plan: detecting local changes', () => {
	const touched = { path: 'n.md', size: 10, mtime: 3000 };

	it('same size, new mtime, same hash -> unchanged; refresh the record', () => {
		expect(run({ ...touched, hash: 'h-old' }, P, R_SAME)).toEqual([{ type: 'updateRecord', path: 'n.md' }]);
	});

	it('same size, new mtime, same hash, remote changed -> download', () => {
		expect(run({ ...touched, hash: 'h-old' }, P, R_CHANGED)).toEqual([{ type: 'download', path: 'n.md' }]);
	});

	it('same size, new mtime, different hash -> changed', () => {
		expect(run({ ...touched, hash: 'h-new' }, P, R_SAME)).toEqual([{ type: 'upload', path: 'n.md' }]);
	});

	it('same size, new mtime, no hash -> treated as changed (never as unchanged)', () => {
		expect(run(touched, P, R_CHANGED)).toEqual([{ type: 'conflict', path: 'n.md' }]);
	});

	it('needsHash: only when size matches and mtime differs', () => {
		expect(needsHash(touched, P)).toBe(true);
		expect(needsHash(L_SAME, P)).toBe(false);
		expect(needsHash(L_CHANGED, P)).toBe(false);
	});
});

describe('plan: detecting remote changes', () => {
	it('uses the ETag when both sides have one', () => {
		const sameEtagNewTime = { ...R_SAME, lastModified: 9999 };
		expect(run(L_SAME, P, sameEtagNewTime)).toEqual([]);
	});

	it('treats a weak ETag and the strong one with the same value as the same version', () => {
		// Apache (Synology) answers W/"..." for a file written within the last second, "..." later.
		const weakP = { ...P, remoteEtag: 'W/"e1"' };
		expect(run(L_SAME, weakP, R_SAME)).toEqual([]);
		expect(run(L_SAME, P, { ...R_SAME, etag: 'W/"e1"' })).toEqual([]);
		expect(run(L_SAME, weakP, R_CHANGED)).toEqual([{ type: 'download', path: 'n.md' }]);
	});

	it('falls back to size and last-modified without an ETag', () => {
		const p = { ...P, remoteEtag: undefined };
		const noEtag = { ...R_SAME, etag: undefined };
		expect(run(L_SAME, p, noEtag)).toEqual([]);
		expect(run(L_SAME, p, { ...noEtag, lastModified: 9999 })).toEqual([{ type: 'download', path: 'n.md' }]);
	});
});

describe('plan: safety', () => {
	it('first sync (no records at all) never deletes anything', () => {
		const local = map<LocalFile>({ path: 'a.md', size: 1, mtime: 1 }, { path: 'both.md', size: 1, mtime: 1 });
		const remote = map<RemoteEntry>(
			{ path: 'b.md', isDir: false, size: 1, etag: '"x"' },
			{ path: 'both.md', isDir: false, size: 2, etag: '"y"' },
		);
		const actions = plan(local, new Map(), remote);
		expect(actions).toEqual([
			{ type: 'upload', path: 'a.md' },
			{ type: 'download', path: 'b.md' },
			{ type: 'compare', path: 'both.md' },
		]);
	});

	it('ignores excluded paths on every side', () => {
		const local = map<LocalFile>({ path: '.obsidian/app.json', size: 1, mtime: 1 }, { path: '_sync-log/x.md', size: 1, mtime: 1 });
		const remote = map<RemoteEntry>({ path: '.sync/lock', isDir: false, size: 1 }, { path: '.vault.json', isDir: false, size: 1 });
		const prev = map<SyncRecord>({ ...P, path: '.trash/old.md' });
		expect(plan(local, prev, remote)).toEqual([]);
	});

	it('returns actions sorted by path', () => {
		const local = map<LocalFile>({ path: 'b.md', size: 1, mtime: 1 }, { path: 'a.md', size: 1, mtime: 1 });
		expect(plan(local, new Map(), new Map()).map((a) => a.path)).toEqual(['a.md', 'b.md']);
	});
});
