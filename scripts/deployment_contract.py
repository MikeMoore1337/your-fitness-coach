"""Shared immutable image naming and deployment-source contract."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections.abc import Sequence
from pathlib import Path

REGISTRY = "ghcr.io"
IMAGE_KINDS = ("backend", "bot", "hermes-discovery", "hermes-worker")
REVISION_RE = re.compile(r"^[0-9a-f]{40}$")
REPOSITORY_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
FROM_RE = re.compile(r"^\s*FROM\s+(?:--[^\s]+\s+)*(?P<ref>[^\s]+)", re.MULTILINE)

APPLICATION_BASE_IMAGES = {
    "backend/Dockerfile": (
        "node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85",
        "python:3.14-slim@sha256:af8a5aa14780025dbfbcfbc81bd8a91ebd87711dd5b0f48ed71090949dd7cb1d",
    ),
    "bot/Dockerfile": (
        "python:3.14-slim@sha256:af8a5aa14780025dbfbcfbc81bd8a91ebd87711dd5b0f48ed71090949dd7cb1d",
    ),
}


class DeploymentContractError(RuntimeError):
    """The build and deployment image contract is invalid."""


def _validate_kind(kind: str) -> str:
    if kind not in IMAGE_KINDS:
        raise DeploymentContractError(f"Unsupported image kind: {kind}")
    return kind


def _validate_revision(revision: str) -> str:
    if not REVISION_RE.fullmatch(revision):
        raise DeploymentContractError("revision must be a full lowercase Git SHA")
    return revision


def _validate_repository(repository: str) -> str:
    if not REPOSITORY_RE.fullmatch(repository):
        raise DeploymentContractError(f"Invalid GitHub repository slug: {repository}")
    return repository.lower()


def image_ref(repository: str, kind: str, revision: str) -> str:
    return f"{REGISTRY}/{_validate_repository(repository)}-{_validate_kind(kind)}:{_validate_revision(revision)}"


def local_tag(kind: str, revision: str) -> str:
    return f"yfc-{_validate_kind(kind)}:ci-{_validate_revision(revision)[:12]}"


def refs(repository: str, kind: str, revision: str) -> dict[str, str]:
    return {
        "kind": _validate_kind(kind),
        "revision": _validate_revision(revision),
        "image_ref": image_ref(repository, kind, revision),
        "local_tag": local_tag(kind, revision),
    }


def rollback_ci_images(
    repository: str, revision: str, run: dict[str, object], evidence_dir: Path
) -> dict[str, str]:
    """Bind retained image evidence to one successful exact-revision master CI run."""
    revision = _validate_revision(revision)
    slug = _validate_repository(repository)
    run_id = run.get("id")
    attempt = run.get("run_attempt")
    if (
        not isinstance(run_id, int)
        or isinstance(run_id, bool)
        or run_id < 1
        or not isinstance(attempt, int)
        or isinstance(attempt, bool)
        or attempt < 1
        or run.get("name") != "CI"
        or run.get("event") != "push"
        or run.get("head_branch") != "master"
        or run.get("head_sha") != revision
        or run.get("status") != "completed"
        or run.get("conclusion") != "success"
    ):
        raise DeploymentContractError("rollback CI run is not successful exact-revision master CI")
    images: dict[str, str] = {}
    for kind in ("backend", "bot"):
        directory = evidence_dir / kind
        try:
            payload = json.loads((directory / "provenance.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise DeploymentContractError(f"{kind} rollback provenance unavailable") from exc
        if not isinstance(payload, dict) or payload.get("schema_version") != 1:
            raise DeploymentContractError(f"{kind} rollback provenance schema invalid")
        ci_identity = (payload.get("ci_run_id"), payload.get("ci_run_attempt"))
        # Historical artifacts predate run identity fields; GitHub's exact run
        # artifact binding is unambiguous only for a never-rerun attempt.
        if ci_identity == (None, None):
            if attempt != 1:
                raise DeploymentContractError(
                    "legacy rollback artifact is ambiguous after CI rerun"
                )
        elif ci_identity != (str(run_id), str(attempt)):
            raise DeploymentContractError(f"{kind} rollback CI identity mismatch")
        image = payload.get("image")
        digest = image.get("digest") if isinstance(image, dict) else None
        expected_repository = f"{REGISTRY}/{slug}-{kind}"
        if (
            not isinstance(image, dict)
            or not isinstance(digest, str)
            or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
            or image.get("ref") != f"{expected_repository}@{digest}"
            or image.get("source_revision") != revision
            or image.get("oci_revision") != revision
            or image.get("architecture") != "linux/amd64"
            or not isinstance(image.get("local_image_id"), str)
            or not re.fullmatch(r"sha256:[0-9a-f]{64}", image["local_image_id"])
        ):
            raise DeploymentContractError(f"{kind} rollback image provenance mismatch")
        sboms = payload.get("sboms")
        for format_name, filename in (
            ("cyclonedx", "sbom.cyclonedx.json"),
            ("spdx_json", "sbom.spdx.json"),
        ):
            entry = sboms.get(format_name) if isinstance(sboms, dict) else None
            if not isinstance(entry, dict) or entry.get("path") != filename:
                raise DeploymentContractError(f"{kind} rollback SBOM provenance invalid")
            actual = hashlib.sha256((directory / filename).read_bytes()).hexdigest()
            if actual != entry.get("sha256"):
                raise DeploymentContractError(f"{kind} rollback SBOM checksum mismatch")
        images[kind] = f"{expected_repository}@{digest}"
    return images


def validate_application_base_images(root: Path) -> None:
    """Keep application runtime generations and immutable base-image refs explicit."""

    errors: list[str] = []
    for relative_path, expected_refs in APPLICATION_BASE_IMAGES.items():
        path = root / relative_path
        if not path.is_file():
            errors.append(f"missing application Dockerfile: {relative_path}")
            continue
        text = path.read_text(encoding="utf-8")
        from_refs = tuple(match.group("ref") for match in FROM_RE.finditer(text))
        for expected_ref in expected_refs:
            if expected_ref not in from_refs:
                errors.append(f"{relative_path} must use {expected_ref}")
        for image_ref in from_refs:
            if (
                image_ref.startswith(("node:24-alpine", "python:3.14-slim"))
                and "@sha256:" not in image_ref
            ):
                errors.append(f"{relative_path} has a mutable base-image ref: {image_ref}")
        for line in text.splitlines():
            if re.search(r"\bapt-get\s+upgrade\b", line.split("#", 1)[0]):
                errors.append(f"{relative_path} contains a mutable apt-get upgrade")
    if errors:
        raise DeploymentContractError("; ".join(errors))


def validate_files(
    *,
    ci_workflow: Path,
    deploy_workflow: Path,
    compose: Path,
    deploy_script: Path | None = None,
) -> None:
    ci = ci_workflow.read_text(encoding="utf-8")
    deploy = deploy_workflow.read_text(encoding="utf-8")
    compose_text = compose.read_text(encoding="utf-8")
    errors: list[str] = []
    if "scripts/deployment_contract.py refs" not in ci:
        errors.append("CI does not resolve image references through deployment_contract.py")
    if "scripts/deployment_contract.py refs" not in deploy:
        errors.append(
            "deploy workflow does not resolve image references through deployment_contract.py"
        )
    if "git archive" not in deploy or "deployment-migration-manifest.json" not in deploy:
        errors.append(
            "deploy workflow does not transfer an immutable commit bundle and migration manifest"
        )
    if "backend/alembic/versions" not in deploy:
        errors.append("deploy workflow bundle does not include migration sources")
    if "${BACKEND_IMAGE" not in compose_text or "${BOT_IMAGE" not in compose_text:
        errors.append("Compose application services do not consume BACKEND_IMAGE/BOT_IMAGE")
    if "GHCR_BACKEND_IMAGE" in deploy or "GHCR_BOT_IMAGE" in deploy:
        errors.append("deploy workflow contains an independent GHCR image-name source")
    if "sync-dev:" in deploy or "DEV_SYNC_APP" in deploy:
        errors.append("deploy workflow contains the removed dev synchronization lane")
    if "fit-mini-app-backend" in ci or "fit-mini-app-bot" in ci:
        errors.append("CI contains legacy hardcoded application image names")
    repository_root = ci_workflow.resolve().parents[2]
    if any((repository_root / path).exists() for path in APPLICATION_BASE_IMAGES):
        try:
            validate_application_base_images(repository_root)
        except DeploymentContractError as error:
            errors.append(str(error))
    if deploy_script is not None:
        script = deploy_script.read_text(encoding="utf-8")
        if "BACKEND_IMAGE" not in script or "BOT_IMAGE" not in script:
            errors.append("deploy script does not require both application image references")
        if ".deployment-sha" not in script:
            errors.append("deploy script does not verify immutable bundle provenance")
        if "git fetch" in script or "git reset" in script or "git rev-parse" in script:
            errors.append("deploy script depends on a production Git checkout")
    if errors:
        raise DeploymentContractError("; ".join(errors))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    ref_parser = subparsers.add_parser("refs")
    ref_parser.add_argument("--repository", required=True)
    ref_parser.add_argument("--revision", required=True)
    ref_parser.add_argument("--kind", choices=IMAGE_KINDS, required=True)
    rollback = subparsers.add_parser("rollback-ci-images")
    rollback.add_argument("--repository", required=True)
    rollback.add_argument("--revision", required=True)
    rollback.add_argument("--run-json", type=Path, required=True)
    rollback.add_argument("--evidence-dir", type=Path, required=True)
    check = subparsers.add_parser("check")
    check.add_argument("--ci-workflow", type=Path, required=True)
    check.add_argument("--deploy-workflow", type=Path, required=True)
    check.add_argument("--compose", type=Path, required=True)
    check.add_argument("--deploy-script", type=Path)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "refs":
            for key, value in refs(args.repository, args.kind, args.revision).items():
                print(f"{key}={value}")
            return 0
        if args.command == "rollback-ci-images":
            run = json.loads(args.run_json.read_text(encoding="utf-8"))
            if not isinstance(run, dict):
                raise DeploymentContractError("rollback CI metadata is not an object")
            result = rollback_ci_images(args.repository, args.revision, run, args.evidence_dir)
            print(json.dumps(result, sort_keys=True))
            return 0
        if args.command == "check":
            validate_files(
                ci_workflow=args.ci_workflow,
                deploy_workflow=args.deploy_workflow,
                compose=args.compose,
                deploy_script=args.deploy_script,
            )
            print(json.dumps({"ok": True, "image_kinds": IMAGE_KINDS}))
            return 0
        raise AssertionError(f"Unhandled command: {args.command}")
    except (DeploymentContractError, OSError, ValueError) as error:
        print(f"deployment contract error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
