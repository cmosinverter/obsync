import { describe, expect, it } from 'vitest';
import { conflictPath } from '../src/sync/conflict-name';

const at = new Date(2026, 11, 13, 15, 30, 5); // local time

describe('conflictPath', () => {
	it('puts device and time before the extension', () => {
		expect(conflictPath('a/b/note.md', 'iPad', at)).toBe('a/b/note.conflict-iPad-20261213-153005.md');
	});

	it('appends to names without an extension', () => {
		expect(conflictPath('README', 'pc', at)).toBe('README.conflict-pc-20261213-153005');
	});

	it('makes the device name safe for file names', () => {
		expect(conflictPath('n.md', 'Kevin 的 iPad/2', at)).toBe('n.conflict-Kevin-的-iPad-2-20261213-153005.md');
	});
});
