import { describe, expect, it } from 'vitest';
import { sha256 } from '../src/sync/hash';

describe('sha256', () => {
	it('hashes bytes to lowercase hex', async () => {
		const data = new TextEncoder().encode('abc').buffer as ArrayBuffer;
		expect(await sha256(data)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});
});
