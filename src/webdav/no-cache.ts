import type { HttpRequest } from './transport';

let counter = 0;

/**
 * Keeps the platform's HTTP cache out of WebDAV requests.
 *
 * On iOS, after a GET of a URL, a later MOVE or DELETE of the same URL through requestUrl
 * is refused by Synology with 412 Precondition Failed ("The precondition on the request for
 * this URL evaluated to false"); PROPFIND doesn't cause it. Confirmed on an iPad with the
 * "Diagnose server" command (2026-12-14). Presumably the system HTTP cache adds conditional
 * headers from the cached response; which header is unknown (If-None-Match from curl did not
 * reproduce it). A query that is new on every request never matches a cache entry, and the
 * server ignores it when resolving the path. no-store keeps responses out of the cache.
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
