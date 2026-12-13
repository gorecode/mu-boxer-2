"""Exports the approved crouching baton uppercut to the runtime clip.

Source of truth: handoff/precinct-graphics/baton-uppercuts at revision
ce9a12bd7a9211bc329ba1531eaff6ae007d0088, certified by its SHA256SUMS. The
crouching launcher plays rise (90 ms), the ascending rise-sweep (70 ms),
rise-finish (70 ms) and rise-stow (60 ms) after the already registered crouch
cel, then holds the upright finish while the action recovers. Every source cel
faces left on the registered 692x590 canvas with the ground anchor (466, 570)
and the shared Officer 1.07 scale (#675). The exact RGBA PNGs become lossless
officer-27..31.webp; their measured silhouette envelopes fill
geometry.officerBatonUpper and the single active hit box follows the measured
baton tip of rise-sweep. Re-running is idempotent: every assertion must hold
again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/baton-uppercuts'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'ce9a12bd7a9211bc329ba1531eaff6ae007d0088'
CANVAS = (692, 590)
ANCHOR = (466, 570)
SCALE = 1.07
BASE = 27
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
# Approved crouching order: step out of the crouch, the ascending swing, the
# follow-through and the return. The shared crouch.png is already officer-11.
ACTION = [('rise', 'rise', 27), ('rise-sweep', 'rise-sweep', 28),
          ('rise-finish', 'rise-finish', 29), ('rise-stow', 'rise-stow', 30)]
# The standing finish of the crouching version: same planted crouch feet.
FINISH = [('upright', 'upright', 31)]
# Action drawings keep the approved visual durations; the upright finish is the
# recovery drawing the game transitions out of.
DURATIONS = [0.09, 0.07, 0.07, 0.06]
RECOVERY_HOLD = 0.18
# Bands of the measured silhouette: legs up to the shared Officer waist/leg
# split, then the whole upper body. The crouched start hides the standing
# torso/head split, so the approved clip uses two measured bands per cel.
LEGS_TOP = 192.6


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
    assert xs, f'the {lo:.1f}..{hi:.1f} band is empty'
    return dict(left=round(min(xs), 1), bottom=round(lo, 1), right=round(max(xs), 1), top=round(hi, 1))


def alpha(im):
    return im.getchannel('A').load()


def crown(im):
    px = alpha(im)
    top = min(y for y in range(im.height) if any(px[x, y] >= 128 for x in range(im.width)))
    return round((ANCHOR[1] - top) * SCALE, 1)


def envelopes(im):
    top = crown(im)
    return [measured_box(im, 0, min(LEGS_TOP, top)), measured_box(im, min(LEGS_TOP, top), top)]


def forward_tip(im):
    """The farthest forward opaque point of the upper band and its height."""
    px = alpha(im)
    best = None
    for y in range(im.height):
        h = (ANCHOR[1] - y) * SCALE
        if h < LEGS_TOP:
            continue
        row = [(ANCHOR[0] - x) * SCALE for x in range(im.width) if px[x, y] >= 128]
        if row and (best is None or max(row) > best[0]):
            best = (max(row), h)
    assert best is not None, 'no upper-band silhouette'
    return round(best[0], 1), round(best[1], 1)


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS and tuple(registration['anchor']) == ANCHOR, 'registration drifted'
assert registration['scale'] == SCALE, 'registration drifted'
assert registration['timelines']['crouch'] == [
    ['crouch', 540], ['rise', 90], ['rise-sweep', 70], ['rise-finish', 70],
    ['rise-stow', 60], ['upright', 790]], 'crouch timeline drifted'
assert registration['timelines']['stand'] == [
    ['idle', 540], ['draw', 90], ['stand-sweep', 70], ['stand-finish', 70],
    ['stow', 60], ['idle', 790]], 'stand timeline drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['officer']) == BASE, 'the officer set does not end at the registered baton return'

# The entry drawing is the already registered crouch cel (#599): the handoff
# crouch is the same art on the wider canvas at the shared anchor.
entry = Image.open(source_dir / 'frames/crouch.png').convert('RGBA')
assert entry.size == CANVAS
assert hashlib.sha256((source_dir / 'frames/crouch.png').read_bytes()).hexdigest() == sums['./frames/crouch.png']
crouch_runtime = Image.open(runtime_dir / 'officer-11.webp').convert('RGBA')
offset = ANCHOR[0] - manifest['officer'][11]['anchorX']
assert entry.crop((offset, 0, offset + crouch_runtime.width, CANVAS[1])).tobytes() == crouch_runtime.tobytes(), \
    'the handoff crouch differs from the registered crouch cel'

records = []
measured = {}
for name, source_name, pose in ACTION + FINISH:
    relative = f'frames/{source_name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[f'./{relative}'] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Support registration: both planted soles sit at the shared anchor, so the
    # rise keeps its crouching footholds through the upright finish.
    px = alpha(decoded)
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if px[x, y] >= 128)
    assert -4 <= ANCHOR[1] - lowest <= 1, f'{name} sole at {ANCHOR[1] - lowest}px from the anchor'
    top = crown(decoded)
    measured[pose] = envelopes(decoded)
    records.append(dict(key='officer', index=pose, id=f'baton-upper-{name}',
                        source=f'handoff/precinct-graphics/baton-uppercuts/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest,
                        measured_crown=top,
                        envelopes=measured[pose]))
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][pose] == FRAME, f'manifest entry {pose} drifted'

assert len(manifest['officer']) == BASE + len(ACTION) + len(FINISH)
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
upper_boxes = [measured[pose] for _, _, pose in ACTION + FINISH]
combat['geometry']['officerBatonUpper'] = upper_boxes

# The shipped crouching launcher: the four approved action drawings keep their
# visual durations, the upright finish is the recovery tail, and rise-sweep is
# the only active contact. The measured baton tip of that pose bounds the zone.
tip_forward, tip_height = forward_tip(Image.open(source_dir / 'frames/rise-sweep.png').convert('RGBA'))
active_hit = [dict(left=55, bottom=LEGS_TOP, right=tip_forward, top=round(crown(Image.open(source_dir / 'frames/rise-sweep.png').convert('RGBA')), 1))]
assert active_hit[0]['bottom'] <= tip_height <= active_hit[0]['top'], 'the active zone must cover the measured baton tip'
phases = ['windup', 'active', 'settle', 'recovery', 'recovery']
poses = [pose for _, _, pose in ACTION + FINISH]
durations = DURATIONS + [RECOVERY_HOLD]
cels = []
for index, pose in enumerate(poses):
    cels.append(dict(phase=phases[index], duration=durations[index], pose=pose,
                     hit=active_hit if phases[index] == 'active' else [], hurt=upper_boxes[index]))
move = dict(damage=25, level='overhead', push=160, hitstun=0.6, stop=[0.07, 0.1],
            reaction='launch', lift=620, cels=cels)
assert sum(cel['duration'] for cel in cels) == 0.47
assert [cel['pose'] for cel in cels] == [27, 28, 29, 30, 31]
combat['moves']['batonUpper'] = move


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice_line(text, key, value, after):
    """Keeps the catalog's one-line geometry style instead of reformatting the whole file."""
    body = f'    "{key}": {line(value)},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(rf'^    "{after}": [^\n]*,$', text, re.MULTILINE)
    assert anchor, f'the {after} geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


