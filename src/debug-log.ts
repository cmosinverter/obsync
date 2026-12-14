export interface DebugLogOptions {
	now?: () => Date;
	/** Entries kept; older ones are dropped. */
	max?: number;
	/** Strings that must never appear in the log (the password). */
	secrets?: () => string[];
	/** Persists the whole log; called by flush(). */
	save?: (text: string) => Promise<void>;
}

/**
 * What happened, for the user to copy and send when something goes wrong. Kept small,
 * stored with the plugin so it survives the app being closed (as iOS often does).
 */
export class DebugLog {
	private entries: string[] = [];
	private dirty = false;

	constructor(private readonly options: DebugLogOptions = {}) {}

	info(message: string): void {
		this.add('info ', message);
	}

	error(message: string, error?: unknown): void {
		let text = message;
		if (error instanceof Error) {
			text += `: ${error.message}`;
			if (error.stack) text += `\n${error.stack}`;
		} else if (typeof error === 'string') {
			text += `: ${error}`;
		} else if (error !== undefined) {
			text += `: ${JSON.stringify(error)}`;
		}
		this.add('ERROR', text);
	}

	text(): string {
		return this.entries.join('\n');
	}

	/** Puts back a previously saved log, older than anything added since. */
	restore(saved: string): void {
		const old = saved.split(/\n(?=\d{4}-\d\d-\d\dT)/).filter((l) => l.trim());
		this.entries = [...old, ...this.entries].slice(-this.max);
	}

	clear(): void {
		this.entries = [];
		this.dirty = true;
	}

	async flush(): Promise<void> {
		if (!this.dirty || !this.options.save) return;
		this.dirty = false;
		await this.options.save(this.text());
	}

	private get max() {
		return this.options.max ?? 500;
	}

	private add(level: string, message: string) {
		const time = (this.options.now ?? (() => new Date()))().toISOString();
		this.entries.push(this.redact(`${time} ${level} ${message}`));
		if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
		this.dirty = true;
	}

	private redact(text: string): string {
		let out = text;
		for (const s of this.options.secrets?.() ?? []) {
			if (s) out = out.split(s).join('***');
		}
		return out;
	}
}
