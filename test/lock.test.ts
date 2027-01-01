import { beforeEach, describe, expect, inject, it } from 'vitest';
import { acquireLock, LOCK_PATH } from '../src/sync/lock';
import { SyncAbortedError } from '../src/sync/ops';
import { WebDavClient } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';

const make = (baseUrl: string) =>
	new WebDavClient({ baseUrl, username: 'test', password: 'test', transport: fetchTransport });
let client: WebDavClient;
let n = 0;
const A = { deviceId: 'id-a', deviceName: 'Windows' };
const B = { deviceId: 'id-b', deviceName: 'iPad' };
const MIN = 60_000;

beforeEach(async () => {
	const dir = `lock-t${++n}`;
	await make(inject('webdavRoot')).ensureDir(dir);
	client = make(`${inject('webdavRoot')}/${dir}`);
});

describe('sync lock', () => {
	it('is written while held and removed on release', async () => {
		const lock = await acquireLock(client, A, () => 1000);
		expect(await client.stat(LOCK_PATH)).not.toBeNull();
		await lock.release();
		expect(await client.stat(LOCK_PATH)).toBeNull();
	});

	it("refuses while another device's lock is fresh, naming that device", async () => {
		await acquireLock(client, A, () => 0);
		await expect(acquireLock(client, B, () => 9 * MIN)).rejects.toThrow(SyncAbortedError);
		await expect(acquireLock(client, B, () => 9 * MIN)).rejects.toThrow(/Windows/);
	});

	it('takes over a lock older than the timeout', async () => {
		await acquireLock(client, A, () => 0);
		const lock = await acquireLock(client, B, () => 11 * MIN);
		await lock.release();
		expect(await client.stat(LOCK_PATH)).toBeNull();
	});

	it("takes over this device's own leftover lock (after a crash)", async () => {
		await acquireLock(client, A, () => 0);
		await expect(acquireLock(client, A, () => MIN)).resolves.toBeDefined();
	});

	it("does not remove another device's lock on release", async () => {
		const old = await acquireLock(client, A, () => 0);
		await acquireLock(client, B, () => 11 * MIN);
		await old.release();
		await expect(acquireLock(client, A, () => 11 * MIN + 1000)).rejects.toThrow(/iPad/);
	});

	it('refresh keeps a long sync from looking abandoned', async () => {
		let now = 0;
		const lock = await acquireLock(client, A, () => now);
		now = 9 * MIN;
		await lock.refresh();
		now = 15 * MIN;
		await expect(acquireLock(client, B, () => now)).rejects.toThrow(/Windows/);
	});

	it('refresh refuses once another device has taken over, and leaves its lock alone', async () => {
		const old = await acquireLock(client, A, () => 0);
		await acquireLock(client, B, () => 11 * MIN);
		await expect(old.refresh()).rejects.toThrow(/iPad took over/);
		await expect(acquireLock(client, A, () => 12 * MIN)).rejects.toThrow(/iPad/);
	});

	it('refresh refuses when the other device has already finished', async () => {
		const old = await acquireLock(client, A, () => 0);
		await (await acquireLock(client, B, () => 11 * MIN)).release();
		await expect(old.refresh()).rejects.toThrow(SyncAbortedError);
		expect(await client.stat(LOCK_PATH)).toBeNull();
	});
});
