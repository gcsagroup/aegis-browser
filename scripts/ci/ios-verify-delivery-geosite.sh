#!/usr/bin/env bash
set -euo pipefail

# The bundled tag establishes authenticity. The latest release bounds staleness.
tag=$(jq -er .tag_name apps/ios/AegisApp/GeoSite/geosite-release.json)
[[ "$tag" =~ ^[0-9]{14}$ ]] || { echo '::error::Invalid bundled GeoSite tag' >&2; exit 1; }
scratch=$(mktemp -d "${RUNNER_TEMP:?}/aegis-geosite.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
gh api "repos/XTLS/Xray-rules-dat/releases/tags/$tag" > "$scratch/official.json"
gh api repos/XTLS/Xray-rules-dat/releases/latest > "$scratch/latest.json"
python3 -B scripts/release/verify-geosite-release.py --official "$scratch/official.json" --latest "$scratch/latest.json"
