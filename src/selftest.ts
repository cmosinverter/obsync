import { SELFTEST_PREFIX } from './sync/exclude';
import { runSync, SyncAbortedError, type SyncOptions, type SyncResult } from './sync/engine';
import type { LocalFs } from './sync/local';
import { acquireLock } from './sync/lock';
import { makeExcluder } from './sync/exclude';
import { MemoryFs } from './sync/memory-fs';
import { listRemoteFiles } from './sync/remote-walk';
import { adoptFolder, checkVaultIdentity, createVault } from './sync/vault-identity';
import { PrefixedFs } from './sync/prefixed-fs';
import { loadConflict, resolveConflict } from './sync/resolve';
import { deleteStateStore, openStateStore, type StateStore } from './sync/state';
import type { WebDavClient } from './webdav/client';
import type { DiagLine } from './diagnose';

export interface SelfTestOptions {
	/** The whole local vault; the test only touches one temporary folder in it. */
	local: () => LocalFs;
	/** A client rooted at the given folder, relative to the shared folder. */
	client: (dir: string) => WebDavClient;
	/** Rooted at the shared folder: creates and removes the test folder. */
	root: WebDavClient;
	/** Deletes the temporary folder from the local vault. */
	removeLocalFolder: (folder: string) => Promise<void>;
	/** Pauses; tests pass one that doesn't wait. */
	wait?: (ms: number) => Promise<void>;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const bytes = (text: string) => enc.encode(text).buffer;

class Check extends Error {}
function expect(ok: boolean, message: string): void {
	if (!ok) throw new Check(message);
}
function clean(r: SyncResult, what: string): SyncResult {
	if (r.errors.length) throw new Check(`${what}: ${r.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
	return r;
}

/**
 * Runs the real sync engine on this device (its vault, network stack and IndexedDB) against
 * the server, with a simulated second device, in temporary folders on both sides. Each check
 * builds on the previous ones. Everything is removed afterwards.
 */
export async function runSelfTest(options: SelfTestOptions): Promise<DiagLine[]> {
	const lines: DiagLine[] = [];
	const wait = options.wait ?? ((ms: number) => new Promise<void>((r) => window.setTimeout(r, ms)));
	const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const dir = `${SELFTEST_PREFIX}${id}`;
	const dbA = `obsync-selftest-a-${id}`;
	const dbB = `obsync-selftest-b-${id}`;
	const remote = options.client(dir);
	const localA = new PrefixedFs(options.local(), dir);
	const localB = new MemoryFs();
	let stateA: StateStore | undefined;
	let stateB: StateStore | undefined;

	const step = async (text: string, fn: () => Promise<void>) => {
		try {
			await fn();
			lines.push({ text, result: 'ok' });
		} catch (e) {
			lines.push({ text, result: e instanceof Error ? e.message : String(e) });
		}
	};

	try {
		await options.root.ensureDir(dir);
		stateA = await openStateStore(dbA);
		stateB = await openStateStore(dbB);
		const sA = stateA;
		const sB = stateB;
		const ctxA = { local: localA, client: remote, state: sA, deviceName: 'self-test (this device)', deviceId: `${id}-a` };
		const ctxB = { local: localB, client: remote, state: sB, deviceName: 'self-test (other device)', deviceId: `${id}-b` };
		const syncA = (o: Partial<SyncOptions> = {}) => runSync({ ...ctxA, ...o });
		const syncB = (o: Partial<SyncOptions> = {}) => runSync({ ...ctxB, ...o });
		const remoteText = async (p: string) => dec.decode(await remote.get(p));
		const localText = async (p: string) => dec.decode(await localA.read(p));

		lines.push({ text: 'This device → server' });
		await step('Upload new files (text, non-ASCII path, binary)', async () => {
			await localA.write('a.md', bytes('alpha'));
			await localA.write('筆記/b c.md', bytes('beta'));
			await localA.write('img.bin', new Uint8Array([0, 1, 2, 255]).buffer);
			await localA.write('keep.md', bytes('keep'));
			clean(await syncA(), 'sync');
			expect((await remoteText('a.md')) === 'alpha', 'a.md is not on the server');
			expect((await remoteText('筆記/b c.md')) === 'beta', '筆記/b c.md is not on the server');
			expect(new Uint8Array(await remote.get('img.bin'))[3] === 255, 'img.bin differs on the server');
		});
		await step('A second sync has nothing to do', async () => {
			const r = clean(await syncA(), 'sync');
			expect(r.actions.length === 0, `planned ${r.actions.map((a) => `${a.type} ${a.path}`).join(', ')}`);
		});
		await step('Upload an edit', async () => {
			await localA.write('a.md', bytes('alpha, edited'));
			clean(await syncA(), 'sync');
			expect((await remoteText('a.md')) === 'alpha, edited', 'the server still has the old version');
		});

		await step('Nothing to do a few seconds after an upload (server ETag settles)', async () => {
			await localA.write('settle.md', bytes('settle'));
			clean(await syncA(), 'sync');
			// Apache's ETag for a file written within the last second is weak, W/"x"; later it is "x".
			await wait(2000);
			const r = clean(await syncA(), 'sync');
			expect(r.actions.length === 0, `planned ${r.actions.map((a) => `${a.type} ${a.path}`).join(', ')}`);
		});

		lines.push({ text: 'Other device → this device' });
		await step('The other device gets everything', async () => {
			clean(await syncB(), 'other device sync');
			expect(localB.text('a.md') === 'alpha, edited', 'other device has the wrong a.md');
		});
		await step('Download an edit from the other device', async () => {
			localB.set('筆記/b c.md', 'beta, edited elsewhere');
			clean(await syncB(), 'other device sync');
			clean(await syncA(), 'sync');
			expect((await localText('筆記/b c.md')) === 'beta, edited elsewhere', 'this device has the old version');
		});
		await step('Download a new file from the other device', async () => {
			localB.set('new/from-other.md', 'hello');
			clean(await syncB(), 'other device sync');
			clean(await syncA(), 'sync');
			expect((await localText('new/from-other.md')) === 'hello', 'the file did not arrive');
		});

		lines.push({ text: 'Deletions' });
		await step('Delete here: the server copy goes to .sync/trash', async () => {
			await localA.trash('img.bin');
			clean(await syncA(), 'sync');
			expect((await remote.stat('img.bin')) === null, 'img.bin is still on the server');
			const trash = await remote.list('.sync/trash');
			expect(trash.length > 0, 'nothing in .sync/trash');
		});
		await step('Deleted on the other device: goes to this vault’s trash', async () => {
			localB.remove('new/from-other.md');
			clean(await syncB(), 'other device sync');
			clean(await syncA(), 'sync');
			expect((await localA.stat('new/from-other.md')) === null, 'still on this device');
		});

		lines.push({ text: 'Conflicts' });
		await step('Edited on both sides: reported, neither side changed', async () => {
			localB.set('a.md', 'other device version');
			clean(await syncB(), 'other device sync');
			await localA.write('a.md', bytes('this device version, longer'));
			const r = clean(await syncA(), 'sync');
			expect(r.conflicts.includes('a.md'), 'no conflict reported');
			expect((await localText('a.md')) === 'this device version, longer', 'this device’s version changed');
			expect((await remoteText('a.md')) === 'other device version', 'the server version changed');
		});
		await step('Keep both: one file with both versions, on both sides', async () => {
			await resolveConflict(ctxA, await loadConflict(ctxA, 'a.md'), { kind: 'keepBoth' });
			const merged = await localText('a.md');
			expect(merged.includes('this device version') && merged.includes('other device version'), 'not both versions');
			expect((await remoteText('a.md')) === merged, 'the server has something else');
			clean(await syncB(), 'other device sync');
			expect(localB.text('a.md') === merged, 'the other device did not get it');
			const files = await localA.list();
			expect(!files.some((f) => f.path.includes('conflict')), 'a conflict file was created');
		});

		lines.push({ text: 'Settings' });
		await step('Exclusion patterns: excluded files stay put on both sides', async () => {
			await localA.write('Private/secret.md', bytes('secret'));
			const r = clean(await syncA({ exclude: makeExcluder('Private/') }), 'sync');
			expect(!r.actions.some((a) => a.path.startsWith('Private/')), 'Private/ was synced');
			expect((await remote.stat('Private/secret.md')) === null, 'Private/secret.md reached the server');
			await localA.trash('Private/secret.md');
		});
		await step('Vault identity: new vault gets .vault.json; another vault’s id stops the sync', async () => {
			const info = await createVault(remote, 'vault 中', 'self-test', new Date());
			const vault = options.client(`${dir}/vault 中`);
			expect((await checkVaultIdentity(vault, info.id)).id === info.id, 'own id refused');
			await checkVaultIdentity(vault, 'not-this-one').then(
				() => expect(false, 'a different id was accepted'),
				(e) => expect(e instanceof SyncAbortedError, `wrong error: ${String(e)}`),
			);
			await remote.ensureDir('old folder');
			const adopted = await adoptFolder(options.client(`${dir}/old folder`), 'old folder', 'self-test', new Date());
			expect((await adoptFolder(options.client(`${dir}/old folder`), 'x', 'y', new Date())).id === adopted.id, 'adopting twice gave two ids');
		});

		lines.push({ text: 'Safety' });
		await step('Refuses to sync while another device holds the lock', async () => {
			const other = await acquireLock(remote, { deviceId: `${id}-c`, deviceName: 'self-test lock holder' }, () => Date.now());
			try {
				await syncA().then(
					() => expect(false, 'the sync ran anyway'),
					(e) => expect(e instanceof SyncAbortedError, `wrong error: ${String(e)}`),
				);
			} finally {
				await other.release();
			}
		});
		await step('Dry run changes nothing', async () => {
			await localA.write('keep.md', bytes('keep, edited for the dry run'));
			const r = clean(await syncA({ dryRun: true }), 'dry run');
			expect(r.actions.some((a) => a.type === 'upload' && a.path === 'keep.md'), 'the upload was not planned');
			expect((await remoteText('keep.md')) === 'keep', 'the server changed');
			clean(await syncA(), 'sync');
			expect((await remoteText('keep.md')) === 'keep, edited for the dry run', 'the real sync did not upload');
		});
		await step('Emptying the server asks first; declining changes nothing', async () => {
			const before = (await localA.list()).map((f) => f.path);
			for (const p of before) await localA.trash(p);
			const left = (await localA.list()).map((f) => f.path);
			const onServer = [...(await listRemoteFiles(remote)).keys()];
			let asked = false;
			await syncA({ confirmDeletes: async () => ((asked = true), false) }).then(
				(r) =>
					expect(
						false,
						`the sync ran anyway. Trashed here: ${before.join(', ') || '-'}; still listed here: ${left.join(', ') || '-'}; ` +
							`on the server: ${onServer.join(', ') || '-'}; planned: ${r.actions.map((a) => `${a.type} ${a.path}`).join(', ') || '-'}`,
					),
				(e) => expect(e instanceof SyncAbortedError, `wrong error: ${String(e)}`),
			);
			expect(asked, 'did not ask');
			expect((await remoteText('keep.md')).startsWith('keep'), 'the server lost files');
		});
	} catch (e) {
		lines.push({ text: 'Setup failed', result: e instanceof Error ? e.message : String(e) });
	} finally {
		stateA?.close();
		stateB?.close();
		await deleteStateStore(dbA).catch(() => undefined);
		await deleteStateStore(dbB).catch(() => undefined);
		await options.root.delete(dir).catch(() => undefined);
		await options.removeLocalFolder(dir).catch(() => undefined);
	}
	return lines;
}
