"""Exports the approved Officer standing rear-leg kick to the runtime clip (#679).

Source of truth: handoff/precinct-graphics/grounded-normals at revision
795199eb7bc21d71647e1e83cc6110f95dcfbafb, certified by its SHA256SUMS. The
kick plays the approved prepare (110 ms), contact (110 ms) and retract (70 ms)
cels; the GIF lead-in and tail are viewing holds and are not staged. The two
exact RGBA PNGs become lossless officer-rear-kick-0..1.webp on the registered
760x590 canvas at the shared Officer left-facing origin (466, 570) and the
1.07 art scale. Both cels keep the registered front support planted, so no
advance is declared.

The contact zone follows the drawn kicking boot, and the per-cel hurt
envelopes are measured against the same registered anchor. The outcome numbers
copy the existing standing rear kick the route shares (#679): one contact,
`mid` level, the stronger initial impact and the longer recovery than the
front-leg kick. Re-running is idempotent: every assertion must hold again.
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
# the common 1.07 scale; the standing kick keeps all three bands.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the two cels: pose index, file.
FRAMES = [
    ('rear-kick-prepare', 'rear-kick-prepare.png', 0),
    ('rear-kick-contact', 'rear-kick-contact.png', 1),
]
# The approved 110/110/70 ms art cadence of the rear-kick registration.
DURATIONS = [0.11, 0.11, 0.07]
# One standing mid contact fitted to the drawn kicking boot: `bottom` and `top`
# sit just outside the measured 261.1..338.1 boot band, `right` is the measured
# leading edge and `left` starts at the shared melee body edge. The tip is
# asserted below.
KICK_HIT = dict(left=55, bottom=250, right=434.4, top=350)
# The existing standing rear kick this route shares stays the tuning baseline:
# the harder hit, longer hitstun and heavier reaction stay one contact that
# never lifts the target.
KICK_STATS = dict(damage=21, level='mid', push=95, hitstun=0.42,
                  stop=[0.065, 0.09], reaction='heavy', lift=0)
# Forward columns beyond the planted front boot, so the boot band is read from
# the extended leg alone instead of the front support or the hands.
BOOT_FORWARD = 200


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


def edge(im, lo, hi):
    """Highest drawn alpha edge inside one vertical band, as an up-positive height."""
    width, height = im.size
    px = im.getchannel('A').load()
    tops = [round((ANCHOR_Y - y) * SCALE, 1) for y in range(height) if lo <= (ANCHOR_Y - y) * SCALE < hi
            and any(px[x, y] >= 128 for x in range(width))]
    return max(tops) if tops else None


def envelope(im):
    """Measured silhouette bands; the head band ends on its own drawn top, not the scan ceiling."""
    head_top = edge(im, TORSO_TOP, 900)
    boxes = [measured_box(im, 0, LEGS_TOP), measured_box(im, LEGS_TOP, TORSO_TOP),
             measured_box(im, TORSO_TOP, head_top) if head_top else None]
    return [box for box in boxes if box is not None]


def tip(im):
    """Forward extent and vertical span of the drawn kicking boot at the leading edge."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = [x for x in range(width) for y in range(height) if px[x, y] >= 128]
    tip_x = min(xs)
    rows = [y for y in range(height) if any(px[x, y] >= 128 for x in range(tip_x, min(width, tip_x + 25)))]
    return ((ANCHOR_X - tip_x) * SCALE, (ANCHOR_Y - max(rows)) * SCALE, (ANCHOR_Y - min(rows)) * SCALE)


def boot_extent(im):
    """Lowest and highest drawn pixel of the raised boot beyond the planted front support."""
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
timeline = registration['timelines']['rear-kick']
assert [name for name, _ in timeline] == ['idle', 'rear-kick-prepare', 'rear-kick-contact', 'rear-kick-prepare', 'idle'], \
    'the rear-kick preview drifted'
assert [ms for _, ms in timeline[1:4]] == [110, 110, 70], 'the approved rear-kick cadence drifted'
# The kick keeps the front support planted through the prepare and the contact;
# the registration records it for both cels and the contact reaches the boot.
assert registration['measurements']['rear-kick-prepare']['support'] == {'front': [343, 570]}, 'prepare support drifted'
assert registration['measurements']['rear-kick-contact']['support'] == {'front': [343, 570]}, 'contact support drifted'
contact_bbox = registration['measurements']['rear-kick-contact']['bbox']
assert abs(ANCHOR_X - contact_bbox[0] - KICK_HIT['right'] / SCALE) <= 0.2, 'the contact bbox lost its extended boot'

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
    target = runtime_dir / f'officer-rear-kick-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both cels sit on the registered front support a
    # couple of source pixels above the shared floor anchor.
    sole = sole_above_anchor(decoded)
    assert 0 <= sole <= 3, f'{name} sole at {sole}px from the anchor'
    envelopes.append(envelope(decoded))
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR_X, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerRearKick', index=pose, id=f'officer-rear-kick-{name}',
                        source=f'handoff/precinct-graphics/grounded-normals/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-rear-kick-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, support=registration['measurements'][name]['support'],
                        rgba_matches_source=True, sole_above_anchor=sole))

# The contact boot keeps opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers the drawn boot height.
forward, bottom, top = tip(Image.open(source_dir / 'frames' / 'rear-kick-contact.png').convert('RGBA'))
assert abs(forward - KICK_HIT['right']) <= 0.1, f'the contact tip drifted to {forward:.1f}'
boot_bottom, boot_top = boot_extent(Image.open(source_dir / 'frames' / 'rear-kick-contact.png').convert('RGBA'))
assert KICK_HIT['bottom'] <= boot_bottom and KICK_HIT['top'] >= boot_top, 'the zone must cover the extended boot'
assert KICK_HIT['bottom'] <= bottom and KICK_HIT['top'] >= top, 'the zone must cover the contact height'

manifest['officerRearKick'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerRearKick'] = envelopes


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
    body = '    "officerRearKick": {\n'
    body += ''.join(f'      "{key}": {compact(move[key])},\n'
                    for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
    body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
    return body + '    }'


text = combat_path.read_text()
text = splice(text, 'officerRearKick', envelopes, 'officerCrouchKick')
move = dict(KICK_STATS, cels=cels(envelopes))
existing = re.compile(r'^    "officerRearKick": \{.*?\n    \}(,?)\n', re.MULTILINE | re.DOTALL)
if existing.search(text):
    text = existing.sub(lambda match: move_body(move) + (match.group(1) or '') + '\n', text, count=1)
else:
    anchor = re.search(r'^    "officerCrouchKick": \{.*?\n    \},\n', text, re.MULTILINE | re.DOTALL)
    assert anchor, 'the officer crouch kick move entry is missing'
    text = text[:anchor.end()] + move_body(move) + ',\n' + text[anchor.end():]
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped rear kick: the standing prepare, one mid contact and the same
# prepare as the retract, then the ordinary stance returns.
assert combat['moves']['officerRearKick']['cels'] == cels(envelopes), 'the rear-kick cel schedule drifted'
assert combat['moves']['officerRearKick']['level'] == 'mid' and combat['moves']['officerRearKick']['reaction'] == 'heavy', \
    'the rear kick keeps the existing standing rear-kick outcome'
assert combat['geometry']['officerRearKick'] == envelopes

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer rear kick: two sources certified, lossless WebP pixel-exact, shared registered origin,')
print(f'contact tip {forward:.1f}px forward, extended boot {boot_bottom:.1f}..{boot_top:.1f}px up; envelopes '
      f'{[len(box) for box in envelopes]} boxes.')
