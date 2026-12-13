import { describe, expect, it } from 'vitest';
import { describeError, SettingsError } from '../src/errors';
import { WebDavError } from '../src/webdav/client';

describe('describeError', () => {
	it('explains 401 as a credentials problem', () => {
		expect(describeError(new WebDavError('PROPFIND', '', 401))).toMatch(/password/);
	});

	it('explains a PROPFIND 405 as an inaccessible shared folder (Synology)', () => {
		expect(describeError(new WebDavError('PROPFIND', '', 405))).toMatch(/cannot access/);
	});

	it('explains a 404 on the base folder as a missing remote vault folder', () => {
		expect(describeError(new WebDavError('PROPFIND', '', 404))).toMatch(/remote vault folder/);
	});

	it('passes settings problems through unchanged', () => {
		expect(describeError(new SettingsError('Enter a username.'))).toBe('Enter a username.');
	});

	it('explains network failures', () => {
		expect(describeError(new TypeError('fetch failed'))).toBe('Cannot reach the server: fetch failed');
	});
});
