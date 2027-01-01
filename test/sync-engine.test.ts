import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, inject, it } from 'vitest';
import { runSync, SyncAbortedError, type SyncOptions, type SyncProgress } from '../src/sync/engine';
import { acquireLock, LOCK_PATH } from '../src/sync/lock';
import { makeExcluder } from '../src/sync/exclude';
import { openStateStore, type StateStore } from '../src/sync/state';
import { WebDavClient } from '../src/webdav/client';
import type { Transport } from '../src/webdav/transport';
import { fetchTransport } from './helpers/fetch-transport';
import { MemoryFs } from '../src/sync/memory-fs';

const dec = new TextDecoder();
let n = 0;
let baseUrl: string;

function client(transport: Transport = fetchTransport) {
	return new WebDavClient({ baseUrl, username: 'test', password: 'test', transport });
}

/** One device: its own vault and its own state DB, sharing the remote folder. */
class Device {
	fs = new MemoryFs();
	state!: StateStore;
	constructor(readonly name: string) {}
	async init() {
		this.state = await openStateStore(`engine-${n}-${this.name}`);
		return this;
	}
	sync(transport?: Transport, options: Partial<SyncOptions> = {}) {
		return runSync({
			local: this.fs,
			client: client(transport),
			state: this.state,
			deviceName: this.name,
			deviceId: `id-${this.name}`,
			now: () => new Date(2026, 11, 13, 12, 0, 0),
			...options,
		});
	}
}

let A: Device;
let B: Device;

beforeEach(async () => {
	n++;
	baseUrl = `${inject('webdavRoot')}/engine-t${n}`;
	await new WebDavClient({ baseUrl: inject('webdavRoot'), username: 'test', password: 'test', transport: fetchTransport }).ensureDir(`engine-t${n}`);
	A = await new Device('A').init();
	B = await new Device('B').init();
});

async function remoteText(path: string) {
	return dec.decode(await client().get(path));
}

describe('runSync between two devices', () => {
	it('copies a new file to the other device', async () => {
		A.fs.set('筆記/中文 note.md', '# hello');
		await A.sync();
		await B.sync();
		expect(B.fs.snapshot()).toEqual({ '筆記/中文 note.md': '# hello' });
	});

	it('does nothing on a second sync without changes', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		const second = await A.sync();
		expect(second.actions).toEqual([]);
	});

	it('carries an edit back the other way', async () => {
		A.fs.set('a.md', 'v1');
		await A.sync();
		await B.sync();
		B.fs.set('a.md', 'v2 from B');
		await B.sync();
		await A.sync();
		expect(A.fs.text('a.md')).toBe('v2 from B');
	});

	it('carries a deletion, keeping the remote copy in .sync/trash and the local one in the trash', async () => {
		A.fs.set('keep.md', 'stays, so the vault is not empty');
		A.fs.set('a.md', 'x');
		await A.sync();
		await B.sync();
		A.fs.remove('a.md');
		await A.sync();
		await B.sync();
		expect(B.fs.files.has('a.md')).toBe(false);
		expect(B.fs.trashed).toEqual(['a.md']);
		expect(await client().stat('a.md')).toBeNull();
		const trash = await client().list('.sync/trash');
		expect(trash).toHaveLength(1);
	});

	it('reports a conflict when both devices edit the same file, changing nothing', async () => {
		A.fs.set('a.md', 'base');
		await A.sync();
		await B.sync();
		A.fs.set('a.md', 'edit A');
		B.fs.set('a.md', 'edit B!');
		await A.sync();
		const result = await B.sync();
		expect(result.conflicts).toEqual(['a.md']);
		expect(B.fs.snapshot()).toEqual({ 'a.md': 'edit B!' });
		expect(await remoteText('a.md')).toBe('edit A');
	});

	it('lets an edit win over a deletion on the other device', async () => {
		A.fs.set('keep.md', 'stays, so the vault is not empty');
		A.fs.set('a.md', 'base');
		await A.sync();
		await B.sync();
		A.fs.remove('a.md');
		B.fs.set('a.md', 'edited on B');
		await B.sync();
		await A.sync();
		expect(A.fs.text('a.md')).toBe('edited on B');
		expect(await remoteText('a.md')).toBe('edited on B');
	});

	it('first sync of two vaults merges them, deletes nothing and reports differing files', async () => {
		A.fs.set('only-a.md', 'a');
		A.fs.set('same.md', 'same');
		A.fs.set('differs.md', 'A version');
		B.fs.set('only-b.md', 'b');
		B.fs.set('same.md', 'same');
		B.fs.set('differs.md', 'B version');
		await A.sync();
		const result = await B.sync();
		await A.sync();
		expect(result.conflicts).toEqual(['differs.md']);
		expect(A.fs.snapshot()).toEqual({ 'differs.md': 'A version', 'only-a.md': 'a', 'only-b.md': 'b', 'same.md': 'same' });
		expect(B.fs.snapshot()).toEqual({ 'differs.md': 'B version', 'only-a.md': 'a', 'only-b.md': 'b', 'same.md': 'same' });
		expect(A.fs.trashed).toEqual([]);
		expect(B.fs.trashed).toEqual([]);
	});

	it('copies binary files unchanged', async () => {
		const bytes = new Uint8Array([0, 255, 1, 128]);
		await A.fs.write('img/a.png', bytes.buffer);
		await A.sync();
		await B.sync();
		expect(new Uint8Array(await B.fs.read('img/a.png'))).toEqual(bytes);
	});

	it('does not touch remote dot files such as .vault.json', async () => {
		await client().put('.vault.json', '{}');
		A.fs.set('a.md', 'x');
		await A.sync();
		expect(A.fs.snapshot()).toEqual({ 'a.md': 'x' });
		expect(await remoteText('.vault.json')).toBe('{}');
	});
});

