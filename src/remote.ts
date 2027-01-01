import type { WebDavClient } from './webdav/client';

/** Where uploads are staged before being moved into place. Never synced. */
export const TMP_DIR = '.sync/tmp';

/** Names of the folders directly under the client's base folder (each one is a vault). */
export async function listVaultFolders(client: WebDavClient): Promise<string[]> {
	const entries = await client.list('');
	return entries
		.filter((e) => e.isDir)
		.map((e) => e.path)
		.sort();
}

function parentOf(path: string): string {
	const i = path.lastIndexOf('/');
	return i < 0 ? '' : path.slice(0, i);
}

/**
 * Uploads to a temporary name, then moves it into place, so an interrupted upload
 * never leaves a half-written file at the real path.
 */
export async function uploadFile(
	client: WebDavClient,
	path: string,
	data: string | ArrayBuffer,
	/** Called right before the file is moved into place; throwing cancels the upload. */
	beforeReplace?: () => Promise<void>,
): Promise<void> {
	const tmp = `${TMP_DIR}/${Date.now()}-${Math.random().toString(36).slice(2)}`;
	await client.ensureDir(TMP_DIR);
	await client.put(tmp, data);
	try {
		const parent = parentOf(path);
		if (parent) await client.ensureDir(parent);
		await beforeReplace?.();
		await client.move(tmp, path, { overwrite: true });
	} catch (e) {
		await client.delete(tmp).catch(() => undefined);
		throw e;
	}
}
