import type { WebDavClient } from './webdav/client';

export interface DiagLine {
	/** A heading when result is undefined. */
	text: string;
	/** 'ok', or the error message. */
	result?: string;
}

export interface DiagOptions {
	/** Rooted at the shared folder; requests go out as they are. */
	plain: WebDavClient;
	/** The same, with the HTTP-cache workaround on every request. */
	noCache: WebDavClient;
	/** Pause so the server hands out strong ETags (Apache's are weak for 1 s after a write). */
	wait?: () => Promise<void>;
}

/**
 * Tries the MOVE and DELETE patterns sync uses, in a temporary folder, with and without
 * the cache workaround, to find out on the device itself which ones the server refuses.
 */
export async function runMoveDiagnostics(options: DiagOptions): Promise<DiagLine[]> {
	const wait = options.wait ?? (() => new Promise<void>((r) => window.setTimeout(r, 2000)));
	const lines: DiagLine[] = [];
	const modes: [string, WebDavClient][] = [
		['Without the cache workaround', options.plain],
		['With the cache workaround', options.noCache],
	];

	for (const [name, c] of modes) {
		lines.push({ text: name });
		const dir = `_obsync-diag-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
		const step = async (text: string, fn: () => Promise<unknown>) => {
			try {
				await fn();
				lines.push({ text, result: 'ok' });
			} catch (e) {
				lines.push({ text, result: e instanceof Error ? e.message : String(e) });
			}
		};
		try {
			await c.ensureDir(`${dir}/.sync/trash/run`);
			await step('MOVE a new file', async () => {
				await c.put(`${dir}/a1.md`, 'x');
				await c.move(`${dir}/a1.md`, `${dir}/b1.md`, { overwrite: true });
			});
			await step('GET, then MOVE', async () => {
				await c.put(`${dir}/a2.md`, 'x');
				await wait();
				await c.get(`${dir}/a2.md`);
				await c.move(`${dir}/a2.md`, `${dir}/b2.md`, { overwrite: true });
			});
			await step('PROPFIND, then MOVE', async () => {
				await c.put(`${dir}/a3.md`, 'x');
				await wait();
				await c.stat(`${dir}/a3.md`);
				await c.move(`${dir}/a3.md`, `${dir}/b3.md`, { overwrite: true });
			});
			await step('GET, then MOVE into .sync/trash (what sync does on delete)', async () => {
				await c.put(`${dir}/a4.md`, 'x');
				await wait();
				await c.get(`${dir}/a4.md`);
				await c.move(`${dir}/a4.md`, `${dir}/.sync/trash/run/a4.md`, { overwrite: true });
			});
			await step('GET, then DELETE', async () => {
				await c.put(`${dir}/a5.md`, 'x');
				await wait();
				await c.get(`${dir}/a5.md`);
				await c.delete(`${dir}/a5.md`);
			});
		} catch (e) {
			lines.push({ text: 'Setup failed', result: e instanceof Error ? e.message : String(e) });
		} finally {
			await options.noCache.delete(dir).catch(() => undefined);
		}
	}
	return lines;
}

export function formatDiagnostics(lines: DiagLine[]): string {
	return lines.map((l) => (l.result === undefined ? `== ${l.text} ==` : `[${l.result === 'ok' ? 'ok' : 'FAIL'}] ${l.text}${l.result === 'ok' ? '' : `: ${l.result}`}`)).join('\n');
}
