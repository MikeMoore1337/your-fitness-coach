from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest


def _load_module():
    path = Path(__file__).parents[1] / "scripts" / "hermes_colocation.py"
    spec = importlib.util.spec_from_file_location("hermes_colocation", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


hermes = _load_module()


def _install_args(*extra: str):
    return hermes._parser().parse_args(
        [
            "install",
            "--source-root",
            "source",
            "--source-definitions",
            "definitions",
            "--worker-env",
            "worker.env",
            "--yfc-sha",
            "a" * 40,
            "--discovery-image",
            "registry.invalid/hermes-discovery@sha256:" + "a" * 64,
            "--worker-image",
            "registry.invalid/hermes-worker@sha256:" + "b" * 64,
            *extra,
        ]
    )


@pytest.mark.parametrize("value", ["registry.invalid/hermes-worker@sha256:" + "b" * 64])
def test_colocation_accepts_only_registry_content_addressed_images(value: str) -> None:
    assert hermes.validate_image_ref(value) == value


def test_colocation_rejects_local_image_ids() -> None:
    with pytest.raises(hermes.ColocationError):
        hermes.validate_image_ref("sha256:" + "a" * 64)


@pytest.mark.parametrize(
    "value", ["registry.invalid/hermes-worker:latest", "registry.invalid/hermes-worker:stable"]
)
def test_colocation_rejects_floating_images(value: str) -> None:
    with pytest.raises(hermes.ColocationError):
        hermes.validate_image_ref(value)


def test_install_defaults_to_separate_vm_without_a_yfc_deployment_lock() -> None:
    args = _install_args()

    assert args.mode == "separate-vm"
    assert args.deployment_lock is None


def test_colocation_requires_an_explicit_deployment_lock() -> None:
    args = _install_args("--mode", "colocated-isolated")

    with pytest.raises(hermes.ColocationError, match="explicit --deployment-lock"):
        hermes.install(args)


def test_image_inspection_must_match_the_pinned_identity(monkeypatch: pytest.MonkeyPatch) -> None:
    pinned = "sha256:" + "a" * 64

    class Result:
        returncode = 0
        stdout = json.dumps({"Id": "sha256:" + "b" * 64, "RepoDigests": []})

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())

    with pytest.raises(hermes.ColocationError, match="does not match"):
        hermes.verify_image(pinned, role="worker")


def test_unit_rendering_preserves_repository_digest_separator(tmp_path: Path) -> None:
    root = Path(__file__).parents[1]
    target = tmp_path / "systemd"
    image = "registry.invalid/hermes-discovery@sha256:" + "d" * 64

    hermes._render_units(
        root,
        target,
        definitions_digest="e" * 64,
        discovery_image=image,
        mode="colocated-isolated",
        deployment_lock="/srv/yfc/fit-mini-app/.artifacts/operations/deployments/deployment.lock",
    )

    rendered = (target / "hermes-discovery.service").read_text(encoding="utf-8")
    assert image in rendered
    assert "COLOCATED_ISOLATED_HERMES=yes" in rendered
    assert "hermes_egress.py refresh" in rendered
    assert "@DISCOVERY_IMAGE@" not in rendered


def test_unit_rendering_preserves_timer_bytes(tmp_path: Path) -> None:
    source = tmp_path / "source" / "deploy" / "hermes-discovery" / "systemd"
    source.mkdir(parents=True)
    original = Path(__file__).parents[1] / "deploy" / "hermes-discovery" / "systemd"
    for unit in original.iterdir():
        if unit.is_file():
            shutil.copyfile(unit, source / unit.name)
    timer = source / "hermes-discovery.timer"
    timer_bytes = (
        b"[Timer]\nOnBootSec=5min\n" if os.linesep == "\r\n" else b"[Timer]\r\nOnBootSec=5min\r\n"
    )
    timer.write_bytes(timer_bytes)
    target = tmp_path / "systemd"

    hermes._render_units(
        tmp_path / "source",
        target,
        definitions_digest="e" * 64,
        discovery_image="registry.invalid/discovery@sha256:" + "d" * 64,
        mode="separate-vm",
        deployment_lock="none",
    )

    assert (target / "hermes-discovery.timer").read_bytes() == timer_bytes


def test_separate_vm_unit_rendering_does_not_embed_yfc_deployment_target(tmp_path: Path) -> None:
    root = Path(__file__).parents[1]
    target = tmp_path / "systemd"
    image = "registry.invalid/hermes-discovery@sha256:" + "d" * 64

    hermes._render_units(
        root,
        target,
        definitions_digest="e" * 64,
        discovery_image=image,
        mode="separate-vm",
        deployment_lock="none",
    )

    rendered = (target / "hermes-discovery.service").read_text(encoding="utf-8")
    assert "HERMES_DEPLOYMENT_MODE=separate-vm" in rendered
    assert "COLOCATED_ISOLATED_HERMES=no" in rendered
    assert "HERMES_YFC_DEPLOYMENT_LOCK=none" in rendered
    assert "/srv/yfc" not in rendered
    assert "hermes_egress.py refresh" in rendered
    assert "--mode ${HERMES_DEPLOYMENT_MODE}" in rendered


