import json
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    ("directory", "provenance_file"),
    [
        ("hermes-discovery", "hermes-discovery-provenance.json"),
        ("hermes-editorial-worker", "hermes-provenance.json"),
    ],
)
def test_hermes_alpine_security_updates_are_pinned_and_recorded(
    directory: str, provenance_file: str
) -> None:
    root = ROOT / "deploy" / directory
    dockerfile = (root / "Dockerfile").read_text(encoding="utf-8")
    dependencies = json.loads((root / provenance_file).read_text(encoding="utf-8"))["dependencies"]
    repository = "https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64"
    patches = [
        {
            "name": "busybox",
            "version": "1.37.0-r32",
            "sha256": "5aa726009dd00e4b0f07cc78b8ed7310c02dd628e2cc093cd8d2af577538b88b",
        },
        {
            "name": "busybox-binsh",
            "version": "1.37.0-r32",
            "sha256": "d07c503fd58968b3246c37a03084f053e58aaa81e7317a89983e603e93c30b8b",
        },
        {
            "name": "ssl_client",
            "version": "1.37.0-r32",
            "sha256": "4e3079af6bfb7ff406283fca446100744543defdbae4baa61b1787028e4d7739",
        },
        {
            "name": "libcrypto3",
            "version": "3.5.10-r0",
            "sha256": "4d83ddbbfb98473a7a203abcef0388a1ded210d9e08d9605cc3efb1f5904c817",
        },
        {
            "name": "libssl3",
            "version": "3.5.10-r0",
            "sha256": "f854b75592662f5cf4057386deda2af70b88cf24c688ab516c45bb08039534a4",
        },
    ]
    patches.append(
        {
            "name": "sqlite-libs",
            "version": "3.54.1-r0",
            "sha256": "af2609a06b57442f410b6e49d8037243d6fd4a5d9810449ba29f7f00383217a9",
        }
    )
    assert dependencies["apkPatchRepository"] == repository
    assert dependencies["apkPatches"] == patches
    for package in patches:
        filename = f"{package['name']}-{package['version']}.apk"
        assert f"{repository}/{filename}" in dockerfile
        assert f"{package['sha256']}  {filename}" in dockerfile
    assert dockerfile.count("sha256sum -c -") == len(patches)
    assert "apk add --no-network --no-cache" in dockerfile
    assert "--allow-untrusted" not in dockerfile
    assert dockerfile.index("apk add --no-network --no-cache") < dockerfile.index(
        "RUN python /opt/hermes/license_bundle.py"
    )


def test_ci_rebuilds_and_verifies_bot_runtime_sources_before_publish() -> None:
    workflow = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

    assert "no_cache: true" in workflow
    assert "no-cache: ${{ matrix.no_cache }}" in workflow
    assert "Verify bot runtime image contract" in workflow
    assert "import fitminiapp_bot.profile_sync" in workflow
    assert workflow.index("Verify bot runtime image contract") < workflow.index("Scan image")
    assert workflow.index("Verify bot runtime image contract") < workflow.index(
        "Publish scanned image"
    )


def test_ci_publishes_verified_backend_and_bot_sbom_provenance() -> None:
    workflow = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

    assert "steps.build.outputs.digest" in workflow
    assert "org.opencontainers.image.revision=${{ github.sha }}" in workflow
    assert "python scripts/validate_image_sbom.py" in workflow
    assert "format: cyclonedx" in workflow
    assert "format: spdx-json" in workflow
    assert "retention-days: 14" in workflow
    assert "Verify published application image digest" in workflow
    assert workflow.index("Scan image") < workflow.index("Generate CycloneDX SBOM")
    assert workflow.index("Generate CycloneDX SBOM") < workflow.index(
        "Validate image SBOM provenance"
    )
    assert workflow.index("Validate image SBOM provenance") < workflow.index("Upload image SBOMs")
    assert workflow.index("Validate image SBOM provenance") < workflow.index(
        "Publish scanned image"
    )
    assert workflow.index("Verify published application image digest") < workflow.index(
        "Upload image SBOMs"
    )


@pytest.mark.parametrize(
    "name",
    [
        "backend",
        "backend-blue",
        "backend-green",
        "setup",
        "worker",
        "worker-blue",
        "worker-green",
        "bot",
        "bot-blue",
        "bot-green",
    ],
)
def test_application_services_cannot_gain_linux_privileges(name: str) -> None:
    service = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"][name]

    assert service["cap_drop"] == ["ALL"]
    assert service["security_opt"] == ["no-new-privileges:true"]


def test_edge_preserves_caddy_file_capabilities_and_deployment_scratch_path() -> None:
    service = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"]["edge"]

    assert service["security_opt"] == ["no-new-privileges:true"]
    assert "cap_drop" not in service
    assert not service.get("read_only", False)
    assert "edge_config:/config" in service["volumes"]


@pytest.mark.parametrize("name", ["bot", "bot-blue", "bot-green"])
def test_read_only_bot_keeps_shared_writable_lock_and_state_volume(name: str) -> None:
    service = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"][name]

    assert service["read_only"] is True
    assert "bot_polling_lock:/var/lock/fitminiapp-bot" in service["volumes"]
    assert service["environment"]["BOT_POLLING_LOCK_DIR"] == "/var/lock/fitminiapp-bot"
    assert (
        "/var/lock/fitminiapp-bot/profile-sync-state.json"
        in service["environment"]["BOT_PROFILE_SYNC_STATE_PATH"]
    )


def test_ci_exercises_read_only_bot_and_writable_volume_before_scan() -> None:
    workflow = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text())
    steps = workflow["jobs"]["containers"]["steps"]
    probe = next(
        step["run"] for step in steps if step.get("name") == "Verify bot runtime image contract"
    )

    assert "--read-only --cap-drop ALL --security-opt no-new-privileges:true" in probe
    assert "--mount type=volume,destination=/var/lock/fitminiapp-bot" in probe
    assert "errno.EROFS" in probe
    assert "_write_avatar_state" in probe
    assert "fcntl.flock" in probe
    assert "await standby.acquire()" in probe
