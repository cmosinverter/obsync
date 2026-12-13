/** Trims whitespace and trailing slashes so paths can be appended with a single "/". */
export function normalizeServerUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

/** Percent-encodes each segment of a slash-separated relative path. */
export function encodePath(path: string): string {
	return path.split('/').map(encodeURIComponent).join('/');
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Returns why the server URL can't be used, or null if it can.
 * Only HTTPS is allowed, except plain HTTP to this machine (the local test server).
 */
export function checkServerUrl(url: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return 'Not a valid URL; expected something like https://nas.example.com:5006';
	}
	if (parsed.protocol === 'https:') return null;
	if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) return null;
	return 'The server URL must use HTTPS';
}