def test_separate_vm_retires_legacy_host_dns_egress(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[list[str], bool, bool]] = []

    class Result:
        returncode = 1
        stdout = "inactive\n"

    def fake_run(args: list[str], *, check: bool = True, capture: bool = False) -> Result:
        calls.append((args, check, capture))
        return Result()

    monkeypatch.setattr(hermes, "_run", fake_run)

    hermes._retire_legacy_egress()

    assert calls == [
        (["systemctl", "disable", "--now", "hermes-egress-refresh.timer"], False, False),
        (["systemctl", "is-active", "hermes-egress-refresh.timer"], False, True),
        (["nft", "delete", "table", "inet", "hermes_guard"], False, False),
        (["nft", "list", "table", "inet", "hermes_guard"], False, True),
    ]


def test_disable_timer_preserves_installed_unit_link(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    target = tmp_path / "release" / "hermes-discovery.timer"
    target.parent.mkdir()
    target.write_text("[Timer]\n", encoding="utf-8")
    unit = tmp_path / "hermes-discovery.timer"
    unit.symlink_to(target)

    wants = tmp_path / "timers.target.wants" / "hermes-discovery.timer"
    wants.parent.mkdir()
    wants.symlink_to(unit)

    calls: list[tuple[list[str], bool, bool]] = []

    class Result:
        def __init__(self, returncode: int = 0, stdout: str = "") -> None:
            self.returncode = returncode
            self.stdout = stdout

    def fake_run(args: list[str], *, check: bool = True, capture: bool = False) -> Result:
        calls.append((args, check, capture))
        if args[:2] == ["systemctl", "is-enabled"]:
            return Result(1, "linked\n")
        if args[:2] == ["systemctl", "is-active"]:
            return Result(3, "inactive\n")
        return Result()

    monkeypatch.setattr(hermes, "_run", fake_run)

    hermes._disable_timer(tmp_path)

    assert unit.is_symlink()
    assert unit.resolve() == target
    assert not wants.exists()
    assert calls == [
        (["systemctl", "stop", "hermes-discovery.timer"], False, False),
        (["systemctl", "daemon-reload"], False, False),
        (["systemctl", "is-enabled", "hermes-discovery.timer"], False, True),
        (["systemctl", "is-active", "hermes-discovery.timer"], False, True),
    ]


def test_release_switch_quiesces_timer_before_replacing_systemd_links(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    events: list[str] = []
    records = [(tmp_path / "unit", "missing", None)]

    monkeypatch.setattr(
        hermes,
        "_disable_timer",
        lambda _root: events.append("disable"),
    )

    def install_links(*, records: list, **_kwargs):
        events.append("links")
        records.append((tmp_path / "unit", "missing", None))

    monkeypatch.setattr(hermes, "_install_release_links", install_links)

    class Result:
        returncode = 0
        stdout = ""

    def fake_run(args: list[str], *, check: bool = True, capture: bool = False) -> Result:
        if args[:2] == ["systemctl", "show"]:
            return subprocess.CompletedProcess(args, 0, stdout="inactive\n")
        assert args == ["systemctl", "daemon-reload"]
        events.append("daemon-reload")
        return Result()

    monkeypatch.setattr(hermes, "_run", fake_run)
    monkeypatch.setattr(
        hermes,
        "_assert_timer_disabled",
        lambda: events.append("assert-disabled"),
    )

    result = hermes._switch_release_links(
        runtime_root=tmp_path / "runtime",
        config_root=tmp_path / "config",
        systemd_root=tmp_path / "systemd",
        release_dir=tmp_path / "release",
        backup_dir=tmp_path / "backup",
    )

    assert result == records
    assert events == ["disable", "links", "daemon-reload", "assert-disabled"]


@pytest.mark.parametrize(
    ("failure", "previously_active"),
    [("link", True), ("reload", True), ("reload", False), ("restore-reload", True)],
)
def test_failed_release_switch_restores_previous_timer(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, failure: str, previously_active: bool
) -> None:
    runtime = tmp_path / "runtime"
    previous = runtime / "releases" / "previous"
    candidate = runtime / "releases" / "candidate"
    previous.mkdir(parents=True)
    candidate.mkdir()
    current = runtime / "current"
    current.symlink_to(previous)
    config = tmp_path / "config"
    config.mkdir()
    config_current = config / "current"
    config_current.symlink_to(current / "config")
    systemd = tmp_path / "systemd"
    wants = systemd / "timers.target.wants"
    wants.mkdir(parents=True)
    timer_name = "hermes-discovery.timer"
    timer = systemd / timer_name
    timer.symlink_to(previous / "systemd" / timer_name)
    enablement = wants / timer_name
    previous_enablement = "../" + timer_name
    if previously_active:
        enablement.symlink_to(previous_enablement)

    real_symlink = hermes._atomic_symlink

    def install_link(target: str | Path, link: Path) -> None:
        if failure == "link" and link == timer and target == candidate / "systemd" / timer_name:
            raise OSError("injected link failure")
        real_symlink(target, link)

    monkeypatch.setattr(hermes, "_atomic_symlink", install_link)
    active = previously_active
    reloads = 0
    starts = 0

    def fake_run(args: list[str], *, check: bool = True, capture: bool = False):
        nonlocal active, reloads, starts
        verb = args[1]
        if verb == "show":
            stdout = "active" if active else "inactive"
        elif verb == "is-enabled":
            stdout = "enabled" if enablement.is_symlink() else "linked"
        elif verb == "is-active":
            return subprocess.CompletedProcess(
                args, 0 if active else 3, stdout="active" if active else "inactive"
            )
        elif verb == "stop":
            active = False
            stdout = ""
        elif verb == "daemon-reload":
            reloads += 1
            if reloads == 2 and failure != "link":
                assert current.resolve() == candidate
                raise subprocess.CalledProcessError(1, args)
            if reloads == 3 and failure == "restore-reload":
                assert current.resolve() == previous
                raise subprocess.CalledProcessError(1, args)
            stdout = ""
        else:
            assert verb == "start" and args[-1] == timer_name
            assert current.resolve() == previous
            assert os.readlink(timer) == str(previous / "systemd" / timer_name)
            assert os.readlink(enablement) == previous_enablement
            starts += 1
            active = True
            stdout = ""
        return subprocess.CompletedProcess(args, 0, stdout=stdout)

    monkeypatch.setattr(hermes, "_run", fake_run)
    with pytest.raises(OSError if failure == "link" else subprocess.CalledProcessError):
        hermes._switch_release_links(
            runtime_root=runtime,
            config_root=config,
            systemd_root=systemd,
            release_dir=candidate,
            backup_dir=tmp_path / "backup",
        )

    assert current.resolve() == previous
    assert os.readlink(config_current) == str(current / "config")
    assert os.readlink(timer) == str(previous / "systemd" / timer_name)
    assert enablement.is_symlink() == previously_active
    expected_rearm = previously_active and failure != "restore-reload"
    assert active == expected_rearm
    assert starts == int(expected_rearm)


def _activate_args(*extra: str):
    return hermes._parser().parse_args(
        [
            "activate",
            "--runtime-root",
            "/opt/hermes",
            "--state-root",
            "/var/lib/hermes",
            *extra,
        ]
    )


def _healthy_activation_snapshot(
    *,
    discovery_at: str = "2026-09-28T05:20:56+00:00",
    drain_at: str = "2026-09-28T05:21:13+00:00",
    pending_jobs: int = 0,
    status: str = "healthy",
    active_alerts: list[str] | None = None,
) -> dict[str, object]:
    return {
        "status": status,
        "pending_jobs": pending_jobs,
        "health": {
            "active_alerts": [] if active_alerts is None else active_alerts,
            "last_successful_discovery_at": discovery_at,
            "last_successful_drain_at": drain_at,
        },
    }


def test_activate_enables_timer_only_after_current_release_acceptance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    args = _activate_args()
    release = Path("/opt/hermes/releases/hermes-current")
    manifest = {
        "release_id": "hermes-" + "a" * 12 + "-" + "b" * 16,
        "yfc_sha": "c" * 40,
    }
    switch_epoch = 1790570000.0
    calls: list[list[str]] = []

    monkeypatch.setattr(
        hermes,
        "_activation_release",
        lambda _args: (release, manifest, switch_epoch),
    )
    monkeypatch.setattr(
        hermes,
        "_health_snapshot",
        lambda _release, _state: _healthy_activation_snapshot(),
    )

    class Result:
        def __init__(self, returncode: int = 0, stdout: str = "") -> None:
            self.returncode = returncode
            self.stdout = stdout

    def fake_run(command: list[str], *, check: bool = True, capture: bool = False) -> Result:
        calls.append(command)
        if command == ["systemctl", "is-active", "hermes-network-anchor.service"]:
            return Result(0, "active\n")
        if command == ["systemctl", "is-enabled", "hermes-discovery.timer"]:
            return Result(0, "enabled\n")
        if command == ["systemctl", "is-active", "hermes-discovery.timer"]:
            return Result(0, "active\n")
        return Result()

    monkeypatch.setattr(hermes, "_run", fake_run)

    result = hermes.activate(args)

    assert result["status"] == "activated"
    assert result["release_id"] == manifest["release_id"]
    assert result["timer_enabled"] is True
    assert result["timer_active"] is True
    assert result["pending_jobs"] == 0
    assert ["systemctl", "enable", "--now", "hermes-discovery.timer"] in calls


@pytest.mark.parametrize(
    ("snapshot", "message"),
    [
        (_healthy_activation_snapshot(status="attention"), "health must be clean"),
        (_healthy_activation_snapshot(pending_jobs=1), "health must be clean"),
        (
            _healthy_activation_snapshot(active_alerts=["drain_failures"]),
            "health must be clean",
        ),
    ],
)
def test_activate_rejects_unhealthy_or_pending_state(
    monkeypatch: pytest.MonkeyPatch,
    snapshot: dict[str, object],
    message: str,
) -> None:
    args = _activate_args()
    monkeypatch.setattr(
        hermes,
        "_activation_release",
        lambda _args: (
            Path("/release"),
            {"release_id": "hermes-" + "a" * 12 + "-" + "b" * 16, "yfc_sha": "c" * 40},
            1790570000.0,
        ),
    )
    monkeypatch.setattr(hermes, "_health_snapshot", lambda _release, _state: snapshot)

    class Result:
        returncode = 0
        stdout = "active\n"

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())

    with pytest.raises(hermes.ColocationError, match=message):
        hermes.activate(args)


def test_activate_rejects_previous_release_health(monkeypatch: pytest.MonkeyPatch) -> None:
    args = _activate_args()
    monkeypatch.setattr(
        hermes,
        "_activation_release",
        lambda _args: (
            Path("/release"),
            {"release_id": "hermes-" + "a" * 12 + "-" + "b" * 16, "yfc_sha": "c" * 40},
            1790570000.0,
        ),
    )
    monkeypatch.setattr(
        hermes,
        "_health_snapshot",
        lambda _release, _state: _healthy_activation_snapshot(
            discovery_at="2026-09-27T05:20:56+00:00",
            drain_at="2026-09-27T05:21:13+00:00",
        ),
    )

    class Result:
        returncode = 0
        stdout = "active\n"

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())

    with pytest.raises(hermes.ColocationError, match="predates the current release switch"):
        hermes.activate(args)


