import type { SyncRecord } from './types';

/** P, the per-path records of the last successful sync. */
export interface StateStore {
	loadAll(): Promise<Map<string, SyncRecord>>;
	put(record: SyncRecord): Promise<void>;
	delete(path: string): Promise<void>;
	close(): void;
}

const STORE = 'files';

const failure = (e: DOMException | null) => e ?? new Error('IndexedDB request failed');

function done(req: IDBRequest | IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		if (req instanceof IDBTransaction) {
			req.oncomplete = () => resolve();
			req.onerror = () => reject(failure(req.error));
			req.onabort = () => reject(failure(req.error));
		} else {
			req.onsuccess = () => resolve();
			req.onerror = () => reject(failure(req.error));
		}
	});
}

/** Opens (creating if needed) the IndexedDB database with this name. One database per synced vault. */
export function openStateStore(name: string): Promise<StateStore> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(name, 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'path' });
		open.onerror = () => reject(failure(open.error));
		open.onsuccess = () => resolve(new IdbStateStore(open.result));
	});
}

class IdbStateStore implements StateStore {
	constructor(private readonly db: IDBDatabase) {}

	loadAll(): Promise<Map<string, SyncRecord>> {
		return new Promise((resolve, reject) => {
			const req = this.db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
			req.onsuccess = () => resolve(new Map((req.result as SyncRecord[]).map((r) => [r.path, r])));
			req.onerror = () => reject(failure(req.error));
		});
	}

	async put(record: SyncRecord): Promise<void> {
		const tx = this.db.transaction(STORE, 'readwrite');
		tx.objectStore(STORE).put(record);
		await done(tx);
	}

	async delete(path: string): Promise<void> {
		const tx = this.db.transaction(STORE, 'readwrite');
		tx.objectStore(STORE).delete(path);
		await done(tx);
	}

	close(): void {
		this.db.close();
	}
}

/** Removes a state database entirely (used by the self-test to clean up). */
export function deleteStateStore(name: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.deleteDatabase(name);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(failure(req.error));
		req.onblocked = () => resolve();
	});
}
