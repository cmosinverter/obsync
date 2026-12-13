import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openStateStore } from '../src/sync/state';
import type { SyncRecord } from '../src/sync/types';

const rec = (path: string): SyncRecord => ({ path, localSize: 1, localMtime: 2, hash: 'h', remoteEtag: '"e"' });

describe('IndexedDB state store', () => {
	it('stores, reloads and deletes records', async () => {
		const store = await openStateStore('state-test-1');
		await store.put(rec('a.md'));
		await store.put(rec('中文/b.md'));
		await store.delete('a.md');
		store.close();

		const reopened = await openStateStore('state-test-1');
		expect([...(await reopened.loadAll()).keys()]).toEqual(['中文/b.md']);
		reopened.close();
	});

	it('keeps databases with different names apart', async () => {
		const one = await openStateStore('state-test-2a');
		const two = await openStateStore('state-test-2b');
		await one.put(rec('a.md'));
		expect((await two.loadAll()).size).toBe(0);
		one.close();
		two.close();
	});
});
