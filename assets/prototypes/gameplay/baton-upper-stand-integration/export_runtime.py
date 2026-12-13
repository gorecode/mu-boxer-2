"""Exports the approved standing baton uppercut to the runtime clip.

Source of truth: handoff/precinct-graphics/baton-uppercuts at revision
ce9a12bd7a9211bc329ba1531eaff6ae007d0088, certified by its SHA256SUMS. The
standing launcher plays draw (90 ms), the ascending stand-sweep (70 ms), the
follow-through stand-finish (70 ms) and stow (60 ms), then holds the approved
idle drawing while the action recovers. Every source cel faces left on the
registered 692x590 canvas with the ground anchor (466, 570) and the shared
Officer 1.07 scale (#674). The exact RGBA PNGs become lossless officer-32..36.webp;
their measured silhouette envelopes fill geometry.officerBatonUpperStand and the
single active hit box follows the measured baton tip of stand-sweep. Both feet
keep the same planted footprint in every cel and the root never moves. Re-running
is idempotent: every assertion must hold again.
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
BASE = 32
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
# Approved standing order: the draw from the stance, the ascending swing, the
# follow-through and the return to the stance.
ACTION = [('draw', 'draw', 32), ('sweep', 'stand-sweep', 33),
          ('finish', 'stand-finish', 34), ('stow', 'stow', 35)]
# The approved end of the standing sequence: the idle stance the GIF returns to.
FINISH = [('idle', 'idle', 36)]
# Action drawings keep the approved visual durations; the idle stance is the
# recovery drawing the game transitions out of.
DURATIONS = [0.09, 0.07, 0.07, 0.06]
RECOVERY_HOLD = 0.18
# Bands of the measured silhouette: legs, torso, head above the shoulders. The
# same split as the idle, walk, shot and baton envelopes at the common 1.07 scale.
LEGS_TOP, TORSO_TOP = 192.6, 481.5
# Both planted soles keep this exact footprint in every cel of the action.
SOLE_ROWS = (567, 568, 569)
# The standing uppercut's high contact floor (the Boxer's own standing uppercut
# zone starts here), so a held crouch ducks under the swing.
HIGH_FLOOR = 400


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
    return [measured_box(im, 0, LEGS_TOP), measured_box(im, LEGS_TOP, TORSO_TOP), measured_box(im, TORSO_TOP, top)]


def forward_tip(im, lo=LEGS_TOP):
    """The farthest forward opaque point above the legs and its height."""
    px = alpha(im)
    best = None
    for y in range(im.height):
        h = (ANCHOR[1] - y) * SCALE
        if h < lo:
            continue
        row = [(ANCHOR[0] - x) * SCALE for x in range(im.width) if px[x, y] >= 128]
        if row and (best is None or max(row) > best[0]):
            best = (max(row), h)
    assert best is not None, 'no upper silhouette'
    return round(best[0], 1), round(best[1], 1)


def soles(im):
    """The planted footprint of the last opaque rows, in canvas columns."""
    px = alpha(im)
    return {y: tuple(x for x in range(im.width) if px[x, y] >= 128) for y in SOLE_ROWS}


def registered_bbox(name):
    """The registration's canvas bbox converted to the combat-local (forward, up, back, down) order."""
    left, top, right, bottom = registration['bbox'][name]
    ax, ay = ANCHOR
    return [round((ax - right) * SCALE, 1), round((ay - bottom) * SCALE, 1),
            round((ax - left) * SCALE, 1), round((ay - top) * SCALE, 1)]


def drawn_bbox(im):
    """The alpha extent of one cel in the same combat-local order, at the registration's own threshold."""
    width, height = im.size
    mask = im.getchannel('A').point(lambda v: 255 if v >= 64 else 0)
    left, top, right, bottom = mask.getbbox()
    ax, ay = ANCHOR
    return [round((ax - right) * SCALE, 1), round((ay - bottom) * SCALE, 1),
            round((ax - left) * SCALE, 1), round((ay - top) * SCALE, 1)]


def same_visible(first, second):
    """True when both drawings show the same pixels; fully transparent pixels may differ in RGB."""
    a, b = list(first.getdata()), list(second.getdata())
    return len(a) == len(b) and all(pa == pb or (pa[3] == 0 and pb[3] == 0) for pa, pb in zip(a, b))


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['canvas']) == CANVAS and tuple(registration['anchor']) == ANCHOR, 'registration drifted'
assert registration['scale'] == SCALE, 'registration drifted'
assert registration['timelines']['stand'] == [
    ['idle', 540], ['draw', 90], ['stand-sweep', 70], ['stand-finish', 70],
    ['stow', 60], ['idle', 790]], 'stand timeline drifted'
assert registration['timelines']['crouch'] == [
    ['crouch', 540], ['rise', 90], ['rise-sweep', 70], ['rise-finish', 70],
    ['rise-stow', 60], ['upright', 790]], 'crouch timeline drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['officer']) in (BASE, BASE + len(ACTION) + len(FINISH)), \
    'the officer set does not end at the registered crouching uppercut'
assert 'batonUpper' in combat['moves'], 'the crouching uppercut move is missing'

# The approved end drawing is the standing idle stance the game already ships:
# the wide handoff canvas is the same art at the shared ground anchor.
handoff_idle = Image.open(source_dir / 'frames/idle.png').convert('RGBA')
assert handoff_idle.size == CANVAS
registered_idle = Image.open(runtime_dir / 'officer-0.webp').convert('RGBA')
offset = ANCHOR[0] - manifest['officer'][0]['anchorX']
assert same_visible(handoff_idle.crop((offset, 0, offset + registered_idle.width, CANVAS[1])), registered_idle), \
    'the handoff idle stance differs from the registered idle cel'
