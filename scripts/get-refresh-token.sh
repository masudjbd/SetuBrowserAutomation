#!/usr/bin/env bash
# One-time helper: mint a Chrome Web Store API refresh token for this machine.
#
# Prerequisites:
#   1. Google Cloud Console project with the "Chrome Web Store API" enabled.
#   2. OAuth 2.0 Client ID created in that project. Application type: "Desktop app".
#      (Desktop type lets you use the OOB / loopback flow without hosting a redirect URI.)
#   3. Your Google account is a Chrome Web Store developer.
#
# This script will:
#   - Print an authorization URL.
#   - Wait for you to paste the resulting code.
#   - Exchange it for a refresh token and print it once.
#
# Save the printed refresh token into scripts/.chrome-store-env as CHROME_REFRESH_TOKEN.
# It is long-lived; you only need to do this once per machine.

set -euo pipefail

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required (brew install jq)" >&2
  exit 1
fi

read -rp "Google OAuth client_id: " CLIENT_ID
read -rsp "Google OAuth client_secret: " CLIENT_SECRET
echo

REDIRECT="urn:ietf:wg:oauth:2.0:oob"
SCOPE="https://www.googleapis.com/auth/chromewebstore"

AUTH_URL="https://accounts.google.com/o/oauth2/auth"
AUTH_URL+="?response_type=code"
AUTH_URL+="&client_id=$CLIENT_ID"
AUTH_URL+="&redirect_uri=$REDIRECT"
AUTH_URL+="&scope=$SCOPE"
AUTH_URL+="&access_type=offline"
AUTH_URL+="&prompt=consent"

echo
echo "Open this URL in your browser, sign in, then copy the code Google gives you:"
echo
echo "  $AUTH_URL"
echo

if command -v open >/dev/null 2>&1; then
  open "$AUTH_URL" || true
fi

read -rp "Paste authorization code: " CODE

RESPONSE=$(curl -sf "https://oauth2.googleapis.com/token" \
  --data-urlencode "client_id=$CLIENT_ID" \
  --data-urlencode "client_secret=$CLIENT_SECRET" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "redirect_uri=$REDIRECT") || {
    echo "Token exchange failed. The code is single-use and short-lived — re-run this script." >&2
    exit 1
  }

REFRESH_TOKEN=$(echo "$RESPONSE" | jq -r '.refresh_token // empty')
if [[ -z "$REFRESH_TOKEN" ]]; then
  echo "No refresh_token in response. Make sure the OAuth client is type 'Desktop app' and the consent screen included offline access." >&2
  echo "Response: $RESPONSE" >&2
  exit 1
fi

echo
echo "Success. Add these lines to scripts/.chrome-store-env (the refresh token is shown once — save it now):"
echo
echo "CHROME_CLIENT_ID=$CLIENT_ID"
echo "CHROME_CLIENT_SECRET=$CLIENT_SECRET"
echo "CHROME_REFRESH_TOKEN=$REFRESH_TOKEN"
echo
