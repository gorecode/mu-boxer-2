"""Exports the approved Officer baton single and return swing to the runtime clips.

Source of truth: handoff/precinct-graphics/baton at revision
21e00f3f318dd5100d2625da0b64bd3e1aef1961, certified by its SHA256SUMS. The
single plays hidden-draw (120 ms), reveal (60 ms), first contact (120 ms) and
stow (120 ms); the linked return plays turn (120 ms), second contact (120 ms)
and stow (120 ms) on the 692x590 canvas with the registered ground anchor
(466, 570), source facing left and the shared Officer 1.07 art scale (#654,
#655). The exact RGBA PNGs become lossless officer-20..26.webp; their measured
silhouette envelopes fill geometry.officerBaton and geometry.officerBatonReturn
and each active hit box follows its approved contact tip. Re-running is
idempotent: every assertion must hold again.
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
SINGLE = [('hidden-draw', 'hidden-draw', 20), ('reveal', 'reveal', 21), ('first', 'first', 22), ('stow', 'stow', 23)]
# Approved return order (#655): the same baton carried across the torso, the
# second high contact and the same closing stow drawing.
RETURN = [('turn', 'turn', 24), ('second', 'second', 25), ('return-stow', 'stow', 26)]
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


def contact_tip(registration, name):
    x, y = registration[f'{name}Tip']
    return (ANCHOR[0] - x) * SCALE, (ANCHOR[1] - y) * SCALE


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS and tuple(registration['anchor']) == ANCHOR, 'registration drifted'
assert registration['facing'] == 'left' and registration['scale'] == SCALE, 'registration drifted'
assert registration['actionMs']['single'] == [
    ['hidden-draw', 120], ['reveal', 60], ['first', 120], ['stow', 120]], 'single timing drifted'
assert registration['actionMs']['double'] == [
    ['hidden-draw', 120], ['reveal', 60], ['first', 120], ['turn', 120], ['second', 120], ['stow', 120]], 'double timing drifted'
assert registration['actionDurationMs']['single'] == 420, 'single duration drifted'
assert registration['actionDurationMs']['double'] == 660, 'double duration drifted'
assert registration['firstTip'] == [132, 121], 'first contact tip drifted'
assert registration['secondTip'] == [129, 122], 'second contact tip drifted'
first_forward, first_height = contact_tip(registration, 'first')
second_forward, second_height = contact_tip(registration, 'second')

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['officer']) in (BASE + len(SINGLE), BASE + len(SINGLE) + len(RETURN)), 'the officer set does not end at the single or return cels'
assert 'officerBaton' in combat['geometry'], 'the baton geometry section is missing'
assert 'baton' in combat['moves'], 'the baton move is missing'

records = []
envelopes = {}
for name, source_name, pose in SINGLE + RETURN:
    relative = f'frames/{source_name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    assert registration['frames'][source_name]['sha256'] == digest, f'{source_name} registration hash drifted'
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both planted soles sit at the shared anchor, so the
    # drawn figure keeps its arena floor across draw, contact, turn and stow.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert -4 <= ANCHOR[1] - lowest <= 1, f'{name} sole at {ANCHOR[1] - lowest}px from the anchor'
    # The registered contact tip of each contact cel keeps opaque pixels: the
    # pinned origin names the baton tip, not empty canvas.
    if name in ('first', 'second'):
        tx, ty = registration[f'{name}Tip']
        near = sum(1 for x in range(tx - 3, tx + 4) for y in range(ty - 3, ty + 4) if alpha[x, y] >= 128)
        assert near > 0, f'{name} contact tip neighborhood is empty'
    top = crown(decoded)
    envelopes[pose] = [measured_box(decoded, 0, LEGS_TOP), measured_box(decoded, LEGS_TOP, TORSO_TOP), measured_box(decoded, TORSO_TOP, top)]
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

assert len(manifest['officer']) == BASE + len(SINGLE) + len(RETURN)
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
baton_boxes = [envelopes[pose] for _, _, pose in SINGLE]
return_boxes = [envelopes[pose] for _, _, pose in RETURN]
combat['geometry']['officerBaton'] = baton_boxes
combat['geometry']['officerBatonReturn'] = return_boxes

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

# The linked return (#655): the turn carries the same baton, the second cel is
# the one active contact, the closing stow follows the approved double. The
# return never re-draws: it starts from the carried baton and only stows at the
# end, so each of its two contact windows resolves once.
return_poses = [24, 25, 26]
return_phases = ['windup', 'active', 'recovery']
return_boxes_by_pose = {24: return_boxes[0], 25: return_boxes[1], 26: return_boxes[2]}
second_hit = combat['moves']['batonReturn']['cels'][1]['hit']
assert len(second_hit) == 1, 'the baton return carries exactly one contact'
assert abs(second_hit[0]['right'] - second_forward) <= 2.5, 'the return hit box must follow the approved second tip'
assert second_hit[0]['bottom'] <= second_height <= second_hit[0]['top'], 'the return hit box must cover the contact height'
return_cels = []
for index in range(3):
    return_cels.append(dict(phase=return_phases[index], duration=0.12, pose=return_poses[index],
                            hit=second_hit if return_phases[index] == 'active' else [],
                            hurt=return_boxes_by_pose[return_poses[index]]))
assert combat['moves']['batonReturn']['cels'] == return_cels, 'the baton return cel schedule drifted'
for stat in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'):
    assert combat['moves']['batonReturn'][stat] == combat['moves']['baton'][stat], f'the return {stat} must continue the same strike'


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
text = splice(text, 'officerBaton', baton_boxes, 'officerShotDown')
text = splice(text, 'officerBatonReturn', return_boxes, 'officerBaton')
combat_path.write_text(text)


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer baton single and return: seven sources certified, lossless WebP pixel-exact, soles registered,')
print(f'measured envelopes at scale {SCALE}; first contact at {first_forward:.1f}px / {first_height:.1f}px,')
print(f'return contact at {second_forward:.1f}px / {second_height:.1f}px')
