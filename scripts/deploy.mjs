// Copies the built plugin into the local test vaults under dev/.
// Creates the vaults on first run. Used by esbuild after every build and by `npm run deploy`.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PLUGIN_ID = JSON.parse(readFileSync('manifest.json', 'utf8')).id;
const VAULTS = ['dev/vault-a', 'dev/vault-b'];
const FILES = ['main.js', 'manifest.json', 'styles.css'];

export function deploy() {
	for (const vault of VAULTS) {
		const obsidianDir = join(vault, '.obsidian');
		const pluginDir = join(obsidianDir, 'plugins', PLUGIN_ID);
		mkdirSync(pluginDir, { recursive: true });
		for (const f of FILES) {
			if (existsSync(f)) copyFileSync(f, join(pluginDir, f));
		}
		const enabled = join(obsidianDir, 'community-plugins.json');
		if (!existsSync(enabled)) writeFileSync(enabled, JSON.stringify([PLUGIN_ID]));
		// First deploy only: point the plugin at the local test server (npm run server).
		const settings = join(pluginDir, 'data.json');
		if (!existsSync(settings)) {
			writeFileSync(settings, JSON.stringify({
				serverUrl: 'http://127.0.0.1:8080',
				username: 'test',
				password: 'test',
				remoteVault: 'dev-test',
				deviceName: vault.split('/').pop(),
			}, null, '\t'));
		}
		mkdirSync('dev/remote/obsidian/dev-test', { recursive: true });
		const welcome = join(vault, 'Welcome.md');
		if (!existsSync(welcome)) writeFileSync(welcome, `# ${vault}\n\nTest vault for ${PLUGIN_ID}.\n`);
	}
	console.log(`[deploy] ${PLUGIN_ID} -> ${VAULTS.join(', ')}`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) deploy();
