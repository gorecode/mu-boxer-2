#!/usr/bin/env python3
"""Assemble the getup-lab research artifacts from capture.mjs frames (Python 3 + Pillow, ffmpeg).

Usage from scene-lab:
  node scripts/getup-lab/capture.mjs --out .getup/frames
  python3 scripts/getup-lab/assemble.py --frames .getup/frames --out ../docs/research/getup-lab \
      --gif wake,ai --mp4 wake,meaty,ai --sheet wake:96,wake:210,wake:262,wake:372,meaty:246,ai:300,ai:280,wall:400

Writes stacked A/B recordings per listed scenario (normal getup above, delayed getup below, captured frame rate,
normal speed) as an inline GIF and/or quality MP4, plus one contact sheet of the picked scenario:tick moments.
"""
import argparse
import json
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROWS = [("baseline", "BASELINE · обычный подъём"), ("experiment", "ЗАДЕРЖКА · удержание ↓")]
RECORDING_ROWS = [("baseline", "BASELINE"), ("experiment", "ЗАДЕРЖКА")]
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BACKGROUND = (20, 17, 21)
TEXT = (231, 214, 201)
ACCENT = (238, 149, 118)
DIM = (154, 133, 128)
CROP = (900, 600)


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


def crop(image: Image.Image, frame: dict, size=CROP) -> Image.Image:
    """The arena around the pair: the same world window for both panes so the bodies can be compared directly."""
    middle = (frame["playerX"] + frame["workerX"]) / 2
    left = max(0, min(1600 - size[0], round(middle - size[0] / 2)))
    top = 900 - size[1] - 30
    return image.crop((left, top, left + size[0], top + size[1]))


def stacked(frames: Path, scenario: dict, target: Path, width: int, size=CROP):
    """Stacked PNG frames at the given width: two rows with a caption strip each."""
    target.mkdir(parents=True, exist_ok=True)
    height = round(width * size[1] / size[0])
    strip = 30 if width >= 480 else 20
    font_size = 15 if width >= 480 else 10
    for frame in scenario["frames"]:
        canvas = Image.new("RGB", (width, (height + strip) * len(ROWS)), BACKGROUND)
        for row, (pane, title) in enumerate(RECORDING_ROWS):
            image = Image.open(frames / f"f{frame['index']:04d}-{pane}.png").convert("RGB")
            tile = crop(image, frame[pane], size).resize((width, height), Image.LANCZOS)
            y = row * (height + strip)
            canvas.paste(tile, (0, y + strip))
            draw = ImageDraw.Draw(canvas)
            badge = frame[pane]["badge"].replace(" · удержание запомнено", " · запомнено")
            label(draw, (8, y + 4), f"{title} · {badge[:38 if width >= 480 else 27]}", font_size, ACCENT if pane == "experiment" else TEXT)
            label(draw, (width - 96, y + 5), f"t = {frame['time']:.2f} с", font_size - 2, DIM, False)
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


def sheet(frames: Path, manifest: dict, picks: list[tuple[str, int]], out: Path, cell=(340, 227)):
    """Contact sheet: one column per picked moment, normal getup above the delayed getup."""
    columns = []
    for scenario_id, tick in picks:
        entry = min(manifest["scenarios"][scenario_id]["frames"], key=lambda f: abs(f["tick"] - tick))
        columns.append((scenario_id, entry))
    head, strip = 58, 24
    canvas = Image.new("RGB", (cell[0] * len(columns), head + (cell[1] + strip) * len(ROWS)), BACKGROUND)
    draw = ImageDraw.Draw(canvas)
    label(draw, (12, 10), "Месть Боксёра 2 · момент подъёма · контакт-лист (одна модель, один разгон, шаг 1/120 с)", 17)
    label(draw, (12, 34), "Сверху обычный подъём, снизу удержание ↓. Кадры сняты по тикам, не по реальному времени.", 12, DIM, False)
    for column, (scenario_id, frame) in enumerate(columns):
        title = f"{manifest['scenarios'][scenario_id]['label']} · {frame['time']:.2f} с"
        for row, (pane, name) in enumerate(ROWS):
            image = Image.open(frames / scenario_id / f"f{frame['index']:04d}-{pane}.png").convert("RGB")
            tile = crop(image, frame[pane]).resize(cell, Image.LANCZOS)
            x, y = column * cell[0], head + row * (cell[1] + strip)
            canvas.paste(tile, (x, y + strip))
            label(draw, (x + 6, y + 3), frame[pane]["badge"].replace(" · удержание запомнено", "").replace("оглушение ", "оглуш. ")[:40], 12, ACCENT if pane == "experiment" else TEXT)
            if row == 0:
                label(draw, (x + 6, y + strip + 4), title, 13, (255, 224, 194))
            summary = frame[pane]["summary"].replace("после нокдауна: ", "").replace("попадания", "поп.").replace("блоки", "бл.").replace("промахи Рабочего", "пром.").replace("ответ", "отв.")
            label(draw, (x + 6, y + strip + cell[1] - 20), summary, 11, (255, 230, 200), False)
            draw.rectangle([x, y + strip, x + cell[0] - 1, y + strip + cell[1] - 1], outline=(70, 48, 55))
    canvas.save(out, quality=84, optimize=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--gif", default="wake", help="scenarios rendered as stacked A/B GIF previews (small, inline)")
    parser.add_argument("--mp4", default="wake,meaty,ai", help="scenarios rendered as stacked A/B MP4 (quality)")
    parser.add_argument("--sheet", default="wake:96,wake:210,wake:262,wake:372,meaty:246,ai:300,ai:282,wall:400",
                        help="key moments as scenario:tick")
    parser.add_argument("--gif-width", type=int, default=360)
    parser.add_argument("--mp4-width", type=int, default=640)
    args = parser.parse_args()
    manifest = json.loads((args.frames / "manifest.json").read_text())
    args.out.mkdir(parents=True, exist_ok=True)
    for scenario_id in filter(None, args.mp4.split(",")):
        stacked(args.frames / scenario_id, manifest["scenarios"][scenario_id], args.out.parent / "stacked" / f"ab-{scenario_id}", args.mp4_width)
        encode(args.out.parent / "stacked" / f"ab-{scenario_id}", args.out / f"ab-{scenario_id}.mp4", manifest["fps"])
    for scenario_id in filter(None, args.gif.split(",")):
        stacked(args.frames / scenario_id, manifest["scenarios"][scenario_id], args.out.parent / "stacked" / f"ab-{scenario_id}", args.gif_width, (760, 560))
        encode(args.out.parent / "stacked" / f"ab-{scenario_id}", args.out / f"ab-{scenario_id}.gif", manifest["fps"])
    if args.sheet:
        picks = [(entry.split(":")[0], int(entry.split(":")[1])) for entry in args.sheet.split(",")]
        sheet(args.frames, manifest, picks, args.out / "contact-sheet.jpg")
        print(args.out / "contact-sheet.jpg", (args.out / "contact-sheet.jpg").stat().st_size // 1024, "KB")
    if (args.out.parent / "stacked").exists():
        shutil.rmtree(args.out.parent / "stacked")


if __name__ == "__main__":
    main()
