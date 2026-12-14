import { describe, expect, it } from 'vitest';
import { isExcluded, makeExcluder } from '../src/sync/exclude';

describe('isExcluded', () => {
	it.each(['.obsidian/app.json', '.sync/lock', '.vault.json', '.trash/a.md', 'notes/.hidden.md', '_sync-log/2026.md', '_obsync-selftest-ab12/note.md'])(
		'excludes %s',
		(p) => expect(isExcluded(p)).toBe(true),
	);

	it.each(['a.md', 'notes/中文 note.md', 'notes/_sync-log/a.md', 'a.b/c.md', 'notes/_obsync-selftest-x/a.md'])('keeps %s', (p) =>
		expect(isExcluded(p)).toBe(false),
	);
});

describe('makeExcluder (user patterns)', () => {
	const ex = makeExcluder(`
# comments and blank lines are ignored

Private/
*.pdf
Attachments/large/**
journal/202?-*.md
`);

	it.each([
		'Private/a.md',
		'Private/sub/b.md',
		'doc.pdf',
		'notes/deep/doc.pdf',
		'Attachments/large/x.png',
		'Attachments/large/a/b.png',
		'journal/2026-01.md',
		'.obsidian/app.json',
	])('excludes %s', (p) => expect(ex(p)).toBe(true));

	it.each(['PrivateNotes/a.md', 'notes/Private/a.md', 'doc.pdf.md', 'Attachments/small.png', 'journal/2026/01.md', 'a.md'])(
		'keeps %s',
		(p) => expect(ex(p)).toBe(false),
	);

	it('with no patterns behaves like the built-in rules', () => {
		const none = makeExcluder('');
		expect(none('a.md')).toBe(false);
		expect(none('.sync/lock')).toBe(true);
	});

	it('matches folders themselves, so excluded folders are not listed', () => {
		expect(ex('Private')).toBe(true);
		expect(ex('Attachments/large')).toBe(true);
	});
});
