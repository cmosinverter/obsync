import { WebDavError } from './webdav/client';

/** Something the user has to fix in the plugin settings; the message says what. */
export class SettingsError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SettingsError';
	}
}

/** A message a user can act on, for any error from talking to the server. */
export function describeError(e: unknown): string {
	if (e instanceof SettingsError) return e.message;
	if (e instanceof WebDavError) {
		switch (e.status) {
			case 401:
				return 'Wrong username or password, or WebDAV is not allowed for this account.';
			case 403:
				return `No permission for ${e.path || 'the shared folder'}.`;
			case 404:
				return e.path
					? `Not found on the server: ${e.path}`
					: 'The remote vault folder does not exist on the server. Check the Obsync settings.';
			case 405:
				// Synology answers 405 to PROPFIND on a shared folder the account cannot access.
				return e.method === 'PROPFIND'
					? 'The shared folder does not exist or this account cannot access it.'
					: e.message;
			default:
				return e.message;
		}
	}
	return `Cannot reach the server: ${e instanceof Error ? e.message : String(e)}`;
}
