import argparse
import hashlib
import json
import math
from pathlib import Path

from PIL import Image


def number(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"expected a finite number, got {value!r}")
    return value


def point(coords):
    x, y = coords
    return number(x), number(y)


def read_frame(directory, entry):
    path = directory / entry["file"]
    scale = number(entry["scale"])
    if scale <= 0:
        raise ValueError(f"{path}: scale must be positive")
    with Image.open(path) as image:
        if image.format != "PNG":
            raise ValueError(f"{path}: expected a source PNG")
        width, height = image.size
        image.verify()
    lengths = {}
    for name, endpoints in entry.get("segments", {}).items():
        start, end = map(point, endpoints)
        for x, y in (start, end):
            if not (0 <= x < width and 0 <= y < height):
                raise ValueError(f"{path}: {name} has a landmark outside the PNG")
        length = math.dist(start, end) * scale
        if length == 0:
            raise ValueError(f"{path}: {name} has coincident landmarks")
        lengths[name] = length
    return hashlib.sha256(path.read_bytes()).hexdigest(), scale, point(entry["anchor"]), lengths


def check_generated(name, lengths, checks, approved, shortened):
    if len(checks) < 2 or set(lengths) != set(checks):
        raise ValueError("annotate every configured segment, with at least two measurements")
    if set(shortened) - set(checks) or any(
        not isinstance(reason, str) or not reason.strip() for reason in shortened.values()
    ):
        raise ValueError("name each shortened segment and explain its projection")
    errors = []
    ordinary_passes = 0
    for segment, rule in checks.items():
        tolerance = number(rule["tolerance"])
        if not (0 <= tolerance < 1):
            raise ValueError(f"{segment}: tolerance must be a fractional value in [0, 1)")
        references = rule["references"]
        if not references or isinstance(references, str):
            raise ValueError(f"{segment}: provide approved reference frame names")
        values = [approved[reference][3][segment] for reference in references]
        lower = min(values) * (1 - tolerance)
        upper = max(values) * (1 + tolerance)
        observed = lengths[segment]
        measurement = f"{name}: {segment} = {observed:.2f} world px, expected {lower:.2f}..{upper:.2f}"
        if lower <= observed <= upper:
            ordinary_passes += 1
            print(f"PASS {measurement}")
        elif observed < lower and segment in shortened:
            print(f"SHORTENED {measurement}; inspect projection: {shortened[segment]}")
        else:
            errors.append(measurement)
    if ordinary_passes == 0:
        errors.append(f"{name}: at least one unexempted size measurement must pass")
    return errors


def check_motion(directory, frames, comparisons):
    if not isinstance(comparisons, list) or not comparisons:
        raise ValueError("motionChecks: provide at least one phase comparison")
    errors = []
    for comparison in comparisons:
        start, end = comparison["from"], comparison["to"]
        label = f"{start} -> {end}"
        before, after = frames[start], frames[end]
        if (before["scale"], before["anchor"]) != (after["scale"], after["anchor"]):
            raise ValueError(f"{label}: motion comparison needs the same scale and anchor")
        regions = comparison["regions"]
        if not isinstance(regions, dict) or not regions:
            raise ValueError(f"{label}: name at least one moving region")
        with Image.open(directory / before["file"]) as first, Image.open(directory / after["file"]) as second:
            width, height = min(first.width, second.width), min(first.height, second.height)
            for region, bounds in regions.items():
                subject = f"{label}: {region}"
                if not isinstance(bounds, list) or len(bounds) != 4 or any(type(n) is not int for n in bounds):
                    raise ValueError(f"{subject}: expected four integer PNG crop coordinates")
                left, top, right, bottom = bounds
                if not (0 <= left < right <= width and 0 <= top < bottom <= height):
                    raise ValueError(f"{subject}: crop lies outside the shared PNG area")
                a = first.crop(bounds).convert("RGBA").convert("RGBa")
                b = second.crop(bounds).convert("RGBA").convert("RGBa")
                if not a.getchannel("a").getbbox() or not b.getchannel("a").getbbox():
                    errors.append(f"{subject}: crop must contain visible pixels in both phases")
                elif a.tobytes() == b.tobytes():
                    errors.append(f"{subject}: visible pixels are identical across moving phases")
                else:
                    print(f"PASS {subject}: visible pixels differ")
    return errors


def verify(manifest_path):
    directory = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    approved = {}
    by_digest = {}
    for name, entry in manifest["approved"].items():
        frame = read_frame(directory, entry)
        digest, scale, anchor, _ = frame
        if digest != entry["sha256"]:
            raise ValueError(f"{name}: approved PNG does not match its pinned SHA-256")
        previous = by_digest.get(digest)
        if previous is not None and approved[previous][1:3] != (scale, anchor):
            raise ValueError(f"{name}: conflicting approved registration for the same PNG")
        by_digest[digest] = name
        approved[name] = frame
    if not approved or not manifest["frames"]:
        raise ValueError("provide approved sources and the frames passed to the renderer")

    errors = []
    for name, entry in manifest["frames"].items():
        try:
            digest, scale, anchor, lengths = read_frame(directory, entry)
            reference = entry.get("reuse")
            if reference is None:
                reference = by_digest.get(digest)
            if reference is not None:
                expected_digest, expected_scale, expected_anchor, _ = approved[reference]
                if digest != expected_digest:
                    errors.append(f"{name}: reused PNG does not match approved bytes of {reference}")
                if (scale, anchor) != (expected_scale, expected_anchor):
                    delta = (scale / expected_scale - 1) * 100
                    errors.append(
                        f"{name}: reused {reference} at scale {scale:g} ({delta:+.1f}%) "
                        f"and anchor {anchor}; approved scale {expected_scale:g}, anchor {expected_anchor}"
                    )
                if digest == expected_digest and (scale, anchor) == (expected_scale, expected_anchor):
                    print(f"PASS {name}: approved PNG and registration match {reference}")
            else:
                errors.extend(
                    check_generated(name, lengths, manifest["checks"], approved, entry.get("shortened", {}))
                )
        except (KeyError, OSError, SyntaxError, TypeError, ValueError) as error:
            errors.append(f"{name}: {error}")
    if not errors and "motionChecks" in manifest:
        errors.extend(check_motion(directory, manifest["frames"], manifest["motionChecks"]))
    return errors


def main():
    parser = argparse.ArgumentParser(description="Check source sprite frames before GIF or handoff export.")
    parser.add_argument("manifest", type=Path)
    try:
        errors = verify(parser.parse_args().manifest)
    except (KeyError, OSError, SyntaxError, TypeError, ValueError) as error:
        errors = [str(error)]
    for error in errors:
        print(f"FAIL {error}")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
