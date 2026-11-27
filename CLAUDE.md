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
   - installed apps then show "Update available" (on the login screen footer, or after login)

## Things to know
- **Developer recovery** (last resort when a clinic loses BOTH password and recovery code): the clinic clicks Forgot password → "Ask the developer" and sends the `CMR1-…` request code. Run `node scripts/dev-recover.mjs "CMR1-…"` → one-time code → clinic types it as the recovery code. The private key lives ONLY at `C:\Users\moham\ClinicManager-DeveloperKey\developer-private-key.pem` (never commit it; `*.pem` is gitignored). Public key is embedded in `src/main/devkey.ts`; never replace it, or existing installs can no longer be recovered.
- Old releases v0.1.0, v0.1.1 (published) and v0.1.4 (2 drafts, never published) were split into two releases
  with the same tag by electron-builder's parallel upload. Fixed: the workflow now uploads with one `gh` command.
  Never reuse a tag that already has a (draft) release; use the next version.
- User data lives in `%APPDATA%\Clinic Manager` and is never touched by updates or rebuilds.
- Planned (not built): multi-PC / remote access design is in `docs/NETWORK_PLAN.md`. Read it before working on networking.
- UI style: black/charcoal (no blue), compact controls, every input has an ⓘ help tooltip (`src/renderer/src/i18n/help.ts`),
  Lucide icons only. All UI text in both `i18n/en.ts` and `i18n/ar.ts`.
