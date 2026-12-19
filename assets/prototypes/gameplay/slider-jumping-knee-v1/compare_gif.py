"""Compose the pinned handoff GIF against the captured runtime sequence (#982).

The airborne knee comparison: the approved airborne.gif frames and the DEV
fight stand's same-camera screenshots line up on one canvas, so the arc, the
airborne contact and the landing can be reviewed at a glance.
"""
from pathlib import Path
from PIL import Image, ImageDraw

project = Path(__file__).resolve().parents[4]
gif_path = project / 'handoff/fighters/slider/knee-normals-v1/airborne.gif'
shots = project / 'docs/design/issue-982'

# Pinned GIF frames: 0 idle, 1 dip, 2 lift, 3 contact, 4 recoil, 5 descent, 6 land.
gif = Image.open(gif_path)
frames = []
try:
    while True:
        frames.append(gif.convert('RGB').copy())
        gif.seek(gif.tell() + 1)
except EOFError:
    pass
assert len(frames) >= 8, f'the pinned GIF carries 8 frames, got {len(frames)}'

# The DEV screenshots draw the arena canvas at a stable region of the page.
CANVAS = (250, 93, 1030, 533)


def runtime(name: str) -> Image.Image:
    page = Image.open(shots / name).convert('RGB')
    return page.crop(CANVAS)


pairs = [
    ('dip', frames[1], runtime('fight-jumping-knee-dip.png')),
    ('lift', frames[2], runtime('fight-jumping-knee-takeoff.png')),
    ('contact', frames[3], runtime('fight-jumping-knee-contact.png')),
    ('land', frames[6], runtime('fight-jumping-knee-land.png')),
]

cell_w, cell_h = 390, 220
margin, label_h = 12, 26
width = margin + (cell_w + margin) * 2
height = margin + (label_h + cell_h + margin) * 4
canvas = Image.new('RGB', (width, height), (24, 18, 16))
draw = ImageDraw.Draw(canvas)

row = 0
for label, gif_frame, runtime_frame in pairs:
    for column, (tag, image) in enumerate((('handoff GIF', gif_frame), ('runtime DEV', runtime_frame))):
        x = margin + column * (cell_w + margin)
        y = margin + row * (label_h + cell_h + margin)
        draw.text((x + 2, y + 4), f'{label} — {tag}', fill=(232, 210, 190))
        fitted = image.resize((cell_w, cell_h))
        canvas.paste(fitted, (x, y + label_h))
    row += 1

target = shots / 'gif-vs-runtime-contact.png'
canvas.save(target)
print(f'{target} ({canvas.size[0]}x{canvas.size[1]}) from the pinned airborne.gif and four DEV screenshots')
