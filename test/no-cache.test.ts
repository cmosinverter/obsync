import { describe, expect, it } from 'vitest';
import { withoutHttpCache } from '../src/webdav/no-cache';
import type { HttpRequest } from '../src/webdav/transport';

const req = (url: string): HttpRequest => ({ url, method: 'MOVE', headers: { Destination: 'https://h/d.md' } });

describe('withoutHttpCache', () => {
	it('adds a query that differs on every call, so no cached entry can match', () => {
		const a = withoutHttpCache(req('https://h/obsidian/a.md'));
		const b = withoutHttpCache(req('https://h/obsidian/a.md'));
		expect(a.url).toMatch(/^https:\/\/h\/obsidian\/a\.md\?obsync=\w+$/);
		expect(a.url).not.toBe(b.url);
	});

	it('keeps a trailing slash and encoded characters as they are', () => {
		expect(withoutHttpCache(req('https://h/obsidian/%E4%B8%AD/')).url).toMatch(/^https:\/\/h\/obsidian\/%E4%B8%AD\/\?obsync=/);
	});

	it('asks not to store the response, and leaves the other headers alone', () => {
		const out = withoutHttpCache(req('https://h/a.md'));
		expect(out.headers['Cache-Control']).toBe('no-store');
		expect(out.headers.Destination).toBe('https://h/d.md');
	});
});