def test_activate_requires_active_network_anchor(monkeypatch: pytest.MonkeyPatch) -> None:
    args = _activate_args()
    monkeypatch.setattr(
        hermes,
        "_activation_release",
        lambda _args: (
            Path("/release"),
            {"release_id": "hermes-" + "a" * 12 + "-" + "b" * 16, "yfc_sha": "c" * 40},
            1790570000.0,
        ),
    )

    class Result:
        returncode = 3
        stdout = "inactive\n"

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())

    with pytest.raises(hermes.ColocationError, match="network anchor must be active"):
        hermes.activate(args)


def test_activate_propagates_systemd_activation_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    args = _activate_args()
    monkeypatch.setattr(
        hermes,
        "_activation_release",
        lambda _args: (
            Path("/release"),
            {"release_id": "hermes-" + "a" * 12 + "-" + "b" * 16, "yfc_sha": "c" * 40},
            1790570000.0,
        ),
    )
    monkeypatch.setattr(
        hermes,
        "_health_snapshot",
        lambda _release, _state: _healthy_activation_snapshot(),
    )

    class Result:
        returncode = 0
        stdout = "active\n"

    def fake_run(command: list[str], *, check: bool = True, capture: bool = False):
        if command == ["systemctl", "enable", "--now", "hermes-discovery.timer"]:
            raise hermes.subprocess.CalledProcessError(1, command)
        return Result()

    monkeypatch.setattr(hermes, "_run", fake_run)

    with pytest.raises(hermes.subprocess.CalledProcessError):
        hermes.activate(args)


