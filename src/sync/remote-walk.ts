import type { WebDavClient } from '../webdav/client';
import type { RemoteEntry } from '../webdav/propfind';
import { isExcluded, type Excluder } from './exclude';

/**
 * Every file under the client's base folder, one PROPFIND (Depth 1) per folder,
 * since Synology doesn't support Depth: infinity. Excluded folders aren't entered.
 * Any failure throws: a partial listing would look like remote deletions.
 */
export async function listRemoteFiles(client: WebDavClient, excluded: Excluder = isExcluded): Promise<Map<string, RemoteEntry>> {
	const files = new Map<string, RemoteEntry>();
	const queue = [''];
	while (queue.length > 0) {
		const dir = queue.shift()!;
		for (const entry of await client.list(dir)) {
			if (excluded(entry.path)) continue;
			if (entry.isDir) queue.push(entry.path);
			else files.set(entry.path, entry);
		}
	}
	return files;
}
