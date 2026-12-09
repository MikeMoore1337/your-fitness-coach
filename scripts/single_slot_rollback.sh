#!/usr/bin/env bash
set -Eeuo pipefail

# The workflow holds the existing production concurrency group. This script
# never retries a mutation after a transport failure.
[[ "$ACTIVE_REVISION" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_RUN_ID" =~ ^[1-9][0-9]*$ ]]
[[ "$GITHUB_RUN_ATTEMPT" =~ ^[1-9][0-9]*$ ]]
[[ "$PROD_PORT" =~ ^[1-9][0-9]*$ ]]
# GitHub Actions installation tokens can contain JWT separators and base64url
# hyphens; keep the token safe for the quoted remote heredoc below.
[[ "$GH_TOKEN" =~ ^[A-Za-z0-9_.-]+$ ]]
[[ "$GITHUB_ACTOR" =~ ^[A-Za-z0-9-]+$ ]]
[[ "$REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]
[[ "$PROD_PATH" =~ ^/[A-Za-z0-9_./-]+$ ]]
[[ "$PROD_URL" =~ ^https://[A-Za-z0-9.-]+$ ]]
[[ "$PROD_PUBLIC_URL" =~ ^https://[A-Za-z0-9.-]+$ ]]
dry_run="${ROLLBACK_DRY_RUN:-false}"
[[ "$dry_run" == true || "$dry_run" == false ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(gh api "repos/$REPOSITORY/git/ref/heads/master" --jq '.object.sha')" = "$GITHUB_SHA"
git merge-base --is-ancestor "$ACTIVE_REVISION" "$GITHUB_SHA"

ssh_opts=(-o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 -o ConnectionAttempts=1 -p "$PROD_PORT")
host="$PROD_USER@$PROD_HOST"
plan="$(ssh "${ssh_opts[@]}" "$host" \
  "python3 - rollback-plan --app-root '$PROD_PATH' --expected-revision '$ACTIVE_REVISION'" \
  < scripts/production_provenance.py)"
previous="$(jq -er --arg active "$ACTIVE_REVISION" \
  'select(.status == "VERIFIED" and .active_revision == $active) | .previous_revision' <<<"$plan")"
[[ "$previous" =~ ^[0-9a-f]{40}$ ]]
test "$previous" != "$ACTIVE_REVISION"
git merge-base --is-ancestor "$previous" "$ACTIVE_REVISION"
git diff --quiet "$previous" "$ACTIVE_REVISION" -- backend/alembic/versions docker-compose.yml

ci_run_id="$(gh api "repos/$REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$previous&event=push&status=success&per_page=100" \
  --jq '[.workflow_runs[] | select(.name == "CI" and .event == "push" and .head_branch == "master" and .status == "completed" and .conclusion == "success")] | sort_by(.created_at) | last | .id // empty')"
[[ "$ci_run_id" =~ ^[1-9][0-9]*$ ]]
work="$(mktemp -d "$RUNNER_TEMP/single-slot-rollback.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
gh api "repos/$REPOSITORY/actions/runs/$ci_run_id" > "$work/run.json"
ci_attempt="$(jq -er '.run_attempt' "$work/run.json")"
[[ "$ci_attempt" =~ ^[1-9][0-9]*$ ]]
aggregate="$(gh api "repos/$REPOSITORY/actions/runs/$ci_run_id/jobs?per_page=100" --paginate \
  --jq '.jobs[] | select(.name == "branch-checks") | "\(.run_attempt) \(.status) \(.conclusion)"')"
test "$aggregate" = "$ci_attempt completed success"
for kind in backend bot; do
  gh run download "$ci_run_id" --repo "$REPOSITORY" --name "image-sbom-$kind-$previous" --dir "$work/$kind"
done
images="$(python scripts/deployment_contract.py rollback-ci-images \
  --repository "$REPOSITORY" --revision "$previous" --run-json "$work/run.json" --evidence-dir "$work")"
backend="$(jq -er '.backend' <<<"$images")"
bot="$(jq -er '.bot' <<<"$images")"
[[ "$backend" =~ ^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$ ]]
[[ "$bot" =~ ^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$ ]]
if [ "$dry_run" = true ]; then
  export DOCKER_CONFIG="$work/docker-config"
  mkdir -m 700 "$DOCKER_CONFIG"
  printf '%s' "$GH_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin >/dev/null
  docker manifest inspect "$backend" > /dev/null
  docker manifest inspect "$bot" > /dev/null
  echo "Single-slot rollback readiness verified: active=$ACTIVE_REVISION previous=$previous ci_run=$ci_run_id"
  exit 0
fi
git archive --format=tar "$GITHUB_SHA" scripts | gzip -n > "$work/scripts.tar.gz"

# The remote shell reads its script on stdin, so neither the token nor the
# temporary checkout becomes a persistent production credential or release.
set +e
{
  printf "IFS= read -r GHCR_TOKEN <<'YFC_TOKEN'\n%s\nYFC_TOKEN\n" "$GH_TOKEN"
  printf "ACTIVE='%s'\nPREVIOUS='%s'\nBACKEND='%s'\nBOT='%s'\n" "$ACTIVE_REVISION" "$previous" "$backend" "$bot"
  printf "PROD_PATH='%s'\nPROD_URL='%s'\nPROD_PUBLIC_URL='%s'\n" "$PROD_PATH" "$PROD_URL" "$PROD_PUBLIC_URL"
  printf "RUN_ID='%s'\nRUN_ATTEMPT='%s'\nCI_ID='%s'\nCI_ATTEMPT='%s'\nACTOR='%s'\n" \
    "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$ci_run_id" "$ci_attempt" "$GITHUB_ACTOR"
  cat <<'REMOTE'
set -Eeuo pipefail
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
base64 -d <<'YFC_ARCHIVE' | tar -xf - -C "$work"
REMOTE
  base64 "$work/scripts.tar.gz"
  cat <<'REMOTE'
YFC_ARCHIVE
export DOCKER_CONFIG="$work/docker-config"
mkdir -m 700 "$DOCKER_CONFIG"
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io --username "$ACTOR" --password-stdin >/dev/null
unset GHCR_TOKEN
cd "$PROD_PATH/current"
export PYTHONPATH="$work" COMPOSE_PROJECT_NAME=fit-mini-app
export DEPLOY_STATE_ROOT="$PROD_PATH/.artifacts/operations/deployments"
export DEPLOY_ARTIFACT_ROOT="$PROD_PATH/.artifacts"
export DEPLOY_SINGLE_SLOT_CONFIRMED_SHA="$ACTIVE"
export DEPLOY_GITHUB_RUN_ID="$RUN_ID" DEPLOY_GITHUB_RUN_ATTEMPT="$RUN_ATTEMPT"
export DEPLOY_CI_RUN_ID="$CI_ID" DEPLOY_CI_RUN_ATTEMPT="$CI_ATTEMPT"
export ROLLBACK_PREVIOUS_REVISION="$PREVIOUS" ROLLBACK_BACKEND_IMAGE="$BACKEND" ROLLBACK_BOT_IMAGE="$BOT"
unset BACKEND_IMAGE BOT_IMAGE
BACKEND_IMAGE="$(python3 -c 'from scripts.zero_downtime_deploy import _deployment_setting; print(_deployment_setting("BACKEND_IMAGE", ""))')"
BOT_IMAGE="$(python3 -c 'from scripts.zero_downtime_deploy import _deployment_setting; print(_deployment_setting("BOT_IMAGE", ""))')"
export BACKEND_IMAGE BOT_IMAGE
python3 "$work/scripts/zero_downtime_deploy.py" single-slot-rollback "$ACTIVE" "$PROD_URL" "$PROD_PUBLIC_URL"
python3 "$work/scripts/production_provenance.py" finalize-receipt --app-root "$PROD_PATH" \
  --expected-revision "$PREVIOUS" --run-id "$RUN_ID" --run-attempt "$RUN_ATTEMPT" \
  --ci-run-id "$CI_ID" --ci-run-attempt "$CI_ATTEMPT" \
  --backend-digest "${BACKEND##*@}" --bot-digest "${BOT##*@}"
REMOTE
} | ssh "${ssh_opts[@]}" "$host" 'bash -s'
statuses=("${PIPESTATUS[@]}")
source_status=${statuses[0]}
ssh_status=${statuses[1]}
set -e
if [ "$source_status" -ne 0 ]; then
  echo "Unable to deliver the complete rollback script" >&2
  exit "$source_status"
fi
if [ "$ssh_status" -ne 0 ] && [ "$ssh_status" -ne 255 ]; then
  echo "Rollback failed with SSH status $ssh_status" >&2
  exit "$ssh_status"
fi
if [ "$ssh_status" -eq 255 ]; then
  echo 'SSH transport failed; checking receipt without repeating rollback' >&2
fi
ssh "${ssh_opts[@]}" "$host" \
  "python3 - verify --app-root '$PROD_PATH' --expected-revision '$previous' --run-id '$GITHUB_RUN_ID' --run-attempt '$GITHUB_RUN_ATTEMPT' --ci-run-id '$ci_run_id' --ci-run-attempt '$ci_attempt' --backend-digest '${backend##*@}' --bot-digest '${bot##*@}'" \
  < scripts/production_provenance.py > "$work/verified.json"
python scripts/check_deployment.py "$PROD_URL" --expected-environment prod
python scripts/check_seo_surface.py "$PROD_PUBLIC_URL" --timeout 15
echo "Single-slot rollback verified: $previous"
