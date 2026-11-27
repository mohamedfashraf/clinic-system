# Future: clinic network (Main PC + connected devices)

> **Status: planned, not implemented.** Written after v0.2.0 as the design for multi-PC use and remote access.
> Read this before starting work on it.
## Context
Clinic Manager (v0.2.0) runs on one PC, with an encrypted SQLite database in `%APPDATA%`. The user wants:
- **several PCs in the clinic** (reception and doctor) working on the **same data at the same time**
- **the doctor connecting from anywhere** (home laptop or phone)
- **live, real-time sharing:** a sale saved on one PC appears instantly on all others
- **no cloud:** the data stays on a clinic PC
- **works when the internet is down** (inside the clinic)
- connections encrypted, with logins and roles

## Design (recommended)
**One "Main PC" (host) holds the database and serves it. Every other device is a "connected" app.**

```
 Reception PC (Main PC)  ── clinic Wi-Fi / LAN ──  Doctor PC (connected app)
   SQLite + receipts + photos                       same screens, live updates
   HTTPS + WebSocket server  ── Tailscale (private network) ── Doctor's laptop / phone (from home)
```
- **Inside the clinic** everything goes over the local network, so **no internet is needed**.
- **From outside**, the doctor uses **Tailscale**: a free private network between the doctor's devices and the Main PC, encrypted, with no open ports or public website. The doctor uses the desktop app on a laptop, or the **web version on the phone**, served by the Main PC.
- **Live sync:** every saved change already triggers `data:changed` (`src/main/ipc.ts` → `MUTATION` regex). The host also pushes it over **WebSocket** to every connected device, and their existing `useLiveTick()` (`src/renderer/src/live.ts`) reloads the screen instantly.
- **Limit (explained to the user):** connected PCs need the Main PC to be on. If it's off, they show "Can't reach the clinic's main PC" and retry automatically. The Main PC always works by itself. Full offline editing on every PC (with conflict merging) is a much bigger, separate project; not in this plan.

## How it works

### 1. Network server on the Main PC (`src/main/server/`)
- Node `https` + `ws` server (new deps: `ws`, `selfsigned`, `bonjour-service`), on port **47820**, started from Settings › Network › "Make this the main PC". On by default once enabled.
- **API = the existing IPC handlers.** Refactor `handle()` in `src/main/ipc.ts` to register each handler in a shared map. Then `POST /api/:channel` (JSON body, bearer token) calls the same function, with the same role checks and `{ok, data | error}` results. No business logic is duplicated.
- **Per-request user:** replace the global `currentUser()` with an `AsyncLocalStorage` request context (`src/main/session.ts`), so each request runs as its own user. The local window keeps working as now. This touches `currentUser()` users in `src/main/services/auth.ts` and `src/main/index.ts` (`withoutCosts`, `receiptAfterSave`).
- **Logins over the network:** `POST /api/auth:login` checks the password against the keystore (`unwrapKey` in `src/main/crypto.ts`) and returns a session token (random 32 bytes, kept in memory with an expiry, revocable). The master key never leaves the Main PC.
- **Main PC stays unlocked for serving:** the database stays open while the Main PC app runs, even when its screen auto-locks. The lock only covers the screen UI.
- **TLS:** self-signed certificate generated on first start (`selfsigned`), stored in `%APPDATA%`. Connected devices **pin its fingerprint** during pairing, so no other machine can pretend to be the Main PC.
- **Pairing:** the Main PC shows a 6-digit **pairing code** (valid 10 minutes) and its addresses. A new device enters the code once, which also confirms the fingerprint.
- **LAN discovery:** advertise `_clinicmanager._tcp` over mDNS (`bonjour-service`), so connected PCs find the Main PC automatically on the clinic Wi-Fi.
- **WebSocket `/live`** (token required): pushes `data:changed` and the Main PC's status. Connected clients reconnect automatically.
- **Files:** `GET /files/receipt/:id` (PDF bytes) and `GET /files/photo/:id`, with auth checks. Uploads via `POST /api/photos:add` (base64 body) and backup import (upload).

