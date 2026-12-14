# Obsync

Obsidian plugin that syncs vaults between iPhone and Windows through a WebDAV server (Synology NAS).
Design, stages and acceptance criteria: see the plan doc.

## Install on a phone (BRAT)

1. Settings → Community plugins: turn off Restricted mode, install and enable **BRAT**.
2. Command palette → "BRAT: Add a beta plugin for testing" → enter this repository's GitHub URL.
3. BRAT installs the latest release and can update it later.

## Releasing

```bash
npm version patch          # bumps package.json, manifest.json, versions.json; tags e.g. 0.1.1
git push --follow-tags     # CI tests, builds and publishes the release
```

## Development

```bash
npm install
npm run build     # type-check + bundle, then copy into dev/vault-a and dev/vault-b
npm run dev       # watch mode, redeploys on every change
npm test          # unit tests (vitest)
npm run lint
npm run server    # local WebDAV server: http://127.0.0.1:8080/obsidian/  user test / pass test
```

- `dev/` is git-ignored: two test vaults plus `dev/remote/`, the WebDAV server's data.
- `dev/remote/obsidian/` mirrors the NAS's `obsidian` share; each folder under it is one vault.
- Code that must run under unit tests goes in modules that do not import `obsidian`
  (the `obsidian` npm package has types only, no runtime).

First time in Obsidian: "Open folder as vault" → `dev/vault-a`, then Settings → Community plugins →
turn off Restricted mode → enable **Obsync**. After a rebuild, reload the plugin (toggle it off/on) or restart Obsidian.

## Trying sync locally

1. `npm run server`, then `npm run build`. The first deploy writes settings into both test vaults:
   server `http://127.0.0.1:8080`, user/password `test`, remote folder `dev-test` (`dev/remote/obsidian/dev-test/`).
2. Open `dev/vault-a` and `dev/vault-b` in Obsidian (two windows), enable Obsync in each.
3. Edit, add, delete or rename notes in one vault, press the sync button (ribbon) there, then in the other.

Against the NAS: server `https://webdav.<DDNS domain>` (DSM reverse proxy on 443, which forwards to WebDAV on 5006).
Plain HTTP is refused except to 127.0.0.1 / localhost.

In the settings, **Remote vault → Choose…** lists the folders under `/obsidian/` and offers **+ New vault…**.
Each remote vault folder holds a `.vault.json` with its id; a sync stops if the folder no longer holds the vault
this one is linked to. Automatic sync (on open, every N minutes, after edits go quiet) and exclusion patterns are
in the settings too. On Obsidian 1.11.4+ the password is kept in Obsidian's secret storage, not in `data.json`.

On a device, **Obsync: Run self-test** checks the whole sync flow against the server in temporary folders.
