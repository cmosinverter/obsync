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

## Trying the WebDAV client (stage 2)

- Desktop, against the local server: run `npm run server`, then in Obsync settings use
  server `http://127.0.0.1:8080`, user `test`, password `test`. Create a folder under `dev/remote/obsidian/`
  (e.g. `vault-a`), press **Test** to list it, type it as the remote vault folder, then run the command
  "Obsync: Upload current file to the server" on an open note.
- Against the NAS: server `https://<DDNS domain>:5006` (not the LAN IP: the certificate would not match).
  The remote vault folder must already exist under `/obsidian/`.
- Plain HTTP is refused except to 127.0.0.1 / localhost.
