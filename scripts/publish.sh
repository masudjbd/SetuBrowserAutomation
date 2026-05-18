#!/usr/bin/env bash
# Build a production zip of the extension and ship it to the Chrome Web Store.
#
# Usage:
#   ./scripts/publish.sh               # build + upload + publish to public
#   ./scripts/publish.sh --draft       # build + upload only (review in dashboard)
#   ./scripts/publish.sh --bump patch  # 1.0.0 -> 1.0.1 in manifest, then publish
#   ./scripts/publish.sh --bump minor  # 1.0.0 -> 1.1.0
#   ./scripts/publish.sh --bump major  # 1.0.0 -> 2.0.0
#
# One-time setup:
#   1. Pay the $5 Chrome Web Store dev fee, create the item in the dashboard,
#      grab its EXTENSION_ID.
#   2. Create an OAuth client in Google Cloud Console (type: Desktop app).
#      Enable "Chrome Web Store API" for the project.
#   3. Run ./scripts/get-refresh-token.sh and follow the prompts.
#   4. Copy scripts/.chrome-store-env.example to scripts/.chrome-store-env
#      and paste in the four values.
#
# Requires: jq, zip, curl. Install jq with `brew install jq`.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/scripts/.chrome-store-env"
DIST_DIR="$ROOT/dist"
BUILD_DIR="$DIST_DIR/build"
MANIFEST="$ROOT/manifest.json"

DRAFT=false
BUMP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --draft) DRAFT=true; shift ;;
    --bump) BUMP="${2:-}"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

for cmd in jq zip curl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    [[ "$cmd" == "jq" ]] && echo "Install: brew install jq" >&2
    exit 1
  fi
done

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE." >&2
  echo "Copy scripts/.chrome-store-env.example to that path and fill in the four values." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a; source "$ENV_FILE"; set +a

: "${CHROME_EXTENSION_ID:?CHROME_EXTENSION_ID not set in $ENV_FILE}"
: "${CHROME_CLIENT_ID:?CHROME_CLIENT_ID not set in $ENV_FILE}"
: "${CHROME_CLIENT_SECRET:?CHROME_CLIENT_SECRET not set in $ENV_FILE}"
: "${CHROME_REFRESH_TOKEN:?CHROME_REFRESH_TOKEN not set in $ENV_FILE}"

bump_version() {
  local current new
  current=$(jq -r .version "$MANIFEST")
  IFS='.' read -r maj min pat <<<"$current"
  case "$BUMP" in
    patch) pat=$((pat + 1)) ;;
    minor) min=$((min + 1)); pat=0 ;;
    major) maj=$((maj + 1)); min=0; pat=0 ;;
    *) echo "--bump expects patch|minor|major (got: $BUMP)" >&2; exit 2 ;;
  esac
  new="$maj.$min.$pat"
  echo "==> Bumping version $current -> $new"
  tmp=$(mktemp)
  jq --arg v "$new" '.version = $v' "$MANIFEST" >"$tmp"
  mv "$tmp" "$MANIFEST"
}

[[ -n "$BUMP" ]] && bump_version

VERSION=$(jq -r .version "$MANIFEST")
NAME=$(jq -r .name "$MANIFEST")
echo "==> $NAME v$VERSION"

echo "==> Cleaning $DIST_DIR/"
rm -rf "$DIST_DIR"
mkdir -p "$BUILD_DIR"

# Allowlist of paths that ship to the store. Add new files here as the project grows.
INCLUDE=(
  manifest.json
  managed_schema.json
  service-worker.js
  setu-auth.js
  setu-crypto.js
  setu-env.js
  setu-integrations.js
  setu-license.js
  setu-mcp.js
  setu-models.js
  setu-sidepanel.html
  setu-sidepanel.js
  options.html
  options.js
  popup.html
  popup.js
  icons
  integrations
)

echo "==> Staging build files"
for f in "${INCLUDE[@]}"; do
  src="$ROOT/$f"
  if [[ ! -e "$src" ]]; then
    echo "Missing required path: $f" >&2
    exit 1
  fi
  cp -R "$src" "$BUILD_DIR/"
done

# Strip macOS / editor cruft that may have ridden along in copied dirs.
find "$BUILD_DIR" \( -name ".DS_Store" -o -name "._*" -o -name "*.swp" -o -name "Thumbs.db" \) -delete

# Sanity-check the manifest before zipping.
echo "==> Validating manifest"
jq -e '.manifest_version == 3' "$BUILD_DIR/manifest.json" >/dev/null || { echo "manifest_version must be 3" >&2; exit 1; }
jq -e '.icons["128"]' "$BUILD_DIR/manifest.json" >/dev/null || { echo "manifest.icons[128] missing" >&2; exit 1; }
[[ -f "$BUILD_DIR/icons/icon-128.png" ]] || { echo "icons/icon-128.png missing" >&2; exit 1; }

ZIP="$DIST_DIR/setu-browser-automation-$VERSION.zip"
echo "==> Creating $ZIP"
( cd "$BUILD_DIR" && zip -qr "$ZIP" . )
echo "    $(du -h "$ZIP" | cut -f1)"

echo "==> Refreshing access token"
TOKEN_JSON=$(curl -sf "https://oauth2.googleapis.com/token" \
  --data-urlencode "client_id=$CHROME_CLIENT_ID" \
  --data-urlencode "client_secret=$CHROME_CLIENT_SECRET" \
  --data-urlencode "refresh_token=$CHROME_REFRESH_TOKEN" \
  --data-urlencode "grant_type=refresh_token") || {
    echo "Token refresh failed. Re-run scripts/get-refresh-token.sh to mint a new one." >&2
    exit 1
  }
ACCESS_TOKEN=$(echo "$TOKEN_JSON" | jq -r '.access_token // empty')
if [[ -z "$ACCESS_TOKEN" ]]; then
  echo "Access token missing in OAuth response." >&2
  exit 1
fi

echo "==> Uploading to item $CHROME_EXTENSION_ID"
UPLOAD_RES=$(curl -sf -X PUT \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "x-goog-api-version: 2" \
  -T "$ZIP" \
  "https://www.googleapis.com/upload/chromewebstore/v1.1/items/$CHROME_EXTENSION_ID") || {
    echo "Upload request failed." >&2
    exit 1
  }
UPLOAD_STATE=$(echo "$UPLOAD_RES" | jq -r '.uploadState // empty')
echo "    uploadState: $UPLOAD_STATE"
if [[ "$UPLOAD_STATE" != "SUCCESS" ]]; then
  echo "Upload not accepted. Full response:" >&2
  echo "$UPLOAD_RES" | jq . >&2 || echo "$UPLOAD_RES" >&2
  exit 1
fi

if $DRAFT; then
  echo "==> --draft set. Skipping publish."
  echo "    Review and publish manually: https://chrome.google.com/u/0/webstore/devconsole/$CHROME_EXTENSION_ID"
  exit 0
fi

echo "==> Publishing to public"
PUB_RES=$(curl -sf -X POST \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "x-goog-api-version: 2" \
  -H "Content-Length: 0" \
  "https://www.googleapis.com/chromewebstore/v1.1/items/$CHROME_EXTENSION_ID/publish") || {
    echo "Publish request failed. The item is uploaded; you can publish from the dashboard." >&2
    exit 1
  }
echo "$PUB_RES" | jq . 2>/dev/null || echo "$PUB_RES"
echo "==> Done. Track review status: https://chrome.google.com/u/0/webstore/devconsole/$CHROME_EXTENSION_ID"
