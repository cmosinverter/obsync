import { beforeEach, describe, expect, inject, it } from 'vitest';
import { WebDavClient } from '../src/webdav/client';
import { listVaultFolders, uploadFile } from '../src/remote';
import { fetchTransport } from './helpers/fetch-transport';

const text = (buf: ArrayBuffer) => new TextDecoder().decode(buf);
const make = (baseUrl: string) =>
	new WebDavClient({ baseUrl, username: 'test', password: 'test', transport: fetchTransport });

let client: WebDavClient;
let n = 0;

beforeEach(async () => {
	const dir = `remote-t${++n}`;
	await make(inject('webdavRoot')).ensureDir(dir);
	client = make(`${inject('webdavRoot')}/${dir}`);
});

describe('listVaultFolders', () => {
	it('returns only folder names, sorted', async () => {
		await client.mkdir('工作');
		await client.mkdir('Personal');
		await client.put('stray.md', 'x');
		expect(await listVaultFolders(client)).toEqual(['Personal', '工作']);
	});
});

describe('uploadFile', () => {
	it('creates missing parent folders', async () => {
		await uploadFile(client, 'a/b/筆記.md', '# hi');
		expect(text(await client.get('a/b/筆記.md'))).toBe('# hi');
	});

	it('overwrites an existing file', async () => {
		await uploadFile(client, 'n.md', 'old');
		await uploadFile(client, 'n.md', 'new');
		expect(text(await client.get('n.md'))).toBe('new');
	});

	it('leaves no temporary file behind', async () => {
		await uploadFile(client, 'n.md', 'x');
		expect(await client.list('.sync/tmp')).toEqual([]);
	});
});
