# Obsync

Obsync syncs Obsidian vaults between your devices through your own WebDAV server, for example a Synology NAS. It runs on desktop and mobile.

Obsync is in beta. Keep a separate backup of any vault you sync with it.

## Requirements

- Obsidian 1.4.0 or later.
- A WebDAV server that every device can reach over HTTPS.
- A folder named `obsidian` directly under the server URL, writable by your WebDAV account. Each folder inside it holds one vault.

Obsync has been tested with Synology's WebDAV Server and with `rclone serve webdav`.

## Installation

Obsync is not in the Community plugins directory yet. To install it with [BRAT](https://github.com/TfTHacker/obsidian42-brat):

1. Install and enable BRAT from **Settings → Community plugins**.
2. Run the command **BRAT: Add a beta plugin for testing** and enter `https://github.com/cmosinverter/obsync`.
3. Enable Obsync in **Settings → Community plugins**.

## Setup

In **Settings → Obsync**, enter the server URL, username and password, then press **Test**. Under **Remote vault**, press **Choose…** and pick a folder, or create a new vault. Press **Sync** to run the first sync.

The first sync never deletes anything. Files that exist on only one side are copied to the other side.

### Adding another device

1. On the new device, install and enable Obsync, and keep the vault you want to sync open in Obsidian.
2. On a device that syncs already, press **Show QR code** in **Settings → Obsync**.
3. Scan the code with the new device's camera, open the link in Obsidian, check the server and vault it shows, and confirm.

If scanning doesn't work, use **Copy link**, send the link to the new device and press **Paste link** in its Obsync settings.

By default the code leaves out the password, which you enter on the new device. With **Include the password**, the link is encrypted (AES-256-GCM) and the new device asks for the code shown under the QR code. The device name and id are never carried over.

You can also enter the same details by hand and choose the same remote vault.

## How it works

Obsync remembers each file as it was after the last sync. On the next sync, it compares that record with the file on the device and on the server:

- If only one side changed, Obsync copies the change to the other side. A deletion counts as a change.
- If both sides changed, Obsync leaves the file alone and reports a conflict.
- Deleted files go to a trash: `.trash/` in the vault, or `.sync/trash/` on the server.

A renamed file is synced as a deletion and a new file.

### Conflicts

Conflicts are listed in the Obsync settings, and you can open them with the command **Obsync: Resolve conflicts**. For each file, you can keep this device's version or the server's. For text files, you can also keep both versions in the same file, or merge them by hand.

### Safeguards

- Only one device syncs a vault at a time. While it syncs, the others wait.
- Before a sync deletes many files, Obsync lists them and asks you to confirm. "Many" means more than 20 % of the files, more than 50 files, or every file on one side.
- Each remote vault has an id in `.vault.json`. If the folder on the server no longer holds the vault this device is linked to, the sync stops.
- The command **Obsync: Preview sync** shows what a sync would do without changing anything.

## Settings

**Automatic sync.** By default, Obsync syncs a few seconds after Obsidian opens, when you return to the app, every 10 minutes, and 60 seconds after you stop editing. You can turn each of these off. On mobile, syncing only happens while Obsidian is open.

**Exclusions.** Files and folders whose names start with a dot (including `.obsidian/`) are never synced, and neither is `_sync-log/`. To exclude more, enter one pattern per line:

```
Private/              the Private folder at the vault root
*.pdf                 PDF files anywhere
Attachments/large/**  everything under Attachments/large
```

A pattern that contains `/` is matched from the vault root. Excluded files are not changed on either side.

## Troubleshooting

- `_sync-log/` in the vault has one file per day that records what each sync did.
- **Copy debug log** (in the settings, or as a command) shows recent activity and errors. It never includes your password. It can include your server address and file names, so review it before you share it.
- **Obsync: Run self-test** syncs some test files with the server in a temporary folder and reports each check as passed or failed. The test files are deleted afterwards, except for a few that end up in the vault's `.trash/`.

## Privacy

Obsync connects only to the server you enter in the settings. It collects no data and sends nothing anywhere else. Files are stored on your server as they are, without encryption.

On Obsidian 1.11.4 and later, the password is kept in Obsidian's secret storage. On older versions, it is saved in plain text in the plugin's `data.json`.

## Limitations

- Obsidian settings, themes and plugins (`.obsidian/`) are not synced.
- The trash folders are not emptied automatically.
- A rename that only changes letter case may not be detected.

## Development

```bash
npm install
npm run build     # type-check, bundle, and copy into dev/vault-a and dev/vault-b
npm run dev       # rebuild on change
npm test          # tests, against a local rclone WebDAV server
npm run lint
npm run server    # WebDAV server at http://127.0.0.1:8080 (user test, password test)
```

`npm test` and `npm run server` need `rclone`. The test vaults in `dev/` are preconfigured for the local server.

To release, run `npm version patch`, then `git push --follow-tags`. CI builds the release from the tag. Tags have no `v` prefix.

## License

[0BSD](LICENSE)
