# Several laptops in different places (online + offline)

Replaces `docs/NETWORK_PLAN.md` (Main PC design), which can't work offline or across locations.

## Context
The owner wants several laptops in different locations on the same clinic data. Each keeps working offline, and the
header shows Online / Offline. Work happens on its own branch; merge and release only when finished.

Decided by the owner:
- no Main PC: every laptop has a full encrypted copy
- changes wait in an online sync service that holds only encrypted data
- a letter per laptop in invoice and file numbers, and **old invoices and receipts change too** (`0003` -> `A-0003`)
- one shared stock; a minus is shown as a warning
- a lost laptop is blocked from sync
- currencies are never converted (unchanged)

## Design

```
 Laptop A (full copy) --\                                /-- Laptop C (full copy)
                         >-- Sync service (ciphertext) --
 Laptop B (full copy) --/   append-only, can't read it   \-- ...
```

**Service: Cloudflare Worker + SQLite Durable Object**, in the owner's account (`relay/`). Free plan today: 100k requests
and 100k row writes a day, 5 GB total, 1 GB per object. Chosen over Supabase, whose free projects pause after a week
without use (a clinic holiday). **The service is a mailbox, not storage:** a change or a photo (full quality) is deleted from it once every
laptop that is not blocked has it, so the 5 GB (files are spread over 5 objects, 1 GB each at most) only hold what is waiting. A new laptop gets a snapshot, and an existing laptop sends
it the photos in batches. A laptop that stays away for 60 days is shown to the admin, who can block it so that nothing piles up.
Limits can change, so the app must keep working (offline mode) when the service refuses.

### 1. Data model (migration 7)
- **IDs:** `newId(db, table)` gives each laptop its own block (laptop number x 10^10 + counter) and is used by every INSERT
  (about 20, in `services/*`, `audit.ts`, `receipts/*`). Existing rows keep their ids. Without it, two laptops create the same id.
- **Numbers:** `invoices.letter` + unique `(letter, number)` (table rebuild, since `number` is UNIQUE today); `patients.file_no`
  gets the same prefix. Existing ones become `A-...`. Counters in `nextInvoiceNumber` / `nextFileNo` are per letter.
  `docNo` / `fileNo` show `A-0003`; search finds `A-0003`, `a3`, `0003`, `3`. Receipt template, email, WhatsApp, CSV, activity log follow.
- **Old receipts:** a one-time job makes every old PDF again under its new number. The old files move to
  `Receipts/before-renumbering/` and are not deleted: patients hold paper with the old number.
- **Order:** anything ordered by `id` (recent sales, payments, receipts, activity, notices) is ordered by its time, then id.
  `users.notice_seen` becomes a time.
- **Stock is calculated:** `batches.qty_remaining` = sum of its `stock_movements`, and status follows from it. A hidden
  `baseline` movement corrects any old difference, so no quantity changes at migration.
- A verified backup is taken before the migration; the app refuses to migrate if it fails.

### 2. Recording changes (`src/main/sync/log.ts`)
Triggers on each synced table record the changed columns (table, row, column, value, hybrid logical clock, laptop) in
`sync_out`, in the same transaction as the change. Services don't need to know about sync, and nothing can be missed.
Not synced: folders, printers, backup state, window state, `email_queue`, `receipts.file_path`.
Photos: the row syncs; the already encrypted file is uploaded and downloaded separately.
Login keys (`keystore.users`) sync as rows, so password, role and custom-access changes reach every laptop.

### 3. Merging (`src/main/sync/merge.ts`)
| Data | Rule |
|---|---|
| Invoices, items, payments, stock movements, activity | Only ever added: both sides kept, no conflict |
| Patients, products, services, appointments, settings, users | Newest change wins **per field**, so two people editing different fields both keep theirs |
| Void | Void always wins; its stock return has a fixed id per item, so voiding twice returns stock once |
| Deleted here, used there | The deleted row comes back (a patient with a new invoice is never lost) |
| Same username created twice | The later one gets a suffix; the admin is told |
| Below-zero stock, invoice paid twice | Kept and listed in **Needs attention**; the app never invents a correction |

Applied in one transaction, idempotent, any order, then `data:changed` refreshes the screen (existing `broadcastChange`).
A laptop with an older app version stops receiving and says "Update this laptop"; its own work is kept and sent after.

