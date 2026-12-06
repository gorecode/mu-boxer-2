#!/usr/bin/env python3
"""Prepare approved frame drawings for the game from one JSON profile.

The profile names ordered source PNGs with explicit registration (anchor,
single runtime scale, optional crop/padding) and a timeline. The tool writes
lossless WebP per drawing, a runtime-compatible manifest, GIF previews at 1x
and 1/4x speed with one shared palette, contact sheets on dark and light
backgrounds, and a report with hashes, sizes, bounds, registration and timing.

It never scales, retouches, filters or generates pixels, and it never writes
into the project unless ``--apply`` is passed and the profile declares where
the selected drawings go. See README.md next to this file.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import re
import shutil
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageSequence

VERSION = "1.0.0"
HERE = Path(__file__).resolve().parent
OUTPUTS = ("webp", "manifest", "gif", "contact-sheet", "report")
RUNTIME_MANIFEST = "scene-lab/public/art/fight/manifest.json"
REGISTRATION = ("width", "height", "anchorX", "anchorY", "scale")
LFS_POINTER = b"version https://git-lfs.github.com/spec/v1"
MARKER = ".frame-pipeline-output"
DARK, LIGHT = (48, 36, 44), (241, 236, 228)
INK = {"dark": (242, 209, 182), "light": (40, 28, 34)}
GUIDE = {"dark": (255, 219, 170), "light": (170, 60, 80)}
HEADER, TITLE, COLUMNS = 48, 44, 6
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


class ProfileError(Exception):
    """A refusal. Neither the project nor a previous output is modified."""


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def relative(path: Path, root: Path) -> str:
    try:
        return str(path.resolve().relative_to(root.resolve()))
    except ValueError:
        return str(path)


def _fail(where: str, message: str):
    raise ProfileError(f"{where}: {message}")


def _int(value, where: str, name: str, minimum: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        _fail(where, f"{name} must be an integer, got {value!r}")
    if minimum is not None and value < minimum:
        _fail(where, f"{name} must be >= {minimum}, got {value}")
    return value


def _ints(value, where: str, name: str, count: int, minimum: int | None = None) -> list[int]:
    if not isinstance(value, list) or len(value) != count:
        _fail(where, f"{name} must be a list of {count} integers, got {value!r}")
    return [_int(v, where, f"{name}[{i}]", minimum) for i, v in enumerate(value)]


def _text(value, where: str, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        _fail(where, f"{name} must be a non-empty string, got {value!r}")
    return value


def _path(value, where: str, name: str) -> Path:
    path = Path(_text(value, where, name))
    if path.is_absolute() or ".." in path.parts:
        _fail(where, f"{name} must be a repository-relative path without '..', got {value!r}")
    return path


def _entry(value, where: str) -> list:
    where = f"{where}: manifest entry"
    if not isinstance(value, list) or len(value) != 2:
        _fail(where, f"expected [key, index], got {value!r}")
    return [_text(value[0], where, "key"), _int(value[1], where, "index", 0)]


def validate_profile(profile) -> dict:
    """Check the profile shape and fill defaults; every refusal is a ProfileError."""
    if not isinstance(profile, dict):
        raise ProfileError("profile must be a JSON object")
    name = profile.get("name")
    if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", name):
        raise ProfileError(f"profile: name must match [a-z0-9][a-z0-9-]*, got {name!r}")
    for key in ("character", "variant"):
        _text(profile.get(key), "profile", key)
    if "note" in profile:
        _text(profile["note"], "profile", "note")
    preview = profile.get("preview")
    if preview is not None:
        where = "profile.preview"
        if not isinstance(preview, dict):
            _fail(where, "must be an object")
        _int(preview.get("width"), where, "width", 1)
        _int(preview.get("height"), where, "height", 1)
        _ints(preview.get("origin"), where, "origin", 2)
        _ints(preview.get("background", list(DARK)), where, "background", 3, 0)
    frames = profile.get("frames")
    if not isinstance(frames, list) or not frames:
        raise ProfileError("profile.frames must be a non-empty list")
    ids = set()
    for i, frame in enumerate(frames):
        where = f"profile.frames[{i}]"
        if not isinstance(frame, dict):
            _fail(where, "must be an object")
        frame_id = _text(frame.get("id"), where, "id")
        if frame_id in ids:
            _fail(where, f"duplicate frame id '{frame_id}'")
        ids.add(frame_id)
        _path(frame.get("source"), where, "source")
        _ints(frame.get("anchor"), where, "anchor", 2)
        scale = frame.get("scale")
        if isinstance(scale, bool) or not isinstance(scale, (int, float)) or scale <= 0:
            _fail(where, f"scale must be a positive number, got {scale!r}")
        if "size" in frame:
            _ints(frame["size"], where, "size", 2, 1)
        if "crop" in frame:
            _ints(frame["crop"], where, "crop", 4, 0)
        if "pad" in frame:
            _ints(frame["pad"], where, "pad", 4, 0)
        if "runtime" in frame:
            runtime = frame["runtime"]
            where = f"{where}.runtime"
            if not isinstance(runtime, dict):
                _fail(where, "must be an object")
            _path(runtime.get("webp"), where, "webp")
            _entry(runtime.get("entry"), where)
    for i, asset in enumerate(profile.get("assets") or []):
        where = f"profile.assets[{i}]"
        if not isinstance(asset, dict):
            _fail(where, "must be an object")
        asset_id = _text(asset.get("id"), where, "id")
        if asset_id in ids:
            _fail(where, f"id '{asset_id}' is already used by a frame")
        ids.add(asset_id)
        _path(asset.get("webp"), where, "webp")
        _entry(asset.get("entry"), where)
    timeline = profile.get("timeline")
    if not isinstance(timeline, list) or not timeline:
        raise ProfileError("profile.timeline must be a non-empty list")
    for i, entry in enumerate(timeline):
        where = f"profile.timeline[{i}]"
        if not isinstance(entry, dict):
            _fail(where, "must be an object")
        if ("frame" in entry) == ("asset" in entry):
            _fail(where, "exactly one of 'frame' or 'asset' is required")
        drawing = _text(entry.get("frame", entry.get("asset")), where, "drawing id")
        if drawing not in ids:
            _fail(where, f"unknown drawing '{drawing}'")
        ms = _int(entry.get("ms"), where, "ms", 10)
        if ms % 10:
            _fail(where, f"ms must be a multiple of 10 (GIF centiseconds), got {ms}")
    outputs = profile.get("outputs", list(OUTPUTS))
    if not isinstance(outputs, list) or not outputs:
        raise ProfileError("profile.outputs must be a non-empty list")
    for item in outputs:
        if item not in OUTPUTS:
            raise ProfileError(f"profile.outputs: unknown output '{item}', expected one of {', '.join(OUTPUTS)}")
    if "report" not in outputs:
        raise ProfileError("profile.outputs: 'report' is always required")
    if "runtimeManifest" in profile:
        _path(profile["runtimeManifest"], "profile", "runtimeManifest")
    apply_spec = profile.get("apply")
    if apply_spec is not None:
        where = "profile.apply"
        if not isinstance(apply_spec, dict):
            _fail(where, "must be an object")
        _path(apply_spec.get("manifest"), where, "manifest")
        targets = apply_spec.get("frames")
        if not isinstance(targets, dict) or not targets:
            _fail(where, "frames must be a non-empty object {frame id: {webp, entry}}")
        frame_ids = {frame["id"] for frame in frames}
        for frame_id, target in targets.items():
            if frame_id not in frame_ids:
                _fail(f"{where}.frames", f"'{frame_id}' is not a profile frame")
            if not isinstance(target, dict):
                _fail(f"{where}.frames['{frame_id}']", "must be an object")
            _path(target.get("webp"), f"{where}.frames['{frame_id}']", "webp")
            _entry(target.get("entry"), f"{where}.frames['{frame_id}']")
    return {**profile, "outputs": outputs}


def load_profile(path: Path) -> dict:
    try:
        profile = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ProfileError(f"cannot read profile {path}: {error}") from error
    return validate_profile(profile)


def load_json(path: Path, what: str) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ProfileError(f"cannot read {what} {path}: {error}") from error
    if not isinstance(data, dict):
        raise ProfileError(f"{what} {path} must be a JSON object")
    return data


def manifest_entry(manifest: dict, entry: list, where: str) -> dict:
    key, index = entry
    rows = manifest.get(key)
    if not isinstance(rows, list) or index >= len(rows) or not isinstance(rows[index], dict):
        _fail(where, f"runtime manifest has no entry {entry}")
    missing = [field for field in REGISTRATION if field not in rows[index]]
    if missing:
        _fail(where, f"runtime manifest entry {entry} lacks {', '.join(missing)}")
    return rows[index]


def image_size(path: Path) -> tuple[int, int]:
    with Image.open(path) as image:
        return image.size


def open_source(path: Path, where: str) -> Image.Image:
    if not path.is_file():
        _fail(where, f"source {path} is missing")
    with path.open("rb") as handle:
        if handle.read(len(LFS_POINTER)) == LFS_POINTER:
            _fail(where, f"source {path} is an unpulled LFS pointer; run `git lfs pull`")
    try:
        with Image.open(path) as image:
            if image.format != "PNG":
                _fail(where, f"source {path} must be a PNG, got {image.format}")
            return image.convert("RGBA")
    except OSError as error:
        _fail(where, f"cannot decode source {path}: {error}")


def open_runtime(path: Path, registration: dict, where: str) -> Image.Image:
    if not path.is_file():
        _fail(where, f"runtime asset {path} is missing")
    try:
        with Image.open(path) as opened:
            image = opened.convert("RGBA")
    except OSError as error:
        _fail(where, f"cannot decode runtime asset {path}: {error}")
    if image.size != (registration["width"], registration["height"]):
        _fail(where, f"runtime asset {path} is {image.width}x{image.height}, manifest says "
                     f"{registration['width']}x{registration['height']}")
    return image


def prepare_frame(root: Path, frame: dict, index: int) -> dict:
    """Apply only the declared crop/padding; return the RGBA image, its registration and measurements."""
    where = f"frames[{index}] '{frame['id']}'"
    image = open_source(root / frame["source"], where)
    source_size = list(image.size)
    if "size" in frame and source_size != frame["size"]:
        _fail(where, f"source is {source_size[0]}x{source_size[1]}, profile declares size {frame['size']}")
    anchor = list(frame["anchor"])
    operations = []
    if "crop" in frame:
        x0, y0, x1, y1 = frame["crop"]
        if not (x0 < x1 <= image.width and y0 < y1 <= image.height):
            _fail(where, f"crop {frame['crop']} does not fit a {image.width}x{image.height} source")
        outside = image.getchannel("A")
        outside.paste(0, (x0, y0, x1, y1))
        lost = sum(outside.histogram()[1:])
        if lost:
            _fail(where, f"crop {frame['crop']} would discard {lost} non-transparent pixels")
        image = image.crop((x0, y0, x1, y1))
        anchor = [anchor[0] - x0, anchor[1] - y0]
        operations.append({"op": "crop", "rect": frame["crop"]})
    if "pad" in frame:
        left, top, right, bottom = frame["pad"]
        padded = Image.new("RGBA", (image.width + left + right, image.height + top + bottom), (0, 0, 0, 0))
        padded.paste(image, (left, top))
        image = padded
        anchor = [anchor[0] + left, anchor[1] + top]
        operations.append({"op": "pad", "sides": frame["pad"]})
    alpha_bounds = image.getchannel("A").getbbox()
    if alpha_bounds is None:
        _fail(where, "frame has no visible pixels")
    registration = {"width": image.width, "height": image.height, "anchorX": anchor[0], "anchorY": anchor[1],
                    "scale": frame["scale"]}
    return {"id": frame["id"], "image": image, "registration": registration, "operations": operations,
            "source_size": source_size, "alpha_bounds": list(alpha_bounds),
            "opaque_bounds": list(image.getchannel("A").point(lambda a: 255 if a >= 128 else 0).getbbox())}


def compare_runtime(root: Path, manifest: dict, frame: dict, prepared: dict, where: str) -> dict:
    runtime = frame["runtime"]
    path = root / runtime["webp"]
    result = {"webp": runtime["webp"], "entry": runtime["entry"]}
    if not path.is_file():
        return {**result, "error": "runtime file is missing"}
    result["sha256"] = sha256(path)
    current = manifest_entry(manifest, runtime["entry"], f"{where}.runtime")
    result["manifest"] = {field: current[field] for field in REGISTRATION}
    result["registration_equal"] = result["manifest"] == prepared["registration"]
    if not result["registration_equal"]:
        result["registration_differs_in"] = [field for field in REGISTRATION if current[field] != prepared["registration"][field]]
    with Image.open(path) as opened:
        decoded = opened.convert("RGBA")
    image = prepared["image"]
    result["rgba_equal"] = decoded.size == image.size and decoded.tobytes() == image.tobytes()
    if not result["rgba_equal"]:
        result["runtime_size"] = list(decoded.size)
        if decoded.size == image.size:
            differing = max_delta = 0
            for a, b in zip(decoded.getdata(), image.getdata()):
                delta = max(abs(a[k] - b[k]) for k in range(4))
                differing += delta > 0
                max_delta = max(max_delta, delta)
            result.update(differing_pixels=differing, max_channel_delta=max_delta)
    return result


def compose(images: dict[str, dict], preview: dict) -> dict[str, Image.Image]:
    """Place every drawing on one preview canvas by its anchor; the native pixel grid is kept."""
    width, height = preview["width"], preview["height"]
    (origin_x, origin_y), background = preview["origin"], tuple(preview.get("background", DARK))
    composed = {}
    for drawing_id, prepared in images.items():
        registration = prepared["registration"]
        image = prepared["image"]
        x, y = origin_x - registration["anchorX"], origin_y - registration["anchorY"]
        if x < 0 or y < 0 or x + image.width > width or y + image.height > height:
            raise ProfileError(f"drawing '{drawing_id}' placed at ({x}, {y}) does not fit the preview canvas "
                               f"{width}x{height}; check its anchor or enlarge the preview")
        frame = Image.new("RGB", (width, height), background)
        frame.paste(image, (x, y), image)
        composed[drawing_id] = frame
    return composed


def merge_records(timeline: list, composed: dict[str, Image.Image]) -> list[dict]:
    """Hold repeated identical drawings in one GIF record; durations add up."""
    records = []
    clock = 0
    for entry in timeline:
        drawing_id = entry.get("frame", entry.get("asset"))
        pixels = composed[drawing_id].tobytes()
        if records and records[-1]["pixels"] == pixels:
            records[-1]["ms"] += entry["ms"]
            records[-1]["entries"].append(drawing_id)
        else:
            records.append({"frame": drawing_id, "start": clock, "ms": entry["ms"], "pixels": pixels, "entries": [drawing_id]})
        clock += entry["ms"]
    for record in records:
        record["end"] = record["start"] + record["ms"]
        del record["pixels"]
    return records


def encode_gif(path: Path, frames: list[Image.Image], durations: list[int], expected: list[bytes]) -> dict:
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=False, disposal=1)
    with Image.open(path) as gif:
        decoded = [(frame.convert("RGB").tobytes(), frame.info.get("duration")) for frame in ImageSequence.Iterator(gif)]
        loop = gif.info.get("loop")
        size = list(gif.size)
    if [ms for _, ms in decoded] != durations:
        raise ProfileError(f"{path.name}: decoded durations {[ms for _, ms in decoded]} differ from {durations}")
    if [pixels for pixels, _ in decoded] != expected:
        raise ProfileError(f"{path.name}: decoded pixels differ from the quantized frames")
    if loop != 0:
        raise ProfileError(f"{path.name}: loop is {loop}, expected 0 (infinite)")
    return {"records": len(decoded), "duration_ms": sum(durations), "loop": loop, "size": size, "sha256": sha256(path)}


def font() -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype(FONT_PATH, 13)
    except OSError:
        return ImageFont.load_default()


def contact_sheet(path: Path, records: list[dict], images: dict, preview: dict, heading: str, theme: str) -> None:
    background = DARK if theme == "dark" else LIGHT
    ink, guide, label = INK[theme], GUIDE[theme], font()
    width, height = preview["width"], preview["height"]
    origin_x, origin_y = preview["origin"]
    columns = min(COLUMNS, len(records))
    rows = -(-len(records) // columns)
    sheet = Image.new("RGB", (columns * (width + 1) + 1, TITLE + rows * (HEADER + height + 1) + 1), background)
    draw = ImageDraw.Draw(sheet)
    draw.text((10, 8), heading, fill=ink, font=label)
    draw.text((10, 24), f"cross = preview origin {tuple(preview['origin'])}; line = support/baseline", fill=guide, font=label)
    for i, record in enumerate(records):
        column, row = i % columns, i // columns
        cell_x = 1 + column * (width + 1)
        cell_y = TITLE + row * (HEADER + height + 1)
        image, registration = images[record["frame"]]["image"], images[record["frame"]]["registration"]
        draw.rectangle((cell_x, cell_y, cell_x + width, cell_y + HEADER + height), outline=guide)
        draw.text((cell_x + 8, cell_y + 4), f"#{i}  {record['frame']}", fill=ink, font=label)
        draw.text((cell_x + 8, cell_y + 22), f"{record['start']}-{record['end']} ms  ({record['ms']} ms)", fill=ink, font=label)
        top, baseline = cell_y + HEADER, cell_y + HEADER + origin_y
        draw.line((cell_x + 1, baseline, cell_x + width - 1, baseline), fill=guide)
        sheet.paste(image, (cell_x + origin_x - registration["anchorX"], top + origin_y - registration["anchorY"]), image)
        draw.line((cell_x + origin_x - 10, baseline, cell_x + origin_x + 10, baseline), fill=guide)
        draw.line((cell_x + origin_x, baseline - 10, cell_x + origin_x, baseline + 10), fill=guide)
    sheet.save(path, optimize=True)


def build(root: Path, profile: dict, staging: Path, profile_path: Path | None = None) -> dict:
    outputs = set(profile["outputs"])
    manifest = None
    if profile.get("assets") or any("runtime" in frame for frame in profile["frames"]):
        manifest = load_json(root / profile.get("runtimeManifest", RUNTIME_MANIFEST), "runtime manifest")
    drawings, frames_report = {}, []
    for index, frame in enumerate(profile["frames"]):
        prepared = prepare_frame(root, frame, index)
        image, registration = prepared["image"], prepared["registration"]
        entry = {"id": frame["id"], "source": {"path": frame["source"], "sha256": sha256(root / frame["source"]), "size": prepared["source_size"]},
                 "operations": prepared["operations"], "registration": registration,
                 "alpha_bounds": prepared["alpha_bounds"], "opaque_bounds": prepared["opaque_bounds"]}
        if "webp" in outputs:
            target = staging / "webp" / f"{frame['id']}.webp"
            target.parent.mkdir(parents=True, exist_ok=True)
            image.save(target, lossless=True, exact=True)
            with Image.open(target) as saved:
                decoded = saved.convert("RGBA")
            if decoded.size != image.size or decoded.tobytes() != image.tobytes():
                raise ProfileError(f"frame '{frame['id']}': lossless WebP roundtrip changed pixels")
            entry["webp"] = {"path": str(target.relative_to(staging)), "sha256": sha256(target), "lossless_roundtrip": True}
            if "runtime" in frame:
                entry["runtime"] = compare_runtime(root, manifest, frame, prepared, f"frames[{index}]")
        drawings[frame["id"]] = prepared
        frames_report.append(entry)
    assets_report = []
    for index, asset in enumerate(profile.get("assets") or []):
        where = f"assets[{index}] '{asset['id']}'"
        registration = {field: manifest_entry(manifest, asset["entry"], where)[field] for field in REGISTRATION}
        drawings[asset["id"]] = {"id": asset["id"], "image": open_runtime(root / asset["webp"], registration, where), "registration": registration}
        assets_report.append({"id": asset["id"], "webp": asset["webp"], "sha256": sha256(root / asset["webp"]), "entry": asset["entry"],
                              "registration": registration, "reused_unchanged": True})
    scales = sorted({drawing["registration"]["scale"] for drawing in drawings.values()})
    if len(scales) != 1:
        raise ProfileError(f"the profile mixes runtime scales {scales}; one preview cannot show them together")
    scale = scales[0]
    timeline = profile["timeline"]
    report = {
        "tool": {"name": "prepare.py", "version": VERSION, "python": platform.python_version(), "pillow": Image.__version__},
        "profile": {"name": profile["name"], "path": relative(profile_path, root) if profile_path else None,
                    **({"sha256": sha256(profile_path)} if profile_path else {})},
        "character": profile["character"], "variant": profile["variant"], "note": profile.get("note"),
        "allowed_operations": ["crop", "pad"],
        "not_performed": ["scaling", "retouch", "filters", "generated or in-between pixels", "project writes without --apply"],
        "frames": frames_report, "assets": assets_report, "runtime_scale": scale,
        "timeline": {"entries": timeline, "total_ms": sum(entry["ms"] for entry in timeline),
                     "unique_drawings": len({entry.get("frame", entry.get("asset")) for entry in timeline})},
        "visual_approval": "not assessed; this report is geometric only",
    }
    if "manifest" in outputs:
        (staging / "manifest.json").write_text(json.dumps({
            "name": profile["name"], "character": profile["character"], "variant": profile["variant"], "scale": scale,
            "frames": [{"id": e["id"], "file": e["webp"]["path"], **e["registration"], "sha256": e["webp"]["sha256"]}
                       for e in frames_report if "webp" in e]}, indent=2) + "\n", encoding="utf-8")
    if {"gif", "contact-sheet"} & outputs:
        preview = profile.get("preview")
        if preview is None:
            raise ProfileError("profile.preview is required for gif and contact-sheet outputs")
        composed = compose(drawings, preview)
        records = merge_records(timeline, composed)
        report["timeline"]["records"] = [{k: r[k] for k in ("frame", "start", "end", "ms", "entries")} for r in records]
        report["registration"] = {"preview": preview, "paste": {k: [preview["origin"][0] - d["registration"]["anchorX"], preview["origin"][1] - d["registration"]["anchorY"]]
                                                                for k, d in drawings.items()}}
        if "gif" in outputs:
            sample = Image.new("RGB", (preview["width"], preview["height"] * len(composed)))
            for i, frame in enumerate(composed.values()):
                sample.paste(frame, (0, i * preview["height"]))
            palette = sample.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
            indexed = {k: v.quantize(palette=palette, dither=Image.Dither.NONE) for k, v in composed.items()}
            report["gifs"] = {}
            for suffix, speed in (("", "1x"), ("-slow", "1/4x")):
                path = staging / f"{profile['name']}{suffix}.gif"
                factor = 4 if suffix else 1
                report["gifs"][path.name] = {**encode_gif(path, [indexed[r["frame"]] for r in records], [r["ms"] * factor for r in records],
                                                          [indexed[r["frame"]].convert("RGB").tobytes() for r in records]),
                                             "speed": speed, "palette": "shared, 256 colors, no dither"}
        if "contact-sheet" in outputs:
            heading = (f"{profile['name']} · {profile['character']}/{profile['variant']} · {report['timeline']['unique_drawings']} unique drawings · "
                       f"{len(timeline)} entries · {len(records)} GIF records · {report['timeline']['total_ms']} ms · runtime scale {scale} not applied")
            report["contact_sheets"] = {}
            for theme in ("dark", "light"):
                path = staging / f"contact-sheet-{theme}.png"
                contact_sheet(path, records, drawings, preview, heading, theme)
                report["contact_sheets"][path.name] = {"size": list(image_size(path)), "sha256": sha256(path)}
    return report


def apply_to_project(root: Path, profile: dict, out: Path, report: dict) -> list[str]:
    """Copy only the declared drawings into the project and update only their manifest entries."""
    spec = profile["apply"]
    where = "profile.apply"
    manifest_path = root / spec["manifest"]
    manifest = load_json(manifest_path, "manifest")
    frames = {entry["id"]: entry for entry in report["frames"]}
    sources = {(root / frame["source"]).resolve() for frame in profile["frames"]}
    writes = []
    for frame_id, target in spec["frames"].items():
        target_where = f"{where}.frames['{frame_id}']"
        if "webp" not in frames[frame_id]:
            _fail(target_where, "the profile does not export a WebP for this frame")
        destination = (root / target["webp"]).resolve()
        if destination in sources:
            _fail(target_where, "the target is a profile source; sources are never overwritten")
        if root not in destination.parents:
            _fail(target_where, f"target {target['webp']} is outside the repository")
        key, index = target["entry"]
        rows = manifest.get(key)
        if rows is None:
            if index != 0:
                _fail(target_where, f"manifest has no '{key}'; a new key starts at index 0")
            rows = manifest[key] = []
        if not isinstance(rows, list):
            _fail(target_where, f"manifest '{key}' is not a list")
        if index > len(rows):
            _fail(target_where, f"index {index} would leave a gap in '{key}' (length {len(rows)})")
        rows[index:index + 1] = [{**(rows[index] if index < len(rows) else {}), **frames[frame_id]["registration"]}]
        writes.append((out / frames[frame_id]["webp"]["path"], destination))
    temporaries = []
    try:
        for source, destination in writes:
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = destination.with_name(f".{destination.name}.prepare-tmp")
            shutil.copyfile(source, temporary)
            temporaries.append((temporary, destination))
        manifest_temporary = manifest_path.with_name(f".{manifest_path.name}.prepare-tmp")
        manifest_temporary.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        temporaries.append((manifest_temporary, manifest_path))
    except OSError:
        for temporary, _ in temporaries:
            temporary.unlink(missing_ok=True)
        raise
    applied = []
    for temporary, destination in temporaries:
        temporary.replace(destination)
        applied.append(str(destination.relative_to(root)))
    return applied


def run(root: Path, profile: dict, out: Path, apply: bool, profile_path: Path | None = None) -> dict:
    """Build into a staging directory; swap it in only on success so a refusal keeps the previous output."""
    root, out = root.resolve(), out.resolve()
    staging = out.parent / f".{out.name}.staging"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        report = build(root, profile, staging, profile_path)
        (staging / MARKER).write_text(f"{VERSION}\n", encoding="utf-8")
        (staging / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    previous = None
    if out.exists():
        if not (out / MARKER).is_file():
            shutil.rmtree(staging, ignore_errors=True)
            raise ProfileError(f"output {out} exists and is not managed by this tool; pass an empty --out")
        previous = out.with_name(f".{out.name}.previous")
        shutil.rmtree(previous, ignore_errors=True)
        out.rename(previous)
    staging.rename(out)
    shutil.rmtree(previous, ignore_errors=True)
    if apply:
        report["applied"] = apply_to_project(root, profile, out, report)
        (out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--profile", required=True, help="profile name under profiles/ or a path to a JSON profile")
    parser.add_argument("--out", help="output directory (default: out/<profile name> next to this script)")
    parser.add_argument("--root", help="repository root for relative paths (default: the repository of this script)")
    parser.add_argument("--apply", action="store_true", help="also copy the declared drawings into the project and update its manifest")
    args = parser.parse_args(argv)
    root = Path(args.root).resolve() if args.root else HERE.parents[3]
    path = Path(args.profile)
    if not path.is_file() and path.suffix != ".json":
        path = HERE / "profiles" / f"{args.profile}.json"
    out = Path(args.out).resolve() if args.out else HERE / "out" / path.stem
    try:
        profile = load_profile(path)
        if args.apply and not profile.get("apply"):
            raise ProfileError("--apply needs a profile with an 'apply' block")
        report = run(root, profile, out, args.apply, path)
    except ProfileError as error:
        print(f"refused: {error}", file=sys.stderr)
        return 1
    compared = [entry["runtime"] for entry in report["frames"] if "runtime" in entry]
    matched = sum(runtime.get("rgba_equal") and runtime.get("registration_equal") for runtime in compared)
    print(f"{profile['name']}: {len(report['frames'])} WebP in {out}; {report['timeline']['unique_drawings']} drawings, "
          f"{len(profile['timeline'])} entries, {len(report['timeline'].get('records', []))} GIF records, {report['timeline']['total_ms']} ms"
          + (f"; runtime match {matched}/{len(compared)}" if compared else "")
          + (f"; applied {len(report['applied'])} files" if "applied" in report else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
