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

export type Excluder = (path: string) => boolean;

function globToRegex(glob: string): string {
	let re = '';
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === '*' && glob[i + 1] === '*') {
			const before = i === 0 || glob[i - 1] === '/';
			const after = glob[i + 2];
			i++;
			if (before && after === '/') {
				re += '(?:.*/)?';
				i++;
			} else if (before && after === undefined && re.endsWith('/')) {
				re = `${re.slice(0, -1)}(?:/.*)?`;
			} else {
				re += '.*';
			}
		} else if (c === '*') {
			re += '[^/]*';
		} else if (c === '?') {
			re += '[^/]';
		} else {
			re += (c ?? '').replace(/[.+^${}()|[\]\\]/g, '\\$&');
		}
	}
	return re;
}

/**
 * The built-in rules plus the user's patterns, one per line ("#" starts a comment):
 * `*` and `?` stay within a folder name, `**` crosses folders. A pattern containing "/"
 * is matched from the vault root ("Private/" is that folder and everything in it); one
 * without is matched at any depth ("*.pdf"). A folder that matches excludes its contents.
 */
export function makeExcluder(patterns: string): Excluder {
	const res = patterns
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('#'))
		.map((raw) => {
			const anchored = raw.includes('/');
			const p = raw.replace(/^\/+/, '').replace(/\/+$/, '');
			return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${globToRegex(p)}$`);
		});
	return (path) => {
		if (isExcluded(path)) return true;
		if (res.length === 0) return false;
		const segments = path.split('/');
		for (let i = 1; i <= segments.length; i++) {
			const prefix = segments.slice(0, i).join('/');
			if (res.some((re) => re.test(prefix))) return true;
		}
		return false;
	};
}
