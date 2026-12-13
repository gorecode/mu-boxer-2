"""Exports the approved Officer crouching low kick to the runtime clip (#680).

Source of truth: handoff/precinct-graphics/grounded-normals at revision
795199eb7bc21d71647e1e83cc6110f95dcfbafb, certified by its SHA256SUMS. The
kick plays the approved prepare (80 ms), contact (80 ms) and retract (60 ms)
cels; the GIF lead-in and tail are viewing holds and are not staged. The two
exact RGBA PNGs become lossless officer-crouch-kick-0..1.webp on the
registered 760x590 canvas at the shared Officer left-facing origin
(466, 570) and the 1.07 art scale. Both cels keep the registered crouch's
stationary rear support, so no advance is declared.

The contact zone follows the drawn raised boot, and the per-cel hurt
envelopes are measured against the same registered anchor. The outcome
numbers copy the existing ground crouch kick the route shares (#680): one
contact, `low` level and the ordinary light reaction, so a clean hit never
knocks down. Re-running is idempotent: every assertion must hold again.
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
# 1.07 scale; the crouched kick art keeps no head-band pixels, so its
# envelope is the two lower bands only.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the two cels: pose index, file.
FRAMES = [
    ('crouch-kick-prepare', 'crouch-kick-prepare.png', 0),
    ('crouch-kick-contact', 'crouch-kick-contact.png', 1),
]
# The approved 80/80/60 ms art cadence of the crouch-kick registration.
DURATIONS = [0.08, 0.08, 0.06]
# One grounded low contact fitted to the drawn raised boot: `bottom` and `top`
# sit just outside the measured 63.1..159.4 boot band, `right` is the measured
# leading edge and `left` starts at the shared melee body edge of the Boxer
# crouch kick. The tip is asserted below.
KICK_HIT = dict(left=55, bottom=60, right=298.5, top=170)
# The existing ground crouch kick this route shares stays the tuning baseline:
# the light reaction keeps a clean hit from knocking down.
KICK_STATS = dict(damage=13, level='low', push=35, hitstun=0.34,
                  stop=[0.045, 0.07], reaction='light', lift=0)
# Forward columns beyond the torso, so the boot band is read from the extended
# leg alone instead of the hands or belt.
BOOT_FORWARD = 185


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
    """Forward extent and vertical span of the drawn boot at the leading edge."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = [x for x in range(width) for y in range(height) if px[x, y] >= 128]
    tip_x = min(xs)
    rows = [y for y in range(height) if any(px[x, y] >= 128 for x in range(tip_x, min(width, tip_x + 25)))]
    return ((ANCHOR_X - tip_x) * SCALE, (ANCHOR_Y - max(rows)) * SCALE, (ANCHOR_Y - min(rows)) * SCALE)


def boot_extent(im):
    """Lowest and highest drawn pixel of the raised boot beyond the torso."""
    width, height = im.size
    px = im.getchannel('A').load()
    bottoms, tops = [], []
    for x in range(width):
        if (ANCHOR_X - x) * SCALE < BOOT_FORWARD:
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
timeline = registration['timelines']['crouch-kick']
assert [name for name, _ in timeline] == ['crouch', 'crouch-kick-prepare', 'crouch-kick-contact', 'crouch-kick-prepare', 'crouch'], \
    'the crouch-kick preview drifted'
assert [ms for _, ms in timeline[1:4]] == [80, 80, 60], 'the approved crouch-kick cadence drifted'
# The kick keeps the crouch's own stationary rear support; the registration
# records it for both cels and the contact's box reaches the drawn boot.
assert registration['measurements']['crouch-kick-prepare']['support'] == {'rear': [575, 564]}, 'prepare support drifted'
assert registration['measurements']['crouch-kick-contact']['support'] == {'rear': [574, 564]}, 'contact support drifted'
contact_bbox = registration['measurements']['crouch-kick-contact']['bbox']
assert abs(ANCHOR_X - contact_bbox[0] - KICK_HIT['right'] / SCALE) <= 0.2, 'the contact bbox lost its raised boot'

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
    target = runtime_dir / f'officer-crouch-kick-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both cels sit on the registered crouch rear support
    # a few source pixels above the shared floor anchor.
    sole = sole_above_anchor(decoded)
    assert 3 <= sole <= 8, f'{name} sole at {sole}px from the anchor'
    envelopes.append(envelope(decoded))
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR_X, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerCrouchKick', index=pose, id=f'officer-crouch-kick-{name}',
                        source=f'handoff/precinct-graphics/grounded-normals/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-crouch-kick-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, rgba_matches_source=True, sole_above_anchor=sole))

# The contact boot keeps opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers the raised boot height.
forward, bottom, top = tip(Image.open(source_dir / 'frames' / 'crouch-kick-contact.png').convert('RGBA'))
assert abs(forward - KICK_HIT['right']) <= 0.1, f'the contact tip drifted to {forward:.1f}'
boot_bottom, boot_top = boot_extent(Image.open(source_dir / 'frames' / 'crouch-kick-contact.png').convert('RGBA'))
assert KICK_HIT['bottom'] <= boot_bottom and KICK_HIT['top'] >= boot_top, 'the zone must cover the raised boot'
assert KICK_HIT['bottom'] <= bottom and KICK_HIT['top'] >= top, 'the zone must cover the contact height'

manifest['officerCrouchKick'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerCrouchKick'] = envelopes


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
        dict(phase='active', duration=DURATIONS[1], pose=1, hit=[KICK_HIT], hurt=contact),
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
    body = '    "officerCrouchKick": {\n'
    body += ''.join(f'      "{key}": {compact(move[key])},\n'
                    for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
    body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
    return body + '    }'


text = combat_path.read_text()
text = splice(text, 'officerCrouchKick', envelopes, 'officerBatonUpper')
move = dict(KICK_STATS, cels=cels(envelopes))
existing = re.compile(r'^    "officerCrouchKick": \{.*?\n    \}(,?)\n', re.MULTILINE | re.DOTALL)
if existing.search(text):
    text = existing.sub(lambda match: move_body(move) + (match.group(1) or '') + '\n', text, count=1)
else:
    anchor = re.search(r'^    "batonUpper": \{.*?\n    \},\n', text, re.MULTILINE | re.DOTALL)
    assert anchor, 'the baton upper move entry is missing'
    text = text[:anchor.end()] + move_body(move) + ',\n' + text[anchor.end():]
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped crouch kick: the crouched prepare, one grounded contact and the
# same prepare as the retract, then the crouch stance returns.
assert combat['moves']['officerCrouchKick']['cels'] == cels(envelopes), 'the crouch-kick cel schedule drifted'
assert combat['moves']['officerCrouchKick']['level'] == 'low' and combat['moves']['officerCrouchKick']['reaction'] == 'light', \
    'the crouch kick keeps the existing ground crouch-kick outcome'
assert combat['geometry']['officerCrouchKick'] == envelopes

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer crouch kick: two sources certified, lossless WebP pixel-exact, shared registered origin,')
print(f'contact tip {forward:.1f}px forward, raised boot {boot_bottom:.1f}..{boot_top:.1f}px up; envelopes '
      f'{[len(box) for box in envelopes]} boxes.')
