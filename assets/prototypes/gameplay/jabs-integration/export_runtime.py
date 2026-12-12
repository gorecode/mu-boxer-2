"""Exports the approved Officer light punches to the runtime clips (#651).

Source of truth: handoff/precinct-graphics/jabs at revision
64df565887ce59c86eae218ea23c2d8934cffb4f, certified by its SHA256SUMS. The
left plays the approved step (60 ms), left contact (60 ms) and left recover
(60 ms); the right plays the planted right travel (60 ms), right contact
(60 ms) and the same travel as its recovery (60 ms). The five exact RGBA PNGs
become lossless officer-light-0..4.webp on the registered 552x590 canvas at
the shared Officer 1.07 art scale.

Each cel is registered at the source anchor of the body it draws: the left
step and contact follow the approved footprint midpoints, and the recover and
the settled stance use the registered 34 source-pixel settlement (36.38 arena
pixels). The right cels keep the shared 326 anchor and are drawn on the new
stance; the fighter advances by the same per-cel offsets in `moves.advance`,
so the step is accounted once and the lead foot plants on contact. Re-running
is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/jabs'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '64df565887ce59c86eae218ea23c2d8934cffb4f'
CANVAS = (552, 590)
ANCHOR_X, ANCHOR_Y = 326, 570
SCALE = 1.07
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the idle, walk, shot and baton envelopes at the common 1.07 scale.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# The approved action order of the five cels: pose index, file, anchor.
FRAMES = [
    ('left-step', 'left-step.png', 0, 309.5),
    ('left-contact', 'left-contact.png', 1, 305.5),
    ('left-recover', 'left-recover.png', 2, 292.0),
    ('right-travel', 'right-travel.png', 3, 326.0),
    ('right-contact', 'right-contact.png', 4, 326.0),
]
# One active melee contact per punch, each following its drawn fist: the
# measured tips are (268.0, 408.7..450.5) and (221.5, 418.4..459.0) from the
# registered anchors, so the zones cover the fist and the forearm behind it.
LEFT_HIT = dict(left=140, bottom=403, right=268.0, top=455)
RIGHT_HIT = dict(left=100, bottom=412, right=222.0, top=462)
# The approved 60 ms art cadence; the settled left stance carries the registered
# 34 source-pixel advance, spread over the step, the contact and the recover so
# the contact x follows the drawn body and the right starts on the new stance.
ADVANCE = [17.655, 21.935, 36.38]


def measured_box(im, anchor_x, lo, hi):
    """Alpha extent of one vertical band as a combat-local box (forward positive, up positive)."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = []
    for y in range(height):
        h = (ANCHOR_Y - y) * SCALE
        if lo <= h < hi:
            row = [(anchor_x - x) * SCALE for x in range(width) if px[x, y] >= 128]
            if row:
                xs += [min(row), max(row)]
    return dict(left=round(min(xs), 1), bottom=lo, right=round(max(xs), 1), top=hi)


def crown(im):
    return round((ANCHOR_Y - im.getchannel('A').getbbox()[1]) * SCALE, 1)


def tip(im, anchor_x):
    """Forward extent and vertical span of the drawn fist at the leading edge."""
    width, height = im.size
    px = im.getchannel('A').load()
    xs = [x for x in range(width) for y in range(height) if px[x, y] >= 128]
    tip_x = min(xs)
    rows = [y for y in range(height) if any(px[x, y] >= 128 for x in range(tip_x, min(width, tip_x + 20)))]
    return (anchor_x - tip_x) * SCALE, (ANCHOR_Y - max(rows)) * SCALE, (ANCHOR_Y - min(rows)) * SCALE


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS, 'registration canvas drifted'
assert tuple(registration['sharedPreviewAnchor']) == (ANCHOR_X, ANCHOR_Y), 'registration anchor drifted'
assert registration['facing'] == 'left' and registration['scale'] == SCALE, 'registration drifted'
assert registration['settledLeftOffsetInSourcePixels'] == [-34, 0], 'the approved left settlement drifted'
assert abs(registration['settledLeftAdvanceArenaPixels'] - 34 * SCALE) < 1e-9, 'the approved left advance drifted'
preview = registration['previewMs']
assert [name for name, _ in preview['left']] == ['idle', 'step', 'contact', 'recover', 'advanced-idle'], 'left preview drifted'
assert [ms for _, ms in preview['left'][1:4]] == [60, 60, 60], 'left action cadence drifted'
assert [name for name, _ in preview['right']] == ['idle', 'rear-travel', 'rear-contact', 'rear-travel', 'idle'], 'right preview drifted'
assert [ms for _, ms in preview['right'][1:4]] == [60, 60, 60], 'right action cadence drifted'
# The registered roots of the three left cels: the step and contact follow the
# footprint midpoints, the recover is the settled stance at the authored 34 px.
feet = registration['leftFootprints']
idle_mid = (feet['idle'][0][0] + feet['idle'][1][0]) / 2
assert idle_mid == 325.5, 'the idle footprint midpoint drifted'
assert (ANCHOR_X - (idle_mid - (feet['step'][0][0] + feet['step'][1][0]) / 2)) == 309.5, 'the step anchor drifted'
assert (ANCHOR_X - (idle_mid - (feet['contact'][0][0] + feet['contact'][1][0]) / 2)) == 305.5, 'the contact anchor drifted'
assert ANCHOR_X - 34 == 292.0, 'the recover anchor drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert 'lightLeft' in combat['moves'] and 'lightRight' in combat['moves'], 'the light moves are missing'

