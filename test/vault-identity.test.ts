import { beforeEach, describe, expect, inject, it } from 'vitest';
import { SyncAbortedError } from '../src/sync/ops';
import { adoptFolder, checkVaultIdentity, createVault, VAULT_FILE } from '../src/sync/vault-identity';
import { WebDavClient } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';

const make = (path: string) =>
	new WebDavClient({ baseUrl: `${inject('webdavRoot')}${path}`, username: 'test', password: 'test', transport: fetchTransport });
let root: WebDavClient;
let base = '';
let n = 0;
const at = new Date(2026, 11, 14, 10, 0, 0);

beforeEach(async () => {
	base = `/vid-t${++n}`;
	await make('').ensureDir(base.slice(1));
	root = make(base);
});

describe('vault identity', () => {
	it('createVault makes the folder with a .vault.json', async () => {
		const info = await createVault(root, 'Notes 中文', 'iPad', at);
		expect(info).toMatchObject({ name: 'Notes 中文', createdBy: 'iPad', createdAt: at.toISOString() });
		expect(info.id).toMatch(/^[0-9a-z-]{8,}$/);
		const stored = JSON.parse(new TextDecoder().decode(await root.get(`Notes 中文/${VAULT_FILE}`))) as unknown;
		expect(stored).toEqual(info);
	});

	it('createVault refuses a name that already exists', async () => {
		await root.ensureDir('Taken');
		await expect(createVault(root, 'Taken', 'iPad', at)).rejects.toThrow(/already exists/);
		expect(await root.stat(`Taken/${VAULT_FILE}`)).toBeNull();
	});

	it('createVault refuses names with slashes or a leading dot', async () => {
		await expect(createVault(root, 'a/b', 'iPad', at)).rejects.toThrow();
		await expect(createVault(root, '.hidden', 'iPad', at)).rejects.toThrow();
		await expect(createVault(root, '  ', 'iPad', at)).rejects.toThrow();
	});

	it('adoptFolder reads an existing .vault.json', async () => {
		const info = await createVault(root, 'A', 'pc', at);
		expect(await adoptFolder(make(`${base}/A`), 'A', 'iPad', at)).toEqual(info);
	});

	it('adoptFolder writes one into an existing folder without it', async () => {
		await root.ensureDir('Old');
		await root.put('Old/note.md', 'x');
		const info = await adoptFolder(make(`${base}/Old`), 'Old', 'iPad', at);
		expect(info.name).toBe('Old');
		expect(await adoptFolder(make(`${base}/Old`), 'Old', 'pc', at)).toEqual(info);
	});

	it('checkVaultIdentity passes for the bound id', async () => {
		const info = await createVault(root, 'A', 'pc', at);
		await expect(checkVaultIdentity(make(`${base}/A`), info.id)).resolves.toEqual(info);
	});

	it('checkVaultIdentity stops when the id differs', async () => {
		await createVault(root, 'A', 'pc', at);
		const err = await checkVaultIdentity(make(`${base}/A`), 'some-other-id').catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SyncAbortedError);
		expect(String(err)).toMatch(/different vault/);
	});

	it('checkVaultIdentity stops when .vault.json is missing', async () => {
		await root.ensureDir('Bare');
		const err = await checkVaultIdentity(make(`${base}/Bare`), 'id').catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SyncAbortedError);
		expect(String(err)).toMatch(/\.vault\.json/);
	});

	it('checkVaultIdentity stops when .vault.json is unreadable', async () => {
		await root.ensureDir('Bad');
		await root.put(`Bad/${VAULT_FILE}`, 'not json');
		await expect(checkVaultIdentity(make(`${base}/Bad`), 'id')).rejects.toBeInstanceOf(SyncAbortedError);
	});
});