### 4. Security
- Every change is encrypted on the laptop (AES-256-GCM, `crypto.ts`) with a random sync key. The service sees sizes, times and laptop ids only.
- Each laptop has its own signing key (Ed25519); the service refuses unsigned or blocked laptops and can't forge changes.
- **Add a laptop:** a personal invitation (128 random bits, after # in the link). Everything comes from it by HKDF: the id and the signing key the service knows,
  and the key of the package, which it never gets. The package holds a copy of the (encrypted) database and the person's login: the master key opens only
  with their password. It works once, for 24 hours, can be cancelled, and is cancelled when the person is disabled or gets a new password. The new PC then
  replaces the invitation's keys with its own (message "accept"). Limit: who has the invitation AND the password can join, and with the invitation alone
  a weak password can be guessed offline.
- **A laptop only staff can log in on** can't manage laptops or users, change settings or rewrite the activity log, even with a changed app: the other
  laptops ignore it and the service refuses it. A laptop for "Everyone", or with an admin, is fully trusted.
- **Who is connected:** each laptop leaves a note (user, app version) on its open line, encrypted and signed like every message.
- Messages about laptops carry a time: an old one sent again changes nothing. The service never gives a laptop number twice.
- **Block a laptop:** the service refuses it at once, and the remaining laptops switch to a new sync key it never gets. What is
  already on it stays encrypted behind its passwords. Recommend BitLocker and strong passwords in the app.
- Laptop keys live outside the database and backups, encrypted with the master key: restoring a backup can't create a twin laptop.
- Role, custom access and staff limits stay enforced on every laptop. Limit to state plainly: each laptop holds all the data
  encrypted, so a disabled user is only locked out of a laptop after it syncs.

### 5. Restoring a backup with sync on
Restoring on one laptop would fight with the others. So: "Restore" becomes **Restore for all laptops** (admin, password, clear
warning). It starts a new generation; every other laptop saves a safety backup, then takes the restored data. On a new PC,
restoring a daily backup leaves sync off until that PC is invited again.

### 6. Screens
- **Header:** Online / Offline / Sending 3... / Problem. Clicking it shows last sync, waiting changes and the laptops with last seen.
- **First screen:** third choice "Join my clinic" (invitation + password).
- **Settings > Laptops** (admin): turn on, add, rename, letter, block, storage used. Laptop name recorded in the activity log.
- Sync is **off by default**: a single PC works exactly as today.
- Arabic + English, help on every input, black style, Lucide icons.

## New / changed code
`relay/` (worker), `src/main/sync/{ids,log,merge,client,crypto,join,photos}.ts`, `src/renderer/src/components/SyncBadge.tsx`,
`pages/Settings.tsx` (Laptops), `pages/Setup.tsx` (join); migration in `db.ts`; numbers in `format.ts`, `receipts/template.ts`,
`services/{invoices,patients}.ts`; stock in `services/inventory.ts`; restore in `services/backup.ts`, `index.ts`; new channels in `shared/access.ts`.
Dependencies: none in the app (Electron's WebSocket/fetch and Node crypto); `wrangler` only inside `relay/`.

## Build order (branch `feat/online-sync` from `main`)
Each step is committed with all tests and smoke green; fixes on `main` are merged in as they happen.
1. **DONE (2026-11-30).** IDs, numbers, old receipts, order by time, calculated stock (single PC, no sync). Checked with data made by
   the released 0.5.0: every field equal, only the numbers changed.
2. **DONE.** Change log + merge engine (120 random runs of 3 laptops, all identical)
3. **DONE.** Worker + encrypted client + photos (`relay/`, guide in `relay/README.md`)
4. **DONE.** Join, block, key change, restore for all
5. **DONE.** Header badge, Settings > Laptops, Needs attention. `scripts/smoke-sync.mjs` runs it with real apps on Cloudflare's local runtime.
6. Real test on two laptops, then merge to `main` and release **v0.6.0** (dist + GitHub together), only on the owner's yes

Pushing the branch does not release anything (only `v*` tags do). Test builds go outside `dist/`, without a tag, and use a copy
of the data, never the installed app's.

## What the owner does
1. Create a Cloudflare account and run the one deploy command (guide included). I never handle that login.
2. Before step 6: try it on two laptops for a few days with a **copy** of the data.
3. Update every laptop when v0.6.0 is out.

## Verification
- **Migration:** on real-size generated data from each old version, and on a copy of the owner's data if they provide it: totals, balances,
  stock, profit and photo count identical before and after; only the numbers change.
- **Convergence fuzz:** 3 laptops, thousands of random sales, payments, edits, voids, deletes and restocks, random offline periods and
  message order, duplicates and drops. All databases must end identical; money equals the sum of payments, stock the sum of movements.
- **Crash:** kill the app mid-save, mid-send and mid-merge; nothing lost or doubled.
- **Security:** blocked laptop refused; new key unreadable to it; tampered, replayed or unsigned messages refused; wrong or expired code refused;
  no readable patient text in anything sent to the service.
- **Two real apps** (Playwright, two `CLINIC_DATA_DIR`, local worker): sale on A appears on B within 2 s online; both offline, both sell
  the same box, reconnect, warning shown; Online/Offline badge; staff and custom access refused as today.
- All 29 existing tests, the full smoke run, and restore tests for daily and exported backups (with and without sync).

## Risks
- Largest change so far: expect several working sessions, not one.
- After the laptops are on sync, going back to 0.5.x needs a backup from before the migration.
- A wrong PC clock affects "newest wins": the app compares with the service's clock and warns above 5 minutes.
- The free plan may change. Data is never only in the service, so it can be moved to another account.
