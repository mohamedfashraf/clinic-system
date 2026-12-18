# Clinic Manager

A Windows desktop app for a plastic surgery clinic: patients, visits/purchases, product
inventory (with lots, expiry and "open a new box"), PDF receipts in Arabic or English,
appointments, before/after photos and reports. Everything is stored **encrypted on the clinic PC**.

## Folders
- `windows/`: the Windows desktop app (Electron + React). Run every `npm` command below from this folder.
- `ios/`: the iPhone / iPad app. It runs the same screens and engine, and joins the clinic through the online sync.
- `relay/`: the online sync service (Cloudflare Worker) both apps use.
- `docs/`: plans and notes.

## Features
- **Login** with username/password, Doctor (admin) and Staff roles (staff only view inventory; their sales subtract from it), lockout after 5 wrong tries, auto-lock when idle.
- **Forgot password**: a recovery code is shown once at setup (print it!). It resets the password offline.
- **Encrypted database** (SQLCipher, AES-256). Photos are encrypted too.
- **Inventory by box**: receive boxes with lot and expiry, open a box, and sales use the opened box first
  (then auto-open the nearest-expiry box). Each patient's record shows which lot was used.
- **Receipts**: on every sale or payment a PDF receipt (Arabic or English) with the products used,
  paid now, remaining and patient balance. View it in the app, open/print it, email it to the doctor
  automatically (Gmail app password), or send it on WhatsApp.
- **Export / import** the whole database as an encrypted `.clinicbak` file protected by a **separate export password**.
- **Automatic daily backups**, plus backups before every update and import.
- **Auto-update** from GitHub Releases.
- Arabic (RTL) / English, dark mode, Ctrl+K patient search, USB barcode scanner support.

## Development
```bash
cd windows
npm install
npm run dev          # run the app with hot reload
npm test             # unit tests
npm run typecheck
npm run build && npm run smoke   # end-to-end test of the real app (writes to .smoke-data)
```
> Running from VS Code's terminal? It sets `ELECTRON_RUN_AS_NODE=1`, which stops Electron from
> opening a window. Run `npm run dev` from a normal terminal, or unset that variable first.

### Test lab (try the app as a laptop, an iPad and an iPhone)
```bash
cd windows
npm run lab:windows   # the desktop app
npm run lab:ipad      # an iPad (simulator window)
npm run lab:iphone    # an iPhone (simulator window)
npm run lab:all       # all three
npm run lab           # a small panel with a button for each
```
Add `-- live` to see saved changes to the screens at once (e.g. `npm run lab:ipad -- live`), or `-- quick` to skip the
build. The iPad and iPhone are drawn as the device, with the clock, camera, home bar and an on-screen keyboard that comes
up when a field is tapped; ↻ turns the device, ✕ closes it. They run the same engine as the real iPad app.
More: [windows/scripts/lab-sim/README.md](windows/scripts/lab-sim/README.md).
Log in as `doctor` / `secret123`. Everything uses example data in `windows/.lab-data/` (ignored by git): your real
clinic data is never touched. Delete that folder (or press "Start again" in the panel) for fresh example data.

## Releasing an update
1. Bump `"version"` in `windows/package.json` (e.g. `0.2.0`).
2. Commit, then `git tag v0.2.0 && git push --follow-tags`.
3. GitHub Actions (`.github/workflows/release.yml`) builds `Clinic-Manager-Setup-0.2.0.exe` and publishes the release.
4. Installed apps see "Version 0.2.0 is available" and update with one click (a database backup is taken first).

Build the installer locally with `npm run build:win` in `windows/` (output in `windows/dist/`).

The installer is not code-signed, so on first install Windows SmartScreen shows
"Unknown publisher". Click **More info → Run anyway**.

## Where the data lives
`%APPDATA%\Clinic Manager\` holds `clinic.db` (encrypted), `keystore.json` (encrypted keys only), `photos\` and `backups\`.
Receipts go to `Documents\Clinic Manager\Receipts` by default (changeable in Settings, e.g. to a OneDrive folder).
Uninstalling or updating never deletes this data.

## Roadmap
- **Clinic network:** several clinic PCs share the same data live, and the doctor can connect from home over Tailscale. No cloud. See [docs/NETWORK_PLAN.md](docs/NETWORK_PLAN.md).
