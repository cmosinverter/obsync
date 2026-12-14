import 'fake-indexeddb/auto';
import { describe, expect, inject, it } from 'vitest';
import { runSelfTest } from '../src/selftest';
import { MemoryFs } from '../src/sync/memory-fs';
import { WebDavClient } from '../src/webdav/client';
import { fetchTransport } from './helpers/fetch-transport';

describe('runSelfTest', () => {
	it('passes every check against a working server and cleans up after itself', async () => {
		const local = new MemoryFs();
		const root = new WebDavClient({ baseUrl: inject('webdavRoot'), username: 'test', password: 'test', transport: fetchTransport });
		const lines = await runSelfTest({
			local: () => local,
			client: (dir) =>
				new WebDavClient({ baseUrl: `${inject('webdavRoot')}/${dir}`, username: 'test', password: 'test', transport: fetchTransport }),
			root,
			wait: () => Promise.resolve(),
			removeLocalFolder: async (folder) => {
				expect(folder).toMatch(/^_obsync-selftest-/);
				for (const p of [...local.files.keys()]) local.remove(p);
			},
		});
		const failed = lines.filter((l) => l.result !== undefined && l.result !== 'ok');
		expect(failed).toEqual([]);
		expect(lines.filter((l) => l.result === 'ok').length).toBeGreaterThanOrEqual(16);
		expect((await root.list('')).filter((e) => e.path.startsWith('_obsync-selftest-'))).toEqual([]);
		expect(local.files.size).toBe(0);
	});
});
