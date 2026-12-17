#!/usr/bin/env bash
# Builds the iPhone/iPad app. Run from Git Bash on the Windows PC (any folder):
#
#   bash ios/build.sh            # debug build:  check that it compiles (xtool dev build)
#   bash ios/build.sh ipa        # release .ipa  -> ios/dist/ClinicManager.ipa (unsigned)
#   bash ios/build.sh release    # the .ipa for a GitHub release -> ios/release/ClinicManager.ipa + VERSION (committed;
#                                # the release workflow attaches it next to the Windows installer, same version)
#   bash ios/build.sh install    # build, sign with the Apple ID and install on the plugged-in iPhone/iPad (xtool dev)
#
# Steps: the Windows app's screens (windows/out/renderer) + the engine bundle (ios/engine) + SQLite's source go into
# ios/app, which is copied to Ubuntu (WSL, /root/ClinicManager) and built there with xtool: Swift builds are much faster
# on Ubuntu's own disk than on OneDrive.
set -euo pipefail

MODE="${1:-build}"
IOS="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$IOS")"
WIN="$ROOT/windows"
APP="$IOS/app"
WEB="$APP/Sources/ClinicManager/Web"
DISTRO="Ubuntu-24.04"
BUILD_DIR="/root/ClinicManager"

echo "== screens (windows/out/renderer)"
(cd "$WIN" && npx electron-vite build >/dev/null)

echo "== engine"
rm -rf "$WEB"
mkdir -p "$WEB/renderer" "$WEB/engine/resources"
cp -r "$WIN/out/renderer/." "$WEB/renderer/"
node "$IOS/engine/build.mjs" "$WEB/engine/engine.js"
cp -r "$WIN/resources/fonts" "$WEB/engine/resources/"

echo "== SQLite3 Multiple Ciphers source (same as the Windows app)"
SQL="$WIN/node_modules/better-sqlite3-multiple-ciphers/deps/sqlite3"
cmp -s "$SQL/sqlite3.c" "$APP/Sources/CNative/sqlite3.c" || cp "$SQL/sqlite3.c" "$APP/Sources/CNative/sqlite3.c"
cmp -s "$SQL/sqlite3.h" "$APP/Sources/CNative/include/sqlite3.h" || cp "$SQL/sqlite3.h" "$APP/Sources/CNative/include/sqlite3.h"

echo "== icon"
mkdir -p "$APP/Resources"
cp "$IOS/app-icon.png" "$APP/Resources/AppIcon.png"  # full-bleed, no transparency (windows/scripts/make-icon.cjs)

# Version shown in iOS Settings = the Windows app's version.
VERSION="$(cd "$WIN" && node -p "require('./package.json').version")"
# The iPhone app carries the Windows app's version (key and value are on two lines of the plist).
node -e "const fs=require('fs'),f=process.argv[1],v=process.argv[2];fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]*/,'\$1'+v).replace(/(<key>CFBundleVersion<\/key>\s*<string>)[^<]*/,'\$1'+v))" "$APP/Info.plist" "$VERSION"

# Windows path of ios/app as Ubuntu sees it (/mnt/c/...).
SRC="$(cygpath -m "$APP" | sed -E 's#^([A-Za-z]):#/mnt/\L\1#')"

case "$MODE" in
  build) XT="xtool dev build" ;;
  ipa) XT="xtool dev build -c release --ipa" ;;
  release) XT="xtool dev build -c release --ipa" ;;
  install) XT="" ;;
  *) echo "unknown mode $MODE (build | ipa | release | install)"; exit 1 ;;
esac

echo "== copy to Ubuntu ($BUILD_DIR) and build"
# --exec: no extra shell in between, so nothing in the command is changed on the way.
MSYS_NO_PATHCONV=1 wsl.exe -d "$DISTRO" --exec bash -lc "
  set -e
  mkdir -p $BUILD_DIR
  rsync -a --delete --exclude .build --exclude xtool --exclude .swiftpm --exclude '*.ipa' '$SRC/' $BUILD_DIR/
  cd $BUILD_DIR
  if [ -n '$XT' ]; then $XT </dev/null; fi
" 2>&1 | tr -d '\0'

if [ "$MODE" = ipa ] || [ "$MODE" = release ]; then
  mkdir -p "$IOS/dist"
  # Shaped like an Xcode-built unsigned .ipa (what SideStore expects): Web directly in the app, no nested resource
  # bundle with its own bundle ID, a PkgInfo file. Zipped with Payload/ at the top.
  DIST="$(cygpath -m "$IOS/dist" | sed -E 's#^([A-Za-z]):#/mnt/\L\1#')"
  MSYS_NO_PATHCONV=1 wsl.exe -d "$DISTRO" --exec bash -lc "
    set -e
    rm -rf /tmp/cm-ipa && mkdir /tmp/cm-ipa && cd /tmp/cm-ipa
    unzip -q $BUILD_DIR/xtool/ClinicManager.ipa
    A=Payload/ClinicManager.app
    mv \$A/ClinicManager_ClinicManager.bundle/Web \$A/Web
    rm -rf \$A/ClinicManager_ClinicManager.bundle
    printf 'APPL????' > \$A/PkgInfo
    rm -f '$DIST/ClinicManager.ipa'
    zip -qry '$DIST/ClinicManager.ipa' Payload
  "
  echo "== $IOS/dist/ClinicManager.ipa"
fi

if [ "$MODE" = install ]; then
  echo "== install: see ios/README.md (xtool dev, phone through Windows' Apple service)"
fi

if [ "$MODE" = release ]; then
  mkdir -p "$IOS/release"
  cp "$IOS/dist/ClinicManager.ipa" "$IOS/release/ClinicManager.ipa"
  printf '%s' "$VERSION" > "$IOS/release/VERSION"
  echo "== $IOS/release/ClinicManager.ipa ($VERSION)"
  # The owner keeps each version in Downloads, named with its version (ClinicManager-0.8.2.ipa).
  DL="$(cygpath -u "$USERPROFILE")/Downloads"
  if [ -d "$DL" ]; then cp "$IOS/dist/ClinicManager.ipa" "$DL/ClinicManager-$VERSION.ipa" && echo "== $DL/ClinicManager-$VERSION.ipa"; fi
fi
