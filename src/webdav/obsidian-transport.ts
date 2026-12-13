import { requestUrl } from 'obsidian';
import type { HttpRequest, HttpResponse } from './transport';

/**
 * Transport over Obsidian's requestUrl, which bypasses CORS and supports
 * WebDAV methods on iOS, unlike fetch.
 */
export async function obsidianTransport(req: HttpRequest): Promise<HttpResponse> {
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
