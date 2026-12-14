import { describe, expect, it } from 'vitest';
import { parseMultistatus, sameEtag } from '../src/webdav/propfind';

// Captured from rclone serve webdav (PROPFIND Depth: 1 on /obsidian/v1/).
const RCLONE_XML = `<?xml version="1.0" encoding="UTF-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/obsidian/v1/</D:href><D:propstat><D:prop><D:resourcetype><D:collection xmlns:D="DAV:"/></D:resourcetype><D:displayname>v1</D:displayname><D:getlastmodified>Sun, 13 Dec 2026 14:39:55 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response><D:response><D:href>/obsidian/v1/a%20b.md</D:href><D:propstat><D:prop><D:resourcetype></D:resourcetype><D:displayname>a b.md</D:displayname><D:getetag>"18f0d722d103d69c422"</D:getetag><D:getcontentlength>1058</D:getcontentlength><D:getlastmodified>Sun, 13 Dec 2026 14:39:55 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;

// Another server's style: lowercase prefix, absolute URL hrefs, a 404 propstat for a missing prop.
const OTHER_XML = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>https://nas.example.com:5006/obsidian/%E7%AD%86%E8%A8%98/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
    <d:propstat><d:prop><d:getetag/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>https://nas.example.com:5006/obsidian/%E7%AD%86%E8%A8%98/%E4%B8%AD%E6%96%87.md</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>12</d:getcontentlength><d:getetag>"abc"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
</d:multistatus>`;

describe('parseMultistatus', () => {
	it('reads paths relative to the base path, decoded, without trailing slash', () => {
		const entries = parseMultistatus(RCLONE_XML, '/obsidian');
		expect(entries.map((e) => e.path)).toEqual(['v1', 'v1/a b.md']);
	});

	it('reads file properties', () => {
		const file = parseMultistatus(RCLONE_XML, '/obsidian')[1];
		expect(file).toEqual({
			path: 'v1/a b.md',
			isDir: false,
			size: 1058,
			etag: '"18f0d722d103d69c422"',
			lastModified: Date.parse('Sun, 13 Dec 2026 14:39:55 GMT'),
		});
	});

	it('marks collections as directories', () => {
		expect(parseMultistatus(RCLONE_XML, '/obsidian')[0]!.isDir).toBe(true);
	});

	it('handles absolute-URL hrefs, any namespace prefix and Chinese names', () => {
		const entries = parseMultistatus(OTHER_XML, '/obsidian');
		expect(entries.map((e) => [e.path, e.isDir])).toEqual([
			['筆記', true],
			['筆記/中文.md', false],
		]);
	});

	it('ignores properties reported in a non-200 propstat', () => {
		expect(parseMultistatus(OTHER_XML, '/obsidian')[0]!.etag).toBeUndefined();
	});
});

describe('sameEtag', () => {
	it('ignores the weak marker', () => {
		expect(sameEtag('W/"10-abc"', '"10-abc"')).toBe(true);
		expect(sameEtag('"10-abc"', 'w/"10-abc"')).toBe(true);
		expect(sameEtag('"10-abc"', '"10-abd"')).toBe(false);
		expect(sameEtag('W/"10-abc"', 'W/"11-abc"')).toBe(false);
	});
});
