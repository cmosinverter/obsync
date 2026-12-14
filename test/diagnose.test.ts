import { describe, expect, inject, it } from 'vitest';
import { runMoveDiagnostics } from '../src/diagnose';
import { WebDavClient } from '../src/webdav/client';
import { withoutHttpCache } from '../src/webdav/no-cache';
import { fetchTransport } from './helpers/fetch-transport';

describe('runMoveDiagnostics', () => {
	it('runs every step in both modes and cleans up', async () => {
		const make = (bust: boolean) =>
			new WebDavClient({
				baseUrl: inject('webdavRoot'),
				username: 'test',
				password: 'test',
				transport: bust ? (r) => fetchTransport(withoutHttpCache(r)) : fetchTransport,
			});
		const lines = await runMoveDiagnostics({ plain: make(false), noCache: make(true), wait: () => Promise.resolve() });
		const results = lines.filter((l) => l.result !== undefined);
		expect(results.length).toBeGreaterThanOrEqual(8);
		expect(results.every((l) => l.result === 'ok')).toBe(true);
		const left = (await make(false).list('')).filter((e) => e.path.startsWith('_obsync-diag-'));
		expect(left).toEqual([]);
	});
});
