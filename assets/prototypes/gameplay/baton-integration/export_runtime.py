"""Exports the approved Officer baton single to the runtime four-cel clip.

Source of truth: handoff/precinct-graphics/baton at revision
21e00f3f318dd5100d2625da0b64bd3e1aef1961, certified by its SHA256SUMS. The
single plays hidden-draw (120 ms), reveal (60 ms), first contact (120 ms) and
stow (120 ms) on the 692x590 canvas with the registered ground anchor
(466, 570), source facing left and the shared Officer 1.07 art scale (#654).
The four exact RGBA PNGs become lossless officer-20..23.webp; their measured
silhouette envelopes fill geometry.officerBaton and the active hit box follows
the approved first contact tip. Re-running is idempotent: every assertion must
hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/baton'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '21e00f3f318dd5100d2625da0b64bd3e1aef1961'
CANVAS = (692, 590)
ANCHOR = (466, 570)
SCALE = 1.07
BASE = 20
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
# Approved single order: far-hip draw, reveal, first high contact, stow.
KEYS = [('hidden-draw', 20), ('reveal', 21), ('first', 22), ('stow', 23)]
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the idle, walk and shot envelopes at the common 1.07 scale.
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
assert registration['facing'] == 'left' and registration['scale'] == SCALE, 'registration drifted'
assert registration['actionMs']['single'] == [
    ['hidden-draw', 120], ['reveal', 60], ['first', 120], ['stow', 120]], 'single timing drifted'
assert registration['actionDurationMs']['single'] == 420, 'single duration drifted'
assert registration['firstTip'] == [132, 121], 'first contact tip drifted'
first_forward = (ANCHOR[0] - registration['firstTip'][0]) * SCALE
first_height = (ANCHOR[1] - registration['firstTip'][1]) * SCALE

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['officer']) in (BASE, BASE + len(KEYS)), 'the officer set does not end at the down-aim or baton cels'
assert 'officerBaton' in combat['geometry'], 'the baton geometry section is missing'
assert 'baton' in combat['moves'], 'the baton move is missing'

records = []
baton_boxes = []
for name, pose in KEYS:
    relative = f'frames/{name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    assert registration['frames'][name]['sha256'] == digest, f'{name} registration hash drifted'
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both planted soles sit at the shared anchor, so the
    # drawn figure keeps its arena floor across draw, contact and stow.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert -4 <= ANCHOR[1] - lowest <= 1, f'{name} sole at {ANCHOR[1] - lowest}px from the anchor'
    # The registered contact tip of the first cel keeps opaque pixels: the pinned
    # origin names the baton tip, not empty canvas.
    if name == 'first':
        tx, ty = registration['firstTip']
        near = sum(1 for x in range(tx - 3, tx + 4) for y in range(ty - 3, ty + 4) if alpha[x, y] >= 128)
        assert near > 0, f'{name} contact tip neighborhood is empty'
    top = crown(decoded)
    baton_boxes.append([measured_box(decoded, 0, LEGS_TOP), measured_box(decoded, LEGS_TOP, TORSO_TOP), measured_box(decoded, TORSO_TOP, top)])
    records.append(dict(key='officer', index=pose, id=f'baton-{name}',
                        source=f'handoff/precinct-graphics/baton/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest))
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][pose] == FRAME, f'manifest entry {pose} drifted'

assert len(manifest['officer']) == BASE + len(KEYS)
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerBaton'] = baton_boxes

# The shipped single: the four registered drawings reference their measured
# envelopes; hidden-draw and reveal are inactive windups, first is the one
# active contact and stow is the inactive recovery.
poses = [20, 21, 22, 23]
durations = [0.12, 0.06, 0.12, 0.12]
phases = ['windup', 'windup', 'active', 'recovery']
boxes = {20: baton_boxes[0], 21: baton_boxes[1], 22: baton_boxes[2], 23: baton_boxes[3]}
active_hit = combat['moves']['baton']['cels'][2]['hit']
assert len(active_hit) == 1, 'the baton single carries exactly one contact'
assert abs(active_hit[0]['right'] - first_forward) <= 2.5, 'the active hit box must follow the approved baton tip'
assert active_hit[0]['bottom'] <= first_height <= active_hit[0]['top'], 'the active hit box must cover the contact height'
cels = []
for index in range(4):
    cels.append(dict(phase=phases[index], duration=durations[index], pose=poses[index],
                     hit=active_hit if phases[index] == 'active' else [], hurt=boxes[poses[index]]))
assert combat['moves']['baton']['cels'] == cels, 'the baton cel schedule drifted'


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file."""
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(r'^    "officerShotDown": [^\n]*,$', text, re.MULTILINE)
    assert anchor, 'the officerShotDown geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


text = combat_path.read_text()
text = splice(text, 'officerBaton', baton_boxes)
combat_path.write_text(text)


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer baton single: four sources certified, lossless WebP pixel-exact, soles registered,')
print(f'measured envelopes at scale {SCALE}; active contact follows the approved tip at {first_forward:.1f}px / {first_height:.1f}px')
