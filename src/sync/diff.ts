export interface DiffLine {
	/** both = unchanged; local = only on this device; remote = only on the server. */
	side: 'both' | 'local' | 'remote';
	text: string;
}

/** Above this many line pairs the comparison is skipped (it is quadratic). */
const MAX_CELLS = 4_000_000;

const lines = (s: string) => (s === '' ? [] : s.split(/\r?\n/));

/** Line diff from the server's text to this device's, or null if the texts are too large. */
export function diffLines(remote: string, local: string): DiffLine[] | null {
	const a = lines(remote);
	const b = lines(local);
	if (a.length * b.length > MAX_CELLS) return null;

	// lcs[i][j] = length of the longest common subsequence of a[i..] and b[j..]
	const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
		}
	}

	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			out.push({ side: 'both', text: a[i]! });
			i++;
			j++;
		} else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
			out.push({ side: 'remote', text: a[i++]! });
		} else {
			out.push({ side: 'local', text: b[j++]! });
		}
	}
	while (i < a.length) out.push({ side: 'remote', text: a[i++]! });
	while (j < b.length) out.push({ side: 'local', text: b[j++]! });
	return out;
}
