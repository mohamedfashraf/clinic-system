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
   The workflow creates ONE draft release, builds and uploads the installer, `latest.yml` and `.blockmap`,
   checks that all three are present, then publishes the release. It takes about 7 minutes.
6. **Verify the release** once the workflow finishes:
   - there is exactly one release for the tag, and it is not a draft
   - `https://github.com/mohamedfashraf/clinic-system/releases/download/v0.1.X/latest.yml` returns 200
   - installed apps then show "Update available" (on the login screen footer, or after login)

## Things to know
- Old releases v0.1.0 and v0.1.1 were each split into two releases with the same tag. That bug is fixed
  in the workflow. The extra releases hold only a `.blockmap` and can be deleted on GitHub.
- User data lives in `%APPDATA%\Clinic Manager` and is never touched by updates or rebuilds.
- UI style: black/charcoal (no blue), compact controls, every input has an ⓘ help tooltip (`src/renderer/src/i18n/help.ts`),
  Lucide icons only. All UI text in both `i18n/en.ts` and `i18n/ar.ts`.