describe('runSync safety', () => {
	it('recovers from a sync that fails half way, without losing anything', async () => {
		for (let i = 0; i < 6; i++) A.fs.set(`n${i}.md`, `note ${i}`);
		let calls = 0;
		const flaky: Transport = async (req) => {
			if (++calls > 12) throw new Error('network gone');
			return fetchTransport(req);
		};
		const first = await A.sync(flaky);
		expect(first.errors.length).toBeGreaterThan(0);

		await A.sync();
		await B.sync();
		expect(B.fs.snapshot()).toEqual(A.fs.snapshot());
		expect(Object.keys(A.fs.snapshot())).toHaveLength(6);
	});

	it('asks before emptying this vault because the remote folder was emptied; declining changes nothing', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		await client().delete('a.md');
		let asked: unknown;
		const confirmDeletes = async (info: unknown) => {
			asked = info;
			return false;
		};
		await expect(A.sync(undefined, { confirmDeletes })).rejects.toBeInstanceOf(SyncAbortedError);
		expect(asked).toEqual({ local: ['a.md'], remote: [], synced: 1 });
		expect(A.fs.text('a.md')).toBe('x');
	});

	it('without a way to ask, refuses to empty the server, changing nothing', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		A.fs.remove('a.md');
		await expect(A.sync()).rejects.toBeInstanceOf(SyncAbortedError);
		expect(await remoteText('a.md')).toBe('x');
	});

	it('goes ahead with the deletions when confirmed', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		A.fs.remove('a.md');
		await A.sync(undefined, { confirmDeletes: async () => true });
		expect(await client().stat('a.md')).toBeNull();
	});

	it('asks when many files would be deleted at once', async () => {
		for (let i = 0; i < 10; i++) A.fs.set(`n${i}.md`, `${i}`);
		await A.sync();
		for (let i = 0; i < 7; i++) A.fs.remove(`n${i}.md`);
		let asked = false;
		await expect(A.sync(undefined, { confirmDeletes: async () => ((asked = true), false) })).rejects.toBeInstanceOf(SyncAbortedError);
		expect(asked).toBe(true);
		expect((await client().list('')).filter((e) => !e.isDir)).toHaveLength(10);
	});

	it('refuses to start while another device holds the lock, then works once it is released', async () => {
		A.fs.set('a.md', 'x');
		const other = await acquireLock(client(), { deviceId: 'id-other', deviceName: 'Other iPad' }, () => Date.now());
		await expect(A.sync()).rejects.toThrow(/Other iPad/);
		await other.release();
		await A.sync();
		expect(await remoteText('a.md')).toBe('x');
	});

	it('releases the lock after a sync, also after a stopped one', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		expect(await client().stat(LOCK_PATH)).toBeNull();
		A.fs.remove('a.md');
		await expect(A.sync()).rejects.toBeInstanceOf(SyncAbortedError);
		expect(await client().stat(LOCK_PATH)).toBeNull();
	});

	it('leaves paths matching the exclusion patterns alone on both sides', async () => {
		A.fs.set('a.md', 'x');
		A.fs.set('Private/secret.md', 's');
		await client().ensureDir('Private');
		await client().put('Private/server-only.md', 'r');
		const exclude = makeExcluder('Private/');
		const result = await A.sync(undefined, { exclude });
		expect(result.actions).toEqual([{ type: 'upload', path: 'a.md' }]);
		expect(await client().stat('Private/secret.md')).toBeNull();
		expect(A.fs.text('Private/server-only.md')).toBeUndefined();
		// Removing the pattern later syncs them like new files, deleting nothing.
		const later = await A.sync();
		expect(later.actions.map((a) => a.type).sort()).toEqual(['download', 'upload']);
	});

	it('reports progress: listing, checking, then each action with done/total', async () => {
		A.fs.set('a.md', 'a');
		A.fs.set('sub/b.md', 'b');
		await A.sync();
		A.fs.set('a.md', 'a2');
		A.fs.set('c.md', 'c');
		const seen: SyncProgress[] = [];
		await A.sync(undefined, { onProgress: (p) => seen.push({ ...p }) });
		const phases = [...new Set(seen.map((p) => p.phase))];
		expect(phases).toEqual(['listing', 'checking', 'transferring']);
		const listing = seen.filter((p) => p.phase === 'listing');
		expect(listing.at(-1)!.done).toBeGreaterThanOrEqual(2); // root and sub/
		const transfers = seen.filter((p) => p.phase === 'transferring');
		expect(transfers.map((p) => [p.done, p.total, p.path])).toEqual([
			[0, 2, 'a.md'],
			[1, 2, 'c.md'],
			[2, 2, undefined],
		]);
	});

	it('dry run plans everything and changes nothing anywhere', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		A.fs.set('a.md', 'changed');
		A.fs.set('new.md', 'n');
		const result = await A.sync(undefined, { dryRun: true });
		expect(result.actions).toEqual([
			{ type: 'upload', path: 'a.md' },
			{ type: 'upload', path: 'new.md' },
		]);
		expect(await remoteText('a.md')).toBe('x');
		expect(await client().stat('new.md')).toBeNull();
		expect(await client().stat(LOCK_PATH)).toBeNull();
		// Nothing was recorded either: the real sync still has the same work to do.
		expect((await A.sync()).actions).toHaveLength(2);
	});

	it('does not overwrite a local file edited while the sync was running', async () => {
		A.fs.set('a.md', 'v1');
		await A.sync();
		await B.sync();
		B.fs.set('a.md', 'v2 from B');
		await B.sync();
		A.fs.afterList = () => {
			A.fs.set('a.md', 'typed during sync');
			A.fs.afterList = undefined;
		};
		await A.sync();
		expect(A.fs.text('a.md')).toBe('typed during sync');
		// The next sync sees both sides changed and asks the user.
		expect((await A.sync()).conflicts).toEqual(['a.md']);
		expect(A.fs.text('a.md')).toBe('typed during sync');
	});
});

