#!/usr/bin/env bash
# Build an alpha archive for development self-test.
# Alpha stays internal. Firebase stays disabled because the dev plist is not in git.
# Do not upload and do not submit for review.
# The closed train blocks 送审 only.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

identity="$(ruby scripts/release/ios-project-version.rb "$ROOT")"
read -r native_version native_build <<< "$identity"
VERSION="${1:-$native_version}"
BUILD="${2:-$native_build}"
PROFILE="${3:-alpha}"
ruby scripts/release/ios-project-version.rb "$ROOT" "$VERSION" "$BUILD"
ARCHIVE="${IOS_INTERNAL_ARCHIVE:-${RUNNER_TEMP:-/tmp}/Aegis-${VERSION}-${BUILD}.xcarchive}"
DERIVED="${IOS_INTERNAL_DERIVED:-${RUNNER_TEMP:-/tmp}/Aegis-derived-${VERSION}-${BUILD}}"

if [[ "$PROFILE" != "alpha" ]]; then
  printf 'Self-test packages are alpha only.\n' >&2
  exit 2
fi
if [[ -n "${IOS_SUBMIT_FOR_REVIEW:-}" || -n "${IOS_UPLOAD:-}" ]]; then
  printf 'Alpha self-test does not upload or submit for review.\n' >&2
  exit 2
fi

if ! command -v xcodebuild >/dev/null 2>&1; then
  printf 'iOS internal archive needs xcodebuild on the self-hosted Mac.\n' >&2
  exit 2
fi
if command -v xcodegen >/dev/null 2>&1; then
  xcodegen generate --spec apps/ios/project.yml
fi

# Access channel must match the internal profile. Release defaults would cap Alpha at 16.
ACCESS_CHANNEL="$PROFILE"
if [[ "$ACCESS_CHANNEL" == "alpha" || "$ACCESS_CHANNEL" == "dev" ]]; then
  :
else
  ACCESS_CHANNEL=release
fi

# Resolve once, including relative overrides, before invoking Xcode in apps/ios.
PRODUCTS="$(python3 -c 'import os, sys; print(os.path.abspath(sys.argv[1]))' \
  "${AEGIS_EMBEDDED_CORE_PRODUCTS:-$ROOT/.artifacts/ios-embedded-core}")"
python3 -B "$ROOT/apps/browser/mobile-torrent/build.py" iphoneos "$(dirname "$PRODUCTS")/AegisTorrent"
LOCK_FILE="$ROOT/apps/ios/EmbeddedCore/embedded-core-lock.json"
if ! python3 -B "$ROOT/scripts/release/ios_embedded_core.py" verify --root "$ROOT" \
  --source-lock "$LOCK_FILE" --products "$PRODUCTS" --mode "${AEGIS_EMBEDDED_CORE_DIGEST_MODE:-strict}"; then
  bash "$ROOT/scripts/release/prepare-ios-access-core.sh" "$LOCK_FILE" "$PRODUCTS"
fi

mkdir -p "$(dirname "$ARCHIVE")"
xcodebuild \
  -project apps/ios/Aegis.xcodeproj \
  -scheme Aegis \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" \
  -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  AEGIS_EMBEDDED_CORE_PRODUCTS="$PRODUCTS" \
  AEGIS_FIREBASE_CHANNEL=disabled \
  AEGIS_ACCESS_RELEASE_CHANNEL="$ACCESS_CHANNEL" \
  archive

python3 scripts/release/verify-ios-archive.py "$ARCHIVE" "$VERSION" "$BUILD"

RECEIPT="$(dirname "$ARCHIVE")/ios-internal-receipt.json"
IDENTITIES="$(security find-identity -v -p codesigning 2>/dev/null || true)"
SIGNED="false"
if printf '%s\n' "$IDENTITIES" | grep -Eq 'Apple Development|iPhone Distribution|Apple Distribution'; then
  APP="$ARCHIVE/Products/Applications/Aegis.app"
  IDENTITY="$(printf '%s\n' "$IDENTITIES" | awk -F'"' '/Apple Development|Apple Distribution|iPhone Distribution/ {print $2; exit}')"
  if [[ -n "$IDENTITY" && -d "$APP" ]]; then
    if /usr/bin/codesign --force --sign "$IDENTITY" --timestamp=none "$APP" \
        && /usr/bin/codesign --verify --strict "$APP"; then
      SIGNED="true"
    fi
  fi
fi

python3 - "$RECEIPT" "$VERSION" "$BUILD" "$ARCHIVE" "$SIGNED" "$PROFILE" <<'PY'
import json, plistlib, sys
path, version, build, archive, signed, profile = sys.argv[1:]
app = __import__("pathlib").Path(archive) / "Products/Applications/Aegis.app/Info.plist"
stamped = plistlib.loads(app.read_bytes()).get("AegisReleaseProfile")
if stamped != profile:
    raise SystemExit(f"archive profile is {stamped}, expected {profile}")
json.dump({
    "product": "ios-alpha",
    "profile": profile,
    "audience": "development-self-test",
    "version": version,
    "build": build,
    "archive": archive,
    "signed": signed == "true",
    "testFlight": False,
    "appStoreUpload": False,
    "reviewSubmission": False,
    "reason": "Alpha is for development self-test. The closed train blocks review submission only.",
}, open(path, "w"), indent=2)
print(path)
PY
echo "IOS_INTERNAL_ARCHIVE=$ARCHIVE"
