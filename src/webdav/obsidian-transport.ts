import { requestUrl } from 'obsidian';
import { withoutHttpCache } from './no-cache';
import type { HttpRequest, HttpResponse } from './transport';

/**
 * Transport over Obsidian's requestUrl, which bypasses CORS and supports
 * WebDAV methods on iOS, unlike fetch. Every request skips the HTTP cache (see no-cache.ts).
 */
export function obsidianTransport(req: HttpRequest): Promise<HttpResponse> {
	return obsidianTransportPlain(withoutHttpCache(req));
}

/** requestUrl as it is, without the cache workaround; only for diagnostics. */
export async function obsidianTransportPlain(req: HttpRequest): Promise<HttpResponse> {
	const res = await requestUrl({
		url: req.url,
		method: req.method,
		headers: req.headers,
		body: req.body,
		throw: false,
	});
	const headers: Record<string, string> = {};
	for (const [k, v] of Object.entries(res.headers)) headers[k.toLowerCase()] = v;
	return { status: res.status, headers, body: res.arrayBuffer };
}
