"""Exports the approved Officer crouching low light punch to the runtime clip (#677).

Source of truth: handoff/precinct-graphics/grounded-normals at revision
795199eb7bc21d71647e1e83cc6110f95dcfbafb, certified by its SHA256SUMS. The
punch plays the approved prepare (60 ms), contact (70 ms) and retract (50 ms)
cels; the GIF lead-in and tail are viewing holds and are not staged. The two
exact RGBA PNGs become lossless officer-crouch-punch-0..1.webp on the
registered 760x590 canvas at the shared Officer left-facing origin
(466, 570) and the 1.07 art scale. Both cels keep the registered crouch
footholds — the front sole and the rear support — so no advance is declared.

The contact zone follows the drawn fist, and the per-cel hurt envelopes are
measured against the same registered anchor. The outcome numbers copy the
existing ground crouch punch the route shares (#680's sibling): one contact,
`low` level and the ordinary light reaction, so a clean hit never knocks down.
Re-running is idempotent: every assertion must hold again.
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
# same split as the idle, walk, shot, baton, light and crouch-kick envelopes at
# the common 1.07 scale; the crouched punch art keeps no head-band pixels, so
# its envelope is the two lower bands only.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the two cels: pose index, file.
FRAMES = [
    ('crouch-punch-prepare', 'crouch-punch-prepare.png', 0),
    ('crouch-punch-contact', 'crouch-punch-contact.png', 1),
]
# The approved 60/70/50 ms art cadence of the crouch-punch registration.
DURATIONS = [0.06, 0.07, 0.05]
# One grounded low contact fitted to the drawn fist: `bottom` and `top` sit just
# outside the measured 216.1..260.0 fist band, `right` is the measured leading
# edge and `left` starts at the shared melee body edge. The tip is asserted
# below.
PUNCH_HIT = dict(left=55, bottom=200, right=231.1, top=275)
# The existing ground crouch punch this route shares stays the tuning baseline:
# the ordinary light reaction keeps a clean hit from knocking down.
PUNCH_STATS = dict(damage=11, level='low', push=25, hitstun=0.38,
                   stop=[0.04, 0.065], reaction='light', lift=0)
# Forward columns beyond the torso, so the fist band is read from the extended
# arm alone instead of the shoulders, hair or belt.
FIST_FORWARD = 175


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


def tip(im):
    """Forward extent and vertical span of the drawn fist at the leading edge."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = [x for x in range(width) for y in range(height) if px[x, y] >= 128]
    tip_x = min(xs)
    rows = [y for y in range(height) if any(px[x, y] >= 128 for x in range(tip_x, min(width, tip_x + 25)))]
    return ((ANCHOR_X - tip_x) * SCALE, (ANCHOR_Y - max(rows)) * SCALE, (ANCHOR_Y - min(rows)) * SCALE)


def fist_extent(im):
    """Lowest and highest drawn pixel of the extended fist beyond the torso."""
    width, height = im.size
    px = im.getchannel('A').load()
    bottoms, tops = [], []
    for x in range(width):
        if (ANCHOR_X - x) * SCALE < FIST_FORWARD:
            continue
        ys = [y for y in range(height) if px[x, y] >= 128]
        if ys:
            bottoms.append((ANCHOR_Y - max(ys)) * SCALE)
            tops.append((ANCHOR_Y - min(ys)) * SCALE)
    return min(bottoms), max(tops)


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
timeline = registration['timelines']['crouch-punch']
assert [name for name, _ in timeline] == ['crouch', 'crouch-punch-prepare', 'crouch-punch-contact', 'crouch-punch-prepare', 'crouch'], \
    'the crouch-punch preview drifted'
assert [ms for _, ms in timeline[1:4]] == [60, 70, 50], 'the approved crouch-punch cadence drifted'
# The punch keeps the crouch's own footholds: both cels record the same planted
# front sole and rear support, and the contact's box reaches the drawn fist.
footholds = {'front': [346, 570], 'rear': [574, 564]}
assert registration['measurements']['crouch-punch-prepare']['support'] == footholds, 'prepare support drifted'
assert registration['measurements']['crouch-punch-contact']['support'] == footholds, 'contact support drifted'
contact_bbox = registration['measurements']['crouch-punch-contact']['bbox']
assert abs(ANCHOR_X - contact_bbox[0] - PUNCH_HIT['right'] / SCALE) <= 0.2, 'the contact bbox lost its extended fist'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())

