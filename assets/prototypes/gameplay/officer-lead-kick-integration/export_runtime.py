"""Exports the approved Officer standing lead kick to the runtime clip (#678).

Source of truth: handoff/precinct-graphics/grounded-normals at revision
795199eb7bc21d71647e1e83cc6110f95dcfbafb, certified by its SHA256SUMS. The
kick plays the approved prepare (80 ms), contact (90 ms) and retract (60 ms)
cels; the GIF lead-in and tail are viewing holds and are not staged. The two
exact RGBA PNGs become lossless officer-lead-kick-0..1.webp on the registered
760x590 canvas at the shared Officer left-facing origin (466, 570) and the
1.07 art scale. Both cels keep the stationary rear support of the registered
stance, so no advance is declared and the root stays planted.

The contact zone follows the drawn extended boot, and the per-cel hurt
envelopes are measured against the same registered anchor. The outcome
numbers copy the existing standing lead kick the route shares (#678): one
contact, `mid` level, the heavy reaction. Re-running is idempotent: every
assertion must hold again.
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
# same split as the idle, walk, shot, baton, light and kick envelopes at the
# common 1.07 scale; the standing kick art keeps pixels in all three bands.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the two cels: pose index, file.
FRAMES = [
    ('lead-kick-prepare', 'lead-kick-prepare.png', 0),
    ('lead-kick-contact', 'lead-kick-contact.png', 1),
]
# The approved 80/90/60 ms art cadence of the lead-kick registration.
DURATIONS = [0.08, 0.09, 0.06]
# One grounded mid contact: the zone follows the drawn extended boot and
# covers its measured height band. The measured tip is asserted below;
# `left` starts at the shared melee body edge of the Boxer lead kick.
LEAD_HIT = dict(left=55, bottom=260, right=214.0, top=361)
# The existing standing lead kick this route shares stays the tuning baseline.
LEAD_STATS = dict(damage=15, level='mid', push=45, hitstun=0.34,
                  stop=[0.045, 0.07], reaction='heavy', lift=0)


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
    """Per-cel silhouette envelope: legs, torso and the head band up to the measured crown."""
    boxes = [measured_box(im, 0, LEGS_TOP), measured_box(im, LEGS_TOP, TORSO_TOP),
             measured_box(im, TORSO_TOP, crown(im))]
    return [box for box in boxes if box is not None]


def crown(im):
    return round((ANCHOR_Y - im.getchannel('A').getbbox()[1]) * SCALE, 1)


def tip(im):
    """Forward extent and vertical span of the drawn boot at the leading edge."""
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
timeline = registration['timelines']['lead-kick']
assert [name for name, _ in timeline] == ['idle', 'lead-kick-prepare', 'lead-kick-contact', 'lead-kick-prepare', 'idle'], \
    'the lead-kick preview drifted'
assert [ms for _, ms in timeline[1:4]] == [80, 90, 60], 'the approved lead-kick cadence drifted'
# The standing kick keeps the stance's stationary rear support; the registration
# records it for both cels and the contact's box reaches the drawn boot.
assert registration['measurements']['lead-kick-prepare']['support'] == {'rear': [585, 566]}, 'prepare support drifted'
assert registration['measurements']['lead-kick-contact']['support'] == {'rear': [586, 566]}, 'contact support drifted'
contact_bbox = registration['measurements']['lead-kick-contact']['bbox']
assert abs(ANCHOR_X - contact_bbox[0] - LEAD_HIT['right'] / SCALE) <= 0.2, 'the contact bbox lost its forward boot'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
if 'officerLeadKick' not in combat['moves']:
    # First run: seed the catalog so the splice below replaces a complete entry.
    text = combat_path.read_text()
    seed = '    "officerLeadKick": {\n      "damage": 15,\n      "level": "mid",\n      "push": 45,\n      "hitstun": 0.34,\n      "stop": [0.045,0.07],\n      "reaction": "heavy",\n      "lift": 0,\n      "cels": []\n    }\n'
    anchor = re.compile(r'^    "officerSweep": \{.*?\n    \}\n', re.MULTILINE | re.DOTALL).search(text)
    assert anchor, 'the sweep move entry is missing'
    seed_text = text[:anchor.end() - len('    }\n')] + '    },\n' + seed + text[anchor.end():]
    combat_path.write_text(seed_text)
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
    target = runtime_dir / f'officer-lead-kick-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both cels sit on the registered stance rear support
    # a few source pixels above the shared floor anchor.
    sole = sole_above_anchor(decoded)
    assert 3 <= sole <= 8, f'{name} sole at {sole}px from the anchor'
    envelopes.append(envelope(decoded))
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR_X, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerLeadKick', index=pose, id=f'officer-lead-kick-{name}',
                        source=f'handoff/precinct-graphics/grounded-normals/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-lead-kick-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, rgba_matches_source=True, sole_above_anchor=sole))

# The contact boot keeps opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers its height.
forward, bottom, top = tip(Image.open(source_dir / 'frames' / 'lead-kick-contact.png').convert('RGBA'))
assert abs(forward - LEAD_HIT['right']) <= 0.1, f'the contact tip drifted to {forward:.1f}'
assert LEAD_HIT['bottom'] <= bottom and LEAD_HIT['top'] >= top, 'the zone must cover the contact height'

manifest['officerLeadKick'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerLeadKick'] = envelopes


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
        dict(phase='active', duration=DURATIONS[1], pose=1, hit=[LEAD_HIT], hurt=contact),
        dict(phase='recovery', duration=DURATIONS[2], pose=0, hit=[], hurt=prepare),
    ]


text = combat_path.read_text()
text = splice(text, 'officerLeadKick', envelopes, 'officerSweep')
# The standing kick replaces its own entry when present, or follows the
# grounded sweep as the last catalog move on the first run.
block = re.compile(r'^    "officerLeadKick": \{.*?\n    \}\n', re.MULTILINE | re.DOTALL)
move = dict(LEAD_STATS, cels=cels(envelopes))


def compact(value):
    """The catalog's compact cel style: one line per box and per phase array."""
    if isinstance(value, dict):
        return '{' + ','.join(f'{json.dumps(k)}:{compact(v)}' for k, v in value.items()) + '}'
    if isinstance(value, list):
        return '[' + ','.join(compact(entry) for entry in value) + ']'
    return json.dumps(value)


