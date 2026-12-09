import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(
    not shutil.which("bash") or not shutil.which("timeout"),
    reason="recovery transport requires bash and timeout",
)


def _executable(path, content):
    path.write_text("#!/bin/sh\n" + content + "\n")
    path.chmod(0o755)


@pytest.fixture
def runner(tmp_path):
    bindir = tmp_path / "bin"
    bindir.mkdir()
    (tmp_path / "scripts").mkdir()
    (tmp_path / "scripts" / "production_provenance.py").write_text("# verifier sent via stdin")
    _executable(
        bindir / "ssh",
        """
count=0
test ! -f "$CALLS" || count="$(cat "$CALLS")"
count=$((count + 1))
echo "$count" > "$CALLS"
if [ "${HOST_ERROR:-0}" = 1 ]; then echo "Host key verification failed" >&2; exit 255; fi
if [ "$count" -le "${FAILS:-0}" ]; then echo "receipt unavailable" >&2; exit 1; fi
echo '{"status":"VERIFIED"}'
""",
    )
    _executable(bindir / "jq", "cat >/dev/null; exit 0")
    _executable(bindir / "sleep", "exit 0")
    _executable(
        bindir / "python",
        """
echo "$*" >> "$SMOKE_CALLS"
case "$*" in *"$FAIL_SMOKE"*) test -z "$FAIL_SMOKE" || exit 1;; esac
""",
    )
    env = {
        **os.environ,
        "PATH": str(bindir) + os.pathsep + os.environ["PATH"],
        "DEPLOY_SHA": "a" * 40,
        "CI_RUN_ID": "200",
        "CI_RUN_ATTEMPT": "1",
        "GITHUB_RUN_ID": "100",
        "GITHUB_RUN_ATTEMPT": "1",
        "BACKEND_DIGEST": "sha256:" + "b" * 64,
        "BOT_DIGEST": "sha256:" + "c" * 64,
        "PROD_HOST": "host",
        "PROD_PORT": "1337",
        "PROD_USER": "test",
        "PROD_PATH": "/test",
        "PROD_URL": "https://app.test",
        "PROD_PUBLIC_URL": "https://public.test",
        "CALLS": str(tmp_path / "calls"),
        "SMOKE_CALLS": str(tmp_path / "smokes"),
        "FAIL_SMOKE": "",
    }

    def run(**overrides):
        return subprocess.run(
            ["bash", str(ROOT / "scripts" / "recover_deployment.sh")],
            cwd=tmp_path,
            env={**env, **overrides},
            text=True,
            capture_output=True,
            timeout=30,
        )

    return run, tmp_path


def test_recovery_waits_only_for_read_only_verifier_then_runs_both_smokes(runner):
    run, root = runner
    result = run(FAILS="2")
    assert result.returncode == 0, result.stderr
    assert (root / "calls").read_text().strip() == "3"
    smokes = (root / "smokes").read_text()
    assert "check_deployment.py" in smokes and "check_seo_surface.py" in smokes
    assert "deploy_production.sh" not in smokes and "rollback" not in smokes


def test_unavailable_verifier_fails_after_bounded_attempts(runner):
    run, root = runner
    result = run(FAILS="10")
    assert result.returncode != 0
    assert (root / "calls").read_text().strip() == "10"
    assert not (root / "smokes").exists()


def test_host_key_mismatch_fails_immediately(runner):
    run, root = runner
    result = run(HOST_ERROR="1")
    assert result.returncode != 0
    assert (root / "calls").read_text().strip() == "1"
    assert not (root / "smokes").exists()


@pytest.mark.parametrize("failing_smoke", ["check_deployment.py", "check_seo_surface.py"])
def test_smoke_failure_is_not_converted_to_success(runner, failing_smoke):
    run, _ = runner
    assert run(FAIL_SMOKE=failing_smoke).returncode != 0
