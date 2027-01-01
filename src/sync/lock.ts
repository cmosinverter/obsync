import { WebDavError, type WebDavClient } from '../webdav/client';
import { SyncAbortedError } from './ops';

export const LOCK_PATH = '.sync/lock';
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

interface LockInfo {
	deviceId: string;
	deviceName: string;
	/** Milliseconds since epoch, by the clock of the device holding the lock. */
	time: number;
}

export interface Me {
	/** Random per installation; tells two devices with the same name apart. */
	deviceId: string;
	deviceName: string;
}

export interface Lock {
	/**
	 * Rewrites the lock's time, so a long sync isn't mistaken for an abandoned one.
	 * Throws SyncAbortedError if the lock is no longer ours: another device took over while
	 * this one was suspended, so everything planned so far may be out of date.
	 */
	refresh(): Promise<void>;
	/** Removes the lock if it is still ours. */
	release(): Promise<void>;
}

async function readLock(client: WebDavClient): Promise<LockInfo | null> {
	let raw: ArrayBuffer;
	try {
		raw = await client.get(LOCK_PATH);
	} catch (e) {
		if (e instanceof WebDavError && e.status === 404) return null;
		throw e;
	}
	try {
		const info = JSON.parse(new TextDecoder().decode(raw)) as Partial<LockInfo>;
		if (typeof info.deviceId === 'string' && typeof info.time === 'number') {
			return { deviceId: info.deviceId, deviceName: info.deviceName ?? 'another device', time: info.time };
		}
	} catch {
		// A half-written lock: treat as abandoned.
	}
	return null;
}

/**
 * Takes the remote sync lock, so two devices never sync the same vault at once.
 * A lock from another device younger than the timeout makes this throw SyncAbortedError;
 * an older one is taken over. Device clocks are assumed to be roughly right.
 */
export async function acquireLock(
	client: WebDavClient,
	me: Me,
	now: () => number,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Lock> {
	const existing = await readLock(client);
	if (existing && existing.deviceId !== me.deviceId && now() - existing.time < timeoutMs) {
		const since = new Date(existing.time).toLocaleTimeString();
		throw new SyncAbortedError(
			`${existing.deviceName} is syncing this vault (since ${since}). Nothing was changed; try again in a few minutes.`,
		);
	}

	const write = async () => {
		const info: LockInfo = { deviceId: me.deviceId, deviceName: me.deviceName, time: now() };
		await client.put(LOCK_PATH, JSON.stringify(info));
	};
	await client.ensureDir('.sync');
	await write();
	// Two devices may have written at the same moment: the last write wins, the other backs off.
	const check = await readLock(client);
	if (!check || check.deviceId !== me.deviceId) {
		throw new SyncAbortedError(`${check?.deviceName ?? 'Another device'} started syncing at the same moment. Nothing was changed; try again.`);
	}

	return {
		async refresh() {
			const current = await readLock(client);
			if (current?.deviceId !== me.deviceId) {
				throw new SyncAbortedError(
					`This sync was paused for too long and ${current?.deviceName ?? 'another device'} took over. ` +
						'The remaining files were left alone; sync again.',
				);
			}
			await write();
		},
		async release() {
			const current = await readLock(client);
			if (current?.deviceId === me.deviceId) await client.delete(LOCK_PATH);
		},
	};
}
