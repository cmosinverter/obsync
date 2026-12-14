import { WebDavError, type WebDavClient } from '../webdav/client';
import { SyncAbortedError } from './ops';

/** In every remote vault folder; excluded from sync like every dot file. */
export const VAULT_FILE = '.vault.json';

export interface VaultInfo {
	id: string;
	name: string;
	createdAt: string;
	createdBy: string;
}

function newId(): string {
	const rand = () => Math.random().toString(36).slice(2, 8);
	return `${Date.now().toString(36)}-${rand()}${rand()}`;
}

/** The folder's .vault.json; null when it has none. Throws SyncAbortedError when unreadable. */
export async function readVaultInfo(client: WebDavClient): Promise<VaultInfo | null> {
	let raw: ArrayBuffer;
	try {
		raw = await client.get(VAULT_FILE);
	} catch (e) {
		if (e instanceof WebDavError && e.status === 404) return null;
		throw e;
	}
	try {
		const info = JSON.parse(new TextDecoder().decode(raw)) as Partial<VaultInfo>;
		if (typeof info.id === 'string' && info.id) {
			return {
				id: info.id,
				name: String(info.name ?? ''),
				createdAt: String(info.createdAt ?? ''),
				createdBy: String(info.createdBy ?? ''),
			};
		}
	} catch {
		// fall through
	}
	throw new SyncAbortedError(`The remote vault's ${VAULT_FILE} is unreadable, so it can't be checked. Nothing was changed.`);
}

async function writeVaultInfo(client: WebDavClient, info: VaultInfo): Promise<void> {
	await client.put(VAULT_FILE, JSON.stringify(info, null, 2));
}

/** Creates a new remote vault folder under root (the shared folder). Refuses existing names. */
export async function createVault(root: WebDavClient, name: string, device: string, at: Date): Promise<VaultInfo> {
	const clean = name.trim();
	if (!clean || clean.includes('/') || clean.includes('\\') || clean.startsWith('.')) {
		throw new Error('A vault name must not be empty, contain slashes or start with a dot.');
	}
	if (await root.stat(clean)) throw new Error(`A folder named "${clean}" already exists on the server.`);
	await root.mkdir(clean);
	const info: VaultInfo = { id: newId(), name: clean, createdAt: at.toISOString(), createdBy: device };
	await root.put(`${clean}/${VAULT_FILE}`, JSON.stringify(info, null, 2));
	return info;
}

/** Links to an existing remote folder: its .vault.json, written first if the folder has none. */
export async function adoptFolder(client: WebDavClient, name: string, device: string, at: Date): Promise<VaultInfo> {
	const existing = await readVaultInfo(client);
	if (existing) return existing;
	const info: VaultInfo = { id: newId(), name, createdAt: at.toISOString(), createdBy: device };
	await writeVaultInfo(client, info);
	return info;
}

/** Before every sync: the remote folder must still be the vault this one is linked to. */
export async function checkVaultIdentity(client: WebDavClient, boundId: string): Promise<VaultInfo> {
	const info = await readVaultInfo(client);
	if (!info) {
		throw new SyncAbortedError(
			`The remote vault folder has no ${VAULT_FILE}: it was emptied, replaced or recreated. ` +
				'Nothing was changed. If this is intended, choose the folder again in the Obsync settings.',
		);
	}
	if (info.id !== boundId) {
		throw new SyncAbortedError(
			`The remote folder now holds a different vault ("${info.name}", created by ${info.createdBy || 'unknown'}) ` +
				'than the one this vault is linked to. Nothing was changed. Choose the folder again in the Obsync settings if this is intended.',
		);
	}
	return info;
}
