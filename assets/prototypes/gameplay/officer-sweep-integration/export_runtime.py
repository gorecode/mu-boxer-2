"""Exports the approved Officer grounded sweep to the runtime clip (#681).

Source of truth: handoff/precinct-graphics/grounded-normals at revision
795199eb7bc21d71647e1e83cc6110f95dcfbafb, certified by its SHA256SUMS. The
sweep plays the approved prepare (110 ms), contact (100 ms) and retract
(90 ms) cels; the GIF lead-in and tail are viewing holds and are not staged.
The two exact RGBA PNGs become lossless officer-sweep-0..1.webp on the
registered 760x590 canvas at the shared Officer left-facing origin
(466, 570) and the 1.07 art scale. Both cels keep the stationary rear
support of the registered crouch, so no advance is declared.

The contact zone follows the drawn extended foot, and the per-cel hurt
envelopes are measured against the same registered anchor. The outcome
numbers copy the existing ground sweep the route shares (#681): one
contact, `low` level, the `down` knockdown. Re-running is idempotent:
every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/grounded-normals'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '795199eb7bc21d71647e1e83cc6110f95dcfbafb'
CANVAS = (760, 590)
ANCHOR_X, ANCHOR_Y = 466, 570
SCALE = 1.07
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the idle, walk, shot, baton and light envelopes at the common
# 1.07 scale; the crouched sweep art keeps no head-band pixels, so its
# envelope is the two lower bands only.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the two cels: pose index, file.
FRAMES = [
    ('sweep-prepare', 'sweep-prepare.png', 0),
    ('sweep-contact', 'sweep-contact.png', 1),
]
# The approved 110/100/90 ms art cadence of the sweep registration.
DURATIONS = [0.11, 0.10, 0.09]
# One grounded low contact: the zone follows the drawn extended foot and keeps
# the existing ground sweep's floor band (#681). The measured tip is asserted
# below; `left` starts at the shared melee body edge of the Boxer sweep.
SWEEP_HIT = dict(left=55, bottom=5, right=286.8, top=95)
# The existing ground sweep this route shares stays the tuning baseline.
SWEEP_STATS = dict(damage=18, level='low', push=65, hitstun=0.65,
                   stop=[0.055, 0.085], reaction='down', lift=0)


def measured_box(im, lo, hi):
    """Alpha extent of one vertical band as a combat-local box (forward positive, up positive)."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = []
    for y in range(height):
        h = (ANCHOR_Y - y) * SCALE
        if lo <= h < hi:
            row = [(ANCHOR_X - x) * SCALE for x in range(width) if px[x, y] >= 128]
            if row:
                xs += [min(row), max(row)]
    if not xs:
        return None
    return dict(left=round(min(xs), 1), bottom=lo, right=round(max(xs), 1), top=hi)


def envelope(im):
    boxes = [measured_box(im, 0, LEGS_TOP), measured_box(im, LEGS_TOP, TORSO_TOP),
             measured_box(im, TORSO_TOP, 900)]
    return [box for box in boxes if box is not None]


def crown(im):
    return round((ANCHOR_Y - im.getchannel('A').getbbox()[1]) * SCALE, 1)


