# Drive on Demand

**Your Google Drive inside Obsidian, on every device, iPhone and iPad included.**

Browse your whole Drive from a side panel, keep only what you need on the device, and edit it: changes go both ways automatically.

**Free for now.** No payment, no account other than Google.

## Get started

1. **Install**: Settings → Community plugins → Browse → search **Drive on Demand** → Install → Enable.
2. **Connect**: Settings → Drive on Demand → **Connect my account**, sign in with Google, then copy the address of the page Google sends you to (it starts with `http://127.0.0.1` and does not load) and paste it in the plugin.
3. **Open the panel**: tap the cloud icon in the ribbon.
4. **Use it**:
   - Tap a file to open it. If it is only on the drive, it downloads first.
   - Long-press (mobile) or right-click (desktop) a file or folder to keep it offline or free up space.
   - Notes you create in a folder that exists on the drive are uploaded automatically.

The banner at the top of the panel always tells you where things stand: up to date, changes waiting to be sent, offline, or what to do if something fails.

## Status marks

| Mark | Meaning |
|---|---|
| ☁ cloud | On the drive only |
| ✓ check | Synced on this device |
| ✓ dashed | Partly synced folder |
| ↑ arrow | On this device only; tap ↑ to upload it |

## What it does

- **Two-way sync**: edits, new files, renames, moves and deletions follow in both directions, PDFs and images included.
- **Works offline**: changes made without a connection are sent when you are back online.
- **Never loses data**: deletions go to a trash (Drive's or the vault's). If a file changed on both sides, the drive version is kept aside, and you choose which to keep from the conflicts screen.
- **Repair**: one tap checks every synced item against the drive and sets everything straight.
- **Google Docs, Sheets and Slides**: synced as link notes that open the native editor.
- **Working folder**: use any Drive sub-folder as the root of your vault.
- **English and French**, following your Obsidian language.

## Network use and privacy

The plugin talks to these services only:

- **Google sign-in** (`accounts.google.com`, `oauth2.googleapis.com`), to connect your account and renew your access. Sign-in happens on your device: after allowing access, Google sends your browser to a local address (`http://127.0.0.1…`) that does not load; you paste that address back into the plugin.
- **Google Drive API** (`googleapis.com`), to list, download and upload the files you choose.
- **Real-IT sign-in service** (`obsidian-drive-on-demand-server.real-it.org`), only in two cases: renewing a connection made before 1.11.0 (until you reconnect), and the advanced mode with your own Google Cloud project, where it only redirects the sign-in back to Obsidian. It never receives your notes or files.

No telemetry, no ads. Details: [Privacy policy](PRIVACY.md).

**Account**: a Google account is required.

**Advanced**: connect your own Google Cloud project: [docs/setup-byo.md](docs/setup-byo.md).

## Build from source

```bash
npm install
npm run build   # main.js
npm test
```

## License

[GNU AGPL-3.0](LICENSE) © Real-IT (Loïc Bertrand). You may use, study and modify the code; any redistributed or derived version must be published under the same license, with its source. Versions up to 1.10.1 were released under MIT.

Support: this repository's issue tracker · <https://real-it.org/drive-on-demand>
