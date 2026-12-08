#!/usr/bin/env bash
# Read-only recovery after the deploy SSH client reported 255.
set -Eeuo pipefail

for name in DEPLOY_SHA CI_RUN_ID CI_RUN_ATTEMPT GITHUB_RUN_ID GITHUB_RUN_ATTEMPT BACKEND_DIGEST BOT_DIGEST PROD_HOST PROD_PORT PROD_USER PROD_PATH PROD_URL PROD_PUBLIC_URL; do
  test -n "${!name:-}" || { echo "Missing recovery input: $name" >&2; exit 1; }
done
[[ "$DEPLOY_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$CI_RUN_ID" =~ ^[1-9][0-9]*$ && "$CI_RUN_ATTEMPT" =~ ^[1-9][0-9]*$ && "$GITHUB_RUN_ID" =~ ^[1-9][0-9]*$ && "$GITHUB_RUN_ATTEMPT" =~ ^[1-9][0-9]*$ ]]
[[ "$BACKEND_DIGEST" =~ ^sha256:[0-9a-f]{64}$ && "$BOT_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]

evidence="$(mktemp -d)"
trap 'rm -rf "$evidence"' EXIT
verified=false
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if timeout 30s ssh \
    -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o ConnectTimeout=10 -o ConnectionAttempts=1 -p "$PROD_PORT" \
    "$PROD_USER@$PROD_HOST" \
    "python3 - verify --app-root '$PROD_PATH' --expected-revision '$DEPLOY_SHA' --run-id '$GITHUB_RUN_ID' --run-attempt '$GITHUB_RUN_ATTEMPT' --ci-run-id '$CI_RUN_ID' --ci-run-attempt '$CI_RUN_ATTEMPT' --backend-digest '$BACKEND_DIGEST' --bot-digest '$BOT_DIGEST'" \
    < scripts/production_provenance.py > "$evidence/snapshot.json" 2> "$evidence/error"; then
    jq -e '.status == "VERIFIED"' "$evidence/snapshot.json" >/dev/null
    verified=true
    break
  fi
  cat "$evidence/error" >&2
  if grep -Eqi 'host key verification failed|remote host identification has changed|no matching host key type' "$evidence/error"; then
    echo "SSH host-key verification failed; refusing recovery" >&2
    exit 1
  fi
  if [ "$attempt" -lt 10 ]; then
    echo "Deployment evidence unavailable or incomplete; read-only attempt $attempt/10" >&2
    sleep 15
  fi
done
if [ "$verified" != true ]; then
  echo "Deployment outcome remains unverified after bounded read-only checks" >&2
  exit 1
fi
python scripts/check_deployment.py "$PROD_URL" --expected-environment prod
python scripts/check_seo_surface.py "$PROD_PUBLIC_URL" --timeout 15
echo "Deployment recovered after SSH 255: exact receipt, provenance and smoke verified"
