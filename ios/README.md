# Clinic Manager for iPhone and iPad

The same app as `windows/`, on iPhone and iPad (iOS 17+). An iPad or iPhone **joins the clinic like another laptop**
(Settings › Laptops › invite, then "Have an invitation? Join my clinic" on the device). It keeps its own full encrypted
copy and works offline.

## How it is made

```
ios/
  app/        the iOS app (Swift, built with xtool): one web view + the engine
  engine/     the engine for iOS: windows/src/main, unchanged, bundled with iOS stand-ins for Node and Electron
  build.sh    builds everything (see below)
```

- **Screens:** the Windows app's screens (`windows/src/renderer`, built to `windows/out/renderer`), served in a web view at
  `app://local/`. They talk to the engine through the same `window.api` (`invoke`, `on`) as on Windows. `window.api.platform`
  is `'ios'` there (the Windows updater is hidden).
- **Engine:** `windows/src/main` runs in iOS's JavaScriptCore. `engine/shims/` stands in for `electron`, `fs`, `path`,
  `os`, `crypto`, `zlib` and `better-sqlite3`; they call native Swift functions (`app/Sources/ClinicManager/*Natives.swift`).
  `engine/native.ts` lists them all: it is the contract between the two sides.
- **Same data format as Windows:** SQLite3 Multiple Ciphers is compiled from the very `sqlite3.c` the Windows app uses
  (`windows/node_modules/better-sqlite3-multiple-ciphers/deps/sqlite3`), numbers are bound as REAL like better-sqlite3, and
  the cryptography is the same (AES-256-GCM, scrypt, HKDF-SHA256, Ed25519, X25519, gzip).
- **Not on iPhone/iPad (yet):** the Windows auto-updater (install the new build instead), sending email (receipts can be
  shared or sent on WhatsApp), choosing folders outside the app, printer lists (iOS shows its own print screen).
  Receipts are in the Files app › Clinic Manager. Backups are exported through the share sheet.

## Build (from Git Bash on the Windows PC)

```bash
bash ios/build.sh          # check that it compiles (debug)
bash ios/build.sh ipa      # ios/dist/ClinicManager.ipa (unsigned)
```

It builds the screens and the engine, copies `ios/app` to Ubuntu (WSL `Ubuntu-24.04`, `/root/ClinicManager`) and runs xtool
there. Never edit the copy in Ubuntu: it is replaced on every build.

**Install on the iPhone/iPad** (plugged in, unlocked, trusted; Apple's service on Windows, see the ios-app skill):

```bash
MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu-24.04 --exec bash -lc 'export USBMUXD_SOCKET_ADDRESS=172.19.32.1:27015; cd /root/ClinicManager && sleep 600 | timeout 600 script -qfec "xtool dev" /root/install.log'
```

A free Apple ID signs the app for 7 days: install again to renew (the clinic's data on the device is kept).

## Checks on this PC (no Mac needed)

```bash
node ios/engine/build.mjs                  # bundle the engine (ios/build/engine.js)
node ios/engine/harness.mjs                # the whole engine in an empty sandbox like iOS: setup, sale, receipt, backup, login
node ios/engine/sync-check.mjs             # a laptop invites, the iPad joins, changes go both ways (local sync service)
node ios/engine/preview.mjs <empty dir>    # screenshots at iPhone and iPad sizes (Edge) in ios/build/shots
```

`engine/fake-native.mjs` fakes the Swift side with Node, function for function. Change both together.
