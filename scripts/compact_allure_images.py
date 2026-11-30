"""Losslessly compact report screenshots after the encrypted inputs are verified."""

from __future__ import annotations

import argparse
import io
import json
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError


def _attachments(value: Any):
    if isinstance(value, dict):
        attachments = value.get("attachments")
        if isinstance(attachments, list):
            for item in attachments:
                if isinstance(item, dict):
                    yield item
        for child in value.values():
            yield from _attachments(child)
    elif isinstance(value, list):
        for child in value:
            yield from _attachments(child)


def compact(root: Path) -> dict[str, int]:
    if root.is_symlink() or not root.is_dir():
        raise ValueError("invalid Allure results directory")
    documents = sorted([*root.glob("*-result.json"), *root.glob("*-container.json")])
    sources: set[str] = set()
    other_references: set[str] = set()
    for path in documents:
        if path.is_symlink():
            raise ValueError("Allure results cannot contain symlinks")
        data = json.loads(path.read_text(encoding="utf-8"))
        for attachment in _attachments(data):
            source = attachment.get("source")
            if not isinstance(source, str):
                continue
            if attachment.get("type") != "image/png":
                other_references.add(source)
                continue
            if Path(source).name != source or "\\" in source or source in {".", ".."}:
                raise ValueError("invalid screenshot attachment name")
            if source.lower().endswith(".png"):
                sources.add(source)
    sources.difference_update(other_references)

    replacements: dict[str, str] = {}
    before = after = 0
    for source in sorted(sources):
        path = root / source
        if path.is_symlink() or not path.is_file():
            raise ValueError("screenshot attachment is unavailable")
        try:
            with Image.open(path) as image:
                if (
                    image.format != "PNG"
                    or image.mode not in {"RGB", "RGBA"}
                    or image.width * image.height > 32_000_000
                    or getattr(image, "is_animated", False)
                    or set(image.info) - {"icc_profile"}
                ):
                    continue
                pixels = image.convert("RGBA").tobytes()
                output = io.BytesIO()
                options = (
                    {"icc_profile": image.info["icc_profile"]}
                    if "icc_profile" in image.info
                    else {}
                )
                image.save(output, format="WEBP", lossless=True, exact=True, method=4, **options)
                encoded = output.getvalue()
                with Image.open(io.BytesIO(encoded)) as converted:
                    if (
                        converted.size != image.size
                        or converted.convert("RGBA").tobytes() != pixels
                        or converted.info.get("icc_profile") != image.info.get("icc_profile")
                    ):
                        raise ValueError("lossless screenshot verification failed")
        except UnidentifiedImageError:
            continue
        original_size = path.stat().st_size
        if len(encoded) >= original_size:
            continue
        destination = f"{source[:-4]}.lossless.webp"
        target = root / destination
        if target.exists() or target.is_symlink():
            raise ValueError("compacted screenshot destination already exists")
        target.write_bytes(encoded)
        replacements[source] = destination
        before += original_size
        after += len(encoded)

    for path in documents:
        data = json.loads(path.read_text(encoding="utf-8"))
        changed = False
        for attachment in _attachments(data):
            source = attachment.get("source")
            if attachment.get("type") == "image/png" and source in replacements:
                attachment["source"] = replacements[source]
                attachment["type"] = "image/webp"
                changed = True
        if changed:
            path.write_text(
                json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
            )
    for source in replacements:
        (root / source).unlink()
    return {"images": len(replacements), "original_bytes": before, "compacted_bytes": after}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    print(json.dumps(compact(args.root), sort_keys=True))


if __name__ == "__main__":
    main()
