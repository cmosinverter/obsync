const pad = (n: number) => String(n).padStart(2, '0');

/** YYYYMMDD-HHMMSS in local time. */
export function timestamp(d: Date): string {
	return (
		`${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
		`${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
	);
}

/** "dir/name.ext" -> "dir/name.conflict-<device>-<time>.ext" */
export function conflictPath(path: string, device: string, at: Date): string {
	const safeDevice = device.replace(/[\\/:*?"<>|\s]+/g, '-');
	const suffix = `.conflict-${safeDevice}-${timestamp(at)}`;
	const slash = path.lastIndexOf('/');
	const dot = path.lastIndexOf('.');
	if (dot <= slash + 1) return path + suffix;
	return path.slice(0, dot) + suffix + path.slice(dot);
}
