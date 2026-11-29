#!/usr/bin/env python3
"""Assemble the lighting-lab research artifacts from capture.mjs frames (Python 3 + Pillow, ffmpeg).

Usage from scene-lab:
  node scripts/lighting-lab/capture.mjs --out .lighting/frames
  python3 ../scripts/lighting-lab/assemble.py --frames .lighting/frames --out ../docs/research/lighting-lab \
      --gif jabs,worker,switch --sheet jabs,jabs,jabs,launch,launch,slide,worker,worker,spin,switch,ko,ko

Writes stacked A/B recordings per listed scenario (baseline / moderate / strong at the captured frame rate,
normal speed) as a small inline GIF and quality MP4s, plus one contact sheet of key poses
(rows: baseline, moderate, strong, light field, normals).
"""
import argparse
import json
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROWS = [("off", "BASELINE · Canvas 2D"), ("moderate", "УМЕРЕННЫЙ СВЕТ"), ("strong", "УСИЛЕННЫЙ КАНДИДАТ")]
SHEET_ROWS = ROWS + [("light", "ТОЛЬКО СВЕТ · фактор"), ("normal", "НОРМАЛИ · мир")]
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BACKGROUND = (20, 17, 21)
TEXT = (231, 214, 201)
ACCENT = (238, 149, 118)


def run(command: list[str]):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit(f"{command[0]} failed ({result.returncode}): {result.stderr.strip()[-400:]}")


def font(size: int, bold: bool = True):
    try:
        return ImageFont.truetype(FONT if bold else FONT_REG, size)
    except OSError:
        return ImageFont.load_default()


def label(draw: ImageDraw.ImageDraw, xy, text: str, size: int, fill=TEXT, bold=True):
    draw.text(xy, text, font=font(size, bold), fill=fill)


def stacked(frames: Path, scenario: dict, target: Path, width: int):
    """Stacked PNG frames at the given width: three rows with a caption strip each."""
    target.mkdir(parents=True, exist_ok=True)
    height = round(width * 900 / 1600)
    strip = 26 if width >= 480 else 16
    size = 15 if width >= 480 else 10
    for frame in scenario["frames"]:
        canvas = Image.new("RGB", (width, (height + strip) * len(ROWS)), BACKGROUND)
        for row, (preset, title) in enumerate(ROWS):
            image = Image.open(frames / f"f{frame['index']:04d}-{preset}.png").convert("RGB").resize((width, height), Image.LANCZOS)
            y = row * (height + strip)
            canvas.paste(image, (0, y + strip))
            draw = ImageDraw.Draw(canvas)
            label(draw, (8, y + 2), title, size, ACCENT if preset != "off" else TEXT)
            label(draw, (width - 118, y + 2), f"t = {frame['time']:.2f} с", size - 1, (154, 133, 128), False)
        canvas.save(target / f"f{frame['index']:04d}.png")


def encode(frames: Path, target: Path, fps: int):
    """ffmpeg encodes the stacked frames: a GIF with frame differencing for inline preview, or an MP4 for quality."""
    command = ["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(fps), "-i", str(frames / "f%04d.png")]
    if target.suffix == ".gif":
        command += ["-vf", "split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle"]
    else:
        command += ["-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "22", "-movflags", "+faststart"]
    run(command + [str(target)])
    shutil.rmtree(frames)


def crop(image: Image.Image, position: dict, size=(900, 620)) -> Image.Image:
    middle = (position["player"] + position["worker"]) / 2
    left = max(0, min(1600 - size[0], round(middle - size[0] / 2)))
    top = 900 - size[1] - 6
    return image.crop((left, top, left + size[0], top + size[1]))


def sheet(frames: Path, manifest: dict, picks: list[tuple[str, int]], out: Path, cell=(300, 237)):
    columns = []
    for scenario_id, key in picks:
        entry = manifest["scenarios"][scenario_id]["keys"][str(key)]
        columns.append((scenario_id, key, entry))
    head, strip = 54, 22
    canvas = Image.new("RGB", (cell[0] * len(columns), head + (cell[1] + strip) * len(SHEET_ROWS)), BACKGROUND)
    draw = ImageDraw.Draw(canvas)
    label(draw, (12, 10), "Месть Боксёра 2 · лаборатория света · контакт-лист ключевых поз (одна модель, один ввод, одно время)", 17)
    label(draw, (12, 32), f"GPU: {manifest['renderer']}. Software WebGL — проверка реализации, не скорость на физическом GPU.", 12, (154, 133, 128), False)
    for column, (scenario_id, key, entry) in enumerate(columns):
        title = f"{manifest['scenarios'][scenario_id]['label']} · {key / 120:.2f} с"
        for row, (preset, name) in enumerate(SHEET_ROWS):
            image = Image.open(frames / scenario_id / entry[preset]).convert("RGB")
            tile = crop(image, entry["position"]).resize(cell, Image.LANCZOS)
            x, y = column * cell[0], head + row * (cell[1] + strip)
            canvas.paste(tile, (x, y + strip))
            if column == 0:
                label(draw, (x + 6, y + 3), name, 13, ACCENT if preset not in ("off", "normal") else TEXT)
            if row == 0:
                label(draw, (x + 6, y + strip + 4), title, 13, (255, 224, 194))
            draw.rectangle([x, y + strip, x + cell[0] - 1, y + strip + cell[1] - 1], outline=(70, 48, 55))
    canvas.save(out, quality=84, optimize=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--gif", default="jabs", help="scenarios rendered as stacked A/B GIF previews (small, inline)")
    parser.add_argument("--mp4", default="jabs,worker,switch", help="scenarios rendered as stacked A/B MP4 (quality)")
    parser.add_argument("--sheet", default="jabs:54,jabs:132,jabs:240,launch:78,launch:150,slide:96,worker:60,worker:306,spin:120,switch:110,ko:90,ko:180",
                        help="key poses as scenario:tick")
    parser.add_argument("--gif-width", type=int, default=320)
    parser.add_argument("--mp4-width", type=int, default=560)
    args = parser.parse_args()
    manifest = json.loads((args.frames / "manifest.json").read_text())
    args.out.mkdir(parents=True, exist_ok=True)
    for scenario_id in filter(None, args.mp4.split(",")):
        stacked(args.frames / scenario_id, manifest["scenarios"][scenario_id], args.out.parent / "stacked" / f"ab-{scenario_id}", args.mp4_width)
        encode(args.out.parent / "stacked" / f"ab-{scenario_id}", args.out / f"ab-{scenario_id}.mp4", manifest["fps"])
    for scenario_id in filter(None, args.gif.split(",")):
        stacked(args.frames / scenario_id, manifest["scenarios"][scenario_id], args.out.parent / "stacked" / f"ab-{scenario_id}", args.gif_width)
        encode(args.out.parent / "stacked" / f"ab-{scenario_id}", args.out / f"ab-{scenario_id}.gif", manifest["fps"])
    picks = [(entry.split(":")[0], int(entry.split(":")[1])) for entry in args.sheet.split(",")]
    sheet(args.frames, manifest, picks, args.out / "contact-sheet.jpg")
    if (args.out.parent / "stacked").exists():
        (args.out.parent / "stacked").rmdir()
    print(args.out / "contact-sheet.jpg", (args.out / "contact-sheet.jpg").stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
