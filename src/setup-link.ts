// Carries the settings from one device to another as an obsidian:// link, shown as a QR code.
import type { ObsyncSettings } from './settings';
import { checkServerUrl, normalizeServerUrl } from './url';

/** obsidian://obsync-setup?... opens the plugin on the other device. */
export const SETUP_ACTION = 'obsync-setup';

/**
 * What goes along. Left out on purpose: deviceId (two devices with one id would ignore each
 * other's sync lock), deviceName and dryRun, which belong to one device.
 */
const SHARED = [
	'serverUrl',
	'username',
	'remoteVault',
	'vaultId',
	'syncOnOpen',
	'syncIntervalMinutes',
	'syncAfterEditSeconds',
	'excludePatterns',
	'syncLog',
	'deletePercent',
	'deleteCount',
] as const;

export type SharedSettings = Pick<ObsyncSettings, (typeof SHARED)[number]>;

export interface Setup {
	settings: SharedSettings;
	/** Only in encrypted links. */
	password?: string;
}

/** The link can't be used; the message says why. */
export class SetupLinkError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SetupLinkError';
	}
}

const DAMAGED = 'This setup link is incomplete or damaged. Show the QR code again and use the new one.';
const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	try {
		return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
	} catch {
		throw new SetupLinkError(DAMAGED);
	}
}

/** No 0/O, 1/I/L: the code is read off one screen and typed on another. 31^12 is about 59 bits. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** A random code such as "7KQ2-M9XD-4TRH" that unlocks an encrypted link. */
export function newSetupCode(): string {
	let code = '';
	while (code.length < 12) {
		for (const b of crypto.getRandomValues(new Uint8Array(24))) {
			// Bytes past the last full multiple are dropped, so every character is equally likely.
			if (b < 248 && code.length < 12) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
		}
	}
	return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

async function deriveKey(code: string, salt: Uint8Array<ArrayBuffer>, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
	const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
	const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(clean), 'PBKDF2', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		[usage],
	);
}

/** The link without the password; anyone who sees it can read the server address and username. */
export function createSetupLink(settings: ObsyncSettings): string {
	return `obsidian://${SETUP_ACTION}?d=${toBase64Url(encodePayload(settings))}`;
}

/** The link with the password, encrypted with the code. */
export async function createEncryptedSetupLink(settings: ObsyncSettings, password: string, code: string): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const key = await deriveKey(code, salt, 'encrypt');
	const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encodePayload(settings, password)));
	const all = new Uint8Array(SALT_BYTES + IV_BYTES + sealed.length);
	all.set(salt);
	all.set(iv, SALT_BYTES);
	all.set(sealed, SALT_BYTES + IV_BYTES);
	return `obsidian://${SETUP_ACTION}?e=${toBase64Url(all)}`;
}

function encodePayload(settings: ObsyncSettings, password?: string): Uint8Array<ArrayBuffer> {
	const shared = Object.fromEntries(SHARED.map((k) => [k, settings[k]]));
	return new TextEncoder().encode(JSON.stringify({ v: 1, s: shared, ...(password === undefined ? {} : { p: password }) }));
}

/** The query parameters of a setup link, from Obsidian's handler or from pasted text. */
export interface SetupParams {
	d?: string;
	e?: string;
}

export function parseSetupLink(text: string): SetupParams {
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		throw new SetupLinkError('This is not an Obsync setup link.');
	}
	if (url.protocol !== 'obsidian:' || !text.trim().startsWith(`obsidian://${SETUP_ACTION}?`)) {
		throw new SetupLinkError('This is not an Obsync setup link.');
	}
	return { d: url.searchParams.get('d') ?? undefined, e: url.searchParams.get('e') ?? undefined };
}

export const needsCode = (params: SetupParams) => params.e !== undefined;

/** Decodes and checks a link. Any web page can open one, so nothing in it is trusted. */
export async function readSetup(params: SetupParams, code = ''): Promise<Setup> {
	if (params.e !== undefined) {
		const all = fromBase64Url(params.e);
		if (all.length <= SALT_BYTES + IV_BYTES) throw new SetupLinkError(DAMAGED);
		const key = await deriveKey(code, all.slice(0, SALT_BYTES), 'decrypt');
		let plain: ArrayBuffer;
		try {
			const iv = all.slice(SALT_BYTES, SALT_BYTES + IV_BYTES);
			plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, all.slice(SALT_BYTES + IV_BYTES));
		} catch {
			throw new SetupLinkError('Wrong code, or the link is damaged.');
		}
		return decodePayload(plain);
	}
	if (params.d !== undefined) return { settings: decodePayload(fromBase64Url(params.d).buffer).settings };
	throw new SetupLinkError(DAMAGED);
}

function decodePayload(bytes: ArrayBuffer): Setup {
	let raw: { v?: unknown; s?: Record<string, unknown>; p?: unknown } | null;
	try {
		raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as typeof raw;
	} catch {
		throw new SetupLinkError(DAMAGED);
	}
	const s = raw?.s;
	if (!raw || !s || typeof s !== 'object') throw new SetupLinkError(DAMAGED);
	if (raw.v !== 1) throw new SetupLinkError('This setup link was made by a newer Obsync. Update Obsync on this device first.');

	const text = (key: string) => {
		const v = s[key];
		if (typeof v !== 'string') throw new SetupLinkError(DAMAGED);
		return v;
	};
	const flag = (key: string) => {
		const v = s[key];
		if (typeof v !== 'boolean') throw new SetupLinkError(DAMAGED);
		return v;
	};
	const count = (key: string) => {
		const v = s[key];
		if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new SetupLinkError(DAMAGED);
		return v;
	};

	const serverUrl = normalizeServerUrl(text('serverUrl'));
	const problem = checkServerUrl(serverUrl);
	if (problem) throw new SetupLinkError(`The link can't be used. ${problem}`);
	const remoteVault = text('remoteVault');
	// One folder name, as createVault allows.
	if (!remoteVault || /[/\\]/.test(remoteVault) || remoteVault.startsWith('.')) throw new SetupLinkError(DAMAGED);

	return {
		settings: {
			serverUrl,
			username: text('username'),
			remoteVault,
			vaultId: text('vaultId'),
			syncOnOpen: flag('syncOnOpen'),
			syncIntervalMinutes: count('syncIntervalMinutes'),
			syncAfterEditSeconds: count('syncAfterEditSeconds'),
			excludePatterns: text('excludePatterns'),
			syncLog: flag('syncLog'),
			deletePercent: count('deletePercent'),
			deleteCount: count('deleteCount'),
		},
		password: typeof raw.p === 'string' ? raw.p : undefined,
	};
}