def test_definitions_provenance_is_content_addressed(tmp_path: Path) -> None:
    registry_hash = "a" * 64
    path = tmp_path / "source-definitions.json"
    path.write_text(
        json.dumps(
            {
                "schema_version": "hermes-source-definitions-v1",
                "source_registry_sha256": registry_hash,
                "definitions_version": f"yfc-news-sources:{registry_hash}",
                "sources": [{"id": "source"}],
            }
        ),
        encoding="utf-8",
    )

    digest = hermes.validate_definitions(path)

    assert digest == hashlib.sha256(path.read_bytes()).hexdigest()


def test_worker_env_names_are_required_and_image_is_checked(tmp_path: Path) -> None:
    image = "registry.invalid/hermes-worker@sha256:" + "c" * 64
    path = tmp_path / "worker.env"
    path.write_text(
        "\n".join(
            [
                f"HERMES_WORKER_IMAGE={image}",
                *(
                    f"{name}=test-value"
                    for name in sorted(hermes.WORKER_ENV_NAMES - {"HERMES_WORKER_IMAGE"})
                ),
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    if os.name == "posix":
        path.chmod(0o600)

    assert hermes.validate_worker_env(path) == hermes.WORKER_ENV_NAMES
    assert hermes._env_values(path)["HERMES_WORKER_IMAGE"] == image


def test_worker_env_rejects_unexpected_names(tmp_path: Path) -> None:
    path = tmp_path / "worker.env"
    path.write_text(
        "\n".join(
            [
                "HERMES_WORKER_IMAGE=registry.invalid/hermes-worker@sha256:" + "a" * 64,
                *(
                    f"{name}=value"
                    for name in sorted(hermes.WORKER_ENV_NAMES - {"HERMES_WORKER_IMAGE"})
                ),
                "TELEGRAM_BOT_TOKEN=must-not-be-present",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    if os.name == "posix":
        path.chmod(0o600)

    with pytest.raises(hermes.ColocationError, match="unexpected variable names"):
        hermes.validate_worker_env(path)


def test_mode_schema_declares_both_supported_topologies() -> None:
    schema = json.loads(
        (
            Path(__file__).parents[1]
            / "deploy"
            / "hermes-discovery"
            / "deployment-mode.schema.json"
        ).read_text(encoding="utf-8")
    )

    assert schema["properties"]["mode"]["enum"] == ["separate-vm", "colocated-isolated"]
    assert schema["properties"]["mode"]["default"] == "separate-vm"
    assert schema["properties"]["network"]["properties"]["public_ports"]["const"] == []


def test_network_guard_rejects_yfc_container_attachment(monkeypatch: pytest.MonkeyPatch) -> None:
    class Result:
        returncode = 0
        stdout = "hermes-net\n"

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())
    monkeypatch.setattr(
        hermes,
        "_docker_inspect",
        lambda name: [
            {
                "Driver": "bridge",
                "Containers": {"id": {"Name": "fit-mini-app-db-1"}},
                "IPAM": {"Config": [{"Subnet": "172.30.0.0/24"}]},
            }
        ],
    )

    with pytest.raises(hermes.ColocationError, match="YFC container"):
        hermes.ensure_network(mode="colocated-isolated")


def test_separate_vm_rejects_a_yfc_compose_network(monkeypatch: pytest.MonkeyPatch) -> None:
    class Result:
        returncode = 0
        stdout = "fit-mini-app_default\n"

    monkeypatch.setattr(hermes, "_run", lambda *args, **kwargs: Result())

    with pytest.raises(hermes.ColocationError, match="explicit colocated-isolated"):
        hermes.ensure_network()


def test_network_subnets_tolerate_builtin_networks_without_ipam_config() -> None:
    assert hermes._network_subnets({"IPAM": {"Config": None}}) == []


def _signed_manifest_with_prompt_version(manifest: dict[str, object], version: str) -> dict:
    signed = json.loads(json.dumps(manifest))
    signed["compatibility"]["prompt_version"] = version
    core = {
        key: value
        for key, value in signed.items()
        if key not in {"release_id", "release_parent", "manifest_sha256"}
    }

    def canonical(value: dict[str, object]) -> bytes:
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode(
            "utf-8"
        )

    digest = hashlib.sha256(canonical(core)).hexdigest()
    signed["release_id"] = f"hermes-{signed['yfc_sha'][:12]}-{digest[:16]}"
    unsigned = {key: value for key, value in signed.items() if key != "manifest_sha256"}
    signed["manifest_sha256"] = hashlib.sha256(canonical(unsigned)).hexdigest()
    return signed


@pytest.mark.parametrize(
    "version",
    ["task403-editorial-worker-v1", "task403-editorial-worker-v2-human-writing"],
)
def test_signed_historical_release_is_valid_only_as_predecessor(
    tmp_path: Path, version: str
) -> None:
    root = Path(__file__).parents[1]
    definitions = tmp_path / "definitions.json"
    definitions.write_text("{}", encoding="utf-8")
    current = hermes.build_manifest(
        source_root=root,
        source_definitions=definitions,
        worker_env_sha256="f" * 64,
        yfc_sha="b" * 40,
        discovery_image="registry.invalid/hermes-discovery@sha256:" + "c" * 64,
        worker_image="registry.invalid/hermes-worker@sha256:" + "d" * 64,
        mode="separate-vm",
        deployment_lock="none",
    )
    historical = _signed_manifest_with_prompt_version(current, version)
    with pytest.raises(hermes.ReleaseManifestError, match="compatibility"):
        hermes.validate_manifest(historical)
    assert hermes.validate_manifest(historical, allow_historical_prompt=True) == historical

    release = tmp_path / "releases" / historical["release_id"]
    release.mkdir(parents=True)
    (release / "manifest.json").write_text(json.dumps(historical), encoding="utf-8")
    (tmp_path / "current").symlink_to(release, target_is_directory=True)
    assert hermes._current_manifest(tmp_path) == historical

    tampered = {**historical, "yfc_sha": "e" * 40}
    with pytest.raises(hermes.ReleaseManifestError):
        hermes.validate_manifest(tampered, allow_historical_prompt=True)


def test_unknown_signed_historical_prompt_is_rejected(tmp_path: Path) -> None:
    root = Path(__file__).parents[1]
    definitions = tmp_path / "definitions.json"
    definitions.write_text("{}", encoding="utf-8")
    current = hermes.build_manifest(
        source_root=root,
        source_definitions=definitions,
        worker_env_sha256="f" * 64,
        yfc_sha="b" * 40,
        discovery_image="registry.invalid/hermes-discovery@sha256:" + "c" * 64,
        worker_image="registry.invalid/hermes-worker@sha256:" + "d" * 64,
        mode="separate-vm",
        deployment_lock="none",
    )
    unsupported = _signed_manifest_with_prompt_version(current, "attacker-controlled-prompt")
    with pytest.raises(hermes.ReleaseManifestError, match="compatibility"):
        hermes.validate_manifest(unsupported, allow_historical_prompt=True)


def _rollback_manifests(
    tmp_path: Path, version: str, *, include_legacy_prompt: bool = False
) -> tuple[dict, dict]:
    root = Path(__file__).parents[1]
    definitions = tmp_path / "definitions.json"
    definitions.write_text("{}", encoding="utf-8")

    def build(sha: str, parent: str | None = None) -> dict:
        return hermes.build_manifest(
            source_root=root,
            source_definitions=definitions,
            worker_env_sha256=hashlib.sha256(b"synthetic-worker-env\n").hexdigest(),
            yfc_sha=sha * 40,
            discovery_image="registry.invalid/discovery@sha256:" + "c" * 64,
            worker_image="registry.invalid/worker@sha256:" + "d" * 64,
            mode="separate-vm",
            deployment_lock="none",
            release_parent=parent,
        )

    parent = build("a")
    if (
        version in ("task403-editorial-worker-v1", "task403-editorial-worker-v2-human-writing")
        and not include_legacy_prompt
    ):
        parent["components"].pop("deploy/hermes-editorial-worker/EDITORIAL_STYLE_PROMPT.txt")
    parent = _signed_manifest_with_prompt_version(parent, version)
    return build("b", parent["release_id"]), parent


def _prepare_rollback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, current: dict, parent: dict):
    current_dir = tmp_path / "current-release"
    current_dir.mkdir()
    (current_dir / "manifest.json").write_text(json.dumps(current), encoding="utf-8")
    parent_dir = tmp_path / "releases" / current["release_parent"]
    parent_dir.mkdir(parents=True)
    (parent_dir / "manifest.json").write_text(json.dumps(parent), encoding="utf-8")
    source_root = Path(__file__).parents[1]
    staged = {
        "deploy/hermes-discovery/discovery_runner.py": "discovery_runner.py",
        "deploy/hermes-discovery/hermes_worker_drain.py": "hermes_worker_drain.py",
        "deploy/hermes-discovery/hermes_resource_guard.py": "hermes_resource_guard.py",
        "deploy/hermes-discovery/hermes_egress.py": "hermes_egress.py",
        "deploy/hermes-discovery/hermes_health.py": "hermes_health.py",
        "deploy/hermes-discovery/hermes-discovery-provenance.json": "hermes-discovery-provenance.json",
        "deploy/hermes-editorial-worker/editorial_worker.py": "editorial-worker/editorial_worker.py",
        "deploy/hermes-editorial-worker/EDITORIAL_STYLE_PROMPT.txt": "editorial-worker/EDITORIAL_STYLE_PROMPT.txt",
        "deploy/hermes-editorial-worker/hermes-provenance.json": "editorial-worker/hermes-provenance.json",
    }
    for component, relative in staged.items():
        if component not in parent["components"]:
            continue
        destination = parent_dir / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source_root / component, destination)
    config = parent_dir / "config"
    config.mkdir(exist_ok=True)
    shutil.copyfile(tmp_path / "definitions.json", config / "source-definitions.json")
    (config / "worker.env").write_bytes(b"synthetic-worker-env\n")
    systemd = parent_dir / "systemd"
    systemd.mkdir()
    for unit in (
        "hermes-network-anchor.service",
        "hermes-discovery.service",
        "hermes-worker-drain.service",
        "hermes-discovery.target",
        "hermes-discovery.timer",
    ):
        if unit == "hermes-discovery.timer":
            shutil.copyfile(source_root / "deploy/hermes-discovery/systemd" / unit, systemd / unit)
        else:
            (systemd / unit).write_text("synthetic unit\n", encoding="utf-8")
    monkeypatch.setattr(hermes, "_runtime_release", lambda args: current_dir)
    switches = []
    monkeypatch.setattr(hermes, "_switch_release_links", lambda **kwargs: switches.append(kwargs))
    args = hermes._parser().parse_args(["rollback", "--runtime-root", str(tmp_path)])
    return args, parent_dir, switches


@pytest.mark.parametrize(
    "version",
    [
        "task403-editorial-worker-v1",
        "task403-editorial-worker-v2-human-writing",
        "task403-editorial-worker-v3-clear-voice-1.0.0",
    ],
)
def test_rollback_accepts_the_exact_valid_parent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, version: str
) -> None:
    current, parent = _rollback_manifests(tmp_path, version)
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)

    result = hermes.rollback(args)

    assert result["release_id"] == parent["release_id"]
    assert len(switches) == 1
    assert switches[0]["release_dir"] == parent_dir


def test_rollback_rejects_another_valid_parent_manifest_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, _ = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    _, foreign = _rollback_manifests(tmp_path, "task403-editorial-worker-v2-human-writing")
    args, _, switches = _prepare_rollback(tmp_path, monkeypatch, current, foreign)

    with pytest.raises(hermes.ColocationError, match="parent release ID"):
        hermes.rollback(args)
    assert switches == []


def test_rollback_rejects_tampered_parent_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    parent["worker_env_sha256"] = "0" * 64
    args, _, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)

    with pytest.raises(hermes.ReleaseManifestError):
        hermes.rollback(args)
    assert switches == []


