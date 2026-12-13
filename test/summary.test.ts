import { describe, expect, it } from 'vitest';
import { summarize } from '../src/sync/summary';
import type { SyncResult } from '../src/sync/engine';

const result = (over: Partial<SyncResult>): SyncResult => ({ actions: [], errors: [], conflicts: [], ...over });

describe('summarize', () => {
	it('says up to date when nothing happened', () => {
		expect(summarize(result({}))).toBe('Up to date.');
	});

	it('counts successful actions by kind, leaving out failed ones', () => {
		const s = summarize(
			result({
				actions: [
					{ type: 'upload', path: 'a' },
					{ type: 'upload', path: 'b' },
					{ type: 'download', path: 'c' },
					{ type: 'deleteLocal', path: 'd' },
					{ type: 'deleteRemote', path: 'e' },
					{ type: 'forget', path: 'f' },
				],
				errors: [{ path: 'b', message: 'boom' }],
			}),
		);
		expect(s).toBe('Uploaded 1, downloaded 1, deleted 2. 1 failed: b (boom)');
	});

	it('mentions conflict copies', () => {
		const s = summarize(result({ actions: [{ type: 'conflict', path: 'a.md' }], conflicts: ['a.conflict-x.md'] }));
		expect(s).toBe('1 conflict: kept both versions (a.conflict-x.md).');
	});
});
