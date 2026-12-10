"""Builds the same-scale Canvas vs approved-preview comparison of Officer walk C.

The browser spec captures the arena Canvas at renderScale 1 (identity camera, so one
Canvas pixel is one arena pixel) together with a JSON sidecar of the live diagnostics.
For every capture this script crops the Officer around his registered anchor and puts
the matching approved source cel next to it at the approved 1.07 scale, mirrored when
the game mirrors it. Both panels share one ground line at the anchor row, so planted
shoe alignment and silhouettes are compared without rescaling.

Usage: python3 compare_canvas.py <capture-dir> <output.png>
"""
from pathlib import Path
from PIL import Image, ImageDraw
import json
import sys

root = Path(__file__).resolve().parent
project = root.parents[3]
sources = project / 'handoff/precinct-graphics'
PANEL = (700, 760)
GROUND = 720
ANCHOR = (350, GROUND)
SCALE = 1.07
ORDER = ['approach', 'retreat', 'reversal-idle', 'reversal-forward', 'mirror', 'hit']
TITLES = {
    'approach': 'approach: walk C 2->7 while facing the Boxer',
    'retreat': 'retreat: the same cels rewinding',
    'reversal-idle': 'reversal: stop on the idle cel',
    'reversal-forward': 'reversal: forward again after stepping back',
    'mirror': 'mirror: the Boxer dashed past, the Officer still faces him',
    'hit': 'interrupted by a landed punch',
}


def approved(capture):
    walk = capture['walkCel']
    if walk not in ('', None):
        return sources / 'walk-c' / 'frames' / f'c-{int(walk) + 1}.png', (310, 608), f'walk C cel {int(walk) + 1}'
    cel = 0 if capture['idleCel'] == '0' else 1
    return sources / 'idle-c' / 'frames' / f'c-{1 if cel == 0 else 3}.png', (226, 570), f'idle cel {cel + 1}'


def source_panel(path, anchor, mirror):
    image = Image.open(path).convert('RGBA')
    sized = image.resize((round(image.width * SCALE), round(image.height * SCALE)), Image.LANCZOS)
    if mirror:
        sized = sized.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    panel = Image.new('RGBA', PANEL, (74, 74, 78, 255))
    # The registered anchor of the cel sits on the shared panel anchor, so the two
    # panels show the same ground row and the same drawn scale.
    panel.alpha_composite(sized, (ANCHOR[0] - round(anchor[0] * SCALE), ANCHOR[1] - round(anchor[1] * SCALE)))
    return panel


def canvas_panel(canvas, worker_x):
    left = round(worker_x) - PANEL[0] // 2
    top = 820 - GROUND
    return canvas.crop((left, top, left + PANEL[0], top + PANEL[1])).convert('RGBA')


def main():
    directory, target = Path(sys.argv[1]), Path(sys.argv[2])
    rows = []
    for name in ORDER:
        sidecar = directory / f'officer-walk-{name}.json'
        canvas = directory / f'officer-walk-{name}-canvas.png'
        if not sidecar.exists() or not canvas.exists():
            continue
        capture = json.loads(sidecar.read_text())
        cel, anchor, label = approved(capture)
        shot = canvas_panel(Image.open(canvas), capture['workerX'])
        approved_panel = source_panel(cel, anchor, capture['workerFacing'] == 1)
        row = Image.new('RGBA', (PANEL[0] * 2 + 24, PANEL[1] + 34), (28, 28, 30, 255))
        draw = ImageDraw.Draw(row)
        row.alpha_composite(shot, (0, 34))
        row.alpha_composite(approved_panel, (PANEL[0] + 24, 34))
        for x in (0, PANEL[0] + 24):
            draw.line((x, GROUND + 34, x + PANEL[0], GROUND + 34), fill=(0, 255, 120, 160), width=1)
        draw.text((8, 10), f'{TITLES[name]}   |   Canvas facing {capture["workerFacing"]}', fill=(235, 235, 235, 255))
        draw.text((PANEL[0] + 32, 10), f'approved {label} at scale {SCALE}', fill=(235, 235, 235, 255))
        rows.append(row)
    if not rows:
        raise SystemExit('no captures found')
    width = rows[0].width
    height = sum(row.height for row in rows)
    out = Image.new('RGBA', (width, height), (28, 28, 30, 255))
    top = 0
    for row in rows:
        out.alpha_composite(row, (0, top))
        top += row.height
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.suffix.lower() in ('.jpg', '.jpeg'):
        out.convert('RGB').save(target, quality=90, optimize=True)
    else:
        out.convert('RGB').save(target)
    print(f'{target}: {len(rows)} captures at the same scale')


if __name__ == '__main__':
    main()