def tip(im):
    """Forward extent and vertical span of the drawn foot at the leading edge."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = [x for x in range(width) for y in range(height) if px[x, y] >= 128]
    tip_x = min(xs)
    rows = [y for y in range(height) if any(px[x, y] >= 128 for x in range(tip_x, min(width, tip_x + 25)))]
    return ((ANCHOR_X - tip_x) * SCALE, (ANCHOR_Y - max(rows)) * SCALE, (ANCHOR_Y - min(rows)) * SCALE)


def sole_above_anchor(im):
    alpha = im.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    return ANCHOR_Y - lowest


sums = {}
for line_text in (source_dir / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, path = line_text.split()
    sums[path[2:] if path.startswith('./') else path] = digest
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS, 'registration canvas drifted'
assert tuple(registration['anchor']) == (ANCHOR_X, ANCHOR_Y), 'registration anchor drifted'
assert registration['facing'] == 'left' and registration['scale'] == SCALE, 'registration drifted'
timeline = registration['timelines']['sweep']
assert [name for name, _ in timeline] == ['crouch', 'sweep-prepare', 'sweep-contact', 'sweep-prepare', 'crouch'], \
    'the sweep preview drifted'
assert [ms for _, ms in timeline[1:4]] == [110, 100, 90], 'the approved sweep cadence drifted'
# The sweep keeps the crouch's own stationary rear support; the registration
# records it for both cels and the contact's box reaches the drawn foot.
assert registration['measurements']['sweep-prepare']['support'] == {'rear': [574, 564]}, 'prepare support drifted'
assert registration['measurements']['sweep-contact']['support'] == {'rear': [573, 564]}, 'contact support drifted'
contact_bbox = registration['measurements']['sweep-contact']['bbox']
assert abs(ANCHOR_X - contact_bbox[0] - SWEEP_HIT['right'] / SCALE) <= 0.2, 'the contact bbox lost its forward foot'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert 'officerSweep' in combat['moves'], 'the sweep move is missing from the catalog'

records = []
envelopes = []
for name, filename, pose in FRAMES:
    relative = f'frames/{filename}'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-sweep-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both cels sit on the registered crouch rear support
    # a few source pixels above the shared floor anchor.
    sole = sole_above_anchor(decoded)
    assert 3 <= sole <= 8, f'{name} sole at {sole}px from the anchor'
    envelopes.append(envelope(decoded))
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR_X, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerSweep', index=pose, id=f'officer-sweep-{name}',
                        source=f'handoff/precinct-graphics/grounded-normals/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-sweep-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, rgba_matches_source=True, sole_above_anchor=sole))

# The contact foot keeps opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers its height.
forward, bottom, top = tip(Image.open(source_dir / 'frames' / 'sweep-contact.png').convert('RGBA'))
assert abs(forward - SWEEP_HIT['right']) <= 0.1, f'the contact tip drifted to {forward:.1f}'
assert SWEEP_HIT['bottom'] <= bottom and SWEEP_HIT['top'] >= top, 'the zone must cover the contact height'

manifest['officerSweep'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerSweep'] = envelopes


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value, after):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file.

    The geometry value is a one-line array, so the patterns anchor on the bracket
    to stay unambiguous against the same-named `moves` entry.
    """
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": \[[^\n]*\],$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(rf'^    "{after}": \[[^\n]*\],$', text, re.MULTILINE)
    assert anchor, f'the {after} geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


def cels(envelopes):
    prepare, contact = envelopes
    return [
        dict(phase='windup', duration=DURATIONS[0], pose=0, hit=[], hurt=prepare),
        dict(phase='active', duration=DURATIONS[1], pose=1, hit=[SWEEP_HIT], hurt=contact),
        dict(phase='recovery', duration=DURATIONS[2], pose=0, hit=[], hurt=prepare),
    ]


text = combat_path.read_text()
text = splice(text, 'officerSweep', envelopes, 'officerLight')
pattern = re.compile(r'^    "officerSweep": \{.*?\n    \}\n', re.MULTILINE | re.DOTALL)
move = dict(SWEEP_STATS, cels=cels(envelopes))


def compact(value):
    """The catalog's compact cel style: one line per box and per phase array."""
    if isinstance(value, dict):
        return '{' + ','.join(f'{json.dumps(k)}:{compact(v)}' for k, v in value.items()) + '}'
    if isinstance(value, list):
        return '[' + ','.join(compact(entry) for entry in value) + ']'
    return json.dumps(value)


body = '    "officerSweep": {\n'
body += ''.join(f'      "{key}": {compact(move[key])},\n' for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
body += '    }\n'
assert pattern.search(text), 'the sweep move entry is missing'
text = pattern.sub(lambda _: body, text, count=1)
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped sweep: the crouched prepare, one grounded contact and the same
# prepare as the retract, then the state crouch returns through the stance.
assert combat['moves']['officerSweep']['cels'] == cels(envelopes), 'the sweep cel schedule drifted'
assert combat['moves']['officerSweep']['level'] == 'low' and combat['moves']['officerSweep']['reaction'] == 'down', \
    'the sweep keeps the existing ground sweep outcome'
assert combat['geometry']['officerSweep'] == envelopes

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer sweep: two sources certified, lossless WebP pixel-exact, shared registered origin,')
print(f'contact tip {forward:.1f}px forward over {bottom:.1f}..{top:.1f}px height; envelopes '
      f'{[len(box) for box in envelopes]} boxes.')