body = '    "officerLeadKick": {\n'
body += ''.join(f'      "{key}": {compact(move[key])},\n' for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
body += '    }\n'
existing = block.search(text)
if existing:
    text = block.sub(lambda _: body, text, count=1)
else:
    anchor = re.compile(r'^    "officerLeadKick": \{.*?\n    \}\n', re.MULTILINE | re.DOTALL)
    assert not anchor.search(text), 'an incomplete lead-kick move entry sits outside the expected shape'
    tail = re.compile(r'^    "officerSweep": \{.*?\n    \}\n', re.MULTILINE | re.DOTALL).search(text)
    assert tail, 'the sweep move entry is missing'
    text = text[:tail.end() - len('    }\n')] + '    },\n' + body + text[tail.end():]
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped kick: the standing prepare, one mid contact and the same
# prepare as the retract, then the stance idle returns through the stance.
assert combat['moves']['officerLeadKick']['cels'] == cels(envelopes), 'the lead-kick cel schedule drifted'
assert combat['moves']['officerLeadKick']['level'] == 'mid' and combat['moves']['officerLeadKick']['reaction'] == 'heavy', \
    'the kick keeps the existing standing lead-kick outcome'
assert combat['geometry']['officerLeadKick'] == envelopes

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer lead kick: two sources certified, lossless WebP pixel-exact, shared registered origin,')
print(f'contact tip {forward:.1f}px forward over {bottom:.1f}..{top:.1f}px height; envelopes '
      f'{[len(box) for box in envelopes]} boxes.')
