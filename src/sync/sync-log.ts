import type { SyncResult } from './engine';

const pad = (n: number) => String(n).padStart(2, '0');

/** One log file per day, in the vault's excluded _sync-log folder. */
export function logPath(at: Date): string {
	return `_sync-log/${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.md`;
}

/** A markdown section for one sync run, or for a sync that stopped with an error. */
export function formatLogEntry(outcome: SyncResult | Error, meta: { at: Date; device: string; dryRun: boolean }): string {
	const time = `${pad(meta.at.getHours())}:${pad(meta.at.getMinutes())}:${pad(meta.at.getSeconds())}`;
	const out = `## ${time} ${meta.device}${meta.dryRun ? ' (dry run)' : ''}\n\n`;
	if (outcome instanceof Error) return `${out}- sync stopped: ${outcome.message}\n\n`;

	const failed = new Map(outcome.errors.map((e) => [e.path, e.message]));
	const lines = outcome.actions
		.filter((a) => a.type !== 'conflict' && !outcome.conflicts.includes(a.path))
		.map((a) => `- ${a.type}: ${a.path}${failed.has(a.path) ? ` — FAILED: ${failed.get(a.path)}` : ''}`);
	for (const c of outcome.conflicts) lines.push(`- conflict, waiting for a decision: ${c}`);
	if (lines.length === 0) lines.push('- nothing to do');
	return `${out}${lines.join('\n')}\n\n`;
}