def test_rollback_rejects_missing_parent_components_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    (parent_dir / "hermes_health.py").unlink()

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


@pytest.mark.parametrize(
    "relative", ["hermes_health.py", "config/worker.env", "systemd/hermes-discovery.timer"]
)
def test_rollback_rejects_modified_parent_files_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, relative: str
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    (parent_dir / relative).write_text("tampered\n", encoding="utf-8")

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


def test_rollback_rejects_missing_parent_systemd_unit_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    (parent_dir / "systemd" / "hermes-discovery.timer").unlink()

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


def test_rollback_checks_prompt_when_legacy_manifest_declares_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, parent = _rollback_manifests(
        tmp_path, "task403-editorial-worker-v1", include_legacy_prompt=True
    )
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    (parent_dir / "editorial-worker" / "EDITORIAL_STYLE_PROMPT.txt").unlink()

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


def test_rollback_rejects_current_version_without_prompt_component(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    version = "task403-editorial-worker-v3-clear-voice-1.0.0"
    current, parent = _rollback_manifests(tmp_path, version)
    parent["components"].pop("deploy/hermes-editorial-worker/EDITORIAL_STYLE_PROMPT.txt")
    parent = _signed_manifest_with_prompt_version(parent, version)
    current["release_parent"] = parent["release_id"]
    current = _signed_manifest_with_prompt_version(current, version)
    args, _, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


@pytest.mark.parametrize(
    "version", ["task403-editorial-worker-v1", "task403-editorial-worker-v2-human-writing"]
)
def test_rollback_accepts_legacy_prompt_when_manifest_declares_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, version: str
) -> None:
    current, parent = _rollback_manifests(tmp_path, version, include_legacy_prompt=True)
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)

    result = hermes.rollback(args)

    assert result["release_id"] == parent["release_id"]
    assert len(switches) == 1
    assert switches[0]["release_dir"] == parent_dir


