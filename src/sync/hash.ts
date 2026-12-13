/** SHA-256 of the bytes, as lowercase hex. Uses Web Crypto (available in Obsidian on every platform). */
export async function sha256(data: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
