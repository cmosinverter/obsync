import type { HttpRequest } from './transport';

let counter = 0;

/**
 * Keeps the platform's HTTP cache out of WebDAV requests.
 *
 * On iOS, requestUrl goes through the system HTTP cache: a URL that was read before gets
 * conditional headers (If-None-Match with the cached ETag) added to later requests, even
 * MOVE and DELETE, and the server then refuses them with 412 Precondition Failed.
 * A query that is new on every request never matches a cache entry; WebDAV servers
 * ignore the query when resolving the path. no-store keeps responses out of the cache.
 */
export function withoutHttpCache(req: HttpRequest): HttpRequest {
	const token = `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const sep = req.url.includes('?') ? '&' : '?';
	return {
		...req,
		url: `${req.url}${sep}obsync=${token}`,
		headers: { ...req.headers, 'Cache-Control': 'no-store' },
	};
}
