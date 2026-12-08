import copy
import json

import pytest
from scripts import production_provenance as provenance
from scripts import zero_downtime_deploy as deploy

SHA = "a" * 40
BACKEND = "sha256:" + "b" * 64
BOT = "sha256:" + "c" * 64
IDENTITY = provenance._deployment_identity(SHA, "100", "2", "200", "4", BACKEND, BOT)


@pytest.fixture
def successful(tmp_path, monkeypatch):
    root = tmp_path / "app"
    evidence = root / ".artifacts" / "operations" / "deployments" / "deployment-1"
    evidence.mkdir(parents=True)
    summary = {
        "deployment_id": "deployment-1",
        "target_revision": SHA,
        "previous_revision": "d" * 40,
        "github_run_id": "100",
        "github_run_attempt": "2",
        "ci_run_id": "200",
        "ci_run_attempt": "4",
        "verdict": "active",
        "ended_at": 123.0,
        "stages": [{"name": "migration", "status": "passed"}],
    }
    (evidence / "summary.json").write_text(json.dumps(summary))
    services = {}
    for service, digest in (("backend", BACKEND), ("worker", BACKEND), ("bot", BOT)):
        services[service] = {
            "revision": SHA,
            "status": "running",
            "health": "healthy",
            "immutable_image": True,
            "image_ref": "example/image@" + digest,
            "repo_digests": [digest],
        }
    services["bot"]["polling_owner"] = {"verified": True}
    services["bot"]["runtime_markers"] = dict.fromkeys(provenance.BOT_RUNTIME_MARKERS, True)
    snapshot = {
        "status": "OK",
        "recorded_revision": SHA,
        "runtime_revision": SHA,
        "runtime_uniform": True,
        "services": services,
        "release": {"exists_and_matches": True},
        "current": {"target": str(root / "releases" / SHA)},
        "database": {"consistent": True, "current_revisions": ["head"], "head_revisions": ["head"]},
        "errors": [],
    }
    monkeypatch.setattr(provenance, "_run", lambda command: "")
    return root, evidence, summary, snapshot


def test_final_receipt_binds_summary_to_exact_run_and_build(successful):
    root, evidence, _, snapshot = successful
    with pytest.raises(provenance.ProvenanceError, match="receipt unavailable"):
        provenance.verify_deployment_receipt(root, IDENTITY, snapshot)
    provenance.finalize_deployment_receipt(root, IDENTITY)
    provenance.verify_deployment_receipt(root, IDENTITY, snapshot)
    assert json.loads((evidence / "receipt.json").read_text()) == {
        **IDENTITY,
        "deployment_id": "deployment-1",
        "status": "complete",
    }
    with pytest.raises(provenance.ProvenanceError, match="already exists"):
        provenance.finalize_deployment_receipt(root, IDENTITY)


@pytest.mark.parametrize(
    "field,value",
    [
        ("github_run_id", "99"),
        ("github_run_attempt", "1"),
        ("ci_run_id", "199"),
        ("ci_run_attempt", "3"),
        ("backend_digest", BOT),
        ("bot_digest", BACKEND),
        ("status", "running"),
        ("deployment_id", "other"),
    ],
)
def test_stale_or_tampered_receipt_is_rejected(successful, field, value):
    root, evidence, _, snapshot = successful
    provenance.finalize_deployment_receipt(root, IDENTITY)
    path = evidence / "receipt.json"
    receipt = json.loads(path.read_text())
    receipt[field] = value
    path.write_text(json.dumps(receipt))
    with pytest.raises(provenance.ProvenanceError, match="does not match"):
        provenance.verify_deployment_receipt(root, IDENTITY, snapshot)


@pytest.mark.parametrize(
    "field,value",
    [
        ("github_run_id", "99"),
        ("github_run_attempt", "1"),
        ("ci_run_id", "199"),
        ("ci_run_attempt", "3"),
        ("target_revision", "e" * 40),
    ],
)
def test_stale_summary_and_repeated_sha_cannot_be_accepted(successful, field, value):
    root, evidence, summary, _ = successful
    summary[field] = value
    (evidence / "summary.json").write_text(json.dumps(summary))
    with pytest.raises(provenance.ProvenanceError, match="missing or ambiguous"):
        provenance.finalize_deployment_receipt(root, IDENTITY)
    assert not (evidence / "receipt.json").exists()


