"""Export Grandma's Umbrella Poke special («Укол зонтом», #1140) to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins
Umbrella Poke. Three approved character drawings form the registered clip —
the fixed closed-umbrella ready pose, the stepping press pose and the full
horizontal tip-thrust pose — while the existing shared closed umbrella prop
(`scene-lab/public/art/fight/umbrella-closed.webp`) stays the separate owned
prop image. Runtime art is lossless WebP; the character frames keep the
handoff anchors and scales (the #1134 runtime calibration multiplies every
Grandma frame by 1.35). The tip-only mid contact zone is measured from the
closed umbrella tip socket on the registered thrust grip; the shaft behind
the tip stays outside the strike. The root step-in follows the staged preview
timeline into the monotonic cumulative `advance` contract.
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
POSE_ORDER = ['umb-ready', 'umb-press', 'umb-thrust']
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
props = registration['props']
timeline = json.loads((handoff / 'timeline.json').read_text())
entries = timeline['moves']['umbrella-poke']
assert timeline['camScale'] == PREVIEW_CAMERA
assert [entry['ms'] for entry in entries] == [280, 160, 80, 90, 100, 130, 300]
assert [entry['cel'] for entry in entries] == ['idle-a', 'umb-ready', 'umb-press', 'umb-thrust', 'umb-press', 'umb-ready', 'idle-a']
assert [entry['gear'] for entry in entries] == ['', 'closed', 'closed', 'closed', 'closed', 'closed', '']
assert [entry['pr'] for entry in entries] == [0, 17, 7, 0, 4, 30, 0]
assert entries[3]['effect'] == 'tip'
# The gameplay cels skip the GIF's idle lead-in (280 ms) and tail (300 ms).
assert len(entries) - 2 == len(POSE_ORDER) + 2
# Root step-in derived from the staged timeline positions: ready at 321,
# step at 341, thrust at 372, then recovery settles at 346. The cumulative
# advance contract is monotonic; the retract cels keep the contact lunge's
# achieved forward offset, and the final net step stays at 43.1 raw px.
assert entries[1]['x'] == 321 and entries[2]['x'] == 341 and entries[3]['x'] == 372 and entries[4]['x'] == 354 and entries[5]['x'] == 346
STEP_IN = round((entries[2]['x'] - entries[1]['x']) / PREVIEW_CAMERA, 3)
NET_STEP = round((entries[5]['x'] - entries[1]['x']) / PREVIEW_CAMERA, 3)
assert STEP_IN == 34.483 and NET_STEP == 43.103
ADVANCE = [0.0, STEP_IN, NET_STEP, NET_STEP, NET_STEP]

# Preview prop rotations per gameplay cel (closed umbrella throughout).
PROP_TRACK = [
    dict(prop='closed', rotation=17, bloom=1.0),
    dict(prop='closed', rotation=7, bloom=1.0),
    dict(prop='closed', rotation=0, bloom=1.0),
    dict(prop='closed', rotation=4, bloom=1.0),
    dict(prop='closed', rotation=30, bloom=1.0),
]
assert len(PROP_TRACK) == len(entries) - 2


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
    target = runtime_dir / f'grandma-umbrella-poke-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: approved anchor keeps boots on ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    hurt_bands.append(boxes)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    sockets = item.get('sockets', {})
    record = dict(
        key='grandmaUmbrellaPoke', index=index, id=f'grandma-umbrella-poke-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        source_sheet_sha256=item.get('sourceSheetSha256'),
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-umbrella-poke-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        sockets=dict(grip=sockets['grip'], leadSole=sockets['leadSole']),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if index in (0, 1):
        record['reuse'] = f'grandmaUmbrellaPop[{index}]'
    records.append(record)

# Verify the two shared character drawings match the shipped Umbrella Pop frames.
manifest = json.loads(manifest_path.read_text())
assert manifest['grandmaUmbrellaPop'][0] == records[0]['registration']
assert manifest['grandmaUmbrellaPop'][1] == records[1]['registration']
assert manifest['grandmaUmbrellaPop'][0]['width'] != manifest['grandmaUmbrellaPop'][1]['width']

# The shared closed umbrella prop is already exported and registered by #1139.
prop_item = props['umb-closed']
assert prop_item['file'] == 'props/umb-closed.png'
_, prop_digest = verify_source(prop_item['file'])
assert manifest['umbrellaClosed'][0]['anchorX'] == prop_item['sockets']['grip'][0]
assert manifest['umbrellaClosed'][0]['anchorY'] == prop_item['sockets']['grip'][1]
prop_frame = manifest['umbrellaClosed'][0]
assert prop_frame['width'] * prop_frame['scale'] > 0
prop_preview_scale = prop_item['previewWidth'] / (PREVIEW_CAMERA * prop_frame['width'])
assert abs(round(prop_preview_scale, 8) - round(prop_frame['scale'] / CALIBRATION, 8)) < 1e-7

# The tip-only contact zone: the closed umbrella's tip socket sits on the same
# fixed shaft as the wrist grip of the registered thrust pose (rotation 0).
thrust_item = frames['umb-thrust']
assert entries[3]['pr'] == 0 and entries[3]['gear'] == 'closed'
ax, ay = thrust_item['anchor']
scale = round(thrust_item['scale'], 6)
grip = thrust_item['sockets']['grip']
grip_x = (grip[0] - ax) * scale
grip_h = (ay - grip[1]) * scale
tip_dx = prop_item['sockets']['tip'][0] - prop_item['sockets']['grip'][0]
tip_dy = prop_item['sockets']['tip'][1] - prop_item['sockets']['grip'][1]
tip_x = grip_x + tip_dx * prop_preview_scale
tip_h = grip_h - tip_dy * prop_preview_scale
HIT_ZONE = dict(
    left=round(tip_x - 48.0, 1),
    bottom=round(tip_h - 36.0, 1),
    right=round(tip_x + 12.0, 1),
    top=round(tip_h + 36.0, 1),
)
assert HIT_ZONE == dict(left=326.7, bottom=182.6, right=386.7, top=254.6)
assert abs((tip_x - HIT_ZONE['left']) - 48.0) < 0.06 and abs((HIT_ZONE['right'] - tip_x) - 12.0) < 0.06
assert abs((tip_h - HIT_ZONE['bottom']) - 36.0) < 0.06 and abs((HIT_ZONE['top'] - tip_h) - 36.0) < 0.06
assert HIT_ZONE['left'] > grip_x + 100.0, 'the shaft stays outside the tip-only strike'
assert HIT_ZONE['left'] < tip_x < HIT_ZONE['right']
assert HIT_ZONE['bottom'] < tip_h < HIT_ZONE['top']
# One measured closed-prop shaft, same length and grip attachment for every closed pose.
UMBRELLA_CLOSED_LENGTH_RAW = round(((prop_item['sockets']['tip'][0] - prop_item['sockets']['grip'][0]) ** 2 + (prop_item['sockets']['tip'][1] - prop_item['sockets']['grip'][1]) ** 2) ** 0.5 * prop_preview_scale, 3)
assert 180 < UMBRELLA_CLOSED_LENGTH_RAW < 190

MOVE = dict(
    damage=15, level='mid', push=60, guardPush=28, hitstun=0.46,
    stop=[0.055, 0.085], reaction='heavy', lift=0,
    advance=ADVANCE,
    cels=[
        dict(phase='windup', duration=0.16, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.08, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=2, hit=[HIT_ZONE], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.13, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
assert [sum(c['duration'] for c in MOVE['cels'][:i]) for i in range(6)] == [0.0, 0.16, 0.24, 0.33, 0.43, 0.56]

combat_lines = combat_path.read_text().splitlines()
geometry_line = '    "grandmaUmbrellaPoke": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_line = '    ' + json.dumps({'grandmaUmbrellaPoke': MOVE}, separators=(',', ':'))[1:-1] + ','

existing_geom = [i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPoke": [')]
if existing_geom:
    combat_lines[existing_geom[0]] = geometry_line
else:
    anchor_geom = next(i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPop": [['))
    combat_lines.insert(anchor_geom + 1, geometry_line)

existing_move = [i for i, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPoke": {')]
if existing_move:
    combat_lines[existing_move[0]] = move_line
else:
    moves_start = next(i for i, line in enumerate(combat_lines) if line.startswith('  "moves": {'))
    moves_end = next(i for i in range(moves_start + 1, len(combat_lines)) if combat_lines[i] == '  }')
    last_move = max(i for i in range(moves_start + 1, moves_end) if combat_lines[i].startswith('    "grandma'))
    if not combat_lines[last_move].rstrip().endswith(','):
        combat_lines[last_move] = combat_lines[last_move].rstrip() + ','
    combat_lines.insert(moves_end, move_line.rstrip(','))
combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaUmbrellaPoke'] == hurt_bands
assert combat['moves']['grandmaUmbrellaPoke'] == MOVE

pose_frames = [dict(width=item['registration']['width'], height=item['registration']['height'],
                    anchorX=item['registration']['anchorX'], anchorY=item['registration']['anchorY'],
                    scale=item['registration']['scale']) for item in records]
manifest_lines = manifest_path.read_text().splitlines()
assert manifest_lines[-1] == '}' and manifest_lines[-2] == '  ]', 'manifest tail layout changed'
if not any(line.startswith('  "grandmaUmbrellaPoke": [') for line in manifest_lines):
    manifest_lines[-2] = '  ],'
    body = '  "grandmaUmbrellaPoke": ' + json.dumps(pose_frames, indent=2).replace('\n', '\n  ')
    manifest_lines[-1] = body
    manifest_lines.append('}')
    manifest_path.write_text('\n'.join(manifest_lines) + '\n')
assert json.loads(manifest_path.read_text())['grandmaUmbrellaPoke'] == pose_frames

staging = dict(
    key='previewStaging', id='grandma-umbrella-poke-preview',
    source='handoff/fighters/grandma/specials-v2/timeline.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, previewCamera=PREVIEW_CAMERA, stanceReference='idle-a'),
    gif=dict(game_speed='handoff/fighters/grandma/specials-v2/gifs/umbrella-poke.gif',
             slow='handoff/fighters/grandma/specials-v2/gifs/umbrella-poke-slow.gif',
             left='handoff/fighters/grandma/specials-v2/gifs/umbrella-poke-left.gif',
             frame_review='handoff/fighters/grandma/specials-v2/audit/umbrella-poke.jpg',
             game_speed_sha256=sums['gifs/umbrella-poke.gif'],
             slow_sha256=sums['gifs/umbrella-poke-slow.gif'],
             left_sha256=sums['gifs/umbrella-poke-left.gif'],
             frame_review_sha256=sums['audit/umbrella-poke.jpg']),
    clips=dict(grandmaUmbrellaPoke=dict(label='the Umbrella Poke special', poses=POSE_ORDER,
                                        set='grandmaUmbrellaPoke', indices=list(range(len(POSE_ORDER))))),
    props=dict(umbClosed=dict(set='umbrellaClosed', tint=None, sockets=prop_item['sockets'])),
    propTrack=PROP_TRACK,
    gripSockets=dict(umbReady=thrust_item['sockets'], ready=frames['umb-ready']['sockets'], press=frames['umb-press']['sockets']),
    tip=dict(pose='umb-thrust', gripPose=[grip[0], grip[1]], tipSource=[prop_item['sockets']['tip'][0], prop_item['sockets']['tip'][1]],
             gripRaw=[round(grip_x, 3), round(grip_h, 3)], tipRaw=[round(tip_x, 3), round(tip_h, 3)],
             closedLengthRaw=UMBRELLA_CLOSED_LENGTH_RAW),
    hit=dict(zone=HIT_ZONE, calibrated={k: round(v * CALIBRATION, 3) for k, v in HIT_ZONE.items()}),
    advance=dict(raw=ADVANCE, calibrated=[round(v * CALIBRATION, 3) for v in ADVANCE],
                 timelineX=[entry['x'] for entry in entries[1:6]]),
    timing=dict(windup=0.24, active=0.09, recovery=0.23, total=0.56),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma Umbrella Poke: three character cels exported; shared closed prop; tip zone', HIT_ZONE)