def move_block(move):
    """The move block in the catalog's authored style."""
    head = ['    "batonUpper": {']
    for key in ('damage', 'level', 'push', 'hitstun'):
        head.append(f'      "{key}": {line(move[key])},')
    head.append(f'      "stop": {line(move["stop"])},')
    for key in ('reaction', 'lift'):
        head.append(f'      "{key}": {line(move[key])},')
    head.append('      "cels": [')
    cels = [f'        {line(cel)},' for cel in move['cels']]
    cels[-1] = cels[-1].rstrip(',')
    return '\n'.join(head + cels + ['      ]', '    },'])


def splice_move(text):
    block = move_block(move)
    pattern = re.compile(r'^    "batonUpper": \{\n.*?^    \},$', re.MULTILINE | re.DOTALL)
    if pattern.search(text):
        return pattern.sub(lambda _: block, text, count=1)
    anchor = re.search(r'^    "lightLeft": \{$', text, re.MULTILINE)
    assert anchor, 'the lightLeft move block is missing'
    return text[:anchor.start()] + block + '\n' + text[anchor.start():]


text = combat_path.read_text()
text = splice_line(text, 'officerBatonUpper', upper_boxes, 'officerBatonReturn')
text = splice_move(text)
combat_path.write_text(text)


(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer crouching baton uppercut: five sources certified, lossless WebP pixel-exact, soles registered,')
print(f'measured envelopes at scale {SCALE}; upper contact at {tip_forward:.1f}px / {tip_height:.1f}px')
