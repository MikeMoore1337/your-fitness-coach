import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(not shutil.which("bash"), reason="workflow requires bash")


def _workflow():
    return yaml.safe_load((ROOT / ".github" / "workflows" / "deploy.yml").read_text())


@pytest.mark.parametrize(
    "ssh_status,host_error,recovery_calls,expected,verify_status",
    [
        (0, "", 1, 0, 0),
        (0, "", 1, 1, 1),
        (1, "", 0, 1, 0),
        (255, "", 1, 0, 0),
        (255, "", 1, 1, 1),
        (255, "Host key verification failed", 0, 1, 0),
    ],
)
def test_deploy_step_never_retries_mutation(
    tmp_path, ssh_status, host_error, recovery_calls, expected, verify_status
):
    deploy = _workflow()["jobs"]["deploy"]
    step = next(
        s
        for s in deploy["steps"]
        if s["name"] == "Deploy bundle with exact provenance and deployment evidence"
    )
    script = step["run"].replace("${{ github.run_id }}", "100")
    bins = tmp_path / "bin"
    bins.mkdir()
    ssh = bins / "ssh"
    ssh.write_text(
        '#!/bin/sh\necho call >> "$DEPLOY_CALLS"\nprintf "%s\\n" "$*" > "$REMOTE_COMMAND"\n'
        'cat >/dev/null\nprintf "%s\\n" "$HOST_ERROR" >&2\nexit "$SSH_STATUS"\n'
    )
    ssh.chmod(0o755)
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "recover_deployment.sh").write_text(
        '#!/bin/sh\necho call >> "$RECOVERY_CALLS"\nexit "$VERIFY_STATUS"\n'
    )
    env = {
        **os.environ,
        "PATH": str(bins) + os.pathsep + os.environ["PATH"],
        "SSH_STATUS": str(ssh_status),
        "VERIFY_STATUS": str(verify_status),
        "HOST_ERROR": host_error,
        "DEPLOY_CALLS": str(tmp_path / "deploy_calls"),
        "RECOVERY_CALLS": str(tmp_path / "recovery_calls"),
        "REMOTE_COMMAND": str(tmp_path / "remote"),
        "RUNNER_TEMP": str(tmp_path),
        "GHCR_TOKEN": "synthetic-token",
        "BUNDLE_NAME": "bundle",
        "BACKEND_IMAGE": "backend",
        "BOT_IMAGE": "bot",
        "ACTIVE_REVISION": "d" * 40,
        "DEPLOY_SHA": "a" * 40,
        "BACKEND_DIGEST": "sha256:" + "b" * 64,
        "BOT_DIGEST": "sha256:" + "c" * 64,
        "CI_RUN_ID": "200",
        "CI_RUN_ATTEMPT": "1",
        "GITHUB_RUN_ID": "100",
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_ACTOR": "actor",
        "PROD_HOST": "example",
        "PROD_PORT": "1337",
        "PROD_USER": "user",
        "PROD_PATH": "/test",
        "PROD_URL": "https://app.test",
        "PROD_PUBLIC_URL": "https://public.test",
        "PROD_ROLLOUT_MODE": "single-slot",
    }
    result = subprocess.run(
        ["bash", "-c", script], cwd=tmp_path, env=env, capture_output=True, text=True
    )
    assert (result.returncode == 0) == (expected == 0), result.stderr
    assert (tmp_path / "deploy_calls").read_text().splitlines() == ["call"]
    calls = tmp_path / "recovery_calls"
    observed_recovery_calls = len(calls.read_text().splitlines()) if calls.exists() else 0
    assert observed_recovery_calls == recovery_calls
    remote = (tmp_path / "remote").read_text()
    assert remote.count("bash scripts/deploy_production.sh") == 1
    assert "rollback" not in remote
    assert remote.index("bash scripts/deploy_production.sh") < remote.index("ln -sfn")
    assert remote.index("ln -sfn") < remote.index("production_host_cleanup.py")
    assert remote.index("production_host_cleanup.py") < remote.index("finalize-receipt")


def test_final_receipt_and_digest_evidence_contract():
    workflow = _workflow()
    assert workflow["concurrency"] == {"group": "production", "cancel-in-progress": False}
    deploy = workflow["jobs"]["deploy"]
    evidence = next(s["run"] for s in deploy["steps"] if s.get("id") == "build-evidence")
    assert 'gh run download "$CI_RUN_ID"' in evidence
    assert '.status == "completed"' in evidence and '.conclusion == "success"' in evidence
    assert ".ci_run_id == $ci_run" in evidence and ".ci_run_attempt == $ci_attempt" in evidence
    assert '.image.ref == ($repository + "@" + .image.digest)' in evidence
