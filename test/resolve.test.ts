import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, inject, it } from 'vitest';
import { runSync, type SyncResult } from '../src/sync/engine';
import { loadConflict, resolveConflict, ConflictChangedError } from '../src/sync/resolve';
import { openStateStore, type StateStore } from '../src/sync/state';
import { WebDavClient } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';
import { MemoryFs } from '../src/sync/memory-fs';

const enc = new TextEncoder();
const dec = new TextDecoder();
let n = 0;
let baseUrl: string;
const client = () => new WebDavClient({ baseUrl, username: 'test', password: 'test', transport: fetchTransport });
const now = () => new Date(2026, 11, 13, 12, 0, 0);

class Device {
	fs = new MemoryFs();
	state!: StateStore;
	constructor(readonly name: string) {}
	async init() {
		this.state = await openStateStore(`resolve-${n}-${this.name}`);
		return this;
	}
	get ctx() {
		return { local: this.fs, client: client(), state: this.state, deviceName: this.name, now };
	}
	sync(): Promise<SyncResult> {
		return runSync(this.ctx);
	}
}

let A: Device;
let B: Device;

beforeEach(async () => {
	n++;
	baseUrl = `${inject('webdavRoot')}/resolve-t${n}`;
	await new WebDavClient({ baseUrl: inject('webdavRoot'), username: 'test', password: 'test', transport: fetchTransport }).ensureDir(`resolve-t${n}`);
	A = await new Device('A').init();
	B = await new Device('B').init();
	// Both devices edit the same synced file; A syncs first, so B meets the conflict.
	A.fs.set('keep.md', 'keeps the vault non-empty');
	A.fs.set('a.md', 'base');
	await A.sync();
	await B.sync();
	A.fs.set('a.md', 'edit A');
	B.fs.set('a.md', 'edit B!');
	await A.sync();
});

const remoteText = async (p: string) => dec.decode(await client().get(p));

describe('a conflict found by sync', () => {
	it('is reported and leaves both sides untouched', async () => {
		const result = await B.sync();
		expect(result.conflicts).toEqual(['a.md']);
		expect(B.fs.text('a.md')).toBe('edit B!');
		expect(await remoteText('a.md')).toBe('edit A');
		expect(Object.keys(B.fs.snapshot())).toEqual(['a.md', 'keep.md']);
	});

	it('is reported again by the next sync until resolved', async () => {
		await B.sync();
		expect((await B.sync()).conflicts).toEqual(['a.md']);
	});

	it('loads both versions for display', async () => {
		await B.sync();
		const v = await loadConflict(B.ctx, 'a.md');
		expect(dec.decode(v.local)).toBe('edit B!');
		expect(dec.decode(v.remote)).toBe('edit A');
	});
});

describe('resolveConflict', () => {
	beforeEach(async () => {
		await B.sync();
	});

	it('keep local: the server gets this version, its old one goes to .sync/trash', async () => {
		await resolveConflict(B.ctx, await loadConflict(B.ctx, 'a.md'), { kind: 'keepLocal' });
		expect(await remoteText('a.md')).toBe('edit B!');
		expect(await client().list('.sync/trash')).toHaveLength(1);
		expect((await B.sync()).actions).toEqual([]);
		await A.sync();
		expect(A.fs.text('a.md')).toBe('edit B!');
	});

	it('keep remote: this device gets the server version, its own goes to the trash', async () => {
		await resolveConflict(B.ctx, await loadConflict(B.ctx, 'a.md'), { kind: 'keepRemote' });
		expect(B.fs.text('a.md')).toBe('edit A');
		expect(B.fs.trashed).toEqual(['a.md']);
		expect((await B.sync()).actions).toEqual([]);
	});

	it('keep both: one file with both versions, no extra files, on both sides', async () => {
		await resolveConflict(B.ctx, await loadConflict(B.ctx, 'a.md'), { kind: 'keepBoth' });
		await A.sync();
		const combined = B.fs.text('a.md')!;
		expect(combined.startsWith('edit B!')).toBe(true);
		expect(combined.endsWith('edit A')).toBe(true);
		expect(Object.keys(B.fs.snapshot())).toEqual(['a.md', 'keep.md']);
		expect(A.fs.snapshot()).toEqual(B.fs.snapshot());
		expect(await remoteText('a.md')).toBe(combined);
		expect((await B.sync()).actions).toEqual([]);
	});

	it('keep both is refused for binary files, changing nothing', async () => {
		const bin = (b: number[]) => new Uint8Array(b).buffer as ArrayBuffer;
		await A.fs.write('img.bin', bin([0xff, 0xfe, 1]));
		await A.sync();
		await B.sync();
		await A.fs.write('img.bin', bin([0xff, 0xfe, 2]));
		await B.fs.write('img.bin', bin([0xff, 0xfe, 3, 3]));
		await A.sync();
		expect((await B.sync()).conflicts).toContain('img.bin');
		const v = await loadConflict(B.ctx, 'img.bin');
		await expect(resolveConflict(B.ctx, v, { kind: 'keepBoth' })).rejects.toThrow(/text/);
		expect(new Uint8Array(await B.fs.read('img.bin'))).toEqual(new Uint8Array([0xff, 0xfe, 3, 3]));
	});

	it('merged: both sides get the merged text, the old versions are kept in the trash', async () => {
		const merged = enc.encode('edit A + edit B').buffer as ArrayBuffer;
		await resolveConflict(B.ctx, await loadConflict(B.ctx, 'a.md'), { kind: 'merged', content: merged });
		expect(B.fs.text('a.md')).toBe('edit A + edit B');
		expect(B.fs.trashed).toEqual(['a.md']);
		expect(await client().list('.sync/trash')).toHaveLength(1);
		await A.sync();
		expect(A.fs.text('a.md')).toBe('edit A + edit B');
	});

	it('refuses when the server version changed after it was shown', async () => {
		const v = await loadConflict(B.ctx, 'a.md');
		A.fs.set('a.md', 'edit A again');
		await A.sync();
		await expect(resolveConflict(B.ctx, v, { kind: 'keepLocal' })).rejects.toBeInstanceOf(ConflictChangedError);
		expect(await remoteText('a.md')).toBe('edit A again');
	});

	it('refuses when this device\'s version changed after it was shown', async () => {
		const v = await loadConflict(B.ctx, 'a.md');
		B.fs.set('a.md', 'typed meanwhile');
		await expect(resolveConflict(B.ctx, v, { kind: 'keepRemote' })).rejects.toBeInstanceOf(ConflictChangedError);
		expect(B.fs.text('a.md')).toBe('typed meanwhile');
	});
});

describe('first sync of a file present on both sides', () => {
	it('is not a conflict when the contents match', async () => {
		A.fs.set('same.md', 'same');
		B.fs.set('same.md', 'same');
		await A.sync();
		expect((await B.sync()).conflicts).not.toContain('same.md');
	});

	it('is a conflict when the contents differ, and can be resolved', async () => {
		A.fs.set('new.md', 'from A');
		B.fs.set('new.md', 'from B');
		await A.sync();
		expect((await B.sync()).conflicts).toContain('new.md');
		await resolveConflict(B.ctx, await loadConflict(B.ctx, 'new.md'), { kind: 'keepRemote' });
		expect(B.fs.text('new.md')).toBe('from A');
	});
});
