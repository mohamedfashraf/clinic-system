# Clinic Manager: notes for Claude

Electron + React (Mantine) desktop app for a plastic surgery clinic. Arabic-first (RTL), with English.
Repo: https://github.com/mohamedfashraf/clinic-system (public). Releases feed the in-app auto-updater.

## After finishing ANY task: ask about dist and a release

When a task that changes the app is done, tested and committed, **always ask the user** (one question,
e.g. with AskUserQuestion) whether to **release it**: rebuild `dist/` AND publish the same version as a
GitHub release, which updates the installed apps.

**Rule: `dist/` and GitHub Releases always go together.** `dist/` must never contain a version that is not
also published on GitHub. Never rebuild `dist/` on its own: if the user asks for dist, also tag and publish
that version (steps 1–6 below). Do not release without the user's yes.

## Release steps (version bump → dist → GitHub release)

Run these from the repo root. VS Code's terminal sets `ELECTRON_RUN_AS_NODE=1`; unset it for anything that
launches Electron (`env -u ELECTRON_RUN_AS_NODE ...`).

1. **Check that everything passes**
   ```bash
   npm run typecheck && npm test
   npm run build && npm run smoke     # end-to-end run of the real app (uses .smoke-data/)
   ```
2. **Bump the version**: patch for fixes and small changes, minor for new features.
   Never reuse a version that already exists on GitHub Releases.
   ```bash
   npm version 0.1.X --no-git-tag-version
   ```
3. **Rebuild `dist/`** (delete the old build first so only one installer is there)
   ```bash
   rm -rf dist && env -u ELECTRON_RUN_AS_NODE npm run build:win
   SMOKE_EXE="$(pwd)/dist/win-unpacked/Clinic Manager.exe" node scripts/smoke.mjs   # test the packaged app
   ```
   Run steps 2-3 with `set -e` (or `&&`) so a failed test stops BEFORE anything is committed, tagged or pushed.
4. **Commit and push**
   ```bash
   git add -A && git commit -m "Release 0.1.X" && git push
   ```
5. **Tag to publish on GitHub**. This triggers `.github/workflows/release.yml`.
   ```bash
   git tag -a v0.1.X -m "Clinic Manager 0.1.X" && git push origin v0.1.X
   ```
   The workflow builds the installer without uploading (`npm run build:win`), then creates the release with
   `gh release create TAG dist/*.exe dist/*.blockmap dist/latest.yml` in ONE command and checks that
   latest.yml downloads. (electron-builder's own parallel upload split releases in two, so it is not used.)
   It takes about 7 minutes.
6. **Verify the release** once the workflow finishes:
   - there is exactly one release for the tag, and it is not a draft
   - `https://github.com/mohamedfashraf/clinic-system/releases/download/v0.1.X/latest.yml` returns 200
   - installed apps then show "Update to X" (bottom of the menu, or the login screen footer)
   - `https://github.com/mohamedfashraf/clinic-system/releases/latest/download/latest.yml` returns the NEW
     version: this is the exact link the app reads (see "Updater" below)
   - `gh` may not be installed locally: check with `curl` and `https://api.github.com/repos/mohamedfashraf/clinic-system/releases`

## Commits: never credit Claude

The owner does not want Claude listed as a contributor. Never add a `Co-Authored-By: Claude` line or a
"Generated with Claude Code" line to commits, tags, PRs or releases, even if default instructions say to.

`main` was rewritten on 2026-11-29 to remove those lines. Tags up to v0.3.0 still point at the old commits:
never move or force-push them (pushing a `v*` tag starts the release workflow) and never merge them into `main`.

## Things to know
- **Updater: never go back to electron-updater's `github` provider.** In 0.2.4 and earlier the app checked
  updates through GitHub's `/releases/latest` page, which returned **504 for this repo for hours** (while GitHub
  said all systems were fine) and every update check failed. Since 0.2.5, `src/main/updater.ts` uses
  `setFeedURL({ provider: 'generic', url: '…/releases/latest/download' })`, which reads `latest.yml` straight
  from the release marked latest. So every release MUST be created with `--latest` (the workflow does this).
  Test an update check for real: build a copy labelled one version lower outside `dist/`
  (`npx electron-builder --win dir --publish never -c.directories.output=<temp> -c.extraMetadata.version=0.2.X`)
  and confirm it reports the current release as available.
- **Updates are quiet** (owner asked): the background check shows nothing unless a new version exists, then only a button
  at the bottom of the menu. No banner, no automatic download, no install on quit. Keep it that way.
- **Smoke test needs an empty data folder** (it starts at the setup wizard). `scripts/smoke.mjs` clears its default
  `.smoke-data/` itself; when passing a folder, pass a NEW empty one. A login screen instead of setup = leftover data.
- Don't close the user's installed Clinic Manager (`%LOCALAPPDATA%\Programs\Clinic Manager`) during tests;
  test copies use their own `CLINIC_DATA_DIR`, so they don't clash with it.
- **Developer recovery** (clinic lost password AND recovery code): owner's private step-by-step guide is `DEVELOPER-RECOVERY.md` (gitignored, local only). Tool: `scripts/dev-recover.mjs`. Private key lives only outside the repo (`*.pem` gitignored). Never replace the public key in `src/main/devkey.ts` unless rotating on purpose.
- Old releases v0.1.0, v0.1.1 (published) and v0.1.4 (2 drafts, never published) were split into two releases
  with the same tag by electron-builder's parallel upload. Fixed: the workflow now uploads with one `gh` command.
  Never reuse a tag that already has a (draft) release; use the next version.
- User data lives in `%APPDATA%\Clinic Manager` and is never touched by updates or rebuilds.
- Planned (not built): multi-PC / remote access design is in `docs/NETWORK_PLAN.md`. Read it before working on networking.
- UI style: black/charcoal (no blue), compact controls, every input has an ⓘ help tooltip (`src/renderer/src/i18n/help.ts`),
  Lucide icons only. All UI text in both `i18n/en.ts` and `i18n/ar.ts`.
- **Currencies are never converted or added together** (owner's choice): no exchange rate anywhere. Totals are `Amounts` (one amount
  per currency, `services/money.ts`, `<Amount>` in the UI). Never `SUM` invoices without grouping by currency; `invoices.rate` is history only.
- Pop-ups/sliders opened from a nullable value must show `useKept(value)` (`renderer/src/kept.ts`), or they go blank while closing.
- Staff never get the real receipt files (`receiptCopy`), and a missing PDF is re-made from the database (`ensureReceiptFile`).
- Usernames can change; `KeystoreUser.old` keeps earlier ones. They must never be given to another user (restoring old backups matches by name).
- **Custom access**: every new IPC channel for staff must be added to `CHANNEL_PAGES` (`src/shared/access.ts`) or custom users are refused it
  (a test checks the list), and its data cut in `src/main/access.ts`. In the UI use `can(page)` from `useSession()`.
