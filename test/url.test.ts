import { describe, expect, it } from 'vitest';
import { normalizeServerUrl } from '../src/url';

describe('normalizeServerUrl', () => {
	it('trims whitespace and trailing slashes', () => {
		expect(normalizeServerUrl('  https://nas:5006//  ')).toBe('https://nas:5006');
	});

	it('leaves a clean URL unchanged', () => {
		expect(normalizeServerUrl('https://nas:5006')).toBe('https://nas:5006');
	});
});
