import { describe, expect, it } from 'vitest';
import { formatLogEntry, logPath } from '../src/sync/sync-log';

const at = new Date(2026, 11, 14, 9, 5, 7);

describe('sync log', () => {
	it('names one file per day under _sync-log', () => {
		expect(logPath(at)).toBe('_sync-log/2026-12-14.md');
	});

	it('lists what happened in a run', () => {
		const text = formatLogEntry(
			{
				actions: [
					{ type: 'upload', path: 'a.md' },
					{ type: 'deleteRemote', path: 'b.md' },
					{ type: 'download', path: 'c.md' },
				],
				errors: [{ path: 'c.md', message: 'boom' }],
				conflicts: ['d.md'],
			},
			{ at, device: 'iPad', dryRun: false },
		);
		expect(text).toBe(
			'## 09:05:07 iPad\n\n' +
				'- upload: a.md\n' +
				'- deleteRemote: b.md\n' +
				'- download: c.md — FAILED: boom\n' +
				'- conflict, waiting for a decision: d.md\n\n',
		);
	});

	it('marks dry runs and stopped syncs', () => {
		expect(formatLogEntry({ actions: [], errors: [], conflicts: [] }, { at, device: 'pc', dryRun: true })).toBe(
			'## 09:05:07 pc (dry run)\n\n- nothing to do\n\n',
		);
		expect(formatLogEntry(new Error('locked'), { at, device: 'pc', dryRun: false })).toBe(
			'## 09:05:07 pc\n\n- sync stopped: locked\n\n',
		);
	});
});