describe('a device suspended in the middle of a sync', () => {
	const T0 = new Date(2026, 11, 13, 12, 0, 0).getTime();

	/** A syncs; when its first request matching `when` is about to go out, `meanwhile` runs first. */
	function interrupted(when: (req: Parameters<Transport>[0]) => boolean, meanwhile: () => Promise<unknown>): Transport {
		let fired = false;
		return async (req) => {
			if (!fired && when(req)) {
				fired = true;
				await meanwhile();
			}
			return fetchTransport(req);
		};
	}

	beforeEach(async () => {
		A.fs.set('a.md', 'a1');
		A.fs.set('b.md', 'b1');
		await A.sync();
		await B.sync();
	});

	it("does not overwrite what another device synced after taking over the lock", async () => {
		A.fs.set('a.md', 'a2 from A');
		A.fs.set('b.md', 'b2 from A');
		B.fs.set('b.md', 'b2 from B!');
		let t = T0;
		const now = () => new Date(t);
		const transport = interrupted((r) => r.method === 'MOVE', async () => {
			t += 11 * 60_000;
			await B.sync(undefined, { now });
		});
		await expect(A.sync(transport, { now })).rejects.toThrow(SyncAbortedError);
		expect(await remoteText('b.md')).toBe('b2 from B!');
		expect((await A.sync(undefined, { now })).conflicts).toEqual(['b.md']);
		expect(A.fs.snapshot()['b.md']).toBe('b2 from A');
	});

	it('notices a takeover that happened while the delete question was open', async () => {
		A.fs.remove('a.md');
		A.fs.remove('b.md');
		B.fs.set('b.md', 'b2 from B!');
		let t = T0;
		const now = () => new Date(t);
		const confirmDeletes = async () => {
			t += 11 * 60_000;
			await B.sync(undefined, { now });
			return true;
		};
		await expect(A.sync(undefined, { now, confirmDeletes })).rejects.toThrow(/took over/);
		expect(await remoteText('b.md')).toBe('b2 from B!');
	});

	it('skips an upload whose remote file changed while it was being sent', async () => {
		A.fs.set('a.md', 'a2 from A');
		const transport = interrupted((r) => r.method === 'PUT' && r.url.includes('/.sync/tmp/'), () =>
			client().put('a.md', 'edited on the server'),
		);
		const result = await A.sync(transport);
		expect(result.errors).toEqual([{ path: 'a.md', message: expect.stringContaining('changed on the server') as string }]);
		expect(await remoteText('a.md')).toBe('edited on the server');
		expect(await client().list('.sync/tmp')).toEqual([]);
		expect((await A.sync()).conflicts).toEqual(['a.md']);
	});

	it('skips a remote deletion if the file changed on the server meanwhile', async () => {
		A.fs.remove('b.md');
		A.fs.set('a.md', 'a2 from A');
		const transport = interrupted((r) => r.method === 'MOVE', () => client().put('b.md', 'edited on the server'));
		const result = await A.sync(transport);
		expect(result.errors.map((e) => e.path)).toEqual(['b.md']);
		expect(await remoteText('b.md')).toBe('edited on the server');
	});
});

