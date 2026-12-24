"""Export Grandma's Umbrella Flight («Перелёт на зонте», #1143) to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins the
approved pose drawings, the optional shared open/closed umbrella props and the
staged timeline. Runtime art is lossless WebP; the character frames keep the
handoff anchors and scales (the runtime #1134 calibration multiplies every
Grandma frame by 1.35), while the shared open umbrella prop already registered
by #1139 is reused around the pose grip sockets. The four-pose clip contains
the opening/landing drawing, the airborne drawing and the two return drawings
(closed fold and stance).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/grandma/specials-v2'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c'
CALIBRATION = 1.35
PREVIEW_CAMERA = 0.58
POSE_ORDER = ['flight-land', 'flight-up', 'umb-ready', 'idle-a']
BAND_EDGES = [0.0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
approved = registration['approved']
timeline = json.loads((handoff / 'timeline.json').read_text())
entries = timeline['moves']['umbrella-flight']
assert timeline['camScale'] == PREVIEW_CAMERA
assert len(entries) == 16
assert entries[1]['cel'] == 'flight-land' and entries[1]['gear'] == 'open'
assert entries[10]['cel'] == 'flight-land' and entries[10]['gear'] == 'open'
assert entries[11]['cel'] == 'umb-ready' and entries[11]['gear'] == 'closed'
assert entries[12]['cel'] == 'idle-a' and entries[12]['gear'] == ''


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


def measured_box(im: Image.Image, anchor, scale, lo, hi):
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = [(x - ax) * scale for x in range(width) if alpha.getpixel((x, y)) >= 1]
            if row:
                xs += [min(row), max(row) + scale]
    if not xs:
        return None
    return dict(left=round(min(xs), 1), bottom=round(lo, 1), right=round(max(xs), 1), top=round(hi, 1))


def pose_bounds(bbox, anchor, scale):
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def item_for(pose_name: str) -> dict:
    return frames[pose_name] if pose_name in frames else approved[pose_name]


records = []
hurt_tables = []
for index, name in enumerate(POSE_ORDER):
    item = item_for(name)
    assert item['file'] == f'poses/{name}.png', f'{name}: pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source = handoff / item['file']
    digest = sha256(source)
    assert digest == sums[item['file']], f'{name}: pinned source hash'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'grandma-umbrella-flight-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: boots stay on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    hurt_tables.append(boxes)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    records.append(dict(
        key='grandmaUmbrellaFlight', index=index, id=f'grandma-umbrella-flight-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        source_sheet_sha256=item.get('sourceSheetSha256'),
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-umbrella-flight-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        sockets=dict(item.get('sockets', {})),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    ))

# The timeline heights in preview pixels, projected at the #1134 calibration,
# stay in the ledger as staging reference. The live game camera is tighter than
# the preview stage: the calibrated upright pose plus the overhead canopy spans
# 690 px over the 820 px floor, so the steering band is resolved to fit the full
# silhouette and its floor shadow inside the 900 px logical viewport.
height_world = [round(entry['h'] * CALIBRATION / PREVIEW_CAMERA, 2) for entry in entries]
assert abs(height_world[3] - 132.67) < 0.2
assert abs(height_world[7] - 581.9) < 0.2
LIFTOFF_ALTITUDE = 56
CEILING = 140
FLOOR_ALTITUDE = 20
CLIMB_SPEED = 180

# The four-pose flight clip: 0.13 s open, 0.16 s lift-off/climb, the bounded
# steering cel, the bounded descent, the landing pose and the two return cels.
DURATIONS = [0.13, 0.08, 0.08, 1.2, 0.2, 0.13, 0.1, 0.15]
MOVE_CELS = [
    (0, 'windup', 0), (1, 'windup', 1), (2, 'windup', 1),
    (3, 'active', 1), (4, 'active', 1),
    (5, 'settle', 0), (6, 'recovery', 2), (7, 'recovery', 3),
]
MOVE = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase=phase, duration=DURATIONS[index], pose=pose, hit=[], hurt=hurt_tables[pose])
        for index, phase, pose in MOVE_CELS
    ],
)
FLIGHT_TUNING = dict(
    steerSpeed=700,
    climbSpeed=CLIMB_SPEED,
    ceiling=CEILING,
    floorAltitude=FLOOR_ALTITUDE,
    liftoffAltitude=LIFTOFF_ALTITUDE,
)

manifest = json.loads(manifest_path.read_text())
manifest['grandmaUmbrellaFlight'] = [r['registration'] for r in records]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
assert json.loads(manifest_path.read_text())['grandmaUmbrellaFlight'] == manifest['grandmaUmbrellaFlight']

combat_lines = combat_path.read_text().splitlines()
geometry_line = '    "grandmaUmbrellaFlight": ' + json.dumps(hurt_tables, separators=(',', ':')) + ','
move_line = '    "grandmaUmbrellaFlight": ' + json.dumps(MOVE, separators=(',', ':')) + ','

# Geometry entry before "face".
face_idx = next(i for i, line in enumerate(combat_lines) if line.startswith('    "face": {'))
existing = [i for i, line in enumerate(combat_lines[:face_idx]) if line.strip().startswith('"grandmaUmbrellaFlight": [')]
if existing:
    combat_lines[existing[0]] = geometry_line
else:
    combat_lines.insert(face_idx, geometry_line)

# Flight tuning section before "projectile".
projectile_idx = next(i for i, line in enumerate(combat_lines) if line == '  "projectile": {')
tuning_existing = [i for i, line in enumerate(combat_lines[:projectile_idx]) if line.startswith('  "umbrellaFlight": {')]
tuning_text = '  "umbrellaFlight": ' + json.dumps(FLIGHT_TUNING, separators=(',', ':')) + ','
if tuning_existing:
    combat_lines[tuning_existing[0]] = tuning_text
else:
    combat_lines.insert(projectile_idx, tuning_text)

# Move entry next to the other Grandma specials, before "lightLeft".
light_left_idx = next(i for i, line in enumerate(combat_lines) if line.startswith('    "lightLeft"'))
move_existing = [i for i, line in enumerate(combat_lines[:light_left_idx]) if line.strip().startswith('"grandmaUmbrellaFlight": {')]
if move_existing:
    combat_lines[move_existing[0]] = move_line
else:
    combat_lines.insert(light_left_idx, move_line)

combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaUmbrellaFlight'] == hurt_tables
assert combat['moves']['grandmaUmbrellaFlight'] == MOVE
assert combat['umbrellaFlight'] == FLIGHT_TUNING

staging = dict(
    key='previewStaging',
    id='grandma-umbrella-flight-preview',
    source='handoff/fighters/grandma/specials-v2/timeline.json',
    source_revision=SOURCE_REVISION,
    registration='handoff/fighters/grandma/specials-v2/registration.json',
    calibration=dict(handoffCamScale=PREVIEW_CAMERA, groundScale=CALIBRATION, runtimeGrandmaScale='GRANDMA_SCALE (#1134)'),
    gif=dict(
        game_speed='handoff/fighters/grandma/specials-v2/gifs/umbrella-flight.gif',
        slow='handoff/fighters/grandma/specials-v2/gifs/umbrella-flight-slow.gif',
        left='handoff/fighters/grandma/specials-v2/gifs/umbrella-flight-left.gif',
        frame_review='handoff/fighters/grandma/specials-v2/audit/umbrella-flight.jpg',
        arena_review='handoff/fighters/grandma/specials-v2/audit/umbrella-flight-arena.jpg',
        game_speed_sha256=sums['gifs/umbrella-flight.gif'],
        left_sha256=sums['gifs/umbrella-flight-left.gif'],
        frame_review_sha256=sums['audit/umbrella-flight.jpg'],
    ),
    timelineHeights=height_world,
    props=['umb-open', 'umb-closed'],
    timing=dict(startup=0.29, steer=1.2, descent=0.2, landing=0.13, fold=0.1, stance=0.15),
    tuning=FLIGHT_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')

print(json.dumps({
    'liftoffAltitude': LIFTOFF_ALTITUDE, 'ceiling': CEILING,
    'hurt': hurt_tables, 'timing': staging['timing'], 'tuning': FLIGHT_TUNING,
}, indent=2))
