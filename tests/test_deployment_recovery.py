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


def test_receipt_check_excludes_only_its_own_process(successful, monkeypatch):
    root, _, _, snapshot = successful
    provenance.finalize_deployment_receipt(root, IDENTITY)
    monkeypatch.setattr(
        provenance,
        "_run",
        lambda command: f"{provenance.os.getpid()} python scripts/zero_downtime_deploy.py rollback",
    )
    provenance.verify_deployment_receipt(root, IDENTITY, snapshot)
    monkeypatch.setattr(
        provenance,
        "_run",
        lambda command: (
            f"{provenance.os.getpid() + 1} python scripts/zero_downtime_deploy.py rollback"
        ),
    )
    with pytest.raises(provenance.ProvenanceError, match="still running"):
        provenance.verify_deployment_receipt(root, IDENTITY, snapshot)


@pytest.fixture
def single_slot_history(successful):
    root, evidence, summary, snapshot = successful
    summary["started_at"] = 120.0
    (evidence / "summary.json").write_text(json.dumps(summary))
    provenance.finalize_deployment_receipt(root, IDENTITY)
    previous = root / ".artifacts" / "operations" / "deployments" / "previous"
    previous.mkdir()
    old = {
        "deployment_id": "previous",
        "target_revision": "d" * 40,
        "verdict": "active",
        "ended_at": 100.0,
        "stages": [
            {"name": name, "status": "passed"}
            for name in (
                "pull_and_verify",
                "backup",
                "migration",
                "application_start",
                "verification",
            )
        ],
    }
    (previous / "summary.json").write_text(json.dumps(old))
    release = root / "releases" / ("d" * 40)
    release.mkdir(parents=True)
    (release / ".deployment-sha").write_text("d" * 40)
    for revision in (SHA, "d" * 40):
        versions = root / "releases" / revision / "backend" / "alembic" / "versions"
        versions.mkdir(parents=True)
        (versions / "001.py").write_text("revision = 'head'\n")
        (root / "releases" / revision / "docker-compose.yml").write_text("services: {}\n")
    return root, evidence, previous, old, snapshot


def test_single_slot_rollback_selects_verified_previous_success(single_slot_history):
    root, _, _, _, snapshot = single_slot_history
    assert provenance.single_slot_rollback_target(root, SHA, snapshot) == "d" * 40


def test_single_slot_rollback_ignores_legacy_summary_without_receipt(single_slot_history):
    root, active, _, _, snapshot = single_slot_history
    stale = active.parent / "stale"
    stale.mkdir()
    (stale / "summary.json").write_text(json.dumps({"target_revision": SHA}))
    assert provenance.single_slot_rollback_target(root, SHA, snapshot) == "d" * 40


@pytest.mark.parametrize(
    "case",
    [
        "receipt_missing",
        "receipt_stale",
        "previous_missing",
        "previous_failed",
        "previous_incomplete",
        "previous_after_active",
        "previous_ambiguous",
        "marker_mismatch",
        "runtime_mismatch",
        "state_present",
        "schema_changed",
        "state_symlink",
        "compose_changed",
    ],
)
def test_single_slot_rollback_rejects_unproven_history(single_slot_history, case):
    root, active, previous, old, snapshot = single_slot_history
    if case == "receipt_missing":
        (active / "receipt.json").unlink()
    elif case == "receipt_stale":
        receipt = json.loads((active / "receipt.json").read_text())
        receipt["backend_digest"] = BOT
        (active / "receipt.json").write_text(json.dumps(receipt))
    elif case == "previous_missing":
        (previous / "summary.json").unlink()
    elif case == "previous_failed":
        old["verdict"] = "rolled back"
    elif case == "previous_incomplete":
        old["stages"] = old["stages"][:-1]
    elif case == "previous_after_active":
        old["ended_at"] = 121.0
    elif case == "previous_ambiguous":
        duplicate = previous.parent / "duplicate"
        duplicate.mkdir()
        (duplicate / "summary.json").write_text(json.dumps({**old, "deployment_id": "duplicate"}))
    elif case == "marker_mismatch":
        (root / "releases" / ("d" * 40) / ".deployment-sha").write_text("e" * 40)
    elif case == "runtime_mismatch":
        snapshot["services"]["worker"]["health"] = "unhealthy"
    elif case == "state_present":
        (previous.parent / "state.json").write_text("{}")
    elif case == "schema_changed":
        (root / "releases" / SHA / "backend" / "alembic" / "versions" / "001.py").write_text(
            "changed"
        )
    elif case == "state_symlink":
        (previous.parent / "state.json").symlink_to(previous.parent / "missing")
    elif case == "compose_changed":
        (root / "releases" / SHA / "docker-compose.yml").write_text("changed")
    if case in {"previous_failed", "previous_incomplete", "previous_after_active"}:
        (previous / "summary.json").write_text(json.dumps(old))
    with pytest.raises(provenance.ProvenanceError):
        provenance.single_slot_rollback_target(root, SHA, snapshot)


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