describe('a broken folder listing', () => {
	it.each<[string, (full: string) => { status: number; body: string }]>([
		['an HTML page sent with 200', () => ({ status: 200, body: '<html><body>Gateway</body></html>' })],
		['an HTML page sent with 207', () => ({ status: 207, body: '<html><body>Gateway</body></html>' })],
		['an empty body', () => ({ status: 207, body: '' })],
		['a truncated body', (full) => ({ status: 207, body: full.slice(0, full.indexOf('</D:response>') + 13) })],
		['a listing without the folder itself', () => ({ status: 207, body: '<D:multistatus xmlns:D="DAV:"/>' })],
	])('stops the sync and deletes nothing: %s', async (_name, broken) => {
		for (let i = 0; i < 30; i++) A.fs.set(`keep${i}.md`, 'k');
		A.fs.set('notes/n.md', 'n');
		await A.sync();
		await B.sync();
		const before = B.fs.snapshot();
		const transport: Transport = async (req) => {
			const res = await fetchTransport(req);
			if (req.method !== 'PROPFIND' || !req.url.endsWith('/notes/')) return res;
			const { status, body } = broken(dec.decode(res.body));
			return { status, headers: {}, body: new TextEncoder().encode(body).buffer };
		};
		await expect(B.sync(transport)).rejects.toThrow(/PROPFIND notes failed/);
		expect(B.fs.snapshot()).toEqual(before);
		expect((await B.sync()).actions).toEqual([]);
	});
});
