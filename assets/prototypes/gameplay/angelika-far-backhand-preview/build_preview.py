#!/usr/bin/env python3
"""Render the Angelika far-hand backhand preview GIFs, facings and comparison sheets."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
BEIGE = (196, 182, 170)
FLOOR_COLOR = (132, 116, 104)
INK = (54, 35, 31)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_SIZE = 15

SCENE = {"pixels": [720, 416], "floor": 366, "camera": 0.72, "anchorX": 320}
TIMELINE = [
    {"pose": "idle-a", "x": 320, "ms": 360, "phase": "entry"},
    {"pose": "prep", "x": 320, "ms": 70, "phase": "windup"},
    {"pose": "contact", "x": 320, "ms": 70, "phase": "active"},
    {"pose": "contact", "x": 320, "ms": 70, "phase": "recoil"},
    {"pose": "prep", "x": 320, "ms": 90, "phase": "recovery"},
    {"pose": "idle-a", "x": 320, "ms": 430, "phase": "ready"},
]


def load_poses(manifest):
    poses = {}
    for name, entry in manifest["frames"].items():
        img = Image.open(ROOT / entry["file"]).convert("RGBA")
        poses[name] = (img, entry)
    return poses


def draw_pose(canvas, img, entry, anchor_x, floor, camera, *, mirrored=False):
    image = img
    anchor = list(entry["anchor"])
    if mirrored:
        image = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        anchor[0] = img.width - 1 - anchor[0]
    scale = entry["scale"] * camera
    w = max(1, round(image.width * scale))
    h = max(1, round(image.height * scale))
    resized = image.resize((w, h), Image.Resampling.LANCZOS)
    x = round(anchor_x - anchor[0] * scale)
    y = round(floor - anchor[1] * scale)
    canvas.alpha_composite(resized, (x, y))


def base_canvas(size, title=None, floor=None):
    canvas = Image.new("RGBA", size, BEIGE + (255,))
    draw = ImageDraw.Draw(canvas)
    if floor is not None:
        draw.line((0, floor, size[0], floor), fill=FLOOR_COLOR, width=1)
    if title:
        font = ImageFont.truetype(FONT, FONT_SIZE)
        box = draw.textbbox((0, 0), title, font=font)
        w = box[2] - box[0] + 20
        h = box[3] - box[1] + 12
        draw.rounded_rectangle((12, 12, 12 + w, 12 + h), radius=6, fill=INK)
        draw.text((22, 17), title, fill=(244, 238, 227), font=font)
    return canvas


def render_scene_frames(poses, timeline, *, mirrored=False, with_title=True):
    frames = []
    for entry in timeline:
        img = poses[entry["pose"]][0]
        entry_data = poses[entry["pose"]][1]
        canvas = base_canvas(tuple(SCENE["pixels"]), "Angelika · «За дверь!»" if with_title else None, SCENE["floor"])
        draw_pose(canvas, img, entry_data, entry["x"], SCENE["floor"], SCENE["camera"], mirrored=mirrored)
        frames.append(canvas.convert("RGB"))
    return frames


def write_gif(path, frames, durations):
    # One shared adaptive palette for both speeds and every frame.
    sheet = Image.new("RGB", (frames[0].width, frames[0].height * len(frames)))
    for i, frame in enumerate(frames):
        sheet.paste(frame, (0, i * frame.height))
    palette = sheet.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    indexed = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]
    indexed[0].save(
        path,
        save_all=True,
        append_images=indexed[1:],
        duration=durations,
        loop=0,
        disposal=2,
        optimize=False,
    )


def decoded_timeline(path):
    image = Image.open(path)
    entries = []
    for i in range(image.n_frames):
        image.seek(i)
        entries.append(
            {
                "index": i,
                "duration": image.info.get("duration"),
                "colors": len(image.convert("RGB").getcolors(maxcolors=1000000) or []),
                "pixels_sha256": hashlib.sha256(image.convert("RGB").tobytes()).hexdigest()[:16],
            }
        )
    return image.size, image.info.get("loop"), entries


def draw_label(draw, xy, text, font):
    box = draw.textbbox((0, 0), text, font=font)
    w = box[2] - box[0] + 16
    h = box[3] - box[1] + 10
    x, y = xy
    draw.rounded_rectangle((x, y, x + w, y + h), radius=5, fill=INK)
    draw.text((x + 8, y + 4), text, fill=(244, 238, 227), font=font)


def render_facings(poses):
    cell_w, cell_h, floor = 360, 416, 366
    rows = [
        ("01 · idle-a", "idle-a"),
        ("02 · prep", "prep"),
        ("03 · contact", "contact"),
    ]
    sheet = Image.new("RGBA", (cell_w * 2, cell_h * len(rows)), BEIGE + (255,))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype(FONT, FONT_SIZE)
    tag_font = ImageFont.truetype(FONT, 13)
    for row, (label, name) in enumerate(rows):
        img, entry = poses[name]
        for col, mirrored in enumerate((False, True)):
            x0 = col * cell_w
            y0 = row * cell_h
            cell = Image.new("RGBA", (cell_w, cell_h), BEIGE + (255,))
            cd = ImageDraw.Draw(cell)
            cd.line((0, floor, cell_w, floor), fill=FLOOR_COLOR, width=1)
            draw_pose(cell, img, entry, cell_w // 2, floor, SCENE["camera"], mirrored=mirrored)
            draw_label(cd, (10, 10), label, font)
            side = "mirrored" if mirrored else "right-facing"
            tw = cd.textbbox((0, 0), side, font=tag_font)[2] + 14
            draw_label(cd, (cell_w - tw - 10, 12), side, tag_font)
            if name == "contact":
                cd.text((10, cell_h - 26), "single mid contact · no FX", fill=INK, font=tag_font)
            if name == "prep":
                cd.text((10, cell_h - 26), "far sleeve crosses front of robe", fill=INK, font=tag_font)
            sheet.alpha_composite(cell, (x0, y0))
    return sheet.convert("RGB")


def render_comparison(manifest, poses):
    cell_w, cell_h, floor = 360, 416, 366
    font = ImageFont.truetype(FONT, FONT_SIZE)
    small = ImageFont.truetype(FONT, 13)
    colors = {"face": (214, 48, 42), "hair": (38, 142, 68), "slipper": (44, 84, 196)}
    sheet = Image.new("RGBA", (cell_w * 3, cell_h * 2), BEIGE + (255,))
    names = ["idle-a", "prep", "contact"]
    for row, mirrored in enumerate((False, True)):
        for col, name in enumerate(names):
            img, entry = poses[name]
            cell = Image.new("RGBA", (cell_w, cell_h), BEIGE + (255,))
            cd = ImageDraw.Draw(cell)
            cd.line((0, floor, cell_w, floor), fill=FLOOR_COLOR, width=1)
            anchor_x = cell_w // 2
            draw_pose(cell, img, entry, anchor_x, floor, SCENE["camera"], mirrored=mirrored)
            scale = entry["scale"] * SCENE["camera"]
            for seg, points in entry.get("segments", {}).items():
                mapped = []
                for px, py in points:
                    dx = (img.width - 1 - px - (img.width - 1 - entry["anchor"][0])) if mirrored else (px - entry["anchor"][0])
                    mapped.append((anchor_x + dx * scale, floor + (py - entry["anchor"][1]) * scale))
                cd.line((*mapped[0], *mapped[1]), fill=colors[seg], width=2)
                for mx, my in mapped:
                    cd.ellipse((mx - 3, my - 3, mx + 3, my + 3), outline=colors[seg], width=2)
            cd.line((anchor_x - 7, floor, anchor_x + 7, floor), fill=(170, 40, 150), width=2)
            cd.line((anchor_x, floor - 7, anchor_x, floor + 7), fill=(170, 40, 150), width=2)
            side = "mirrored" if mirrored else "right-facing"
            draw_label(cd, (8, 8), name, small)
            tw = cd.textbbox((0, 0), side, font=small)[2] + 14
            draw_label(cd, (cell_w - tw - 8, 8), side, small)
            cd.text((10, cell_h - 38), f"scale {entry['scale']:.3f} · anchor {entry['anchor'][0]},{entry['anchor'][1]}", fill=INK, font=small)
            if name not in ("idle-a",):
                vals = []
                for seg, points in entry["segments"].items():
                    length = ((points[1][0] - points[0][0]) ** 2 + (points[1][1] - points[0][1]) ** 2) ** 0.5 * entry["scale"]
                    vals.append(f"{seg} {length:.1f}")
                cd.text((10, cell_h - 20), " · ".join(vals) + " world px", fill=INK, font=small)
            else:
                cd.text((10, cell_h - 20), "design master · bytes unchanged", fill=INK, font=small)
            sheet.alpha_composite(cell, (col * cell_w, row * cell_h))
    return sheet.convert("RGB")


def main():
    manifest_path = ROOT / "registration.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["moves"] = [
        ["far-backhand", "За дверь!", "idle-a", "prep", "contact", [70, 70, 70, 90], 0, "hit"]
    ]
    manifest["timelines"] = {"far-backhand": TIMELINE}
    manifest["scene"] = SCENE
    manifest["review"] = {
        "source": "source/far-backhand-sheet-v4.png",
        "model": "openai/gpt-image-1.5",
        "quality": "high",
        "reference": "poses/idle-a.png (base-v1 master, SHA-256 dbb78e822916319a14e0ba14ec393bde9686b86b979d49eec3b0aebdfdd5856e)",
        "status": "preview candidate; owner art approval and live grants pending",
        "known_differences": [
            "New drawings are generated keys, not traced pixels: face/hair hatching and robe folds differ from idle-a while the preflight face/hair/slipper sizes stay inside the base tolerances.",
            "Stance spacing is about 5% wider on the new keys than idle-a; both slippers remain on one shared ground line.",
            "The near arm hangs back at the near hip instead of being hidden behind the torso; the far sleeve still reads as the attacking arm in both facings.",
        ],
        "proposed": {
            "level": "mid",
            "contact_zone": {"left": 88, "bottom": 195, "right": 128, "top": 220},
            "clip_ms": [70, 70, 70, 90],
            "total_ms": 300,
        },
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")

    poses = load_poses(manifest)
    frames = render_scene_frames(poses, TIMELINE)
    durations = [entry["ms"] for entry in TIMELINE]
    (ROOT / "gifs").mkdir(exist_ok=True)
    (ROOT / "audit").mkdir(exist_ok=True)
    normal_path = ROOT / "gifs" / "far-backhand.gif"
    slow_path = ROOT / "gifs" / "far-backhand-slow.gif"
    write_gif(normal_path, frames, durations)
    write_gif(slow_path, frames, [ms * 4 for ms in durations])

    facings = render_facings(poses)
    facings_path = ROOT / "audit" / "far-backhand.jpg"
    facings.save(facings_path, quality=92, subsampling=0)
    comparison = render_comparison(manifest, poses)
    comparison_path = ROOT / "audit" / "comparison.jpg"
    comparison.save(comparison_path, quality=92, subsampling=0)

    size_n, loop_n, decoded_n = decoded_timeline(normal_path)
    size_s, loop_s, decoded_s = decoded_timeline(slow_path)
    verification = {
        "gifs": {
            "far-backhand.gif": {"size": size_n, "loop": loop_n, "decoded": decoded_n},
            "far-backhand-slow.gif": {"size": size_s, "loop": loop_s, "decoded": decoded_s},
        },
        "audit": {
            "far-backhand.jpg": {"size": facings.size},
            "comparison.jpg": {"size": comparison.size},
        },
        "checks": {
            "normal_total_ms": sum(e["duration"] or 0 for e in decoded_n),
            "slow_total_ms": sum(e["duration"] or 0 for e in decoded_s),
            "slow_is_4x": [e["duration"] for e in decoded_n] == [e["duration"] / 4 for e in decoded_s],
            "same_decoded_frames": [e["pixels_sha256"] for e in decoded_n] == [e["pixels_sha256"] for e in decoded_s],
            "max_colors_per_frame": max(e["colors"] for e in decoded_n + decoded_s),
            "distinct_decoded_frames": len({e["pixels_sha256"] for e in decoded_n}),
            "source_sheet_sha256": hashlib.sha256((ROOT / "source" / "far-backhand-sheet-v4.png").read_bytes()).hexdigest(),
            "idle_a_sha256": hashlib.sha256((ROOT / "poses" / "idle-a.png").read_bytes()).hexdigest(),
            "idle_a_reused_bytes": hashlib.sha256((ROOT / "poses" / "idle-a.png").read_bytes()).hexdigest()
            == "dbb78e822916319a14e0ba14ec393bde9686b86b979d49eec3b0aebdfdd5856e",
        },
    }
    (ROOT / "verification.json").write_text(json.dumps(verification, indent=2) + "\n")
    checksums = []
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file() or path.name == "SHA256SUMS" or path.name == "build_preview.log":
            continue
        rel = "./" + path.relative_to(ROOT).as_posix()
        checksums.append(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {rel}")
    (ROOT / "SHA256SUMS").write_text("\n".join(checksums) + "\n")
    print(json.dumps(verification, indent=2))


if __name__ == "__main__":
    main()
