export type SyncReason = 'open' | 'interval' | 'edit' | 'resume';

export interface AutoSyncSettings {
	onOpen: boolean;
	/** 0 = off. */
	intervalMinutes: number;
	/** Sync once local edits have been quiet this long; 0 = off. */
	afterEditSeconds: number;
}

export interface AutoSyncHooks {
	sync: (reason: SyncReason) => Promise<void>;
	/** True while any sync (manual or automatic) is running. */
	isBusy: () => boolean;
}

const OPEN_DELAY_MS = 5000;
const RESUME_DELAY_MS = 2000;
const RESUME_MIN_GAP_MS = 60_000;

/**
 * When to sync on its own: shortly after opening, every interval, after edits go quiet,
 * and on coming back to the app. Only while the app is in the foreground, since timers
 * don't run in the background on mobile.
 */
export class AutoSync {
	private timers = new Set<number>();
	private interval: number | undefined;
	private editTimer: number | undefined;
	private lastSync = 0;

	constructor(
		private readonly hooks: AutoSyncHooks,
		private settings: AutoSyncSettings,
	) {}

	start(): void {
		this.schedule(this.settings.onOpen);
	}

	/** New settings apply from now on; no sync-on-open again. */
	update(settings: AutoSyncSettings): void {
		this.settings = settings;
		this.schedule(false);
	}

	private schedule(withOpen: boolean): void {
		this.stop();
		if (withOpen) this.later(OPEN_DELAY_MS, 'open');
		if (this.settings.intervalMinutes > 0) {
			this.interval = window.setInterval(() => this.fire('interval'), this.settings.intervalMinutes * 60_000);
		}
	}

	stop(): void {
		for (const t of this.timers) window.clearTimeout(t);
		this.timers.clear();
		if (this.interval !== undefined) window.clearInterval(this.interval);
		this.interval = undefined;
		if (this.editTimer !== undefined) window.clearTimeout(this.editTimer);
		this.editTimer = undefined;
	}

	/** A file in the vault was created, changed, renamed or deleted. */
	noteLocalChange(): void {
		if (this.settings.afterEditSeconds <= 0 || this.hooks.isBusy()) return;
		if (this.editTimer !== undefined) window.clearTimeout(this.editTimer);
		this.editTimer = window.setTimeout(() => {
			this.editTimer = undefined;
			this.fire('edit');
		}, this.settings.afterEditSeconds * 1000);
	}

	/** The app came back to the foreground. */
	noteResumed(): void {
		if (Date.now() - this.lastSync < RESUME_MIN_GAP_MS) return;
		this.later(RESUME_DELAY_MS, 'resume');
	}

	/** Any sync finished (also manual ones). */
	noteSynced(): void {
		this.lastSync = Date.now();
	}

	private later(ms: number, reason: SyncReason) {
		const t = window.setTimeout(() => {
			this.timers.delete(t);
			this.fire(reason);
		}, ms);
		this.timers.add(t);
	}

	private fire(reason: SyncReason) {
		if (this.hooks.isBusy()) return;
		this.lastSync = Date.now();
		this.hooks.sync(reason).catch(() => undefined);
	}
}
