import { describe, expect, it } from 'vitest';
import { timestamp } from '../src/sync/timestamp';

describe('timestamp', () => {
	it('formats local time as YYYYMMDD-HHMMSS', () => {
		expect(timestamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('20260102-030405');
	});
});
