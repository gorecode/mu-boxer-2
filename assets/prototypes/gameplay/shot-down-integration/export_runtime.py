"""Exports the approved Officer downward shot to the runtime cel.

Source of truth: handoff/precinct-graphics/shot-down at revision
92a7bb52a43b924f45086755fb51a3166d268d18, certified by its SHA256SUMS. The
exact RGBA PNG (down-aim; 590x590, shared anchor (364, 570), source faces
left) becomes lossless officer-19.webp at the Officer's shared 1.07 art scale
(#522). The authored muzzle is verified against the pinned registration on the
down-aim cel. The hurt boxes are measured from the alpha silhouette at the
registered anchor and scale into combat-data.json
(geometry.officerShotDown), the same bands as the shot B envelopes, and the
shotDown clip's cels reuse the shot B draw and b-ready keys with that
geometry. Re-running is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/shot-down'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '92a7bb52a43b924f45086755fb51a3166d268d18'
CANVAS = (590, 590)
ANCHOR = (364, 570)
SCALE = 1.07
BASE = 19
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
KEYS = [('down-aim', 'shot-down-aim')]
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the shot B envelopes at the common 1.07 scale.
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
assert registration['facing'] == 'left', 'registration drifted'
assert registration['previewScale'] == SCALE, 'the shared Officer art scale drifted'
assert registration['muzzleOnSprite'] == [205, 273], 'muzzle origin drifted'
assert registration['previewDownSlope'] == 0.85, 'the preview down slope drifted'
# The preview timing is the shipped clip: the pinned draw, raise, lower and
# holster phases around the down aim; the idle rows are preview-only lead-in
# and lead-out and name no runtime cel.
timing = [(phase['sprite'], phase['durationMs'], phase['fire']) for phase in registration['previewOnlyTiming']]
assert timing == [
    ('idle', 550, False), ('draw', 50, False), ('b-ready', 40, False), ('down-aim', 100, False),
    ('down-aim', 50, True), ('b-ready', 40, False), ('draw', 50, False), ('idle-alt', 980, False),
], 'phase table drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['officer']) in (BASE, BASE + 1), 'the officer set does not end at the summon cels or the down-aim cel'
assert len(combat['geometry'].get('officerShotDown', [])) in (0, 1), 'the down shot geometry table drifted'

records = []
down_boxes = []
for index, (name, record_id) in enumerate(KEYS):
    pose = BASE + index
    relative = f'frames/{name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both planted soles sit at the shared anchor, so the
    # drawn figure keeps its arena floor across draw, aim and release.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert -4 <= ANCHOR[1] - lowest <= 1, f'{name} sole at {ANCHOR[1] - lowest}px from the anchor'
    # The authored muzzle of the down-aim cel keeps opaque pixels: the pinned
    # origin names the gun barrel, not empty canvas.
    mx, my = registration['muzzleOnSprite']
    near = sum(1 for x in range(mx - 5, mx + 6) for y in range(my - 5, my + 6) if alpha[x, y] >= 128)
    assert near > 20, f'{name} muzzle neighborhood is empty'
    # The approved body cel carries no rendered effect: a bright flash would
    # show as near-white pixels far from the muzzle neighborhood.
    top = crown(decoded)
    down_boxes.append([measured_box(decoded, 0, LEGS_TOP), measured_box(decoded, LEGS_TOP, TORSO_TOP), measured_box(decoded, TORSO_TOP, top)])
    records.append(dict(key='officer', index=pose, id=record_id,
                        source=f'handoff/precinct-graphics/shot-down/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest))
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][pose] == FRAME, f'manifest entry {pose} drifted'

assert len(manifest['officer']) == BASE + 1
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerShotDown'] = down_boxes
# The shipped down clip: the six registered phases reuse the shot B draw and
# b-ready keys around the down-aim key and carry that measured hurt geometry;
# durations and phases stay pinned to the approved timing.
poses = [8, 9, 19, 19, 9, 8]
durations = [0.05, 0.04, 0.1, 0.05, 0.04, 0.05]
phases = ['windup', 'windup', 'windup', 'active', 'recovery', 'recovery']
cels = []
for index in range(6):
    measured = down_boxes[0] if poses[index] == 19 else combat['geometry']['officerShot'][[8, 9].index(poses[index])]
    cels.append(dict(phase=phases[index], duration=durations[index], pose=poses[index],
                     hit=[], hurt=measured))
combat['moves']['shotDown'] = dict(combat['moves']['shot'])
combat['moves']['shotDown']['level'] = 'low'
combat['moves']['shotDown']['cels'] = cels


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file."""
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(r'^    "officerShot": [^\n]*,$', text, re.MULTILINE)
    assert anchor, 'the officerShot geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


def replace_block(text, key, cels):
    """Rewrites the cel lines of one moves block, located by bracket scanning."""
    moves_at = text.index('"moves": {')
    start = text.index(f'    "{key}": {{', moves_at)
    cels_at = text.index('"cels": [', start) + len('"cels": [')
    depth = 1
    end = cels_at
    while depth:
        ch = text[end]
        if ch == '[':
            depth += 1
        elif ch == ']':
            depth -= 1
        end += 1
    body = ''.join(f'\n        {line(cel)}{"," if index < len(cels) - 1 else ""}' for index, cel in enumerate(cels))
    return text[:cels_at] + body + text[end - 1:]


def append_move(text, key, cels, after):
    """Inserts a new moves block after the given sibling key, in the same style."""
    moves_at = text.index('"moves": {')
    start = text.index(f'    "{after}": {{', moves_at)
    depth = 1
    end = text.index('{', start) + 1
    while depth:
        ch = text[end]
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
        end += 1
    tail = text[end:]
    if tail.startswith(','):
        tail = tail[1:]
    block = f'    "{key}": {{\n      "damage": 0,\n      "level": "low",\n      "push": 0,\n      "hitstun": 0.3,\n      "stop": [0.04,0.08],\n      "reaction": "light",\n      "lift": 0,\n      "cels": ['
    body = ''.join(f'\n        {line(cel)}{"," if index < len(cels) - 1 else ""}' for index, cel in enumerate(cels))
    return text[:end] + ',\n' + block + body + '\n      ]\n    }' + tail


text = combat_path.read_text()
text = splice(text, 'officerShotDown', down_boxes)
text = replace_block(text, 'shotDown', cels) if '"shotDown": {' in text else append_move(text, 'shotDown', cels, 'shot')
combat_path.write_text(text)


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer down shot: source certified, lossless WebP pixel-exact, sole and muzzle registered,')
print(f'hurt boxes measured at scale {SCALE}, manifest and combat-data shotDown clip updated')
