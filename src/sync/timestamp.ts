const pad = (n: number) => String(n).padStart(2, '0');

/** YYYYMMDD-HHMMSS in local time. */
export function timestamp(d: Date): string {
	return (
		`${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
		`${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
	);
}