def test_rollback_rejects_unexpected_prompt_file_in_legacy_release(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    (parent_dir / "editorial-worker" / "EDITORIAL_STYLE_PROMPT.txt").write_text(
        "unexpected\n", encoding="utf-8"
    )

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


@pytest.mark.parametrize(
    "relative",
    [
        ".",
        "manifest.json",
        "config",
        "editorial-worker",
        "systemd",
        "config/worker.env",
        "hermes_health.py",
    ],
)
def test_rollback_rejects_symlinked_parent_paths_before_switch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, relative: str
) -> None:
    current, parent = _rollback_manifests(tmp_path, "task403-editorial-worker-v1")
    args, parent_dir, switches = _prepare_rollback(tmp_path, monkeypatch, current, parent)
    blocked = parent_dir if relative == "." else parent_dir / relative
    target = blocked.with_name(blocked.name + "-original")
    blocked.rename(target)
    try:
        blocked.symlink_to(target, target_is_directory=target.is_dir())
    except OSError as error:
        if os.name == "nt" and getattr(error, "winerror", None) == 1314:
            pytest.skip("Windows does not grant symlink creation")
        raise

    with pytest.raises(hermes.ColocationError, match="parent release"):
        hermes.rollback(args)
    assert switches == []


def test_release_manifest_is_immutable_and_self_validating(tmp_path: Path) -> None:
    root = Path(__file__).parents[1]
    definitions = tmp_path / "source-definitions.json"
    definitions.write_text(
        json.dumps(
            {
                "schema_version": "hermes-source-definitions-v1",
                "source_registry_sha256": "a" * 64,
                "definitions_version": "yfc-news-sources:" + "a" * 64,
                "sources": [{"id": "source"}],
            }
        ),
        encoding="utf-8",
    )
    manifest = hermes.build_manifest(
        source_root=root,
        source_definitions=definitions,
        worker_env_sha256="f" * 64,
        yfc_sha="b" * 40,
        discovery_image="registry.invalid/hermes-discovery@sha256:" + "c" * 64,
        worker_image="registry.invalid/hermes-worker@sha256:" + "d" * 64,
        mode="colocated-isolated",
        deployment_lock="/srv/yfc/deployment.lock",
    )

    assert hermes.validate_manifest(manifest) == manifest
    tampered = {**manifest, "yfc_sha": "e" * 40}
    with pytest.raises(hermes.ReleaseManifestError):
        hermes.validate_manifest(tampered)


