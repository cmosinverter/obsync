// Node fetch stand-in for Obsidian's requestUrl, used to drive the client against a real server.
import type { HttpRequest, HttpResponse } from '../../src/webdav/transport';

export async function fetchTransport(req: HttpRequest): Promise<HttpResponse> {
	const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
	const headers: Record<string, string> = {};
	res.headers.forEach((v, k) => (headers[k] = v));
	return { status: res.status, headers, body: await res.arrayBuffer() };
}
