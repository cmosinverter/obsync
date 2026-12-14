import type { SyncResult } from './engine';

/** One line for the notice shown after a sync. */
export function summarize(result: SyncResult): string {
	const failed = new Set(result.errors.map((e) => e.path));
	const ok = result.actions.filter((a) => !failed.has(a.path));
	const count = (...types: string[]) => ok.filter((a) => types.includes(a.type)).length;

	const parts: string[] = [];
	const up = count('upload');
	const down = count('download');
	const del = count('deleteLocal', 'deleteRemote');
	const counts = [
		up && `uploaded ${up}`,
		down && `downloaded ${down}`,
		del && `deleted ${del}`,
	].filter(Boolean) as string[];
	if (counts.length) {
		const line = counts.join(', ');
		parts.push(`${line[0]!.toUpperCase()}${line.slice(1)}.`);
	}
	if (result.conflicts.length) {
		const n = result.conflicts.length;
		parts.push(`${n} conflict${n > 1 ? 's need' : ' needs'} your decision: ${result.conflicts.join(', ')}`);
	}
	if (result.errors.length) {
		const list = result.errors.map((e) => `${e.path} (${e.message})`).join('; ');
		parts.push(`${result.errors.length} failed: ${list}`);
	}
	return parts.length ? parts.join(' ') : 'Up to date.';
}
