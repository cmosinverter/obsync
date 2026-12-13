import { beforeEach, describe, expect, inject, it } from 'vitest';
import { listRemoteFiles } from '../src/sync/remote-walk';
import { WebDavClient } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';

const make = (baseUrl: string) =>
	new WebDavClient({ baseUrl, username: 'test', password: 'test', transport: fetchTransport });
let client: WebDavClient;
let n = 0;

beforeEach(async () => {
	const dir = `walk-t${++n}`;
	await make(inject('webdavRoot')).ensureDir(dir);
	client = make(`${inject('webdavRoot')}/${dir}`);
});

describe('listRemoteFiles', () => {
	it('lists files in every folder level, skipping excluded ones', async () => {
		await client.put('a.md', 'x');
		await client.ensureDir('筆記/深層');
		await client.put('筆記/深層/中文 b.md', 'y');
		await client.ensureDir('.sync/tmp');
		await client.put('.sync/lock', 'z');
		await client.put('.vault.json', '{}');
		await client.ensureDir('empty');
		const files = await listRemoteFiles(client);
		expect([...files.keys()].sort()).toEqual(['a.md', '筆記/深層/中文 b.md']);
		expect(files.get('a.md')).toMatchObject({ size: 1, isDir: false });
	});
});
