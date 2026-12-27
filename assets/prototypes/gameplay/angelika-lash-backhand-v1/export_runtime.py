"""Export Angelika's approved Lash Backhand to the fight runtime (#1186).

The whip-v1 handoff at 080badcaa6caa463d7c6927c63aac35d1eea69b3 pins the approved
whip kit shared with Overhead Crack (#1185). Lash Backhand — «Наотмашь» / standing
Back + Heavy (#1186) — uses the reused base-kit idle-a closing stance, the b-load
hip load and gather, the b-back shoulder-turn windup and the b-strike contact and
tip-drop drawing. Each attack drawing keeps the handoff's own anchor and scale,
so the cels render at the base kit's physical standing size while both supports
stay on the kit's ground line.

The whip itself is not drawn into the cels: the runtime renders the handle and
the fixed-length lash from `src/fight/angelika-whip.ts` through the shared
`WHIP_CLIPS` backhand registration. The single active contact zone is the
authored tip region of backhand crack step 4, and `contact_scene` is that
authored tip in raw (uncalibrated) units.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import math
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/whip-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
combat_path = project / 'scene-lab/src/fight/combat-data.json'
manifest_path = runtime_dir / 'manifest.json'

SOURCE_REVISION = '080badcaa6caa463d7c6927c63aac35d1eea69b3'
SET_ORDER = ['idle-a', 'b-load', 'b-back', 'b-strike']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
MOVE_KEY = 'angelikaLashBackhand'
PREVIOUS_KEY = 'angelikaOverheadCrack'
RUNTIME_PREFIX = 'angelika-lash-backhand'
CONTACT_POSE = 'b-strike'

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
records = []


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


def transparent_count(im: Image.Image) -> int:
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


def last_solid_row(im: Image.Image) -> int:
    alpha = im.getchannel('A')
    width, height = im.size
    return max(y for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128)


def measured_box(im: Image.Image, anchor, scale, lo, hi, ground=False):
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = [(x - ax) * scale for x in range(width) if alpha.getpixel((x, y)) > 0]
            if row:
                xs += [min(row), max(row) + scale]
    if not xs:
        return None
    return dict(left=round(min(xs), 1), bottom=round(0.0 if ground else lo, 1), right=round(max(xs), 1), top=round(hi, 1))


def pose_bounds(bbox, anchor, scale):
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def verify_source(name: str):
    path = handoff / f'poses/{name}.png'
    digest = sha256(path)
    assert digest == sums[f'poses/{name}.png'], f'{name} does not match the pinned checksum'
    assert path.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return path, Image.open(path).convert('RGBA'), digest


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'{RUNTIME_PREFIX}-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the soles on the ground line ({sole})'
    alpha = original.getchannel('A')
    points_y = [y for y in range(height) if any(alpha.getpixel((x, y)) > 0 for x in range(width))]
    crown = (ay - min(points_y)) * scale
    bottom = (ay - max(points_y)) * scale
    splits = [bottom + (crown - bottom) * k / BANDS for k in range(BANDS + 1)]
    hurt = [measured_box(decoded, item['anchor'], scale, lo, hi, ground=band == 0)
            for band, (lo, hi) in enumerate(zip(splits, splits[1:]))]
    assert all(hurt), f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    return dict(
        key=MOVE_KEY, index=index, id=f'{RUNTIME_PREFIX}-{name}', pose=name,
        source=f'handoff/fighters/angelika/whip-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{RUNTIME_PREFIX}-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=round(crown, 1), hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        nativeFacing=item['nativeFacing'],
        grip=item.get('grip'),
    )


for relative in ['gifs/backhand.gif', 'gifs/backhand-slow.gif', 'audit/whip-detail.jpg', 'source/b.png', 'source/b-strike.png']:
    assert sha256(handoff / relative) == sums[relative], f'{relative} does not match the pinned checksum'

records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

idle = records[0]
base_runtime = runtime_dir / 'angelika-0.webp'
assert idle['runtime_sha256'] == sha256(base_runtime), 'the reused idle cel is byte-identical to the base runtime drawing'

# The approved crack step and tip zone: the last quarter of backhand step 4's
# authored lash arc plus a 12 wu pad, in raw (uncalibrated) ledger units, exactly
# matching `whipTipZoneRaw('backhand', 4, grip)` in `src/fight/angelika-whip.ts`.
paths = json.loads((handoff / 'whip-paths.json').read_text())
calibration = registration['previewStandCalibration']
curve = calibration['stand']
previews_per_world = paths['previewPixelsPerWorldUnit']
crack_index = next(i for i, step in enumerate(json.loads((handoff / 'timeline.json').read_text())['backhand'])
                   if step['step']['shape'] == 'hit')
assert crack_index == 4
crack_step = paths['paths']['backhand'][crack_index]
assert crack_step['lashRelativeToGrip'], 'the crack step carries the lash'


def curve_value(u: float) -> float:
    knots, heights, slopes = curve['uKnots'], curve['hKnots'], curve['slopes']
    for index in range(3):
        if u <= knots[index + 1]:
            return heights[index] + (u - knots[index]) * slopes[index]
    return heights[3] + (u - knots[3]) * slopes[3]


def curve_inverse(h: float) -> float:
    knots, heights, slopes = curve['uKnots'], curve['hKnots'], curve['slopes']
    for index in range(3):
        if h <= heights[index + 1]:
            return knots[index] + (h - heights[index]) / slopes[index]
    return knots[3] + (h - heights[3]) / slopes[3]


strike = frames[CONTACT_POSE]
grip_x = (strike['grip'][0] - strike['anchor'][0]) * strike['scale'] * calibration['xScale']
grip_h = curve_value((strike['anchor'][1] - strike['grip'][1]) * strike['scale'])
lash = [(p[0] / previews_per_world, -p[1] / previews_per_world) for p in crack_step['lashRelativeToGrip']]
arc = [0.0]
for i in range(1, len(lash)):
    arc.append(arc[-1] + math.hypot(lash[i][0] - lash[i - 1][0], lash[i][1] - lash[i - 1][1]))
cut = arc[-1] * 0.75
outer = [p for p, a in zip(lash, arc) if a >= cut]
pad = 12
hit_zone = dict(
    left=round((grip_x + min(p[0] for p in outer) - pad) / calibration['xScale'], 1),
    bottom=round(curve_inverse(grip_h + min(p[1] for p in outer) - pad), 1),
    right=round((grip_x + max(p[0] for p in outer) + pad) / calibration['xScale'], 1),
    top=round(curve_inverse(grip_h + max(p[1] for p in outer) + pad), 1),
)
tip_px = crack_step['lashRelativeToGrip'][-1]
tip_world_x = grip_x + tip_px[0] / previews_per_world
tip_world_h = grip_h - tip_px[1] / previews_per_world
tip = dict(x=round(tip_world_x / calibration['xScale'], 1), height=round(curve_inverse(tip_world_h), 1))

# Catalog cels from approved `timeline.json` backhand steps 1..7 (the opening
# stance step 0 is idle, as in #1185): hip load, shoulder turn, hand leads, the
# single active torso crack, inert tip-drop recoil, hip gather and stance return.
timeline = json.loads((handoff / 'timeline.json').read_text())['backhand']
assert timeline[0]['step']['cel'] == 'idle-a'
phases = ['windup', 'windup', 'windup', 'active', 'settle', 'recovery', 'recovery']
assert len(timeline) - 1 == len(phases)
move = dict(
    damage=14, level='mid', push=36, hitstun=0.42, stop=[0.055, 0.085], reaction='heavy', lift=0,
    cels=[
        dict(phase=phase, duration=round(timeline[i + 1]['step']['ms'] / 1000, 3), pose=SET_ORDER.index(timeline[i + 1]['step']['cel']),
             hit=[hit_zone] if phase == 'active' else [], hurt=[])
        for i, phase in enumerate(phases)
    ],
)
assert sum(c['duration'] for c in move['cels'] if c['phase'] == 'windup') == 0.33
assert [c['hit'] for c in move['cels']].count([]) == len(move['cels']) - 1

contact = next(record for record in records if record['pose'] == CONTACT_POSE)
contact['hit'] = move['cels'][3]['hit']
contact['contact_scene'] = tip
assert hit_zone['left'] <= tip['x'] <= hit_zone['right'], 'the authored tip zone covers the derived lash tip'
assert hit_zone['bottom'] <= tip['height'] <= hit_zone['top'], 'the authored tip zone covers the derived lash tip'

for cel in move['cels']:
    cel['hurt'] = records[cel['pose']]['hurt']

text = combat_path.read_text()
assert f'"{MOVE_KEY}"' not in text, 'the move is not yet in the ledger'
geometry_line = '    "%s": [%s],\n' % (MOVE_KEY, ','.join(
    json.dumps(record['hurt'], separators=(',', ':')) for record in records))
geometry_anchor = re.search(r'^    "%s": \[\[.*\]\],\n' % PREVIOUS_KEY, text, re.M)
assert geometry_anchor, 'the previous geometry entry is present'
text = text[:geometry_anchor.end()] + geometry_line + text[geometry_anchor.end():]

move_line = '    "%s":%s,\n' % (MOVE_KEY, json.dumps(move, separators=(',', ':')))
move_anchor = re.search(r'^    "%s":\{.*\},\n' % PREVIOUS_KEY, text, re.M)
assert move_anchor, 'the previous move entry is present'
text = text[:move_anchor.end()] + move_line + text[move_anchor.end():]
combat_path.write_text(text)

manifest = json.loads(manifest_path.read_text())
assert MOVE_KEY not in manifest
ordered = {}
for key, value in manifest.items():
    ordered[key] = value
    if key == PREVIOUS_KEY:
        ordered[MOVE_KEY] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(ordered, indent=2, ensure_ascii=False) + '\n')

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print(f'wrote {len(records)} records, hit zone {hit_zone}, tip {tip}')
