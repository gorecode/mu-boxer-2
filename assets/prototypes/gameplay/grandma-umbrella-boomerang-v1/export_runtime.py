"""Export Grandma's Umbrella Boomerang special («Зонт-бумеранг», #1141) to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins
Umbrella Boomerang. Four approved character drawings form the registered
clip — the throw windup, the release drawing, the catch-ready drawing and the
caught drawing — while the existing shared closed umbrella prop
(`scene-lab/public/art/fight/umbrella-closed.webp`) stays the separate owned
prop image. The action cels are the throw and follow-through; the catch pair
is presentation for the returning umbrella, like Trolley Wrap. Runtime art is
lossless WebP; the character frames keep the handoff anchors and scales (the
#1134 runtime calibration multiplies every Grandma frame by 1.35).

The independent returning-route tuning lives in
`combatData.projectile.umbrellaBoomerang`. Its launch and catch points are
computed from the registered hand grip sockets and the shared closed-prop
center socket, so the hand prop, the flying prop and the caught prop share
one visual identity. The shallow outbound arc and visibly higher return lane
are projected from the pinned preview timeline and calibrated into the game
camera so a standing Boxer's torso and head can be met on the outbound and
return legs respectively.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import math

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/grandma/specials-v2'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c'
CALIBRATION = 1.35
PREVIEW_CAMERA = 0.58
POSE_ORDER = ['umb-throw-load', 'umb-throw-send', 'umb-throw-catch', 'umb-press']
BAND_EDGES = [0.0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0
# Decoded staging boards render the authored prop y with a constant preview
# offset; the world arc below is calibrated into gameplay lanes.
STAGING_Y_OFFSET = 96
HEIGHT_SCALE = 0.72
FLOOR = 551


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
props = registration['props']
timeline = json.loads((handoff / 'timeline.json').read_text())
entries = timeline['moves']['umbrella-boomerang']
assert timeline['camScale'] == PREVIEW_CAMERA
assert timeline['referenceDirection'] == 'right'
assert [entry['ms'] for entry in entries] == [270, 160, 60, 60, 70, 80, 70, 90, 80, 80, 80, 60, 100, 320]
assert [entry['cel'] for entry in entries] == [
    'idle-a', 'umb-throw-load', 'umb-throw-send', 'umb-throw-send', 'idle-a', 'idle-a',
    'idle-a', 'idle-a', 'idle-a', 'idle-a', 'umb-throw-catch', 'umb-throw-catch', 'umb-press', 'idle-a',
]
assert [entry['gear'] for entry in entries] == [
    '', 'closed', 'closed', 'air-umb', 'air-umb', 'air-umb', 'air-umb',
    'air-umb', 'air-umb', 'air-umb', 'air-umb', 'closed', 'closed', '',
]
assert [entry['pr'] for entry in entries] == [0, 158, 16, -38, -115, -190, -273, -345, -422, -500, -580, 12, 12, 0]
assert entries[5]['effect'] == 'impact'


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


def verify_source(rel_file: str):
    source = handoff / rel_file
    digest = sha256(source)
    assert digest == sums[rel_file], f'{rel_file} is not the pinned handoff file'
    return source, digest


records = []
hurt_bands = []
for index, name in enumerate(POSE_ORDER):
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'grandma-umbrella-boomerang-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: approved anchor keeps boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    hurt_bands.append(boxes)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    sockets = item.get('sockets', {})
    record = dict(
        key='grandmaUmbrellaBoomerang', index=index, id=f'grandma-umbrella-boomerang-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        source_sheet_sha256=item.get('sourceSheetSha256'),
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-umbrella-boomerang-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        sockets=dict(grip=sockets['grip']),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if index == 2:
        record['reuse'] = 'grandmaTrolleyWrap[2] umb-throw-catch'
    if index == 3:
        record['reuse'] = 'grandmaUmbrellaPop[1] umb-press'
    records.append(record)

# The shared closed prop stays #1139's one image and registration.
manifest = json.loads(manifest_path.read_text())
prop_item = props['umb-closed']
assert prop_item['file'] == 'props/umb-closed.png'
_, prop_digest = verify_source(prop_item['file'])
prop_frame = manifest['umbrellaClosed'][0]
assert prop_frame['anchorX'] == prop_item['sockets']['grip'][0]
assert prop_frame['anchorY'] == prop_item['sockets']['grip'][1]
assert prop_frame['scale'] == 0.37491321
assert manifest['grandmaTrolleyWrap'][2] == records[2]['registration']
assert manifest['grandmaUmbrellaPop'][1] == records[3]['registration']


def prop_center(ahead: float, height: float, pose_name: str, rotation: float):
    """World center socket of the closed prop held at a pose grip with the handoff rotation."""
    frame = frames[pose_name]
    ax, ay = frame['anchor']
    scale = round(frame['scale'], 6)
    grip = frame['sockets']['grip']
    grip_x = (grip[0] - ax) * scale * CALIBRATION
    grip_h = (ay - grip[1]) * scale * CALIBRATION
    cdx = (prop_item['sockets']['center'][0] - prop_item['sockets']['grip'][0]) * prop_frame['scale']
    cdy = (prop_item['sockets']['center'][1] - prop_item['sockets']['grip'][1]) * prop_frame['scale']
    theta = math.radians(-rotation)
    rx = math.cos(theta) * cdx - math.sin(theta) * cdy
    ry = math.sin(theta) * cdx + math.cos(theta) * cdy
    return round(grip_x + rx, 3), round(grip_h - ry, 3)


LAUNCH_AHEAD, LAUNCH_HEIGHT = prop_center(0, 0, 'umb-throw-send', 16)
CATCH_AHEAD, CATCH_HEIGHT = prop_center(0, 0, 'umb-throw-catch', 12)
assert (LAUNCH_AHEAD, LAUNCH_HEIGHT) == (303.615, 347.293)
assert (CATCH_AHEAD, CATCH_HEIGHT) == (290.245, 302.933)

raw = lambda px: px / PREVIEW_CAMERA
cal = lambda px: raw(px) * CALIBRATION


def staged_height(py: float) -> float:
    return round((FLOOR - (py + STAGING_Y_OFFSET)) * CALIBRATION / PREVIEW_CAMERA * HEIGHT_SCALE, 3)


TURN_AHEAD = round(cal(entries[7]['px'] - entries[7]['x']), 3)
assert TURN_AHEAD == 1080.0
TURN_HEIGHT = staged_height(entries[7]['py'])
RETURN_LANE_HEIGHT = staged_height(entries[8]['py'])
RETURN_MID_HEIGHT = staged_height(entries[9]['py'])
RETURN_APPROACH_HEIGHT = staged_height(entries[10]['py'])
assert TURN_HEIGHT == 489.352
assert RETURN_LANE_HEIGHT == 551.359
assert RETURN_MID_HEIGHT == 514.49
assert RETURN_APPROACH_HEIGHT == 429.021

RELEASE = round((entries[1]['ms'] + entries[2]['ms']) / 1000, 3)
assert RELEASE == 0.22
OUTBOUND_TIME = round(sum(entry['ms'] for entry in entries[3:7]) / 1000, 3)
INBOUND_TIME = round(sum(entry['ms'] for entry in entries[7:11]) / 1000, 3)
CATCH_PREP = round(entries[11]['ms'] / 1000, 3)
CATCH_STOP = round(entries[12]['ms'] / 1000, 3)
assert (OUTBOUND_TIME, INBOUND_TIME, CATCH_PREP, CATCH_STOP) == (0.28, 0.33, 0.06, 0.1)
RETURN_SPEED = round(abs(TURN_AHEAD - CATCH_AHEAD) / INBOUND_TIME, 3)
SPIN_RATE = round((entries[2]['pr'] - entries[3]['pr']) / 0.06, 3)
assert SPIN_RATE == 900.0
ADVANCE_RAW = round(raw(entries[2]['x'] - entries[1]['x']), 3)
assert ADVANCE_RAW == 29.31

MOVE = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    advance=[0, ADVANCE_RAW, ADVANCE_RAW],
    cels=[
        dict(phase='windup', duration=round(entries[1]['ms'] / 1000, 3), pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=round(entries[2]['ms'] / 1000, 3), pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=round(entries[3]['ms'] / 1000, 3), pose=1, hit=[], hurt=hurt_bands[1]),
    ],
)
assert [c['duration'] for c in MOVE['cels']] == [0.16, 0.06, 0.06]

TUNING = dict(
    release=RELEASE, ttl=2.5,
    launchAhead=LAUNCH_AHEAD, launchHeight=LAUNCH_HEIGHT,
    launchRotation=16, spinRate=SPIN_RATE,
    turnAhead=TURN_AHEAD, turnHeight=TURN_HEIGHT,
    outboundTime=OUTBOUND_TIME, outboundBow=-25.0,
    returnLaneHeight=RETURN_LANE_HEIGHT, returnMidHeight=RETURN_MID_HEIGHT,
    returnApproachHeight=RETURN_APPROACH_HEIGHT, inboundTime=INBOUND_TIME, returnSpeed=RETURN_SPEED,
    catchAhead=CATCH_AHEAD, catchHeight=CATCH_HEIGHT,
    catchPrep=CATCH_PREP, catchStop=CATCH_STOP,
    radius=55, damage=12, hitstun=0.42, stop=[0.05, 0.075], push=50, guardPush=24,
    level='mid', maxActivePerOwner=1,
)

combat_lines = combat_path.read_text().splitlines()
geometry_line = '    "grandmaUmbrellaBoomerang": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
existing = [i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaBoomerang": [')]
if existing:
    combat_lines[existing[0]] = geometry_line
else:
    anchor_geom = next(i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPoke": [['))
    combat_lines.insert(anchor_geom + 1, geometry_line)

move_line = '    ' + json.dumps({'grandmaUmbrellaBoomerang': MOVE}, separators=(',', ':'))[1:-1] + ','
existing_move = [i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaBoomerang": {')]
if existing_move:
    combat_lines[existing_move[0]] = move_line
else:
    moves_start = next(i for i, line in enumerate(combat_lines) if line.startswith('  "moves": {'))
    moves_end = next(i for i in range(moves_start + 1, len(combat_lines)) if combat_lines[i] == '  }')
    last_move = max(i for i in range(moves_start + 1, moves_end) if combat_lines[i].startswith('    "grandma'))
    if not combat_lines[last_move].rstrip().endswith(','):
        combat_lines[last_move] = combat_lines[last_move].rstrip() + ','
    combat_lines.insert(moves_end, move_line.rstrip(','))

tuning_line = '    "umbrellaBoomerang": ' + json.dumps(TUNING, separators=(',', ':')) + ','
existing_tuning = [i for i, line in enumerate(combat_lines) if line.startswith('    "umbrellaBoomerang": {')]
if existing_tuning:
    combat_lines[existing_tuning[0]] = tuning_line
else:
    bandit_line = next(i for i, line in enumerate(combat_lines) if line.startswith('    "banditWave": {'))
    if not combat_lines[bandit_line].rstrip().endswith(','):
        combat_lines[bandit_line] = combat_lines[bandit_line].rstrip() + ','
    combat_lines.insert(bandit_line + 1, tuning_line.rstrip(','))
combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaUmbrellaBoomerang'] == hurt_bands
assert combat['moves']['grandmaUmbrellaBoomerang'] == MOVE
assert combat['projectile']['umbrellaBoomerang'] == TUNING

pose_frames = [dict(width=item['registration']['width'], height=item['registration']['height'],
                    anchorX=item['registration']['anchorX'], anchorY=item['registration']['anchorY'],
                    scale=item['registration']['scale']) for item in records]
manifest_lines = manifest_path.read_text().splitlines()
assert manifest_lines[-1] == '}' and manifest_lines[-2] == '  ]'
if not any(line.startswith('  "grandmaUmbrellaBoomerang": [') for line in manifest_lines):
    manifest_lines[-2] = '  ],'
    body = '  "grandmaUmbrellaBoomerang": ' + json.dumps(pose_frames, indent=2).replace('\n', '\n  ')
    manifest_lines[-1] = body
    manifest_lines.append('}')
    manifest_path.write_text('\n'.join(manifest_lines) + '\n')
assert json.loads(manifest_path.read_text())['grandmaUmbrellaBoomerang'] == pose_frames

staging = dict(
    key='previewStaging', id='grandma-umbrella-boomerang-preview',
    source='handoff/fighters/grandma/specials-v2/timeline.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, previewCamera=PREVIEW_CAMERA, stagingYOffset=STAGING_Y_OFFSET,
                     heightScale=HEIGHT_SCALE, stanceReference='idle-a'),
    gif=dict(game_speed='handoff/fighters/grandma/specials-v2/gifs/umbrella-boomerang.gif',
             slow='handoff/fighters/grandma/specials-v2/gifs/umbrella-boomerang-slow.gif',
             left='handoff/fighters/grandma/specials-v2/gifs/umbrella-boomerang-left.gif',
             frame_review='handoff/fighters/grandma/specials-v2/audit/umbrella-boomerang.jpg',
             game_speed_sha256=sums['gifs/umbrella-boomerang.gif'],
             slow_sha256=sums['gifs/umbrella-boomerang-slow.gif'],
             left_sha256=sums['gifs/umbrella-boomerang-left.gif'],
             frame_review_sha256=sums['audit/umbrella-boomerang.jpg']),
    clips=dict(grandmaUmbrellaBoomerang=dict(poses=POSE_ORDER, set='grandmaUmbrellaBoomerang',
                                             actionCels=[0, 1, 1], catchPoses=[2, 3])),
    props=dict(umbClosed=dict(set='umbrellaClosed', sockets=prop_item['sockets'])),
    propTrack=[dict(prop='closed', rotation=158, bloom=1.0),
               dict(prop='closed', rotation=16, bloom=1.0),
               None],
    catchTrack=[dict(pose=2, rotation=12), dict(pose=3, rotation=12)],
    launch=dict(pose='umb-throw-send', rotation=16, ahead=LAUNCH_AHEAD, height=LAUNCH_HEIGHT),
    catch=dict(pose='umb-throw-catch', rotation=12, ahead=CATCH_AHEAD, height=CATCH_HEIGHT),
    timeline=dict(worldPoints=[
        dict(cel='umb-throw-send', x=TURN_AHEAD, height=TURN_HEIGHT, phase='turn'),
        dict(cel='idle-a', x=round(cal(entries[8]['px'] - entries[8]['x']), 3),
             height=RETURN_LANE_HEIGHT, phase='return-lane'),
        dict(cel='idle-a', x=round(cal(entries[9]['px'] - entries[9]['x']), 3),
             height=RETURN_MID_HEIGHT, phase='inbound'),
        dict(cel='umb-throw-catch', x=round(cal(entries[10]['px'] - entries[10]['x']), 3),
             height=RETURN_APPROACH_HEIGHT, phase='reach'),
    ]),
    timing=dict(release=RELEASE, outbound=OUTBOUND_TIME, inbound=INBOUND_TIME,
                catchPrep=CATCH_PREP, catchStop=CATCH_STOP, totalAction=0.28),
    tuning=TUNING,
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma Umbrella Boomerang: four character cels exported; shared closed prop; tuning', TUNING)