# The draw and the closing stow are the same approved drawings the baton single
# already ships, which keeps one baton registration across the family.
for name, pose in (('draw', 21), ('stow', 23)):
    reference = Image.open(runtime_dir / f'officer-{pose}.webp').convert('RGBA')
    assert Image.open(source_dir / f'frames/{name}.png').convert('RGBA').tobytes() == reference.tobytes(), \
        f'the handoff {name} differs from the registered officer-{pose}'

footprint = soles(Image.open(source_dir / 'frames/draw.png').convert('RGBA'))

records = []
measured = {}
for name, source_name, pose in ACTION + FINISH:
    relative = f'frames/{source_name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[f'./{relative}'] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    # The registered measurement of the approved cel: the alpha extent matches
    # within the one-pixel antialiasing fringe of the two thresholds.
    for approved, ours in zip(registered_bbox(source_name), drawn_bbox(original)):
        assert abs(approved - ours) <= 1.2, f'{name} registration bbox drifted: {approved} vs {ours}'
    # Both grounded feet keep one planted footprint through the whole action.
    assert soles(original) == footprint, f'{name} moved a planted foot'
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    px = alpha(decoded)
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if px[x, y] >= 128)
    assert -4 <= ANCHOR[1] - lowest <= 1, f'{name} sole at {ANCHOR[1] - lowest}px from the anchor'
    top = crown(decoded)
    measured[pose] = envelopes(decoded)
    records.append(dict(key='officer', index=pose, id=f'baton-upper-stand-{name}',
                        source=f'handoff/precinct-graphics/baton-uppercuts/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest,
                        sole_footprint=[list(span) for span in soles(decoded).values()],
                        measured_crown=top,
                        envelopes=measured[pose]))
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][pose] == FRAME, f'manifest entry {pose} drifted'

assert len(manifest['officer']) == BASE + len(ACTION) + len(FINISH)
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
stand_boxes = [measured[pose] for _, _, pose in ACTION + FINISH]
combat['geometry']['officerBatonUpperStand'] = stand_boxes

# The shipped standing launcher: the four approved action drawings keep their
# visual durations, the idle stance is the recovery tail, and stand-sweep is the
# only active contact. The measured baton tip of that pose bounds the zone inside
# the standing uppercut's high band.
sweep = Image.open(source_dir / 'frames/stand-sweep.png').convert('RGBA')
tip_forward, tip_height = forward_tip(sweep)
sweep_crown = crown(sweep)
active_hit = [dict(left=55, bottom=HIGH_FLOOR, right=tip_forward, top=sweep_crown)]
assert active_hit[0]['bottom'] <= tip_height <= active_hit[0]['top'], 'the active zone must cover the measured baton tip'
assert abs(tip_forward - registered_bbox('stand-sweep')[2]) <= 1.2, 'the contact tip must be the registered forward extent'
phases = ['windup', 'active', 'settle', 'recovery', 'recovery']
poses = [pose for _, _, pose in ACTION + FINISH]
durations = DURATIONS + [RECOVERY_HOLD]
cels = []
for index, pose in enumerate(poses):
    cels.append(dict(phase=phases[index], duration=durations[index], pose=pose,
                     hit=active_hit if phases[index] == 'active' else [], hurt=stand_boxes[index]))
# The standing uppercut's guard and launch conventions: the overhead line is
# guarded by any held block and the clean hit launches; the animation stays planted.
move = dict(damage=25, level='high', push=160, hitstun=0.6, stop=[0.07, 0.1],
            reaction='launch', lift=620, cels=cels)
assert abs(sum(cel['duration'] for cel in cels) - 0.47) < 1e-9
assert [cel['pose'] for cel in cels] == [32, 33, 34, 35, 36]
combat['moves']['batonUpperStand'] = move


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


def move_block(move, kind):
    """The move block in the catalog's authored style."""
    head = [f'    "{kind}": {{']
    for key in ('damage', 'level', 'push', 'hitstun'):
        head.append(f'      "{key}": {line(move[key])},')
    head.append(f'      "stop": {line(move["stop"])},')
    for key in ('reaction', 'lift'):
        head.append(f'      "{key}": {line(move[key])},')
    head.append('      "cels": [')
    cels = [f'        {line(cel)},' for cel in move['cels']]
    cels[-1] = cels[-1].rstrip(',')
    return '\n'.join(head + cels + ['      ]', '    },'])


def splice_move(text, kind, after):
    block = move_block(move, kind)
    pattern = re.compile(rf'^    "{kind}": \{{\n.*?^    \}},$', re.MULTILINE | re.DOTALL)
    if pattern.search(text):
        return pattern.sub(lambda _: block, text, count=1)
    anchor = re.search(rf'^    "{after}": \{{$', text, re.MULTILINE)
    assert anchor, f'the {after} move block is missing'
    end = text.index('\n    },', anchor.end()) + len('\n    },')
    return text[:end] + '\n' + block + text[end:]


text = combat_path.read_text()
text = splice_line(text, 'officerBatonUpperStand', stand_boxes, 'officerBatonUpper')
text = splice_move(text, 'batonUpperStand', 'batonUpper')
combat_path.write_text(text)

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer standing baton uppercut: five sources certified, lossless WebP pixel-exact, both soles planted,')
print(f'measured envelopes at scale {SCALE}; contact tip at {tip_forward:.1f}px / {tip_height:.1f}px, crown {sweep_crown:.1f}px')
