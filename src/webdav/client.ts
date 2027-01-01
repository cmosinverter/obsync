import { encodePath } from '../url';
import { parseMultistatus, type RemoteEntry } from './propfind';
import type { HttpResponse, Transport } from './transport';

export type { RemoteEntry } from './propfind';

export class WebDavError extends Error {
	constructor(
		readonly method: string,
		readonly path: string,
		readonly status: number,
		/** The server's explanation from the response body, as plain text (may be empty). */
		readonly detail = '',
	) {
		super(`WebDAV ${method} ${path || '/'} failed: HTTP ${status}${detail ? ` (${detail})` : ''}`);
		this.name = 'WebDavError';
	}
}

/** Plain text of an error response body (HTML or XML), shortened. */
function errorDetail(body: ArrayBuffer): string {
	const text = new TextDecoder()
		.decode(body)
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]*>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

export interface WebDavClientOptions {
	/** Every path given to the client is relative to this URL, e.g. https://nas:5006/obsidian/vault */
	baseUrl: string;
	username: string;
	password: string;
	transport: Transport;
}

const PROPFIND_BODY =
	'<?xml version="1.0" encoding="utf-8"?>' +
	'<d:propfind xmlns:d="DAV:"><d:prop>' +
	'<d:resourcetype/><d:getcontentlength/><d:getetag/><d:getlastmodified/>' +
	'</d:prop></d:propfind>';

function basicAuth(username: string, password: string): string {
	const bytes = new TextEncoder().encode(`${username}:${password}`);
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return `Basic ${btoa(binary)}`;
}

function cleanPath(path: string): string {
	return path.replace(/^\/+|\/+$/g, '');
}

/** Minimal WebDAV client: PROPFIND, GET, PUT, DELETE, MKCOL, MOVE. */
export class WebDavClient {
	private readonly baseUrl: string;
	private readonly basePath: string;
	private readonly auth: string;
	private readonly transport: Transport;

	constructor(options: WebDavClientOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, '');
		this.basePath = new URL(this.baseUrl).pathname;
		this.auth = basicAuth(options.username, options.password);
		this.transport = options.transport;
	}

	/** The children of a folder ("" = the base folder). */
	async list(dir: string): Promise<RemoteEntry[]> {
		const path = cleanPath(dir);
		const res = await this.propfind(path, '1');
		const entries = this.parse(res, path);
		// The folder itself is always listed; without it the answer is about something else.
		if (!entries.some((e) => e.path === path)) {
			throw new WebDavError('PROPFIND', path, res.status, 'the answer does not include the folder itself');
		}
		return entries.filter((e) => e.path !== path);
	}

	/** The entry at path, or null if nothing is there. */
	async stat(path: string): Promise<RemoteEntry | null> {
		const clean = cleanPath(path);
		const res = await this.request('PROPFIND', clean, {
			headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
			body: PROPFIND_BODY,
			allow: [404],
		});
		if (res.status === 404) return null;
		return this.parse(res, clean).find((e) => e.path === clean) ?? null;
	}

	async get(path: string): Promise<ArrayBuffer> {
		return (await this.request('GET', cleanPath(path))).body;
	}

	/** Creates or overwrites a file. The parent folder must exist. */
	async put(path: string, data: string | ArrayBuffer): Promise<void> {
		await this.request('PUT', cleanPath(path), {
			headers: { 'Content-Type': 'application/octet-stream' },
			body: data,
		});
	}

	/** Deletes a file, or a folder with everything in it. */
	async delete(path: string): Promise<void> {
		await this.request('DELETE', cleanPath(path));
	}

	/** Creates one folder; its parent must exist. */
	async mkdir(path: string): Promise<void> {
		await this.request('MKCOL', cleanPath(path), { trailingSlash: true });
	}

	/** Creates the folder and any missing parents; existing folders are fine. */
	async ensureDir(path: string): Promise<void> {
		const parts = cleanPath(path).split('/').filter(Boolean);
		for (let i = 1; i <= parts.length; i++) {
			// 405 Method Not Allowed = something already exists at that path.
			await this.request('MKCOL', parts.slice(0, i).join('/'), { trailingSlash: true, allow: [405] });
		}
	}

	/** Moves or renames. Fails with 412 if the destination exists and overwrite is false. */
	async move(from: string, to: string, options: { overwrite?: boolean } = {}): Promise<void> {
		await this.request('MOVE', cleanPath(from), {
			headers: {
				Destination: this.url(cleanPath(to)),
				Overwrite: options.overwrite ? 'T' : 'F',
			},
		});
	}

	private propfind(path: string, depth: '0' | '1'): Promise<HttpResponse> {
		return this.request('PROPFIND', path, {
			headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' },
			body: PROPFIND_BODY,
			trailingSlash: depth === '1',
		});
	}

	private url(path: string, trailingSlash = false): string {
		const encoded = path ? `/${encodePath(path)}` : '';
		return `${this.baseUrl}${encoded}${trailingSlash ? '/' : ''}`;
	}

	/** Any answer but a complete 207 listing throws, e.g. a proxy's or login page sent with 200. */
	private parse(res: HttpResponse, path: string): RemoteEntry[] {
		if (res.status !== 207) {
			throw new WebDavError('PROPFIND', path, res.status, 'expected a 207 WebDAV listing');
		}
		try {
			return parseMultistatus(new TextDecoder().decode(res.body), this.basePath);
		} catch (e) {
			throw new WebDavError('PROPFIND', path, res.status, e instanceof Error ? e.message : String(e));
		}
	}

	private async request(
		method: string,
		path: string,
		options: {
			headers?: Record<string, string>;
			body?: string | ArrayBuffer;
			trailingSlash?: boolean;
			/** Non-2xx statuses the caller handles itself. */
			allow?: number[];
		} = {},
	): Promise<HttpResponse> {
		const res = await this.transport({
			url: this.url(path, options.trailingSlash),
			method,
			headers: { Authorization: this.auth, ...options.headers },
			body: options.body,
		});
		const ok = res.status >= 200 && res.status < 300;
		if (!ok && !options.allow?.includes(res.status)) {
			throw new WebDavError(method, path, res.status, errorDetail(res.body));
		}
		return res;
	}
}
