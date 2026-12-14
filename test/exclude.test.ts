import { describe, expect, it } from 'vitest';
import { isExcluded } from '../src/sync/exclude';

describe('isExcluded', () => {
	it.each(['.obsidian/app.json', '.sync/lock', '.vault.json', '.trash/a.md', 'notes/.hidden.md', '_sync-log/2026.md', '_obsync-selftest-ab12/note.md'])(
		'excludes %s',
		(p) => expect(isExcluded(p)).toBe(true),
	);

	it.each(['a.md', 'notes/中文 note.md', 'notes/_sync-log/a.md', 'a.b/c.md', 'notes/_obsync-selftest-x/a.md'])('keeps %s', (p) =>
		expect(isExcluded(p)).toBe(false),
	);
});
