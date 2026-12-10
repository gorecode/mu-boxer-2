"""Exports the approved campaign Officer walk C to the runtime six-cel strip.

Source of truth: handoff/precinct-graphics/walk-c at revision
974172cd3dff66ab3fe3641b53ff11aa542e711a, certified by its SHA256SUMS. The six
exact RGBA PNGs (620x648, shared anchor (310, 608), source faces left) become
lossless officer-2..7.webp. The owner approved the preview scale 1.07 for both
the walk and the idle art, so the two idle entries (officer-0/1) move to 1.07 as
well and the idle hurt envelope is rescaled by the same factor; the transitions
keep the drawn size. The walk hurt boxes are measured per cel from the alpha
silhouette at the registered anchor and scale into combat-data.json. Re-running
is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/walk-c'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '974172cd3dff66ab3fe3641b53ff11aa542e711a'
CANVAS = (620, 648)
ANCHOR = (310, 608)
SCALE = 1.07
BASE = 2
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
# Approved registration table: the directed ground distance each cel starts at.
PHASES = [(0, 60.5), (60.5, 134), (134, 186), (186, 253.5), (253.5, 335.5), (335.5, 389)]
# The idle art is registered at the same approved scale, so one transition never jumps size.
IDLE_FRAME = dict(width=452, height=590, anchorX=226, anchorY=570, scale=SCALE)
IDLE_HURT = [
    dict(left=-173.3, bottom=0, right=166.9, top=192.6),
    dict(left=-143.4, bottom=192.6, right=159.4, top=481.5),
    dict(left=-78.1, bottom=481.5, right=62.1, top=558.5),
]
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the idle envelope at the common 1.07 scale.
LEGS_TOP, TORSO_TOP = 192.6, 481.5


def measured_box(im, lo, hi):
    """Alpha extent of one vertical band as a combat-local box (forward positive, up positive)."""
    width, height = im.size
    ax, ay = ANCHOR
    px = im.getchannel('A').load()
    xs = []
    for y in range(height):
        h = (ay - y) * SCALE
        if lo <= h < hi:
            row = [(ax - x) * SCALE for x in range(width) if px[x, y] >= 128]
            if row:
                xs += [min(row), max(row)]
    return dict(left=round(min(xs), 1), bottom=lo, right=round(max(xs), 1), top=round(hi, 1))


def crown(im):
    return round((ANCHOR[1] - im.getchannel('A').getbbox()[1]) * SCALE, 1)


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS and tuple(registration['anchor']) == ANCHOR, 'registration drifted'
assert registration['scale'] == SCALE and registration['facing'] == 'left', 'registration drifted'
assert [round(x, 1) for x in registration['spriteStartDistanceWorldPx']] == [0, 60.5, 134, 186, 253.5, 335.5, 389], 'phase table drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
LEGACY_IDLE_HURT = [dict(left=-162, bottom=0, right=156, top=180),
                    dict(left=-134, bottom=180, right=149, top=450),
                    dict(left=-73, bottom=450, right=58, top=522)]
assert combat['geometry']['officer'] in (LEGACY_IDLE_HURT, IDLE_HURT), 'the measured idle envelope drifted'

records = []
walk_boxes = []
for index in range(6):
    pose = BASE + index
    relative = f'frames/c-{index + 1}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: every sole sits within 7 px of the shared anchor, so the
    # walked figure keeps its arena floor across the six drawings.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert -7 <= ANCHOR[1] - lowest <= 1, f'cel {index + 1} sole at {ANCHOR[1] - lowest}px above the anchor'
    # The approved holster is part of the cel: the registered patch keeps opaque pixels.
    hx, hy = registration['frames'][index]['holsterTopLeft']
    assert sum(1 for x in range(hx, hx + 40) for y in range(hy, hy + 60) if alpha[x, y] >= 128) > 1000, f'cel {index + 1} holster missing'
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][pose] == FRAME, f'manifest entry {pose} drifted'
    top = crown(decoded)
    walk_boxes.append([measured_box(decoded, 0, LEGS_TOP), measured_box(decoded, LEGS_TOP, TORSO_TOP), measured_box(decoded, TORSO_TOP, top)])
    records.append(dict(key='officer', index=pose, id=f'officer-walk-c-cel-{index + 1}',
                        source=f'handoff/precinct-graphics/walk-c/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest,
                        phase=PHASES[index]))

assert len(manifest['officer']) == BASE + 6
# The idle art keeps its two cels at the shared approved scale.
for index in range(BASE):
    previous = manifest['officer'][index]
    assert (previous['width'], previous['height'], previous['anchorX'], previous['anchorY']) == (452, 590, 226, 570), 'idle registration drifted'
    manifest['officer'][index] = IDLE_FRAME
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officer'] = IDLE_HURT
combat['geometry']['officerWalk'] = walk_boxes


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file."""
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(r'^    "officer": [^\n]*,$', text, re.MULTILINE)
    assert anchor, 'the officer geometry line is missing'
    return text[:anchor.start()] + anchor.group(0) + '\n' + body + text[anchor.end():]


text = combat_path.read_text()
text = splice(text, 'officer', IDLE_HURT)
text = splice(text, 'officerWalk', walk_boxes)
combat_path.write_text(text)


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer walk C: six sources certified, lossless WebP pixel-exact, soles registered,')
print(f'idle and walk registered together at scale {SCALE}, hurt boxes measured, manifest and runtime-assets.json updated')
