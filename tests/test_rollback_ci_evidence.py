import hashlib
import json

import pytest
from scripts import deployment_contract as contract

SHA = "a" * 40


@pytest.fixture
def evidence(tmp_path):
    run = {
        "id": 123,
        "run_attempt": 1,
        "name": "CI",
        "event": "push",
        "head_branch": "master",
        "head_sha": SHA,
        "status": "completed",
        "conclusion": "success",
    }
    for kind, char in (("backend", "b"), ("bot", "c")):
        directory = tmp_path / kind
        directory.mkdir()
        digest = "sha256:" + char * 64
        sboms = {}
        for format_name, filename in (
            ("cyclonedx", "sbom.cyclonedx.json"),
            ("spdx_json", "sbom.spdx.json"),
        ):
            content = (kind + filename).encode()
            (directory / filename).write_bytes(content)
            sboms[format_name] = {"path": filename, "sha256": hashlib.sha256(content).hexdigest()}
        payload = {
            "schema_version": 1,
            "image": {
                "digest": digest,
                "local_image_id": digest,
                "ref": f"ghcr.io/owner/repo-{kind}@{digest}",
                "source_revision": SHA,
                "oci_revision": SHA,
                "architecture": "linux/amd64",
            },
            "sboms": sboms,
        }
        (directory / "provenance.json").write_text(json.dumps(payload))
    return run, tmp_path


def test_legacy_first_attempt_and_current_artifact_are_bound_to_ci(evidence):
    run, root = evidence
    result = contract.rollback_ci_images("owner/repo", SHA, run, root)
    assert result["backend"] == "ghcr.io/owner/repo-backend@sha256:" + "b" * 64
    assert result["bot"] == "ghcr.io/owner/repo-bot@sha256:" + "c" * 64
    for kind in ("backend", "bot"):
        path = root / kind / "provenance.json"
        payload = json.loads(path.read_text())
        payload.update(ci_run_id="123", ci_run_attempt="2")
        path.write_text(json.dumps(payload))
    run["run_attempt"] = 2
    assert contract.rollback_ci_images("owner/repo", SHA, run, root) == result


@pytest.mark.parametrize(
    "case",
    [
        "failed_ci",
        "wrong_revision",
        "wrong_branch",
        "wrong_event",
        "legacy_rerun",
        "partial_identity",
        "wrong_run",
        "wrong_digest",
        "wrong_repo",
        "wrong_sbom",
    ],
)
def test_rollback_rejects_unproven_ci_and_image_evidence(evidence, case):
    run, root = evidence
    path = root / "backend" / "provenance.json"
    payload = json.loads(path.read_text())
    if case == "failed_ci":
        run["conclusion"] = "failure"
    elif case == "wrong_revision":
        run["head_sha"] = "d" * 40
    elif case == "wrong_branch":
        run["head_branch"] = "dev"
    elif case == "wrong_event":
        run["event"] = "pull_request"
    elif case == "legacy_rerun":
        run["run_attempt"] = 2
    elif case == "partial_identity":
        payload["ci_run_id"] = "123"
    elif case == "wrong_run":
        payload.update(ci_run_id="124", ci_run_attempt="1")
    elif case == "wrong_digest":
        payload["image"]["digest"] = "sha256:" + "d" * 64
    elif case == "wrong_repo":
        payload["image"]["ref"] = "ghcr.io/other/image@" + payload["image"]["digest"]
    elif case == "wrong_sbom":
        (root / "backend" / "sbom.spdx.json").write_text("tampered")
    path.write_text(json.dumps(payload))
    with pytest.raises(contract.DeploymentContractError):
        contract.rollback_ci_images("owner/repo", SHA, run, root)
