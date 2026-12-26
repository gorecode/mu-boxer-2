"""Export Angelika's approved Last Dance ankle hook to the fight runtime (#1188).

The ankle-hook-v2 handoff at 48c450fe36382c64204b782a6417c97dab5f8c03 (branch
`feature/angelika-ankle-hook-v1-handoff`, staged against
9aacf2122a4fcd667e7bdc9c0139f4562f6b6061) pins the corrected v2 pack. Last Dance
— «Последний танец» / standing Down → Back + Heavy — registers three drawings:
the reused base-kit idle-a, the new low `cast` key and the already approved
whip `b-load` gather the tug reuses with its exact PNG and native registration.
The whip itself is not drawn into the cels: the runtime renders the handle, the
fixed-length lash and the closed ankle ring from the authored timeline paths.

This script verifies the pinned package, exports the one new drawing, measures
every hurt envelope, derives the authored whip steps and the low catch zone,
and writes the manifest entry, the generated path module and the combat ledger.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import math
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/ankle-hook-v2'
runtime_dir = project / 'scene-lab/public/art/fight'
combat_path = project / 'scene-lab/src/fight/combat-data.json'
manifest_path = runtime_dir / 'manifest.json'
paths_module = project / 'scene-lab/src/fight/angelika-last-dance-paths.ts'

SOURCE_REVISION = '48c450fe36382c64204b782a6417c97dab5f8c03'
MOVE_KEY = 'angelikaLastDance'
RUNTIME_PREFIX = 'angelika-last-dance'
SET_ORDER = ['idle-a', 'cast', 'b-load']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
HANDLE_LENGTH_PX = 11.0
LASH_LENGTH_PX = 195.0
LASH_TOLERANCE_PX = 0.5
CONTACT_POSE = 'cast'
CATCH_STEP = 3

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
timeline = json.loads((handoff / 'timeline.json').read_text())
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
        source=f'handoff/fighters/angelika/ankle-hook-v2/poses/{name}.png',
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


for relative in sorted(sums):
    assert sha256(handoff / relative) == sums[relative], f'{relative} does not match the pinned checksum'

records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The reused drawings are the exact approved base-kit idle and whip b-load
# gather: the exported pixels and their registrations must match the runtime
# drawings those slots already draw.
manifest = json.loads(manifest_path.read_text())
reuse = {'idle-a': ('angelika', 0), 'b-load': ('angelikaOverheadCrack', 3)}
for record in records:
    if record['pose'] not in reuse:
        continue
    source_set, source_index = reuse[record['pose']]
    source_frame = manifest[source_set][source_index]
    assert source_frame == record['registration'], f"{record['pose']}: registration differs from {source_set}[{source_index}]"
    source_image = Image.open(runtime_dir / f"{'angelika' if source_set == 'angelika' else 'angelika-overhead-crack'}-{source_index}.webp").convert('RGBA')
    assert source_image.tobytes() == Image.open(project / record['runtime']).convert('RGBA').tobytes(), \
        f"{record['pose']}: the exported drawing differs from the reused runtime drawing"

calibration = registration['previewStandCalibration']
curve = calibration['stand']
x_scale = calibration['xScale']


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


# The authored whip steps of the approved hit preview: the lash relative to the
# acting hand and the closed ankle ring relative to the lash tip.
previews_per_world = timeline['previewPixelsPerWorldUnit']
steps = []
for index, entry in enumerate(timeline['clips']['ankle-hook-hit']):
    step = entry['step']
    if 'path' not in entry:
        steps.append(None)
        continue
    grip = entry['grip']
    axis = entry['handleAxis']
    path = entry['path']
    handle_end = [grip[0] + axis[0] * HANDLE_LENGTH_PX, grip[1] + axis[1] * HANDLE_LENGTH_PX]
    assert math.dist(handle_end, path[0]) <= 0.05, f'step {index}: the lash starts at the handle end'
    arc = sum(math.dist(path[i - 1], path[i]) for i in range(1, len(path)))
    ring = entry.get('ring') or []
    if ring:
        assert math.dist(ring[0], path[-1]) <= 0.05, f'step {index}: the ring starts at the lash tip'
        # The caught steps spend the rest of the fixed lash on the closed ankle loop.
        arc += sum(math.dist(ring[i - 1], ring[i]) for i in range(1, len(ring)))
    assert abs(arc - LASH_LENGTH_PX) <= LASH_TOLERANCE_PX, f'step {index}: lash arc {arc}'
    lash = [[round(point[0] - grip[0], 4), round(point[1] - grip[1], 4)] for point in path]
    if ring:
        ring = [[round(point[0] - path[-1][0], 4), round(point[1] - path[-1][1], 4)] for point in ring]
    steps.append({'handleAxis': [round(axis[0], 6), round(axis[1], 6)], 'lash': lash, **({'ring': ring} if ring else {})})


def ts_point(point) -> str:
    return f'[{point[0]}, {point[1]}]'


def ts_step(step) -> str:
    if step is None:
        return 'null'
    parts = [f'handleAxis: {ts_point(step["handleAxis"])}',
             f'lash: [{", ".join(ts_point(point) for point in step["lash"])}]']
    if 'ring' in step:
        parts.append(f'ring: [{", ".join(ts_point(point) for point in step["ring"])}]')
    return '{\n      ' + ',\n      '.join(parts) + ',\n    }'


# The calibrated world position of the caught ankle for every caught step,
# relative to the acting fighter's model root: the lash tip plus the ring centre.
ankles = {}
for index in (3, 4, 5):
    entry = timeline['clips']['ankle-hook-hit'][index]
    frame = frames[entry['step']['cel']]
    grip = entry['grip']
    path = entry['path']
    ring_points = entry['ring']
    grip_world_x = (frame['grip'][0] - frame['anchor'][0]) * frame['scale'] * calibration['xScale']
    grip_world_h = curve_value((frame['anchor'][1] - frame['grip'][1]) * frame['scale'])
    tip = [grip_world_x + (path[-1][0] - grip[0]) / previews_per_world,
           grip_world_h - (path[-1][1] - grip[1]) / previews_per_world]
    centre = [sum(point[0] for point in ring_points) / len(ring_points),
              sum(point[1] for point in ring_points) / len(ring_points)]
    ankles[index] = [round(tip[0] + (centre[0] - path[-1][0]) / previews_per_world, 3),
                     round(tip[1] - (centre[1] - path[-1][1]) / previews_per_world, 3)]

paths_module.write_text(
    'import type { WhipStepPath } from \'./angelika-whip.ts\';\n'
    '\n'
    '/**\n'
    ' * Authored Last Dance whip steps (#1188), generated by\n'
    ' * `assets/prototypes/gameplay/angelika-last-dance-v1/export_runtime.py` from the\n'
    ' * pinned `handoff/fighters/angelika/ankle-hook-v2/timeline.json` at\n'
    f' * {SOURCE_REVISION}.\n'
    ' *\n'
    ' * One entry per approved preview timeline step: the lash polyline relative to the\n'
    ' * acting hand and, on the caught steps, the closed ankle ring relative to the lash\n'
    ' * tip. Preview pixels, image y axis pointing down, exactly as authored.\n'
    ' */\n'
    'export const LAST_DANCE_STEPS: readonly (WhipStepPath | null)[] = [\n'
    + ''.join(f'    {ts_step(step)},\n' for step in steps)
    + '];\n'
    + '\n'
    + '/**\n'
    + ' * Calibrated world position `[forward, up]` of the caught ankle of every caught\n'
    + ' * step, relative to the acting fighter\'s model root: the lash tip plus the ring\n'
    + ' * centre. The simulation aligns the caught rival to these points.\n'
    + ' */\n'
    + 'export const LAST_DANCE_ANKLES: Readonly<Record<number, readonly [number, number]>> = {\n'
    + ''.join(f'  {index}: [{point[0]}, {point[1]}],\n' for index, point in sorted(ankles.items()))
    + '};\n'
)

# The authored low catch zone of the caught ankle in raw (uncalibrated) units.
cast = frames[CONTACT_POSE]
cast_record = next(record for record in records if record['pose'] == CONTACT_POSE)
catch = steps[CATCH_STEP]
ring = catch['ring']
ring_centre = [sum(point[0] for point in ring) / len(ring), sum(point[1] for point in ring) / len(ring)]
ring_half = [(max(point[0] for point in ring) - min(point[0] for point in ring)) / 2,
             (max(point[1] for point in ring) - min(point[1] for point in ring)) / 2]
ankle_world = ankles[CATCH_STEP]
pad = 12
zone = dict(
    left=round((ankle_world[0] - ring_half[0] / previews_per_world - pad) / x_scale, 1),
    right=round((ankle_world[0] + ring_half[0] / previews_per_world + pad) / x_scale, 1),
    bottom=round(curve_inverse(ankle_world[1] - ring_half[1] / previews_per_world - pad), 1),
    top=round(curve_inverse(ankle_world[1] + ring_half[1] / previews_per_world + pad), 1),
)
cast_record['contact_scene'] = dict(x=round(ankle_world[0] / x_scale, 1), height=round(curve_inverse(ankle_world[1]), 1))
cast_record['hit'] = [zone]
cast_record['contact_scene'] = dict(x=round(ankle_world[0] / x_scale, 1), height=round(curve_inverse(ankle_world[1]), 1))

# The manifest entry: the reused slots carry the registration of the drawings
# they draw, the new cast slot its own approved registration.
manifest_text = manifest_path.read_text()
entry = [
    manifest['angelika'][0],
    cast_record['registration'],
    manifest['angelikaOverheadCrack'][3],
]
entry_text = json.dumps(entry, indent=2)
entry_text = '\n'.join(('  ' + line) if index else line for index, line in enumerate(entry_text.splitlines()))
entry_text = f'  "{MOVE_KEY}": {entry_text.lstrip()}\n'
if f'"{MOVE_KEY}"' in manifest_text:
    manifest_text = re.sub(r'^  "%s": \[.*\n  \]\n' % MOVE_KEY, entry_text, manifest_text, flags=re.M | re.S)
else:
    close = manifest_text.rstrip()
    assert close.endswith('}')
    manifest_text = close[:-1].rstrip() + ',\n' + entry_text + '}\n'
manifest_path.write_text(manifest_text)
reloaded = json.loads(manifest_path.read_text())
assert reloaded[MOVE_KEY] == entry, "the manifest entry does not match the registered slots"

# The simulation ledger carries the measured envelope of every drawing.
text = combat_path.read_text()
geometry_line = '    "%s": [%s],\n' % (MOVE_KEY, ','.join(
    json.dumps(record['hurt'], separators=(',', ':')) for record in records))
geometry_match = re.search(r'^    "%s": \[\[.*\]\],\n' % MOVE_KEY, text, re.M)
assert geometry_match, 'the geometry entry is missing from the combat ledger'
text = text[:geometry_match.start()] + geometry_line + text[geometry_match.end():]

combat = json.loads(text)
move = combat['moves'][MOVE_KEY]
for cel in move['cels']:
    cel['hurt'] = records[cel['pose']]['hurt']
for cel in move['cels']:
    if cel['phase'] == 'active':
        cel['hit'] = [zone]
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
print(f'wrote {len(records)} records, {len(steps)} authored steps, catch zone {zone}')
print(f'ankle world offset {round(ankle_world[0], 2)} x, {round(ankle_world[1], 2)} height')
