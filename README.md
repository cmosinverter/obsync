# Obsync

Obsidian plugin that syncs vaults between iPhone and Windows through a WebDAV server (Synology NAS).
Design, stages and acceptance criteria: see the plan doc.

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
