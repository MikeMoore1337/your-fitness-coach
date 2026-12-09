import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
ACTIVE = "a" * 40
PREVIOUS = "b" * 40
BACKEND = "ghcr.io/owner/repo-backend@sha256:" + "c" * 64
BOT = "ghcr.io/owner/repo-bot@sha256:" + "d" * 64
pytestmark = pytest.mark.skipif(not shutil.which("bash"), reason="workflow requires bash")


def _stub(directory: Path, name: str, content: str) -> None:
    path = directory / name
    path.write_text("#!/bin/sh\nset -eu\n" + content, encoding="utf-8")
    path.chmod(0o755)


@pytest.mark.parametrize("token", ["synthetic_token", "ghs_123_eyJhbGciOi.test-payload.signature"])
@pytest.mark.parametrize(
    "execute_status,verify_status,diff_status,dry_run,aggregate,expected,calls",
    [
        (0, 0, 0, False, "success", 0, ["plan", "execute", "verify"]),
        (255, 0, 0, False, "success", 0, ["plan", "execute", "verify"]),
        (255, 1, 0, False, "success", 1, ["plan", "execute", "verify"]),
        (1, 0, 0, False, "success", 1, ["plan", "execute"]),
        (0, 0, 1, False, "success", 1, ["plan"]),
        (0, 0, 0, True, "success", 0, ["plan"]),
        (0, 0, 0, False, "failure", 1, ["plan"]),
    ],
)
def test_workflow_rolls_back_once_and_requires_final_receipt(
    tmp_path, execute_status, verify_status, diff_status, dry_run, aggregate, expected, calls, token
):
    bins = tmp_path / "bin"
    bins.mkdir()
    _stub(
        bins,
        "git",
        """case "$1" in
  rev-parse) echo "$GITHUB_SHA";;
  merge-base) exit 0;;
  diff) exit "$DIFF_STATUS";;
  archive) printf archive;;
  *) exit 2;;
esac
""",
    )
    _stub(
        bins,
        "gh",
        """case "$*" in
  *git/ref/heads/master*) echo "$GITHUB_SHA";;
  *workflows/ci.yml/runs*) echo 123;;
  *actions/runs/123/jobs*) echo "1 completed $AGGREGATE";;
  *actions/runs/123*) echo '{"run_attempt":1}';;
  *"run download"*) exit 0;;
  *) exit 2;;
esac
""",
    )
    _stub(
        bins,
        "jq",
        """case "$*" in
  *previous_revision*) echo "$PREVIOUS";;
  *'.backend'*) echo "$BACKEND";;
  *'.bot'*) echo "$BOT";;
  *run_attempt*) echo 1;;
  *) exit 2;;
esac
""",
    )
    _stub(
        bins,
        "python",
        """case "$1" in
  scripts/deployment_contract.py) printf '{"backend":"%s","bot":"%s"}\\n' "$BACKEND" "$BOT";;
  scripts/check_deployment.py|scripts/check_seo_surface.py) exit 0;;
  *) exit 2;;
esac
""",
    )
    _stub(
        bins,
        "ssh",
        """case "$*" in
  *rollback-plan*) echo plan >> "$CALLS"; cat >/dev/null; echo '{}';;
  *"bash -s"*) echo execute >> "$CALLS"; cat > "$REMOTE_SCRIPT"; exit "$EXECUTE_STATUS";;
  *"python3 - verify"*) echo verify >> "$CALLS"; cat >/dev/null; echo '{}'; exit "$VERIFY_STATUS";;
  *) exit 2;;
esac
""",
    )
    _stub(
        bins,
        "docker",
        """case "$1" in
  login) cat >/dev/null; exit 0;;
  manifest) exit 0;;
  *) exit 2;;
esac
""",
    )
    env = {
        **os.environ,
        "PATH": str(bins) + os.pathsep + os.environ["PATH"],
        "ACTIVE_REVISION": ACTIVE,
        "PREVIOUS": PREVIOUS,
        "BACKEND": BACKEND,
        "BOT": BOT,
        "GITHUB_SHA": ACTIVE,
        "GITHUB_RUN_ID": "100",
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_ACTOR": "test-owner",
        "GH_TOKEN": token,
        "REPOSITORY": "owner/repo",
        "PROD_HOST": "host.example",
        "PROD_USER": "user",
        "PROD_PORT": "1337",
        "PROD_PATH": "/srv/test",
        "PROD_URL": "https://app.example",
        "PROD_PUBLIC_URL": "https://example",
        "RUNNER_TEMP": str(tmp_path),
        "CALLS": str(tmp_path / "calls"),
        "REMOTE_SCRIPT": str(tmp_path / "remote"),
        "EXECUTE_STATUS": str(execute_status),
        "VERIFY_STATUS": str(verify_status),
        "DIFF_STATUS": str(diff_status),
        "ROLLBACK_DRY_RUN": "true" if dry_run else "false",
        "AGGREGATE": aggregate,
    }
    result = subprocess.run(
        ["bash", str(ROOT / "scripts" / "single_slot_rollback.sh")],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
    )
    assert (result.returncode == 0) == (expected == 0), result.stderr
    assert (tmp_path / "calls").read_text().splitlines() == calls
    if "execute" in calls:
        remote = (tmp_path / "remote").read_text()
        assert f"\n{token}\n" in remote
        assert remote.count('single-slot-rollback "$ACTIVE"') == 1
        assert "finalize-receipt" in remote
        assert 'scripts/production_provenance.py" verify' not in remote
        subprocess.run(["bash", "-n", str(tmp_path / "remote")], check=True, capture_output=True)


@pytest.mark.parametrize(
    "token", ["", "token\nYFC_TOKEN\necho injected", "$(echo injected)", "token;echo injected"]
)
def test_workflow_rejects_token_that_could_inject_remote_shell(tmp_path, token):
    bins = tmp_path / "bin"
    bins.mkdir()
    _stub(bins, "git", 'touch "$CALLS"; exit 0\n')
    env = {
        **os.environ,
        "PATH": str(bins) + os.pathsep + os.environ["PATH"],
        "ACTIVE_REVISION": ACTIVE,
        "GITHUB_SHA": ACTIVE,
        "GITHUB_RUN_ID": "100",
        "GITHUB_RUN_ATTEMPT": "1",
        "PROD_PORT": "1337",
        "GH_TOKEN": token,
        "CALLS": str(tmp_path / "calls"),
    }
    result = subprocess.run(
        ["bash", str(ROOT / "scripts" / "single_slot_rollback.sh")],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
    )
    assert result.returncode != 0
    assert not (tmp_path / "calls").exists()


def test_existing_workflow_selects_one_rollback_mode():
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "deploy.yml").read_text())
    assert workflow["concurrency"] == {"group": "production", "cancel-in-progress": False}
    steps = workflow["jobs"]["rollback"]["steps"]
    single = next(
        step for step in steps if step["name"] == "Verify or roll back single-slot release"
    )
    slots = next(step for step in steps if step["name"] == "Roll back and run production smoke")
    assert single["if"] == "steps.rollback-mode.outputs.mode == 'single'"
    assert (
        slots["if"]
        == "steps.rollback-mode.outputs.mode == 'slots' && inputs.operation == 'rollback'"
    )
    assert (
        single["env"]["ROLLBACK_DRY_RUN"]
        == "${{ inputs.operation == 'verify-rollback' && 'true' || 'false' }}"
    )
