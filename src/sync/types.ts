/** A file in the local vault. */
export interface LocalFile {
	path: string;
	size: number;
	/** Milliseconds since epoch. */
	mtime: number;
	/** SHA-256 hex of the content; filled in only when needed to tell whether the file changed. */
	hash?: string;
}

/** P: both sides of one path as they were right after its last successful sync. */
export interface SyncRecord {
	path: string;
	localSize: number;
	localMtime: number;
	/** SHA-256 hex of the content both sides had. */
	hash: string;
	remoteEtag?: string;
	remoteSize?: number;
	remoteMtime?: number;
}

export type ActionType =
	| 'upload'
	| 'download'
	| 'deleteRemote'
	| 'deleteLocal'
	/** Both sides changed: keep the remote version under a conflict name, upload the local one. */
	| 'conflict'
	/** Both sides have the file but there is no record: same content -> record it, else conflict. */
	| 'compare'
	/** Deleted on both sides: drop the record. */
	| 'forget'
	/** Local mtime moved but content didn't: store the new mtime so it isn't hashed again. */
	| 'updateRecord';

export interface Action {
	type: ActionType;
	path: string;
}
