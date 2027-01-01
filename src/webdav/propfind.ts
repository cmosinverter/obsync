/** A file or folder on the server, as PROPFIND reports it. */
export interface RemoteEntry {
	/** Decoded, relative to the client's base path, no leading or trailing slash. */
	path: string;
	isDir: boolean;
	size?: number;
	etag?: string;
	/** Milliseconds since epoch, from getlastmodified. */
	lastModified?: number;
}

const DAV = 'DAV:';

function child(el: Element, name: string): Element | undefined {
	return el.getElementsByTagNameNS(DAV, name)[0];
}

function decodePath(path: string): string {
	return path.split('/').map(decodeURIComponent).join('/');
}

function trimSlashes(path: string): string {
	return path.replace(/^\/+|\/+$/g, '');
}

/**
 * Parses a 207 Multi-Status body. basePath is the URL path the client's paths are relative to,
 * e.g. "/obsidian"; responses outside it are dropped. Throws if the body isn't a complete
 * Multi-Status document: read as an empty listing, it would look like deleted files.
 */
export function parseMultistatus(xml: string, basePath: string): RemoteEntry[] {
	const doc = new DOMParser().parseFromString(xml, 'application/xml');
	// Browsers report malformed XML as a parsererror element, possibly beside what they could read.
	const root = doc.documentElement as Element | null;
	if (
		!root ||
		root.namespaceURI !== DAV ||
		root.localName !== 'multistatus' ||
		doc.getElementsByTagName('parsererror').length > 0
	) {
		throw new Error('not a valid WebDAV listing');
	}
	const base = trimSlashes(decodePath(basePath));
	const entries: RemoteEntry[] = [];

	for (const response of Array.from(doc.getElementsByTagNameNS(DAV, 'response'))) {
		const href = child(response, 'href')?.textContent?.trim();
		if (!href) continue;
		const full = trimSlashes(decodePath(new URL(href, 'http://placeholder').pathname));
		let path: string;
		if (base === '') path = full;
		else if (full === base) path = '';
		else if (full.startsWith(base + '/')) path = full.slice(base.length + 1);
		else continue;

		const entry: RemoteEntry = { path, isDir: false };
		for (const propstat of Array.from(response.getElementsByTagNameNS(DAV, 'propstat'))) {
			const status = child(propstat, 'status')?.textContent ?? '';
			if (!/\s2\d\d\s/.test(` ${status} `)) continue;
			const prop = child(propstat, 'prop');
			if (!prop) continue;

			const type = child(prop, 'resourcetype');
			if (type && child(type, 'collection')) entry.isDir = true;
			const size = child(prop, 'getcontentlength')?.textContent;
			if (size) entry.size = Number(size);
			const etag = child(prop, 'getetag')?.textContent;
			if (etag) entry.etag = etag;
			const modified = child(prop, 'getlastmodified')?.textContent;
			if (modified && !Number.isNaN(Date.parse(modified))) entry.lastModified = Date.parse(modified);
		}
		entries.push(entry);
	}
	return entries;
}

/**
 * Whether two ETags name the same version. Apache (Synology) hands out a weak ETag, W/"x",
 * for a file written within the last second and the strong "x" for the same file later,
 * so the weakness marker is ignored.
 */
export function sameEtag(a: string, b: string): boolean {
	const strip = (e: string) => e.trim().replace(/^W\//i, '');
	return strip(a) === strip(b);
}
