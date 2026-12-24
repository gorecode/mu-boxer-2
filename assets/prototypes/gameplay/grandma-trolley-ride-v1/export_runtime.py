"""Export Grandma's Trolley Ride special to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins
Trolley Ride («Наезд на тележке», #1137). Three character drawings form the
registered clip and one separate prop drawing carries the tartan trolley: the
reused approved idle-a standing cel, the one-foot cart-mount pose and the
two-foot cart-ride pose. Runtime art is lossless WebP; the character frames keep
the handoff anchors and scales (the #1134 runtime calibration multiplies every
Grandma frame by 1.35), while the prop keeps its own sockets and is calibrated
by the same multiplier from the staged preview width at the shared 0.58 preview
camera. The active low contact zone covers the visible front of the cart at
low-body height, derived from the prop's front edge and low basket silhouette.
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
ledger_path = root / 'runtime-assets.json'

SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c'
CALIBRATION = 1.35
PREVIEW_CAMERA = 0.58
POSES = ['cart-mount', 'cart-ride', 'idle-a']
TROLLEY_POSE_IDS = ['cart-mount', 'cart-ride', 'idle-a']
BAND_EDGES = [0.0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0
# The staged prop anchor offsets measured from the pinned gameplay GIF frames
# (cart-mount, cart-ride and the parked cart beside the recovered stance) at
# the shared 0.58 preview camera. They are authoring-scale world pixels and
# the runtime scales the whole Grandma assembly by the #1134 multiplier.
GEAR_OFFSETS = {'mount': 30.1, 'ride': 12.9, 'free': 57.7}
# The low front contact of the trolley: from the front basket/chassis to the
# cart's measured front edge, at low-body height.
HIT_ZONE = dict(left=120.0, bottom=0.0, right=236.0, top=130.0)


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
entries = timeline['moves']['trolley-ride']
assert timeline['camScale'] == PREVIEW_CAMERA
assert [entry['ms'] for entry in entries] == [280, 170, 100, 80, 70, 70, 90, 100, 130, 320]
assert [entry['cel'] for entry in entries] == ['idle-a', 'cart-mount', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-mount', 'idle-a']
assert [entry['gear'] for entry in entries] == ['', 'cart-mount', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-ride', 'cart-mount', 'cart-free']
assert [entry['effect'] for entry in entries] == ['', '', '', '', '', '', 'impact', '', '', '']
# The gameplay cels skip only the GIF's initial 280 ms idle lead-in; the final
# parked-cart cel stays in the recovery because it carries the cart-free prop.
assert len(entries) == 10
SLIDE_DISTANCE = round((entries[6]['x'] - entries[2]['x']) / PREVIEW_CAMERA, 1)
assert SLIDE_DISTANCE == 334.5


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
for index, name in enumerate(POSES):
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'grandma-trolley-ride-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    hurt_bands.append(boxes)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    sockets = item.get('sockets', {})
    record = dict(
        key='grandmaTrolleyRide', index=index, id=f'grandma-trolley-ride-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-trolley-ride-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if 'reuse' in item:
        record['reuse'] = item['reuse']
    if 'sourceSheetSha256' in item:
        record['source_sheet_sha256'] = item['sourceSheetSha256']
    if sockets:
        record['sockets'] = {key: sockets[key] for key in sorted(sockets)}
    records.append(record)

# The reused idle-a pose equals the shipped base idle-a registration.
base_manifest = json.loads(manifest_path.read_text())
base_idle = base_manifest['grandma'][0]
assert (records[2]['registration']['width'], records[2]['registration']['height'],
        records[2]['registration']['anchorX'], records[2]['registration']['anchorY'],
        records[2]['registration']['scale']) == (base_idle['width'], base_idle['height'], base_idle['anchorX'], base_idle['anchorY'], base_idle['scale'])
assert hurt_bands[2] == json.loads(combat_path.read_text())['geometry']['grandma']

prop_item = props['cart']
assert prop_item['file'] == 'props/cart.png'
source, digest = verify_source(prop_item['file'])
original = Image.open(source).convert('RGBA')
width, height = original.size
target = runtime_dir / 'trolley.webp'
original.save(target, lossless=True, exact=True, method=6)
decoded = Image.open(target).convert('RGBA')
assert decoded.size == (width, height)
assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
preview_scale = prop_item['previewWidth'] / (PREVIEW_CAMERA * width)
runtime_scale = preview_scale * CALIBRATION
floor = prop_item['sockets']['floor']
prop_frame = dict(width=width, height=height, anchorX=floor[0], anchorY=floor[1], scale=round(runtime_scale, 8))
prop_record = dict(
    key='trolley', index=0, id='cart', pose='cart',
    source=f'handoff/fighters/grandma/specials-v2/{prop_item["file"]}',
    source_revision=SOURCE_REVISION, source_sha256=digest,
    source_sheet_sha256=prop_item['sourceSheetSha256'],
    calibration=CALIBRATION, preview_camera=PREVIEW_CAMERA,
    preview_width=prop_item['previewWidth'], preview_scale=round(preview_scale, 8),
    runtime=f'scene-lab/public/art/fight/trolley.webp',
    runtime_sha256=sha256(target),
    decoded_rgba_sha256=hashlib.sha256(decoded.tobytes()).hexdigest(),
    registration=dict(width=width, height=height, anchorX=floor[0], anchorY=floor[1], scale=round(runtime_scale, 8), previewScale=round(preview_scale, 8)),
    sockets=prop_item['sockets'],
    bbox=alpha_bbox(original),
)
records.append(prop_record)

# The low front contact covers the cart's visible front edge at low-body height.
world_scale = prop_item['previewWidth'] / (PREVIEW_CAMERA * width)
front_edge = GEAR_OFFSETS['ride'] + (prop_item['sockets']['front'][0] - floor[0]) * world_scale
assert abs(front_edge - HIT_ZONE['right']) < 1.0, 'the cart front edge fronts the contact zone'
assert HIT_ZONE['bottom'] == 0 and HIT_ZONE['top'] > HIT_ZONE['bottom'] and HIT_ZONE['left'] < HIT_ZONE['right']

MOVE = dict(
    damage=18, level='low', push=70, guardPush=32, hitstun=0.65,
    stop=[0.06, 0.09], reaction='down', lift=0,
    slide=dict(distance=SLIDE_DISTANCE, cels=[2, 3, 4, 5]),
    cels=[
        dict(phase='windup', duration=0.17, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.08, pose=1, hit=[HIT_ZONE], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.07, pose=1, hit=[HIT_ZONE], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.07, pose=1, hit=[HIT_ZONE], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=1, hit=[HIT_ZONE], hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.13, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='recovery', duration=0.32, pose=2, hit=[], hurt=hurt_bands[2]),
    ],
)
move_line = '    ' + json.dumps({'grandmaTrolleyRide': MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"grandmaTrolleyRide"' in line]
if not already:
    anchor_geometry = next(index for index, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPop": [['))
    combat_lines.insert(anchor_geometry + 1, '    "grandmaTrolleyRide": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    anchor_move = next(index for index, line in enumerate(combat_lines) if line.startswith('    "grandmaUmbrellaPop":{'))
    if not combat_lines[anchor_move].rstrip().endswith(','):
        combat_lines[anchor_move] = combat_lines[anchor_move].rstrip() + ','
    combat_lines.insert(anchor_move + 1, move_line.rstrip(','))
    combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaTrolleyRide'] == hurt_bands
assert combat['moves']['grandmaTrolleyRide'] == MOVE

pose_frames = [dict(width=item['registration']['width'], height=item['registration']['height'],
                    anchorX=item['registration']['anchorX'], anchorY=item['registration']['anchorY'],
                    scale=item['registration']['scale']) for item in records[:3]]
manifest_additions = {
    'grandmaTrolleyRide': pose_frames,
    'trolley': [prop_frame],
}
manifest = json.loads(manifest_path.read_text())
for key, value in manifest_additions.items():
    if key in manifest:
        assert manifest[key] == value, f'{key}: manifest entry changed'
    else:
        manifest[key] = value
if not all(key in manifest_path.read_text() for key in manifest_additions):
    text = manifest_path.read_text().rstrip()
    assert text.endswith('}')
    text = text[:-1].rstrip()
    text += ',\n' + ',\n'.join('  ' + json.dumps(key) + ': ' + json.dumps(value, indent=2).replace('\n', '\n  ')
                                for key, value in manifest_additions.items())
    manifest_path.write_text(text + '\n}\n')
assert all(json.loads(manifest_path.read_text())[key] == value for key, value in manifest_additions.items())

staging = dict(
    key='previewStaging', id='grandma-trolley-ride-preview',
    source='handoff/fighters/grandma/specials-v2/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, previewCamera=PREVIEW_CAMERA,
                     stanceReference='idle-a', previewCalibration=registration['previewCalibration']),
    gif=dict(game_speed='handoff/fighters/grandma/specials-v2/gifs/trolley-ride.gif',
             slow='handoff/fighters/grandma/specials-v2/gifs/trolley-ride-slow.gif',
             frame_review='handoff/fighters/grandma/specials-v2/audit/trolley-ride.jpg',
             game_speed_sha256=sums['gifs/trolley-ride.gif'], slow_sha256=sums['gifs/trolley-ride-slow.gif']),
    clips=dict(grandmaTrolleyRide=dict(label='the Trolley Ride special', poses=POSES, set='grandmaTrolleyRide',
                                       indices=list(range(len(POSES)))),
               clipCels=[0, 1, 1, 1, 1, 1, 1, 0, 2]),
    props=dict(cart=dict(set='trolley', sockets=prop_item['sockets'])),
    gearOffsets=GEAR_OFFSETS, slideDistance=SLIDE_DISTANCE,
    hit=dict(zone=HIT_ZONE, calibrated={k: round(v * CALIBRATION, 1) for k, v in HIT_ZONE.items()}),
)

ledger_path.write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma Trolley Ride: three character cels and one separate trolley prop exported; low contact calibrated')
