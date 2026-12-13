// Starts a throwaway `rclone serve webdav` for the tests, on a temp directory.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

export const TEST_USER = 'test';
export const TEST_PASS = 'test';
const PORT = 18080;

declare module 'vitest' {
	export interface ProvidedContext {
		webdavRoot: string;
	}
}

function findRclone(): string {
	const winget = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
	if (existsSync(winget)) {
		for (const pkg of readdirSync(winget).filter((d) => d.startsWith('Rclone.Rclone'))) {
			for (const sub of readdirSync(join(winget, pkg))) {
				const exe = join(winget, pkg, sub, 'rclone.exe');
				if (existsSync(exe)) return exe;
			}
		}
	}
	return 'rclone';
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			await fetch(url);
			return;
		} catch {
			await new Promise((r) => setTimeout(r, 100));
		}
	}
	throw new Error(`WebDAV test server did not start at ${url}`);
}

let server: ChildProcess | undefined;
let dir: string | undefined;

export async function setup(project: TestProject) {
	dir = mkdtempSync(join(tmpdir(), 'obsync-webdav-'));
	server = spawn(findRclone(), [
		'serve', 'webdav', dir,
		'--addr', `127.0.0.1:${PORT}`,
		'--user', TEST_USER, '--pass', TEST_PASS,
	], { stdio: 'ignore' });
	server.on('error', (e) => {
		throw new Error(`Cannot start rclone (install: winget install Rclone.Rclone): ${e.message}`);
	});
	const root = `http://127.0.0.1:${PORT}`;
	await waitForServer(root, 10_000);
	project.provide('webdavRoot', root);
}

export function teardown() {
	server?.kill();
	if (dir) rmSync(dir, { recursive: true, force: true });
}
