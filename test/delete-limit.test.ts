import { describe, expect, it } from 'vitest';
import { needsDeleteConfirmation } from '../src/sync/delete-limit';

const limits = { percent: 20, count: 50 };
const check = (deletes: number, synced: number, extra: Partial<{ emptiesASide: boolean }> = {}) =>
	needsDeleteConfirmation({ deletes, synced, emptiesASide: extra.emptiesASide ?? false }, limits);

describe('needsDeleteConfirmation', () => {
	it('never asks when nothing is deleted', () => {
		expect(check(0, 0, { emptiesASide: true })).toBe(false);
	});

	it('does not ask for a few deletions in a small vault', () => {
		expect(check(3, 10)).toBe(false);
	});

	it('asks above the percentage once more than 5 files go', () => {
		expect(check(6, 20)).toBe(true);
		expect(check(6, 100)).toBe(false);
	});

	it('asks above the absolute count', () => {
		expect(check(51, 10_000)).toBe(true);
	});

	it('always asks when a side would be left empty', () => {
		expect(check(1, 1, { emptiesASide: true })).toBe(true);
	});
});
