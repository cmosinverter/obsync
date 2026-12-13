import { describe, expect, it } from 'vitest';
import { checkServerUrl, encodePath, normalizeServerUrl } from '../src/url';

describe('normalizeServerUrl', () => {
	it('trims whitespace and trailing slashes', () => {
		expect(normalizeServerUrl('  https://nas:5006//  ')).toBe('https://nas:5006');
	});

	it('leaves a clean URL unchanged', () => {
		expect(normalizeServerUrl('https://nas:5006')).toBe('https://nas:5006');
	});
});

describe('encodePath', () => {
	it('percent-encodes each segment and keeps the slashes', () => {
		expect(encodePath('v1/中文 note.md')).toBe('v1/%E4%B8%AD%E6%96%87%20note.md');
	});

	it('encodes characters that are special in URLs', () => {
		expect(encodePath('a#b/c?d%e.md')).toBe('a%23b/c%3Fd%25e.md');
	});
});

describe('checkServerUrl', () => {
	it('accepts https', () => {
		expect(checkServerUrl('https://nas.example.com:5006')).toBeNull();
	});

	it('accepts plain http only on this machine, for the local test server', () => {
		expect(checkServerUrl('http://127.0.0.1:8080')).toBeNull();
		expect(checkServerUrl('http://localhost:8080')).toBeNull();
	});

	it('rejects plain http to another host', () => {
		expect(checkServerUrl('http://192.168.1.10:5005')).toMatch(/HTTPS/);
	});

	it('rejects something that is not a URL', () => {
		expect(checkServerUrl('nas:5006')).not.toBeNull();
	});
});
