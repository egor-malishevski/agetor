#!/bin/bash
# Build the actual Apple Silicon app, without the self-extracting wrapper.
# This channel has its own data directory and never uses Developer ID credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)-$(uname -m)" == Darwin-arm64 ]] || { echo "Requires macOS on Apple Silicon" >&2; exit 1; }

export AGETOR_FORK_MACOS=1 AGETOR_RELEASE_BUILD=1
export AGETOR_UPDATE_BASE_URL=https://github.com/egor-malishevski/agetor/releases/latest/download
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
unset ELECTROBUN_DEVELOPER_ID AGETOR_KEYHELPER_PROFILE AGETOR_KEYHELPER_REQUIRE_PROFILE AGETOR_COMPANION_BUILD
for helper in notifier keyhelper disclaim git-helper login-item dictation daemon; do
  bun run "vendor:$helper"
done
bun run vite build
bun run electrobun build --env=canary

# Electrobun packages the unwrapped application as the updater tarball.
# Sign this payload directly so the download opens without a second installer.
shopt -s nullglob
bundles=(artifacts/canary-macos-arm64-*.tar.zst)
[[ ${#bundles[@]} == 1 ]] || { echo "Expected one Apple Silicon canary bundle" >&2; exit 1; }
stage="$(mktemp -d "$PWD/build/fork.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
zstd -dc "${bundles[0]}" | tar -xf - -C "$stage"
apps=("$stage"/*.app)
[[ ${#apps[@]} == 1 ]] || { echo "Expected one application" >&2; exit 1; }
app="${apps[0]}"
mac="$app/Contents/MacOS"
resources="$app/Contents/Resources"
plutil -lint "$app/Contents/Info.plist"
for file in bun/index.js bun/core-worker.js views/mainview/index.html daemon/login-daemon.js daemon/headless.js daemon/agent-host.js; do
  test -s "$resources/app/$file" || { echo "Missing $file" >&2; exit 1; }
done
bun -e '
  const meta = await Bun.file(process.argv[1]).json();
  if (meta.channel !== "canary" || meta.baseUrl !== process.env.AGETOR_UPDATE_BASE_URL)
    throw Error("Unexpected update channel or source");
' "$resources/version.json"
test -x "$mac/launcher"
test -x "$mac/bun"
lipo "$mac/launcher" -verify_arch arm64
lipo "$mac/bun" -verify_arch arm64
for binary in "$mac"/* "$app"/Contents/Frameworks/*.dylib; do
  if [[ -f "$binary" ]] && file -b "$binary" | grep -q 'Mach-O'; then
    codesign --force --sign - --timestamp=none "$binary"
  fi
done
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"
zip=Agetor-macOS-arm64.zip
ditto -c -k --keepParent --norsrc "$app" "$stage/$zip"
mkdir "$stage/check"
ditto -x -k "$stage/$zip" "$stage/check"
checked="$stage/check/$(basename "$app")"
codesign --verify --deep --strict "$checked"
"$checked/Contents/MacOS/bun" --version
bin="$checked/Contents/Resources/app/bin"
test -s "$bin/silero-vad.bin"
for helper in AgetorGit.app AgetorKeyHelper.app AgetorNotifier.app agetor-dictation disclaim; do
  codesign --verify --deep --strict "$bin/$helper"
done
mv "$stage/$zip" artifacts/
(cd artifacts && shasum -a 256 "$zip" > "$zip.sha256" && shasum -a 256 -c "$zip.sha256")
