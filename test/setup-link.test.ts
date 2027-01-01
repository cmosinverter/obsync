import { describe, expect, it } from 'vitest';
import {
	createEncryptedSetupLink,
	createSetupLink,
	needsCode,
	newSetupCode,
	parseSetupLink,
	readSetup,
	SetupLinkError,
} from '../src/setup-link';
import type { ObsyncSettings } from '../src/settings';
import { qrModules } from '../src/ui/qr';

const settings: ObsyncSettings = {
	serverUrl: 'https://nas.example.com:5006',
	username: 'kevin 中',
	password: 'from data.json',
	remoteVault: '筆記 & notes',
	vaultId: 'id-1',
	syncOnOpen: false,
	syncIntervalMinutes: 15,
	syncAfterEditSeconds: 0,
	excludePatterns: 'Private/\n*.mp4',
	deviceName: 'Desk',
	deviceId: 'device-secret-id',
	dryRun: true,
	syncLog: false,
	deletePercent: 10,
	deleteCount: 5,
};
const { password: _p, deviceName: _n, deviceId: _i, dryRun: _d, ...shared } = settings;

const plainText = (link: string) => new TextDecoder().decode(Buffer.from(parseSetupLink(link).d!, 'base64url'));
const forged = (payload: unknown) => ({ d: Buffer.from(JSON.stringify(payload)).toString('base64url') });

describe('setup link without the password', () => {
	it('carries the shared settings', async () => {
		const params = parseSetupLink(createSetupLink(settings));
		expect(needsCode(params)).toBe(false);
		expect(await readSetup(params)).toEqual({ settings: shared });
	});

	it('leaves out the password and everything that belongs to one device', () => {
		const text = plainText(createSetupLink(settings));
		for (const s of ['from data.json', 'device-secret-id', 'Desk', 'dryRun']) expect(text).not.toContain(s);
	});
});

describe('setup link with the password', () => {
	it('opens with the code, however it is typed', async () => {
		const code = newSetupCode();
		const params = parseSetupLink(await createEncryptedSetupLink(settings, 'pä$$ 密碼', code));
		expect(needsCode(params)).toBe(true);
		for (const typed of [code, code.toLowerCase().replace(/-/g, ''), ` ${code.replace(/-/g, ' ')} `]) {
			expect(await readSetup(params, typed)).toEqual({ settings: shared, password: 'pä$$ 密碼' });
		}
	});

	it('refuses a wrong code and a changed link', async () => {
		const code = newSetupCode();
		const params = parseSetupLink(await createEncryptedSetupLink(settings, 'x', code));
		await expect(readSetup(params, newSetupCode())).rejects.toThrow(/Wrong code/);
		await expect(readSetup(params)).rejects.toThrow(/Wrong code/);
		const bytes = Buffer.from(params.e!, 'base64url');
		bytes[40]! ^= 1;
		await expect(readSetup({ e: bytes.toString('base64url') }, code)).rejects.toThrow(/Wrong code/);
	});

	it('makes a different code each time, without look-alike characters', () => {
		const codes = new Set(Array.from({ length: 200 }, newSetupCode));
		expect(codes.size).toBe(200);
		for (const c of codes) expect(c).toMatch(/^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){2}$/);
	});
});

describe('links that cannot be trusted', () => {
	it.each(['', 'hello', 'https://example.com/?d=abc', 'obsidian://open?vault=x', 'obsidian://obsync-setup-x?d=abc'])(
		'is not a setup link: %s',
		(text) => expect(() => parseSetupLink(text)).toThrow(/not an Obsync setup link/),
	);

	it.each<[string, unknown]>([
		['plain HTTP', { ...shared, serverUrl: 'http://nas.example.com' }],
		['a script URL', { ...shared, serverUrl: 'javascript:alert(1)' }],
		['a path as the vault', { ...shared, remoteVault: '../other' }],
		['a dot folder as the vault', { ...shared, remoteVault: '.sync' }],
		['no vault', { ...shared, remoteVault: '' }],
		['a wrong type', { ...shared, deleteCount: '5' }],
		['a negative number', { ...shared, syncIntervalMinutes: -1 }],
		['a missing field', { serverUrl: shared.serverUrl }],
	])('refuses %s', async (_name, s) => {
		await expect(readSetup(forged({ v: 1, s }))).rejects.toThrow(SetupLinkError);
	});

	it('refuses other versions, cut-off links and empty ones', async () => {
		await expect(readSetup(forged({ v: 2, s: shared }))).rejects.toThrow(/newer Obsync/);
		const d = parseSetupLink(createSetupLink(settings)).d!;
		for (const p of [{ d: d.slice(0, 50) }, { d: '%%' }, { d: '' }, {}, { e: '' }, { e: 'AAAA' }, forged(null)]) {
			await expect(readSetup(p)).rejects.toThrow(SetupLinkError);
		}
	});

	it('drops anything unknown, and a password that was not encrypted', async () => {
		const setup = await readSetup(forged({ v: 1, s: { ...shared, deviceId: 'evil', dryRun: true }, p: 'x' }));
		expect(setup).toEqual({ settings: shared });
	});
});

describe('QR code', () => {
	it('fits an ordinary link, and refuses one too long to scan', async () => {
		const link = await createEncryptedSetupLink(settings, 'a password', newSetupCode());
		expect(qrModules(link)!.length).toBeLessThan(100);
		expect(qrModules(createSetupLink({ ...settings, excludePatterns: 'x'.repeat(2000) }))).toBeNull();
	});
});
