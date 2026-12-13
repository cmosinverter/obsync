import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, inject, it } from 'vitest';
import { runSync, SyncAbortedError } from '../src/sync/engine';
import { openStateStore, type StateStore } from '../src/sync/state';
import { WebDavClient } from '../src/webdav/client';
import type { Transport } from '../src/webdav/transport';
import { fetchTransport } from './helpers/fetch-transport';
import { MemoryFs } from './helpers/memory-fs';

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
	sync(transport?: Transport) {
		return runSync({
			local: this.fs,
			client: client(transport),
			state: this.state,
			deviceName: this.name,
			now: () => new Date(2026, 11, 13, 12, 0, 0),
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

	it('keeps both versions when both devices edit the same file', async () => {
		A.fs.set('a.md', 'base');
		await A.sync();
		await B.sync();
		A.fs.set('a.md', 'edit A');
		B.fs.set('a.md', 'edit B!');
		await A.sync();
		const result = await B.sync();
		expect(result.conflicts).toEqual(['a.conflict-B-20261213-120000.md']);
		await A.sync();
		const expected = { 'a.md': 'edit B!', 'a.conflict-B-20261213-120000.md': 'edit A' };
		expect(B.fs.snapshot()).toEqual(expected);
		expect(A.fs.snapshot()).toEqual(expected);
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

	it('first sync of two vaults merges them and deletes nothing', async () => {
		A.fs.set('only-a.md', 'a');
		A.fs.set('same.md', 'same');
		A.fs.set('differs.md', 'A version');
		B.fs.set('only-b.md', 'b');
		B.fs.set('same.md', 'same');
		B.fs.set('differs.md', 'B version');
		await A.sync();
		await B.sync();
		await A.sync();
		const expected = {
			'differs.conflict-B-20261213-120000.md': 'A version',
			'differs.md': 'B version',
			'only-a.md': 'a',
			'only-b.md': 'b',
			'same.md': 'same',
		};
		expect(A.fs.snapshot()).toEqual(expected);
		expect(B.fs.snapshot()).toEqual(expected);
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

	it('aborts when the remote folder was emptied after a sync, deleting nothing', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		await client().delete('a.md');
		await expect(A.sync()).rejects.toBeInstanceOf(SyncAbortedError);
		expect(A.fs.text('a.md')).toBe('x');
	});

	it('aborts when the local vault was emptied after a sync, deleting nothing remotely', async () => {
		A.fs.set('a.md', 'x');
		await A.sync();
		A.fs.remove('a.md');
		await expect(A.sync()).rejects.toBeInstanceOf(SyncAbortedError);
		expect(await remoteText('a.md')).toBe('x');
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
		// The next sync sees both sides changed and keeps both.
		await A.sync();
		expect(A.fs.text('a.md')).toBe('typed during sync');
		expect(Object.values(A.fs.snapshot())).toContain('v2 from B');
	});
});