def test_staged_release_components_must_match_manifest(tmp_path: Path) -> None:
    root = Path(__file__).parents[1]
    definitions = tmp_path / "source-definitions.json"
    definitions.write_text(
        json.dumps(
            {
                "schema_version": "hermes-source-definitions-v1",
                "source_registry_sha256": "a" * 64,
                "definitions_version": "yfc-news-sources:" + "a" * 64,
                "sources": [{"id": "source"}],
            }
        ),
        encoding="utf-8",
    )
    manifest = hermes.build_manifest(
        source_root=root,
        source_definitions=definitions,
        worker_env_sha256="f" * 64,
        yfc_sha="b" * 40,
        discovery_image="registry.invalid/hermes-discovery@sha256:" + "c" * 64,
        worker_image="registry.invalid/hermes-worker@sha256:" + "d" * 64,
        mode="colocated-isolated",
        deployment_lock="/srv/yfc/deployment.lock",
    )
    release = tmp_path / "release"
    for source, target in {
        "deploy/hermes-discovery/discovery_runner.py": "discovery_runner.py",
        "deploy/hermes-discovery/hermes_worker_drain.py": "hermes_worker_drain.py",
        "deploy/hermes-discovery/hermes_resource_guard.py": "hermes_resource_guard.py",
        "deploy/hermes-discovery/hermes_egress.py": "hermes_egress.py",
        "deploy/hermes-discovery/hermes_health.py": "hermes_health.py",
        "deploy/hermes-discovery/hermes-discovery-provenance.json": "hermes-discovery-provenance.json",
        "deploy/hermes-editorial-worker/editorial_worker.py": "editorial-worker/editorial_worker.py",
        "deploy/hermes-editorial-worker/EDITORIAL_STYLE_PROMPT.txt": "editorial-worker/EDITORIAL_STYLE_PROMPT.txt",
        "deploy/hermes-editorial-worker/hermes-provenance.json": "editorial-worker/hermes-provenance.json",
    }.items():
        destination = release / target
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / source, destination)
    definitions_target = release / "config" / "source-definitions.json"
    definitions_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(definitions, definitions_target)
    timer_target = release / "systemd" / "hermes-discovery.timer"
    timer_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(root / "deploy/hermes-discovery/systemd/hermes-discovery.timer", timer_target)

    hermes._validate_staged_release(release, manifest)
    (release / "hermes_health.py").write_text("tampered\n", encoding="utf-8")
    with pytest.raises(hermes.ColocationError, match="does not match manifest"):
        hermes._validate_staged_release(release, manifest)

    shutil.copyfile(root / "deploy/hermes-discovery/hermes_health.py", release / "hermes_health.py")
    prompt_path = release / "editorial-worker" / "EDITORIAL_STYLE_PROMPT.txt"
    prompt_path.write_text("tampered\n", encoding="utf-8")
    with pytest.raises(hermes.ColocationError, match="does not match manifest"):
        hermes._validate_staged_release(release, manifest)
