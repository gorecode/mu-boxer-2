"""Export Angelika's approved Overhead Crack to the fight runtime (#1185).

The whip-v1 handoff at 080badcaa6caa463d7c6927c63aac35d1eea69b3 (branch
`feature/angelika-whip-v1-handoff`, staged against
9aacf2122a4fcd667e7bdc9c0139f4562f6b6061) pins the whole approved whip kit.
The overhead crack — «Хлопок сверху» / neutral standing Heavy (#1185) — is the
four approved drawings registered here: the reused base-kit idle-a opening, the
a-load raise, the a-strike crack and the b-load gather. Each attack drawing
keeps the handoff's own anchor and scale, so the high-resolution cels render at
the same physical world size as the base kit's standing idle, and the rear
support stays on the kit's ground line.

The whip itself is not drawn into the cels: the runtime renders the handle and
the fixed-length lash from `src/fight/angelika-whip.ts`. The active contact zone
is the authored tip region of the crack step, and the recorded `contact_scene`
is that authored tip in raw (uncalibrated) units.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/whip-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '080badcaa6caa463d7c6927c63aac35d1eea69b3'
SET_ORDER = ['idle-a', 'a-load', 'a-strike', 'b-load']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
MOVE_KEY = 'angelikaOverheadCrack'
RUNTIME_PREFIX = 'angelika-overhead-crack'
CONTACT_POSE = 'a-strike'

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
            max(x for x, _ in points) + 1, max(y for _, y in points) + 1]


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
    )


for relative in ['gifs/overhead.gif', 'gifs/overhead-slow.gif', 'audit/whip-detail.jpg', 'source/a.png']:
    assert sha256(handoff / relative) == sums[relative], f'{relative} does not match the pinned checksum'

records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1092 base kit.
idle = records[0]
base_runtime = runtime_dir / 'angelika-0.webp'
assert idle['runtime_sha256'] == sha256(base_runtime), 'the reused idle cel is byte-identical to the base runtime drawing'

# The authored tip contact of the crack step in raw (uncalibrated) units, derived
# from the handoff's own path data and preview calibration: the handle anchor of
# the a-strike drawing plus the last lash point of the crack step.
paths = json.loads((handoff / 'whip-paths.json').read_text())
calibration = registration['previewStandCalibration']
curve = calibration['stand']
previews_per_world = paths['previewPixelsPerWorldUnit']
crack_step = paths['paths']['overhead'][4]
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
tip_px = crack_step['lashRelativeToGrip'][-1]
tip_world_x = grip_x + tip_px[0] / previews_per_world
tip_world_h = grip_h - tip_px[1] / previews_per_world
tip = dict(x=round(tip_world_x / calibration['xScale'], 1), height=round(curve_inverse(tip_world_h), 1))

combat = json.loads(combat_path.read_text())
hit = combat['moves'][MOVE_KEY]['cels'][3]['hit']
assert len(hit) == 1, 'the crack cel carries one authored tip zone'
contact = next(record for record in records if record['pose'] == CONTACT_POSE)
contact['hit'] = hit
contact['contact_scene'] = tip
assert hit[0]['left'] <= tip['x'] <= hit[0]['right'], 'the authored tip zone covers the derived lash tip'
assert hit[0]['bottom'] <= tip['height'] <= hit[0]['top'], 'the authored tip zone covers the derived lash tip'

# The simulation ledger carries the measured envelope of every drawing: the
# geometry table entry and each cel's own hurt envelope are written from the
# measurements above, so drawing, hurt and catalog cel can never diverge.
import re

text = combat_path.read_text()
geometry_line = '    "%s": [%s],\n' % (MOVE_KEY, ','.join(
    json.dumps(record['hurt'], separators=(',', ':')) for record in records))
geometry_match = re.search(r'^    "%s": \[\[.*\]\],\n' % MOVE_KEY, text, re.M)
assert geometry_match, 'the geometry entry is missing from the combat ledger'
text = text[:geometry_match.start()] + geometry_line + text[geometry_match.end():]

move = combat['moves'][MOVE_KEY]
for cel in move['cels']:
    cel['hurt'] = records[cel['pose']]['hurt']
move_line = '    "%s":%s,\n' % (MOVE_KEY, json.dumps(move, separators=(',', ':')))
move_match = re.search(r'^    "%s":\{.*\},\n' % MOVE_KEY, text, re.M)
assert move_match, 'the move entry is missing from the combat ledger'
text = text[:move_match.start()] + move_line + text[move_match.end():]
combat_path.write_text(text)

combat = json.loads(text)
assert combat['geometry'][MOVE_KEY] == [record['hurt'] for record in records]
for cel in combat['moves'][MOVE_KEY]['cels']:
    record = records[cel['pose']]
    assert record['hurt'] == cel['hurt'], f"{record['pose']}: the catalog cel hurt equals the measured envelope"

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print(f'wrote {len(records)} records')
