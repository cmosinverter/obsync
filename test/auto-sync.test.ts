import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoSync, type AutoSyncSettings } from '../src/auto-sync';

const MIN = 60_000;
let runs: string[];
let busy: boolean;
let auto: AutoSync;

function start(settings: Partial<AutoSyncSettings> = {}) {
	auto = new AutoSync(
		{
			sync: async (reason) => {
				runs.push(reason);
			},
			isBusy: () => busy,
		},
		{ onOpen: true, intervalMinutes: 10, afterEditSeconds: 60, ...settings },
	);
	auto.start();
}

beforeEach(() => {
	// Obsidian's window; Node's globals stand in for it.
	vi.stubGlobal('window', globalThis);
	vi.useFakeTimers();
	runs = [];
	busy = false;
});
afterEach(() => {
	auto.stop();
	vi.useRealTimers();
});

describe('AutoSync', () => {
	it('syncs a few seconds after opening, not immediately', async () => {
		start();
		await vi.advanceTimersByTimeAsync(1000);
		expect(runs).toEqual([]);
		await vi.advanceTimersByTimeAsync(5000);
		expect(runs).toEqual(['open']);
	});

	it('does not sync on open when that is off', async () => {
		start({ onOpen: false });
		await vi.advanceTimersByTimeAsync(10_000);
		expect(runs).toEqual([]);
	});

	it('syncs every interval', async () => {
		start({ onOpen: false });
		await vi.advanceTimersByTimeAsync(25 * MIN);
		expect(runs).toEqual(['interval', 'interval']);
	});

	it('interval 0 turns it off', async () => {
		start({ onOpen: false, intervalMinutes: 0 });
		await vi.advanceTimersByTimeAsync(60 * MIN);
		expect(runs).toEqual([]);
	});

	it('syncs once edits have been quiet for the set time', async () => {
		start({ onOpen: false, intervalMinutes: 0 });
		auto.noteLocalChange();
		await vi.advanceTimersByTimeAsync(40_000);
		auto.noteLocalChange();
		await vi.advanceTimersByTimeAsync(40_000);
		expect(runs).toEqual([]);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(runs).toEqual(['edit']);
	});

	it('ignores edits when after-edit sync is off', async () => {
		start({ onOpen: false, intervalMinutes: 0, afterEditSeconds: 0 });
		auto.noteLocalChange();
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(runs).toEqual([]);
	});

	it('ignores changes made while a sync runs (its own downloads)', async () => {
		start({ onOpen: false, intervalMinutes: 0 });
		busy = true;
		auto.noteLocalChange();
		busy = false;
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(runs).toEqual([]);
	});

	it('skips a timed sync while one is running', async () => {
		start({ onOpen: false });
		busy = true;
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(runs).toEqual([]);
	});

	it('syncs on returning to the app if the last sync was over a minute ago', async () => {
		start({ onOpen: false, intervalMinutes: 0 });
		auto.noteResumed();
		await vi.advanceTimersByTimeAsync(3000);
		expect(runs).toEqual(['resume']);
		auto.noteSynced();
		await vi.advanceTimersByTimeAsync(30_000);
		auto.noteResumed();
		await vi.advanceTimersByTimeAsync(3000);
		expect(runs).toEqual(['resume']);
		await vi.advanceTimersByTimeAsync(MIN);
		auto.noteResumed();
		await vi.advanceTimersByTimeAsync(3000);
		expect(runs).toEqual(['resume', 'resume']);
	});

	it('stop cancels everything pending', async () => {
		start();
		auto.noteLocalChange();
		auto.stop();
		await vi.advanceTimersByTimeAsync(60 * MIN);
		expect(runs).toEqual([]);
	});

	it('a sync that throws does not stop later ones', async () => {
		auto = new AutoSync(
			{
				sync: async (reason) => {
					runs.push(reason);
					throw new Error('offline');
				},
				isBusy: () => false,
			},
			{ onOpen: false, intervalMinutes: 1, afterEditSeconds: 0 },
		);
		auto.start();
		await vi.advanceTimersByTimeAsync(2 * MIN + 100);
		expect(runs).toEqual(['interval', 'interval']);
	});
});