records = []
envelopes = []
for name, filename, pose, anchor_x in FRAMES:
    relative = f'frames/{filename}'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    assert registration['frames'][name]['sha256'] == digest, f'{name} registration hash drifted'
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-light-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: the planted sole sits at the shared floor; only the
    # step lifts its rear foot, and the approved art lifts it by four pixels.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    sole = ANCHOR_Y - lowest
    assert 0 <= sole <= (4 if name == 'left-step' else 1), f'{name} sole at {sole}px from the anchor'
    top = crown(decoded)
    envelopes.append([measured_box(decoded, anchor_x, 0, LEGS_TOP),
                      measured_box(decoded, anchor_x, LEGS_TOP, TORSO_TOP),
                      measured_box(decoded, anchor_x, TORSO_TOP, top)])
    frame = dict(width=CANVAS[0], height=CANVAS[1], anchorX=anchor_x, anchorY=ANCHOR_Y, scale=SCALE)
    records.append(dict(key='officerLight', index=pose, id=f'officer-light-{name}',
                        source=f'handoff/precinct-graphics/jabs/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-light-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, rgba_matches_source=True, sole_above_anchor=sole))

# Both contact fists keep opaque pixels at the registered leading edge, and the
# active zone follows that edge and covers its height.
for pose, source_name, hit, expected_tip in ((1, 'left-contact', LEFT_HIT, 268.0), (4, 'right-contact', RIGHT_HIT, 221.5)):
    forward, bottom, top = tip(Image.open(source_dir / 'frames' / f'{source_name}.png').convert('RGBA'), FRAMES[pose][3])
    assert abs(forward - expected_tip) <= 0.1, f'{source_name} tip drifted to {forward:.1f}'
    assert abs(hit['right'] - forward) <= 2.5, f'{source_name} active zone must follow the drawn fist'
    assert hit['bottom'] <= bottom and hit['top'] >= top, f'{source_name} zone must cover the contact height'

manifest['officerLight'] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['officerLight'] = envelopes


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value, after):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file."""
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(rf'^    "{after}": [^\n]*,$', text, re.MULTILINE)
    assert anchor, f'the {after} geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


text = combat_path.read_text()
text = splice(text, 'officerLight', envelopes, 'officerBatonReturn')
combat_path.write_text(text)

# The shipped left: step, one contact and the planted recover, then the settled
# stance. The right stays planted and reuses the travel drawing on recovery.
expected_left = [dict(phase='windup', duration=0.06, pose=0, hit=[], hurt=envelopes[0]),
                 dict(phase='active', duration=0.06, pose=1, hit=[LEFT_HIT], hurt=envelopes[1]),
                 dict(phase='recovery', duration=0.06, pose=2, hit=[], hurt=envelopes[2])]
expected_right = [dict(phase='windup', duration=0.06, pose=3, hit=[], hurt=envelopes[3]),
                  dict(phase='active', duration=0.06, pose=4, hit=[RIGHT_HIT], hurt=envelopes[4]),
                  dict(phase='recovery', duration=0.06, pose=3, hit=[], hurt=envelopes[3])]
assert combat['moves']['lightLeft']['cels'] == expected_left, 'the left cel schedule drifted'
assert combat['moves']['lightLeft'].get('advance') == ADVANCE, 'the left advance drifted'
assert combat['moves']['lightRight']['cels'] == expected_right, 'the right cel schedule drifted'
assert 'advance' not in combat['moves']['lightRight'], 'the right stays planted'
for stat in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'):
    assert combat['moves']['lightRight'][stat] == combat['moves']['lightLeft'][stat] or stat in ('damage', 'push'), f'the right {stat} is not a light'
assert combat['moves']['lightLeft']['level'] == 'mid' and combat['moves']['lightLeft']['reaction'] == 'light', 'the left is a standing light'
assert combat['moves']['lightRight']['level'] == 'mid' and combat['moves']['lightRight']['reaction'] == 'light', 'the right is a standing light'


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer light punches: five sources certified, lossless WebP pixel-exact, per-cel anchors registered,')
print(f'settled left advance {34 * SCALE:.2f}px; contact tips {tip(Image.open(source_dir / "frames" / "left-contact.png").convert("RGBA"), 305.5)[0]:.1f}px and')
print(f'{tip(Image.open(source_dir / "frames" / "right-contact.png").convert("RGBA"), 326.0)[0]:.1f}px forward.')
