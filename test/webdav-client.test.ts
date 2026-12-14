import { beforeEach, describe, expect, inject, it } from 'vitest';
import { WebDavClient, WebDavError } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';
import { withoutHttpCache } from '../src/webdav/no-cache';

const text = (buf: ArrayBuffer) => new TextDecoder().decode(buf);

let client: WebDavClient;
let n = 0;

beforeEach(async () => {
	// Every test gets its own folder under /obsidian on the shared test server.
	const root = new WebDavClient({
		baseUrl: inject('webdavRoot'),
		username: 'test',
		password: 'test',
		transport: fetchTransport,
	});
	await root.ensureDir(`obsidian/t${++n}`);
	client = new WebDavClient({
		baseUrl: `${inject('webdavRoot')}/obsidian/t${n}`,
		username: 'test',
		password: 'test',
		transport: fetchTransport,
	});
});

describe('WebDavClient', () => {
	it('uploads a file and reads it back', async () => {
		await client.put('note.md', '# hello');
		expect(text(await client.get('note.md'))).toBe('# hello');
	});

	it('uploads binary content unchanged', async () => {
		const bytes = new Uint8Array([0, 1, 2, 250, 255]);
		await client.put('img.bin', bytes.buffer);
		expect(new Uint8Array(await client.get('img.bin'))).toEqual(bytes);
	});

	it('lists the children of a folder with Chinese and space names', async () => {
		await client.mkdir('筆記');
		await client.put('筆記/中文 note.md', 'x');
		await client.mkdir('筆記/sub');
		const entries = await client.list('筆記');
		expect(entries.map((e) => [e.path, e.isDir]).sort()).toEqual([
			['筆記/sub', true],
			['筆記/中文 note.md', false],
		]);
	});

	it('lists the root folder', async () => {
		await client.put('a.md', 'x');
		expect((await client.list('')).map((e) => e.path)).toEqual(['a.md']);
	});

	it('reports size and etag of a listed file', async () => {
		await client.put('a.md', 'hello');
		const [entry] = await client.list('');
		expect(entry!.size).toBe(5);
		expect(entry!.etag).toBeTruthy();
	});

	it('stat returns null for a missing path', async () => {
		expect(await client.stat('missing.md')).toBeNull();
	});

	it('stat returns the entry for an existing file', async () => {
		await client.put('a.md', 'hello');
		expect(await client.stat('a.md')).toMatchObject({ path: 'a.md', isDir: false, size: 5 });
	});

	it('ensureDir creates every missing level and tolerates existing ones', async () => {
		await client.ensureDir('a/b');
		await client.ensureDir('a/b/c');
		expect(await client.stat('a/b/c')).toMatchObject({ isDir: true });
	});

	it('moves a file', async () => {
		await client.put('old.md', 'x');
		await client.move('old.md', '新.md');
		expect(await client.stat('old.md')).toBeNull();
		expect(text(await client.get('新.md'))).toBe('x');
	});

	it('refuses to move onto an existing file unless overwrite is set', async () => {
		await client.put('a.md', 'a');
		await client.put('b.md', 'b');
		await expect(client.move('a.md', 'b.md')).rejects.toMatchObject({ status: 412 });
		await client.move('a.md', 'b.md', { overwrite: true });
		expect(text(await client.get('b.md'))).toBe('a');
	});

	it('deletes a folder with its contents', async () => {
		await client.ensureDir('d/e');
		await client.put('d/e/f.md', 'x');
		await client.delete('d');
		expect(await client.stat('d')).toBeNull();
	});

	it('throws WebDavError with the status for a missing file', async () => {
		const err = await client.get('missing.md').catch((e: unknown) => e);
		expect(err).toBeInstanceOf(WebDavError);
		expect(err).toMatchObject({ status: 404, method: 'GET' });
	});

	it("includes the server's explanation in the error", async () => {
		await client.put('a.md', 'a');
		await client.put('b.md', 'b');
		const err = (await client.move('a.md', 'b.md').catch((e: unknown) => e)) as WebDavError;
		expect(err.status).toBe(412);
		expect(err.detail).toBeTruthy();
		expect(err.message).toContain(err.detail);
	});

	it('throws 401 with a wrong password', async () => {
		const bad = new WebDavClient({
			baseUrl: inject('webdavRoot'),
			username: 'test',
			password: 'wrong',
			transport: fetchTransport,
		});
		await expect(bad.list('')).rejects.toMatchObject({ status: 401 });
	});

	it('works when every request carries the cache-busting query (the server ignores it)', async () => {
		const busted = new WebDavClient({
			baseUrl: `${inject('webdavRoot')}/obsidian/t${n}`,
			username: 'test',
			password: 'test',
			transport: (r) => fetchTransport(withoutHttpCache(r)),
		});
		await busted.ensureDir('d');
		await busted.put('d/中文.md', 'x');
		expect(text(await busted.get('d/中文.md'))).toBe('x');
		expect((await busted.list('d')).map((e) => e.path)).toEqual(['d/中文.md']);
		await busted.move('d/中文.md', 'd/b.md', { overwrite: true });
		expect(await busted.stat('d/b.md')).toMatchObject({ path: 'd/b.md' });
		await busted.delete('d');
		expect(await busted.stat('d')).toBeNull();
	});
});
