import { describe, expect, it } from 'vitest';
import { combineVersions } from '../src/sync/combine';

const at = new Date(2026, 11, 14, 15, 30, 0); // local time

describe('combineVersions', () => {
	it("puts this device's version first, the server's after a labelled divider", () => {
		expect(combineVersions('mine\n', 'theirs', 'iPad', at)).toBe(
			'mine\n\n' +
				'---\n' +
				"> **Obsync conflict (2026-12-14 15:30)**: above is the version from iPad, below is the server's version. Merge them, then delete this note and both divider lines.\n" +
				'---\n\n' +
				'theirs',
		);
	});

	it('keeps an empty side as empty', () => {
		expect(combineVersions('', 'theirs', 'pc', at)).toMatch(/^\n\n---\n/);
	});
});