### 2. Connected mode in the desktop app
- First-run Setup gets a third option: **"Connect to the clinic's main PC"**. It finds the Main PC on the network (or you type its address or Tailscale name), enter the pairing code, then log in. It's saved in `%APPDATA%/connection.json`, with no local database.
- **Transport switch:** in connected mode, the main process forwards `window.api.invoke(channel, payload)` to `https://host:47820/api/:channel` (pinned TLS) instead of local handlers. Renderer code stays the same, since everything already goes through `call()` in `src/renderer/src/api.ts`.
- **Handlers that must run on the device in front of the user** get a small client-side version (about 12, found in `src/main/index.ts`):
  - file pickers: logo, photos, backup file, folders → pick locally, then upload the bytes
  - `receipts:open`, `receipts:show`, `receipts:saveAs`, `receipts:print` → download the PDF/HTML from the Main PC, then open, print or save on this device with this device's printer
  - `app:whatsapp`, `receipts:whatsapp` → open WhatsApp on this device
  - `printers:list` → this device's printers
  - Folder and backup settings stay Main-PC-only (shown read-only on connected devices).
- Header badge: **"Connected to Main PC ●"**, green, or red when the connection is lost, with auto-retry.
- Updates: every device still updates itself from GitHub releases. If versions differ, the Main PC refuses with "Please update this PC" (the API version is checked at login).

### 3. Web version for the doctor's phone
- The Main PC also serves the built renderer (`out/renderer`) at `https://<main-pc>:47820/`, with a **browser transport**: `window.api` is implemented with `fetch` and WebSocket (`src/renderer/src/webApi.ts`), chosen when not running inside Electron.
- Desktop-only actions in the web version: open/print a receipt opens the PDF in a new browser tab, and WhatsApp uses a `wa.me` link.
- Small-screen layout check for Dashboard, Patients, Patient profile and Receipts (the sidebar already collapses to icons).

### 4. Reaching the Main PC from home (Tailscale)
- Settings › Network shows step-by-step help:
  1. install Tailscale on the Main PC and the doctor's devices, logged into the same account
  2. on the doctor's device, connect to `clinic-pc` (the Tailscale name)
- Optional: run `tailscale cert`, so the phone gets a trusted HTTPS address with no browser warning. Otherwise the pinned self-signed certificate is used.

### 5. Settings › Network screen (admin)
- Mode: **This PC is the Main PC** / **Connected to a Main PC** / **Single PC (off)**
- Main PC: addresses (LAN + Tailscale), pairing code button, a list of **connected devices** (name, user, last seen) with **Disconnect**, and an on/off switch.
- Connected: Main PC address, status, "Switch Main PC", "Disconnect".

## Security
- TLS on every connection (pinned certificate). Tailscale adds WireGuard encryption outside the clinic.
- Same accounts, passwords and roles as now. The staff limits (no costs, reports or export) are enforced on the Main PC for every request.
- Pairing code needed to add a device. The admin can revoke devices or tokens. Login lockout applies to network logins too (existing `recordFailure`).
- The database and master key exist only on the Main PC. Connected devices cache nothing sensitive on disk (only PDFs opened temporarily).
- Audit log records the device name with each action.

## Build order
1. Refactor: handler registry + `AsyncLocalStorage` user context (no behaviour change; all tests and smoke stay green).
2. Main PC server: HTTPS + token auth + API + WebSocket live + file endpoints + pairing + mDNS.
3. Connected desktop mode: setup option, transport switch, client-side handlers, status badge.
4. Web version (browser transport) + phone layout pass.
5. Settings › Network screen + Tailscale help.
6. Release as **v0.3.0** (per CLAUDE.md: rebuild dist and publish together).

## Verification
- Unit tests: token auth, role checks over HTTP, pairing code expiry, per-request user isolation (two users at once).
- **Two-instance test:** launch two apps with different `CLINIC_DATA_DIR` (one Main PC, one connected via `127.0.0.1`), create a sale on the connected one, and check it appears on the Main PC dashboard within 1 second (Playwright, extend `scripts/smoke.mjs`).
- Staff user on the connected PC can't call admin channels (403).
- Pull the network on the connected PC: red badge shown, auto-reconnect when restored, no data loss on the Main PC.
- Phone: open `https://<main-pc>:47820` in a mobile browser (Playwright mobile viewport), log in, see live updates.
- Manual: two real PCs on the clinic Wi-Fi + the doctor's laptop over Tailscale.
