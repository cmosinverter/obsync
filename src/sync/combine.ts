const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Both versions of a conflicted text file in one text: this device's first, then a
 * labelled divider, then the server's. The user merges them by hand afterwards.
 */
export function combineVersions(localText: string, remoteText: string, deviceName: string, at: Date): string {
	const when =
		`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
		`${pad(at.getHours())}:${pad(at.getMinutes())}`;
	const note =
		`> **Obsync conflict (${when})**: above is the version from ${deviceName}, below is the server's version. ` +
		'Merge them, then delete this note and both divider lines.';
	return `${localText.replace(/\n+$/, '')}\n\n---\n${note}\n---\n\n${remoteText}`;
}
