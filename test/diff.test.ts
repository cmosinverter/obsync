import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/sync/diff';

describe('diffLines', () => {
	it('marks lines found on only one side', () => {
		expect(diffLines('a\nb\nc', 'a\nx\nc')).toEqual([
			{ side: 'both', text: 'a' },
			{ side: 'remote', text: 'b' },
			{ side: 'local', text: 'x' },
			{ side: 'both', text: 'c' },
		]);
	});

	it('handles additions at the end and empty texts', () => {
		expect(diffLines('', 'new')).toEqual([{ side: 'local', text: 'new' }]);
		expect(diffLines('a', 'a\nb')).toEqual([
			{ side: 'both', text: 'a' },
			{ side: 'local', text: 'b' },
		]);
	});

	it('treats CRLF and LF line ends alike', () => {
		expect(diffLines('a\r\nb', 'a\nb')).toEqual([
			{ side: 'both', text: 'a' },
			{ side: 'both', text: 'b' },
		]);
	});

	it('returns null when the texts are too large to compare line by line', () => {
		const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
		expect(diffLines(big, big + '\nmore')).toBeNull();
	});
});