@pytest.mark.parametrize(
    "field,value",
    [
        ("verdict", "rolled back"),
        ("ended_at", 0),
        ("stages", [{"name": "migration", "status": "failed"}]),
        ("stages", []),
    ],
)
def test_partial_or_failed_summary_cannot_be_finalized(successful, field, value):
    root, evidence, summary, _ = successful
    summary[field] = value
    (evidence / "summary.json").write_text(json.dumps(summary))
    with pytest.raises(provenance.ProvenanceError, match="incomplete or unsuccessful"):
        provenance.finalize_deployment_receipt(root, IDENTITY)


def test_same_sha_noop_receipt_requires_fresh_matching_identity(successful):
    root, evidence, summary, snapshot = successful
    summary.update(previous_revision=SHA, stages=[])
    (evidence / "summary.json").write_text(json.dumps(summary))
    provenance.finalize_deployment_receipt(root, IDENTITY)
    provenance.verify_deployment_receipt(root, IDENTITY, snapshot)
    old_attempt = provenance._deployment_identity(SHA, "100", "3", "200", "4", BACKEND, BOT)
    with pytest.raises(provenance.ProvenanceError):
        provenance.verify_deployment_receipt(root, old_attempt, snapshot)


@pytest.mark.parametrize(
    "case",
    [
        "backend_digest",
        "worker_digest",
        "bot_digest",
        "revision",
        "marker",
        "release",
        "backend_health",
        "worker_health",
        "migration",
        "polling",
        "current",
    ],
)
def test_runtime_mismatch_is_rejected(successful, case):
    root, _, _, original = successful
    provenance.finalize_deployment_receipt(root, IDENTITY)
    snapshot = copy.deepcopy(original)
    services = snapshot["services"]
    if case.endswith("_digest"):
        services[case.removesuffix("_digest")]["image_ref"] = "example/image@" + BOT
        if case == "bot_digest":
            services["bot"]["image_ref"] = "example/image@" + BACKEND
    elif case == "revision":
        snapshot["runtime_revision"] = "f" * 40
    elif case == "marker":
        snapshot["recorded_revision"] = "f" * 40
    elif case == "release":
        snapshot["release"]["exists_and_matches"] = False
    elif case.endswith("_health"):
        services[case.removesuffix("_health")]["health"] = "unhealthy"
    elif case == "migration":
        snapshot["database"]["head_revisions"] = ["other"]
    elif case == "polling":
        services["bot"]["polling_owner"]["verified"] = False
    else:
        snapshot["current"]["target"] = "old"
    with pytest.raises(provenance.ProvenanceError):
        provenance.verify_deployment_receipt(root, IDENTITY, snapshot)


@pytest.mark.parametrize(
    "process",
    [
        "scripts/zero_downtime_deploy.py",
        "scripts/deploy_production.sh",
        "scripts/production_host_cleanup.py",
    ],
)
def test_running_rollout_blocks_recovery(successful, monkeypatch, process):
    root, _, _, snapshot = successful
    provenance.finalize_deployment_receipt(root, IDENTITY)
    monkeypatch.setattr(provenance, "_run", lambda command: "python3 " + process + " deploy")
    with pytest.raises(provenance.ProvenanceError, match="still running"):
        provenance.verify_deployment_receipt(root, IDENTITY, snapshot)


def test_summary_gets_run_identity_only_when_supplied(tmp_path, monkeypatch):
    evidence = deploy.Evidence("x", SHA, "d" * 40, "legacy", "legacy", 1.0, verdict="active")
    monkeypatch.setenv("DEPLOY_GITHUB_RUN_ID", "100")
    monkeypatch.setenv("DEPLOY_GITHUB_RUN_ATTEMPT", "2")
    monkeypatch.setenv("DEPLOY_CI_RUN_ID", "200")
    monkeypatch.setenv("DEPLOY_CI_RUN_ATTEMPT", "4")
    path = tmp_path / "summary.json"
    deploy._write_evidence(path, evidence)
    result = json.loads(path.read_text())
    assert (
        result["github_run_id"],
        result["github_run_attempt"],
        result["ci_run_id"],
        result["ci_run_attempt"],
    ) == ("100", "2", "200", "4")
