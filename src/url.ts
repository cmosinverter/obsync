/** Trims whitespace and trailing slashes so paths can be appended with a single "/". */
export function normalizeServerUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}
