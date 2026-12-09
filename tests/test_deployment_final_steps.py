"""Exercise the actual remote command with disposable local filesystem actions."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(
    os.name != "posix" or not shutil.which("bash"), reason="requires POSIX shell"
)


def _bin(path, text):
    path.write_text("#!/bin/sh\n" + text + "\n")
    path.chmod(0o755)


@pytest.mark.parametrize("failure", ["", "deploy", "install", "current", "cleanup", "verify"])
def test_final_receipt_only_after_all_remote_steps(tmp_path, failure):
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "deploy.yml").read_text())
    step = next(
        item["run"]
        for item in workflow["jobs"]["deploy"]["steps"]
        if item["name"] == "Deploy bundle with exact provenance and deployment evidence"
    ).replace("${{ github.run_id }}", "100")
    bins = tmp_path / "bin"
    bins.mkdir()
    _bin(bins / "ssh", 'for arg do last="$arg"; done\nexec /bin/bash -c "$last"')
    _bin(bins / "tar", "exit 0")
    _bin(bins / "docker", "cat >/dev/null; exit 0")
    _bin(
        bins / "bash",
        """
case "$1" in
  scripts/deploy_production.sh) [ "$FAIL_ACTION" != deploy ];;
  *) exec /bin/bash "$@";;
esac
""",
    )
    _bin(
        bins / "install",
        """
n=0; test ! -f "$INSTALL_CALLS" || n="$(cat "$INSTALL_CALLS")"
n=$((n + 1)); echo "$n" > "$INSTALL_CALLS"
if [ "$FAIL_ACTION" = install ] && [ "$n" = 2 ]; then exit 1; fi
exec /usr/bin/install "$@"
""",
    )
    _bin(
        bins / "ln",
        """
if [ "$FAIL_ACTION" = current ]; then exit 1; fi
exec /usr/bin/ln "$@"
""",
    )
    _bin(
        bins / "python3",
        """
case "$1" in
  */production_host_cleanup.py) [ "$FAIL_ACTION" != cleanup ];;
  */production_provenance.py) echo complete > "$RECEIPT";;
  *) exit 1;;
esac
""",
    )
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "recover_deployment.sh").write_text('#!/bin/sh\ntest "$FAIL_ACTION" != verify\n')
    app = tmp_path / "app"
    app.mkdir()
    (app / ".env").write_text("SYNTHETIC=true\n")
    state = app / ".artifacts" / "operations" / "deployments"
    state.mkdir(parents=True)
    (state / "last-successful-revision").write_text("d" * 40 + "\n")
    env = {
        **os.environ,
        "PATH": str(bins) + os.pathsep + os.environ["PATH"],
        "FAIL_ACTION": failure,
        "INSTALL_CALLS": str(tmp_path / "installs"),
        "RECEIPT": str(tmp_path / "receipt"),
        "RUNNER_TEMP": str(tmp_path),
        "GHCR_TOKEN": "synthetic-token",
        "BUNDLE_NAME": "absent-test-bundle",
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
        "PROD_PATH": str(app),
        "PROD_URL": "https://app.test",
        "PROD_PUBLIC_URL": "https://public.test",
        "PROD_ROLLOUT_MODE": "single-slot",
    }
    result = subprocess.run(
        ["/bin/bash", "-c", step], cwd=tmp_path, env=env, capture_output=True, text=True
    )
    assert (result.returncode == 0) == (failure == ""), result.stderr
    assert (tmp_path / "receipt").exists() == (failure in ("", "verify"))