records = []
envelopes = []
for name, filename, pose in FRAMES:
    relative = f'frames/{filename}'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-crouch-punch-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both cels sit on the registered crouch front sole a
    # source pixel above the shared floor anchor, with the rear support fixed.
    sole = sole_above_anchor(decoded)
    assert 0 <= sole <= 2, f'{name} sole at {sole}px from the anchor'
    envelopes.append(envelope(decoded))
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR_X, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerCrouchPunch', index=pose, id=f'officer-crouch-punch-{name}',
                        source=f'handoff/precinct-graphics/grounded-normals/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-crouch-punch-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, support=registration['measurements'][name]['support'],
                        rgba_matches_source=True, sole_above_anchor=sole))

# The contact fist keeps opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers the drawn fist height.
forward, bottom, top = tip(Image.open(source_dir / 'frames' / 'crouch-punch-contact.png').convert('RGBA'))
assert abs(forward - PUNCH_HIT['right']) <= 0.1, f'the contact tip drifted to {forward:.1f}'
fist_bottom, fist_top = fist_extent(Image.open(source_dir / 'frames' / 'crouch-punch-contact.png').convert('RGBA'))
assert PUNCH_HIT['bottom'] <= fist_bottom and PUNCH_HIT['top'] >= fist_top, 'the zone must cover the extended fist'
assert PUNCH_HIT['bottom'] <= bottom and PUNCH_HIT['top'] >= top, 'the zone must cover the contact height'

manifest['officerCrouchPunch'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerCrouchPunch'] = envelopes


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
        dict(phase='active', duration=DURATIONS[1], pose=1, hit=[PUNCH_HIT], hurt=contact),
        dict(phase='recovery', duration=DURATIONS[2], pose=0, hit=[], hurt=prepare),
    ]


def compact(value):
    """The catalog's compact cel style: one line per box and per phase array."""
    if isinstance(value, dict):
        return '{' + ','.join(f'{json.dumps(k)}:{compact(v)}' for k, v in value.items()) + '}'
    if isinstance(value, list):
        return '[' + ','.join(compact(entry) for entry in value) + ']'
    return json.dumps(value)


def move_body(move):
    body = '    "officerCrouchPunch": {\n'
    body += ''.join(f'      "{key}": {compact(move[key])},\n'
                    for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
    body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
    return body + '    }'


text = combat_path.read_text()
text = splice(text, 'officerCrouchPunch', envelopes, 'officerRearKick')
move = dict(PUNCH_STATS, cels=cels(envelopes))
existing = re.compile(r'^    "officerCrouchPunch": \{.*?\n    \}(,?)\n', re.MULTILINE | re.DOTALL)
if existing.search(text):
    text = existing.sub(lambda match: move_body(move) + (match.group(1) or '') + '\n', text, count=1)
else:
    anchor = re.search(r'^    "officerRearKick": \{.*?\n    \},\n', text, re.MULTILINE | re.DOTALL)
    assert anchor, 'the officer rear kick move entry is missing'
    text = text[:anchor.end()] + move_body(move) + ',\n' + text[anchor.end():]
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped crouch punch: the crouched prepare, one grounded contact and the
# same prepare as the retract, then the held crouch returns.
assert combat['moves']['officerCrouchPunch']['cels'] == cels(envelopes), 'the crouch-punch cel schedule drifted'
assert combat['moves']['officerCrouchPunch']['level'] == 'low' and combat['moves']['officerCrouchPunch']['reaction'] == 'light', \
    'the crouch punch keeps the existing ground crouch-punch outcome'
assert combat['geometry']['officerCrouchPunch'] == envelopes

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer crouch punch: two sources certified, lossless WebP pixel-exact, shared registered origin,')
print(f'contact fist {forward:.1f}px forward, drawn fist {fist_bottom:.1f}..{fist_top:.1f}px up; envelopes '
      f'{[len(box) for box in envelopes]} boxes.')
