# Obsync

Obsync synchronizes Obsidian vaults between devices through a WebDAV server that you run yourself, such as a Synology NAS. It works on desktop and mobile (iOS, iPadOS, Android).

Obsync puts not losing data ahead of speed. It does not sync in real time. Before it changes anything, it compares each file with the state of the last sync. If both sides changed, it asks you what to keep. When it deletes a file, it moves it to a trash instead.

> **Status: beta.** Obsync is in active development. Keep a separate backup of any vault you sync with it.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Setup](#setup)
- [How synchronization works](#how-synchronization-works)
- [Conflicts](#conflicts)
- [Safety measures](#safety-measures)
- [Automatic synchronization](#automatic-synchronization)
- [Excluding files](#excluding-files)
- [Troubleshooting](#troubleshooting)
- [Privacy and network use](#privacy-and-network-use)
- [Known limitations](#known-limitations)
- [Development](#development)
- [License](#license)

## Features

- **Two-way sync** of notes and attachments between any number of devices, through one WebDAV server.
- **Three-way comparison**: each file is compared with its state at the last sync, so Obsync can tell an edit from a deletion, and a deletion from a file that was never synced.
- **Conflict resolution**: if a file changed on two devices, Obsync shows both versions side by side. You can keep either one, keep both in the same file, or merge them by hand. It never creates conflict copies.
- **Soft deletion**: files deleted by sync go to the vault's `.trash` folder on the device, or to `.sync/trash/` on the server.
- **Safeguards**: a lock so only one device syncs a vault at a time, a confirmation before unusually many deletions, an identity check of the remote vault, and a dry-run mode.
- **Automatic sync**: shortly after Obsidian opens, when you return to the app, at a fixed interval, and once you stop editing. Each trigger can be turned off.
- **Diagnostics**: a self-test that runs the full sync flow against your server, a per-day sync log, and a debug log you can copy.

## Requirements

- Obsidian 1.4.0 or later. On 1.11.4 or later, the password is stored in Obsidian's secret storage.
- A WebDAV server reachable over **HTTPS** from every device. Plain HTTP is accepted only for `localhost` and `127.0.0.1`.
- A WebDAV account with read and write access to the folder that holds your vaults.

Obsync is developed and tested against Synology DSM's WebDAV Server package and against `rclone serve webdav`. Other servers that implement WebDAV class 1 (`PROPFIND`, `GET`, `PUT`, `DELETE`, `MKCOL`, `MOVE`) should work.

### Server layout

Vaults are kept in a folder named `obsidian` directly under the server URL. Each folder inside it holds one vault:

```
https://nas.example.com/        ← server URL entered in Obsync
└── obsidian/                   ← on Synology: a shared folder named "obsidian"
    ├── Personal/               ← one vault
    │   ├── .vault.json         ← identity of this vault (created by Obsync)
    │   ├── .sync/              ← lock, trash and temporary uploads (created by Obsync)
    │   └── …your notes…
    └── Work/                   ← another vault
```

The `obsidian` folder must exist and be writable by the account. Obsync creates the vault folders inside it.

**Recommendation:** create a dedicated server account for Obsync. Give it access only to WebDAV and only to the `obsidian` folder.

## Installation

Obsync is not yet listed in Obsidian's Community plugins directory. Until it is, install it with the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin:

1. Open **Settings → Community plugins**. Turn off **Restricted mode**, then install and enable **BRAT**.
2. Open the command palette and run **BRAT: Add a beta plugin for testing**.
3. Enter `https://github.com/cmosinverter/obsync` and confirm.
4. Enable **Obsync** under **Settings → Community plugins**.

BRAT checks for new releases and updates the plugin.

## Setup

Open **Settings → Obsync**:

1. **Connection**: enter the server URL (for example `https://nas.example.com`), the username and the password. Press **Test** to list the vault folders on the server.
2. **Remote vault**: press **Choose…** to pick an existing folder or **+ New vault…** to create one. This links the local vault to that remote vault.
3. Press **Sync** to run the first synchronization.

The first synchronization between a local vault and a remote vault never deletes anything. Files that exist on only one side are copied to the other. If a file exists on both sides with different content, it is reported as a conflict.

To sync another device, install Obsync there, enter the same connection details and choose the same remote vault.

## How synchronization works

Each device keeps a record of every file as it was after the last successful sync. During a sync, Obsync compares three states for every file:

| This device | Server | Result |
|---|---|---|
| changed | unchanged | upload |
| unchanged | changed | download |
| changed | changed | conflict, waiting for your decision |
| deleted | unchanged | the server copy is moved to `.sync/trash/` |
| unchanged | deleted | the local copy is moved to the vault's `.trash/` |
| deleted | changed | the edit wins: download |
| changed | deleted | the edit wins: upload |

Uploads are first written to a temporary file on the server and then moved into place, so other devices never see a half-written file.

A rename is synced as a deletion of the old path plus a new file at the new path.

## Conflicts

A conflict occurs when a file changed both on this device and on the server since the last sync. Obsync leaves both versions untouched and lists the file under **Conflicts** in the settings. You can also run the command **Obsync: Resolve conflicts**.

The conflict window highlights the differences and offers:

- **Keep this device's**: the server version goes to `.sync/trash/`.
- **Keep the server's**: the local version goes to the vault's `.trash/`.
- **Keep both in this file** (text files only): both versions are placed in the same file, separated by a marked divider, for you to merge later.
- **Merge by hand…** (text files only): edit the result directly, with the server version shown for reference.

If either version changes while the window is open, Obsync applies nothing and asks you to sync again.

## Safety measures

- **Sync lock**: while a sync runs, Obsync writes the file `.sync/lock` on the server. Another device that wants to sync the same vault waits and reports which device holds the lock. A lock older than ten minutes is treated as abandoned, since a crash can leave one behind.
- **Deletion confirmation**: Obsync asks before a sync that would delete more than 20 % of the synced files (once more than 5 files are involved), or more than 50 files, or every file on one side. It lists the affected files. If you do not confirm, nothing is changed. You can adjust both limits in the settings.
- **Remote vault identity**: every remote vault holds a `.vault.json` file with a unique id. If the folder no longer holds the vault this device is linked to, the sync stops without changes. This happens, for example, if the folder was emptied, replaced or recreated.
- **Dry run**: the command **Obsync: Preview sync**, or the **Dry run** setting, lists what a sync would do without changing anything.

## Automatic synchronization

These triggers can be changed under **Automatic sync** in the settings:

| Trigger | Default |
|---|---|
| A few seconds after Obsidian opens, and when you return to the app after more than a minute | on |
| At a fixed interval | every 10 minutes |
| After you stop editing | after 60 seconds |

Automatic syncs run only while Obsidian is open and in the foreground. They show a notice only when something needs your attention, such as an error or a conflict.

## Excluding files

The following are never synced:

- every file or folder whose name starts with a dot, such as `.obsidian/`, `.trash/` and `.sync/`;
- the `_sync-log/` folder at the root of the vault.

You can exclude more under **Exclusions** in the settings, one pattern per line:

| Pattern | Excludes |
|---|---|
| `Private/` | the folder `Private` at the root of the vault, with everything inside it |
| `*.pdf` | every PDF, at any depth |
| `Attachments/large/**` | everything under `Attachments/large` |
| `journal/202?-*.md` | matching files in `journal` |

`*` and `?` match within a single file or folder name, and `**` spans folders. A pattern that contains `/` is matched from the root of the vault. A pattern without `/` matches at any depth. Excluded files are left alone on both sides and are never deleted. Lines starting with `#` are comments.

## Troubleshooting

- **Sync log**: each sync is recorded in `_sync-log/<date>.md` in the vault, including what it did and any errors. You can turn it off in the settings.
- **Debug log**: **Settings → Obsync → Troubleshooting → Copy debug log**, or the command **Obsync: Copy debug log**. It shows recent activity and errors, with the plugin version, the platform and the settings. The password is never included. It may contain your server address, username and file names, so review it before sharing it publicly.
- **Self-test**: the command **Obsync: Run self-test** runs the complete sync flow against your server, in a temporary folder on the device and on the server. It covers uploads, downloads, deletions, conflicts, the lock, the dry run and the deletion confirmation, and reports each check as passed or failed. It removes its temporary files when it finishes. A few test files remain in the vault's `.trash/`.
- **Server diagnostics**: the command **Obsync: Diagnose server** tests the server's handling of moves and deletions in a temporary folder.

| Message | Meaning |
|---|---|
| *Wrong username or password, or WebDAV is not allowed for this account.* | The server rejected the credentials (HTTP 401). |
| *The shared folder does not exist or this account cannot access it.* | The `obsidian` folder is missing, or the account has no access to it. |
| *The remote vault folder does not exist on the server.* | Choose the remote vault again in the settings. |
| *Cannot reach the server: …* | Check the server URL and the network connection. The server must be reachable over HTTPS. |
| *… is syncing this vault* | Another device holds the sync lock. Try again in a few minutes. |
| *The remote vault folder has no .vault.json* | The remote folder was emptied or recreated. Choose it again in the settings if this was intended. |

## Privacy and network use

- Obsync connects only to the WebDAV server you configure. It sends no data to any other service and contains no telemetry.
- Your files are transferred over HTTPS and stored unencrypted on your server.
- The password is kept in Obsidian's secret storage on each device (Obsidian 1.11.4 or later). On older versions it is stored in plain text in the plugin's `data.json`.
- Sync records are stored in the device's IndexedDB. The debug log is stored in the plugin's folder.

## Known limitations

- Obsidian settings, themes and plugins (`.obsidian/`) are not synced.
- A rename is synced as a deletion plus a new file. A rename that changes only letter case may not be detected on case-insensitive file systems.
- On mobile, syncing happens only while Obsidian is in the foreground.
- `.sync/trash/` on the server and the vault's `.trash/` are not emptied automatically.
- The lock assumes that the devices' clocks are roughly correct.

## Development

```bash
npm install
npm run build     # type-check and bundle; copies the plugin into dev/vault-a and dev/vault-b
npm run dev       # watch mode
npm test          # unit and integration tests (Vitest, against a local rclone WebDAV server)
npm run lint
npm run server    # local WebDAV server at http://127.0.0.1:8080 (user "test", password "test")
```

`rclone` must be installed for `npm test` and `npm run server`.

To try sync locally, run `npm run server` and `npm run build`. Then open `dev/vault-a` and `dev/vault-b` as vaults in Obsidian and enable Obsync in both. The first build preconfigures them to use the local server and the remote vault `dev-test`. The `dev/` folder is not tracked by git.

Code that runs under the tests must not import `obsidian`: the npm package provides types only.

### Releasing

```bash
npm version patch          # updates package.json, manifest.json and versions.json, and creates the tag
git push --follow-tags     # CI tests, builds and publishes the GitHub release
```

Release tags carry no `v` prefix and must equal the version in `manifest.json`.

## License

[0BSD](LICENSE)
