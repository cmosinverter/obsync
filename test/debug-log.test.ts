import { describe, expect, it } from 'vitest';
import { DebugLog } from '../src/debug-log';

const at = () => new Date(Date.UTC(2026, 11, 14, 1, 2, 3, 4));

describe('DebugLog', () => {
	it('formats lines with time and level', () => {
		const log = new DebugLog({ now: at });
		log.info('sync started');
		log.error('sync failed', new Error('boom'));
		const text = log.text();
		expect(text).toContain('2026-12-14T01:02:03.004Z info  sync started');
		expect(text).toContain('2026-12-14T01:02:03.004Z ERROR sync failed: boom');
		expect(text).toMatch(/Error: boom\n\s+at /);
	});

	it('keeps only the newest lines', () => {
		const log = new DebugLog({ now: at, max: 3 });
		for (let i = 1; i <= 5; i++) log.info(`line ${i}`);
		expect(log.text()).not.toContain('line 2');
		expect(log.text()).toContain('line 3');
		expect(log.text()).toContain('line 5');
	});

	it('never contains the password, however it got into a message', () => {
		const log = new DebugLog({ now: at, secrets: () => ['hunter2!'] });
		log.info('url https://user:hunter2!@nas/ failed');
		log.error('auth', new Error('bad password hunter2!'));
		expect(log.text()).not.toContain('hunter2!');
		expect(log.text()).toContain('***');
	});

	it('ignores empty secrets', () => {
		const log = new DebugLog({ now: at, secrets: () => [''] });
		log.info('abc');
		expect(log.text()).toContain('abc');
	});

	it('saves after changes and restores what was saved', async () => {
		let saved = '';
		const log = new DebugLog({ now: at, save: async (t) => void (saved = t) });
		log.info('one');
		await log.flush();
		expect(saved).toContain('one');
		const again = new DebugLog({ now: at });
		again.restore(saved);
		again.info('two');
		expect(again.text()).toMatch(/one[\s\S]*two/);
	});

	it('clear empties it', () => {
		const log = new DebugLog({ now: at });
		log.info('x');
		log.clear();
		expect(log.text()).toBe('');
	});
});
