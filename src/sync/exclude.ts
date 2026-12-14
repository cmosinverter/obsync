export const SELFTEST_PREFIX = '_obsync-selftest-';

/**
 * Paths that never take part in sync, on either side:
 * - anything with a segment starting with "." (.obsidian/, .trash/, .sync/, .vault.json, dotfiles);
 *   Obsidian doesn't index these locally, so syncing them would look like deletions;
 * - the sync log folder at the vault root;
 * - self-test folders at the vault root (left behind only if a self-test was interrupted).
 */
export function isExcluded(path: string): boolean {
	const segments = path.split('/');
	if (segments.some((s) => s.startsWith('.'))) return true;
	return segments[0] === '_sync-log' || (segments[0] ?? '').startsWith(SELFTEST_PREFIX);
}
