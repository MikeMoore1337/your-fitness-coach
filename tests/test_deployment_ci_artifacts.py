import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(
    os.name != "posix" or not shutil.which("bash") or not shutil.which("jq"),
    reason="CI artifact verification requires bash and jq",
)


@pytest.mark.parametrize(
    "change",
    ["", "ci_status", "run_id", "ci_attempt", "revision", "digest", "repository", "missing"],
)
def test_digest_is_from_exact_successful_ci_artifact(tmp_path, change):
    sha = "a" * 40
    repo = "example/product"
    artifacts = tmp_path / "artifacts"
    for kind, char in (("backend", "b"), ("bot", "c")):
        directory = artifacts / f"image-sbom-{kind}-{sha}"
        directory.mkdir(parents=True)
        digest = "sha256:" + char * 64
        data = {
            "schema_version": 1,
            "ci_run_id": "200",
            "ci_run_attempt": "4",
            "image": {
                "source_revision": sha,
                "oci_revision": sha,
                "architecture": "linux/amd64",
                "digest": digest,
                "local_image_id": "sha256:" + "d" * 64,
                "ref": f"ghcr.io/{repo}-{kind}@{digest}",
            },
        }
        if kind == "backend":
            if change == "run_id":
                data["ci_run_id"] = "199"
            elif change == "ci_attempt":
                data["ci_run_attempt"] = "3"
            elif change == "revision":
                data["image"]["source_revision"] = "e" * 40
            elif change == "digest":
                data["image"]["digest"] = "sha256:invalid"
            elif change == "repository":
                data["image"]["ref"] = "ghcr.io/other/image@" + digest
        if not (kind == "backend" and change == "missing"):
            (directory / "provenance.json").write_text(json.dumps(data))
    ci = {
        "name": "CI",
        "head_sha": sha,
        "event": "push",
        "head_branch": "master",
        "status": "in_progress" if change == "ci_status" else "completed",
        "conclusion": "success",
        "run_attempt": 4,
    }
    ci_json = tmp_path / "ci.json"
    ci_json.write_text(json.dumps(ci))
    bins = tmp_path / "bin"
    bins.mkdir()
    gh = bins / "gh"
    gh.write_text("""#!/bin/sh
if [ "$1" = api ]; then cat "$CI_JSON"; exit; fi
while [ "$#" -gt 0 ]; do
  case "$1" in --name) name="$2"; shift;; --dir) dir="$2"; shift;; esac
  shift
done
mkdir -p "$dir"
cp "$ARTIFACTS/$name/provenance.json" "$dir/provenance.json"
""")
    gh.chmod(0o755)
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "deploy.yml").read_text())
    script = next(
        step["run"]
        for step in workflow["jobs"]["deploy"]["steps"]
        if step.get("id") == "build-evidence"
    )
    env = {
        **os.environ,
        "PATH": str(bins) + os.pathsep + os.environ["PATH"],
        "CI_JSON": str(ci_json),
        "ARTIFACTS": str(artifacts),
        "RUNNER_TEMP": str(tmp_path),
        "GITHUB_OUTPUT": str(tmp_path / "outputs"),
        "CI_RUN_ID": "200",
        "DEPLOY_SHA": sha,
        "REPOSITORY": repo,
        "BACKEND_REF": f"ghcr.io/{repo}-backend:{sha}",
        "BOT_REF": f"ghcr.io/{repo}-bot:{sha}",
    }
    result = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True)
    assert (result.returncode == 0) == (change == ""), result.stderr
    if not change:
        output = (tmp_path / "outputs").read_text()
        assert "ci_attempt=4" in output
        assert "backend_digest=sha256:" + "b" * 64 in output
        assert "bot_digest=sha256:" + "c" * 64 in output
