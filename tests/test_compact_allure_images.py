from __future__ import annotations

import json
from pathlib import Path

import pytest
from PIL import Image, PngImagePlugin
from scripts.compact_allure_images import compact


def test_lossless_screenshot_keeps_pixels_profile_and_shared_references(tmp_path: Path) -> None:
    original = tmp_path / "screenshot-attachment.png"
    image = Image.new("RGBA", (128, 128), (12, 34, 56, 78))
    image.save(original, format="PNG", icc_profile=b"synthetic-profile", compress_level=0)
    expected_pixels = image.tobytes()
    attachment = {"name": "screenshot", "type": "image/png", "source": original.name}
    result = tmp_path / "first-result.json"
    container = tmp_path / "second-container.json"
    result.write_text(json.dumps({"attachments": [attachment]}), encoding="utf-8")
    container.write_text(json.dumps({"steps": [{"attachments": [attachment]}]}), encoding="utf-8")
    trace = tmp_path / "trace-attachment.zip"
    trace.write_bytes(b"unchanged synthetic trace")

    stats = compact(tmp_path)

    converted_name = json.loads(result.read_text(encoding="utf-8"))["attachments"][0]["source"]
    nested = json.loads(container.read_text(encoding="utf-8"))["steps"][0]["attachments"][0]
    assert nested == {"name": "screenshot", "type": "image/webp", "source": converted_name}
    assert not original.exists()
    assert trace.read_bytes() == b"unchanged synthetic trace"
    with Image.open(tmp_path / converted_name) as converted:
        assert converted.mode == "RGBA"
        assert converted.tobytes() == expected_pixels
        assert converted.info["icc_profile"] == b"synthetic-profile"
    assert stats["images"] == 1
    assert stats["compacted_bytes"] < stats["original_bytes"]


def test_unhandled_png_metadata_is_preserved_byte_for_byte(tmp_path: Path) -> None:
    path = tmp_path / "metadata-attachment.png"
    pnginfo = PngImagePlugin.PngInfo()
    pnginfo.add_text("note", "synthetic metadata")
    Image.new("RGB", (40, 40), "red").save(path, pnginfo=pnginfo)
    before = path.read_bytes()
    result = tmp_path / "image-result.json"
    result.write_text(json.dumps({"attachments": [{"type": "image/png", "source": path.name}]}))

    assert compact(tmp_path)["images"] == 0
    assert path.read_bytes() == before
    assert json.loads(result.read_text())["attachments"][0]["source"] == path.name


def test_rejects_attachment_path_traversal(tmp_path: Path) -> None:
    (tmp_path / "unsafe-result.json").write_text(
        json.dumps({"attachments": [{"type": "image/png", "source": "../private.png"}]})
    )
    with pytest.raises(ValueError, match="attachment name"):
        compact(tmp_path)


def test_non_png_attachment_and_unrecognized_png_remain_unchanged(tmp_path: Path) -> None:
    fake = tmp_path / "fake-attachment.png"
    fake.write_bytes(b"not a PNG")
    result = tmp_path / "fake-result.json"
    payload = {"attachments": [{"type": "image/png", "source": fake.name}]}
    result.write_text(json.dumps(payload))

    assert compact(tmp_path)["images"] == 0
    assert fake.read_bytes() == b"not a PNG"
    assert json.loads(result.read_text()) == payload


def test_shared_source_with_different_media_type_is_not_rewritten(tmp_path: Path) -> None:
    screenshot = tmp_path / "screenshot-attachment.png"
    Image.new("RGB", (40, 40), "red").save(screenshot, compress_level=0)
    original = screenshot.read_bytes()
    payload = {
        "attachments": [
            {"type": "image/png", "source": screenshot.name},
            {"type": "application/octet-stream", "source": screenshot.name},
        ]
    }
    result = tmp_path / "shared-result.json"
    result.write_text(json.dumps(payload))

    assert compact(tmp_path)["images"] == 0
    assert screenshot.read_bytes() == original
    assert json.loads(result.read_text()) == payload


def test_opaque_rgba_can_decode_as_rgb_without_pixel_loss(tmp_path: Path) -> None:
    screenshot = tmp_path / "opaque-attachment.png"
    image = Image.new("RGBA", (128, 128), (12, 34, 56, 255))
    image.save(screenshot, compress_level=0)
    result = tmp_path / "opaque-result.json"
    result.write_text(
        json.dumps({"attachments": [{"type": "image/png", "source": screenshot.name}]})
    )

    assert compact(tmp_path)["images"] == 1
    name = json.loads(result.read_text())["attachments"][0]["source"]
    with Image.open(tmp_path / name) as converted:
        assert converted.convert("RGBA").tobytes() == image.tobytes()
