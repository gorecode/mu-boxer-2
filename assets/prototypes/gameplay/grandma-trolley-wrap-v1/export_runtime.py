"""Export Grandma's Trolley Wrap special to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins
Trolley Wrap («Тележка кругом», #1138). Three pinned character drawings form
the registered clip — the reused one-foot cart-mount drawing, the two-hand
cart-release push/catch drawing and the catch-ready drawing — while the
existing shared tartan trolley prop (`scene-lab/public/art/fight/trolley.webp`)
remains the one separate prop image shared with Trolley Ride (#1137).
Runtime art is lossless WebP; the character frames keep the handoff anchors
and scales (the #1134 runtime calibration multiplies every Grandma frame by
1.35). The independent grounded trolley tuning (release boundary, launch and
catch offsets, outbound/return speeds, transit delay, catch timing, cart
extents and measured low front contact) lives in combatData.projectile.trolleyWrap
and is derived from the pinned preview timeline and the shared cart prop.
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
POSES = ['cart-mount', 'cart-release', 'umb-throw-catch']
BAND_EDGES = [0.0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0
RIDE_GEAR_OFFSET = 12.9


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
entries = timeline['moves']['trolley-wrap']
assert timeline['camScale'] == PREVIEW_CAMERA
assert timeline['referenceDirection'] == 'right'
assert [entry['ms'] for entry in entries] == [280, 160, 90, 70, 80, 80, 80, 80, 220, 80, 80, 100, 140, 340]
assert [entry['cel'] for entry in entries] == ['idle-a', 'cart-mount', 'cart-release', 'cart-release', 'idle-a', 'idle-a', 'idle-a', 'idle-a', 'idle-a', 'idle-a', 'idle-a', 'umb-throw-catch', 'cart-catch', 'idle-a']
assert [entry['gear'] for entry in entries] == ['', 'cart-free', 'cart-free', 'cart-free', 'cart-free', 'cart-free', 'cart-free', 'cart-free', '', 'cart-free', 'cart-free', 'cart-free', 'cart-catch', 'cart-free']
assert [entry['effect'] for entry in entries] == ['', '', '', '', 'impact', '', '', '', '', '', '', '', '', '']
assert entries[0]['phase'] == 'Стойка' and entries[1]['phase'] == 'Выкатывает тележку'
assert entries[2]['phase'] == 'Толчок и отпускание' and entries[3]['phase'] == 'Тележка уезжает'
assert entries[4]['phase'] == 'Контакт на выезде' and entries[8]['phase'] == 'Тележка за экраном'
assert entries[11]['phase'] == 'Готовится принять тележку' and entries[12]['phase'] == 'Останавливает тележку'
assert entries[13]['phase'] == 'Тележка снова рядом'
assert frames['cart-catch']['file'] == frames['cart-release']['file']
assert frames['cart-catch']['anchor'] == frames['cart-release']['anchor']
assert frames['cart-catch']['scale'] == frames['cart-release']['scale']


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
    target = runtime_dir / f'grandma-trolley-wrap-{index}.webp'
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
        key='grandmaTrolleyWrap', index=index, id=f'grandma-trolley-wrap-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-trolley-wrap-{index}.webp',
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
    if index == 0:
        record['reuse'] = 'grandmaTrolleyRide[0] cart-mount'
    if index == 1:
        record['catch_alias'] = 'cart-catch'
    if 'sourceSheetSha256' in item:
        record['source_sheet_sha256'] = item['sourceSheetSha256']
    if sockets:
        record['sockets'] = {key: sockets[key] for key in sorted(sockets)}
    records.append(record)

# The shared prop is the already exported Trolley Ride cart (#1137); verify its
# pinned source and runtime registration rather than duplicating it.
prop_item = props['cart']
assert prop_item['file'] == 'props/cart.png'
source, prop_digest = verify_source(prop_item['file'])
runtime_prop = runtime_dir / 'trolley.webp'
assert runtime_prop.exists(), 'the shared trolley prop must be exported with Trolley Ride'
base_manifest = json.loads(manifest_path.read_text())
assert len(base_manifest['trolley']) == 1
prop_frame = base_manifest['trolley'][0]
assert prop_frame['anchorX'] == prop_item['sockets']['floor'][0]
assert prop_frame['anchorY'] == prop_item['sockets']['floor'][1]
prop_scale = prop_frame['scale']
prop_behind = round(prop_frame['anchorX'] * prop_scale, 3)
prop_ahead = round((prop_frame['width'] - prop_frame['anchorX']) * prop_scale, 3)

# Preview-timeline calibration into runtime world pixels.
raw = lambda px: px / PREVIEW_CAMERA
cal = lambda px: raw(px) * CALIBRATION
release = round((entries[1]['ms'] + entries[2]['ms']) / 1000, 3)
assert release == 0.25
launch_ahead = round(cal(entries[2]['px'] - entries[2]['x']), 3)
park_ahead = round(cal(entries[13]['px'] - entries[13]['x']), 3)
assert launch_ahead == park_ahead
outbound_distance = cal(entries[7]['px'] - entries[2]['px'])
outbound_seconds = sum(entry['ms'] for entry in entries[3:8]) / 1000
return_distance = cal(entries[11]['px'] - entries[9]['px'])
return_seconds = sum(entry['ms'] for entry in entries[9:12]) / 1000
transit_delay = round(entries[8]['ms'] / 1000, 3)
catch_prep = round(entries[11]['ms'] / 1000, 3)
catch_stop = round(entries[12]['ms'] / 1000, 3)
advance_raw = round(raw(entries[2]['x'] - entries[1]['x']), 3)

combat = json.loads(combat_path.read_text())
ride_hit = next(cel['hit'][0] for cel in combat['moves']['grandmaTrolleyRide']['cels'] if cel['phase'] == 'active' and cel['hit'])
hit_near = round((ride_hit['left'] - RIDE_GEAR_OFFSET) * CALIBRATION, 3)
hit_far = round((ride_hit['right'] - RIDE_GEAR_OFFSET) * CALIBRATION, 3)
hit_top = round(ride_hit['top'] * CALIBRATION, 3)
assert hit_near == 144.585 and hit_far == 301.185 and hit_top == 175.5
assert abs(hit_far - prop_ahead) < 1.0, 'the measured low contact fronts the visible cart edge'
assert abs(prop_behind - prop_frame['anchorX'] * prop_scale) < 1e-3

WRAP_MOVE = dict(
    damage=0, level='low', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    advance=[0, advance_raw, advance_raw],
    cels=[
        dict(phase='windup', duration=round(entries[1]['ms'] / 1000, 3), pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=round(entries[2]['ms'] / 1000, 3), pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=round(entries[3]['ms'] / 1000, 3), pose=1, hit=[], hurt=hurt_bands[1]),
    ],
)
assert abs(WRAP_MOVE['cels'][0]['duration'] - 0.16) < 1e-9
assert abs(WRAP_MOVE['cels'][1]['duration'] - 0.09) < 1e-9
assert abs(WRAP_MOVE['cels'][2]['duration'] - 0.07) < 1e-9

WRAP_TUNING = dict(
    release=release, ttl=4.0,
    launchAhead=launch_ahead, parkAhead=park_ahead,
    outboundSpeed=round(outbound_distance / outbound_seconds, 3),
    returnSpeed=round(return_distance / return_seconds, 3),
    transitDelay=transit_delay, catchPrep=catch_prep, catchStop=catch_stop,
    cartBehind=prop_behind, cartAhead=prop_ahead,
    hitNear=hit_near, hitFar=hit_far, hitTop=hit_top,
    damage=18, hitstun=0.65, stop=[0.06, 0.09], push=70, guardPush=32,
    level='low', maxActivePerOwner=1,
)

# Insert/replace the compact geometry, projectile and move lines, preserving the
# pinned combat-data formatting and validating the whole document afterwards.
lines = combat_path.read_text().splitlines()


def replace_or_insert_after(prefix: str, line_builder, after_prefixes):
    existing = [i for i, line in enumerate(lines) if line.startswith(prefix)]
    for index in reversed(existing):
        lines.pop(index)
    anchors = [i for i, line in enumerate(lines) if any(line.startswith(p) for p in after_prefixes)]
    assert anchors, f'missing anchor for {prefix}'
    anchor = anchors[-1]
    previous = lines[anchor]
    if not previous.rstrip().endswith(','):
        lines[anchor] = previous.rstrip() + ','
    lines.insert(anchor + 1, line_builder())
    return anchor + 1


geometry_prefix = '    "grandmaTrolleyWrap": [['
geometry_line = '    "grandmaTrolleyWrap": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
existing_geom = [i for i, line in enumerate(lines) if line.startswith(geometry_prefix)]
if existing_geom:
    for index in existing_geom:
        lines[index] = geometry_line
else:
    anchor = next(i for i, line in enumerate(lines) if line.startswith('    "grandmaTrolleyRide": [['))
    if not lines[anchor].rstrip().endswith(','):
        lines[anchor] = lines[anchor].rstrip() + ','
    lines.insert(anchor + 1, geometry_line)

trolley_line = '    "trolleyWrap": ' + json.dumps(WRAP_TUNING, separators=(',', ':'))
existing_trolley = [i for i, line in enumerate(lines) if line.strip().startswith('"trolleyWrap":')]
if existing_trolley:
    for index in existing_trolley:
        prefix_end = lines[index].index('"trolleyWrap"')
        trailing = ',' if lines[index].rstrip().endswith(',') else ''
        lines[index] = lines[index][:prefix_end] + trolley_line.strip()[0:] + trailing
else:
    anchor = next(i for i, line in enumerate(lines) if line.strip().startswith('"stool":'))
    if not lines[anchor].rstrip().endswith(','):
        lines[anchor] = lines[anchor].rstrip() + ','
    lines.insert(anchor + 1, trolley_line)

move_line = '    "grandmaTrolleyWrap":' + json.dumps(WRAP_MOVE, separators=(',', ':')) + ','
existing_move = [i for i, line in enumerate(lines) if line.startswith('    "grandmaTrolleyWrap":{"damage":')]
if existing_move:
    for index in existing_move:
        lines[index] = move_line.rstrip(',')
else:
    anchor = next(i for i, line in enumerate(lines) if line.startswith('    "grandmaTrolleyRide":{"damage":'))
    if not lines[anchor].rstrip().endswith(','):
        lines[anchor] = lines[anchor].rstrip() + ','
    lines.insert(anchor + 1, move_line.rstrip(','))

# Keep the double closing braces only once if the previous last line gained a comma.
text = '\n'.join(lines) + '\n'
combat_path.write_text(text)
combat = json.loads(text)
assert combat['geometry']['grandmaTrolleyWrap'] == hurt_bands
assert combat['moves']['grandmaTrolleyWrap'] == WRAP_MOVE
assert combat['projectile']['trolleyWrap'] == WRAP_TUNING

# Manifest: add the three-frame clip; preserve the existing trolley prop entry.
pose_frames = [dict(width=item['registration']['width'], height=item['registration']['height'],
                    anchorX=item['registration']['anchorX'], anchorY=item['registration']['anchorY'],
                    scale=item['registration']['scale']) for item in records]
# The cart-mount frame keeps the approved Trolley Ride registration verbatim.
assert pose_frames[0] == base_manifest['grandmaTrolleyRide'][0]
manifest = json.loads(manifest_path.read_text())
if 'grandmaTrolleyWrap' in manifest:
    assert manifest['grandmaTrolleyWrap'] == pose_frames
else:
    text = manifest_path.read_text().rstrip()
    assert text.endswith('}')
    text = text[:-1].rstrip()
    text += ',\n  "grandmaTrolleyWrap": ' + json.dumps(pose_frames, indent=2).replace('\n', '\n  ') + '\n}\n'
    manifest_path.write_text(text)
assert json.loads(manifest_path.read_text())['grandmaTrolleyWrap'] == pose_frames

staging = dict(
    key='previewStaging', id='grandma-trolley-wrap-preview',
    source='handoff/fighters/grandma/specials-v2/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, previewCamera=PREVIEW_CAMERA,
                     stanceReference='idle-a', previewCalibration=registration['previewCalibration']),
    gif=dict(game_speed='handoff/fighters/grandma/specials-v2/gifs/trolley-wrap.gif',
             slow='handoff/fighters/grandma/specials-v2/gifs/trolley-wrap-slow.gif',
             frame_review='handoff/fighters/grandma/specials-v2/audit/trolley-wrap.jpg',
             game_speed_sha256=sums['gifs/trolley-wrap.gif'], slow_sha256=sums['gifs/trolley-wrap-slow.gif']),
    clip=dict(key='grandmaTrolleyWrap', label='the Trolley Wrap special', poses=POSES, set='grandmaTrolleyWrap',
              indices=[0, 1, 2], clipCels=[0, 1, 1], catchCels=[2, 1]),
    props=dict(cart=dict(set='trolley', runtime='scene-lab/public/art/fight/trolley.webp',
                         source='handoff/fighters/grandma/specials-v2/props/cart.png',
                         source_sha256=prop_digest, sockets=prop_item['sockets'],
                         extents=dict(behind=prop_behind, ahead=prop_ahead))),
    timing=dict(release=release, transitDelay=transit_delay, catchPrep=catch_prep, catchStop=catch_stop,
                advance=advance_raw, launchAhead=launch_ahead, parkAhead=park_ahead,
                outboundSpeed=WRAP_TUNING['outboundSpeed'], returnSpeed=WRAP_TUNING['returnSpeed']),
    hit=dict(zone=dict(near=hit_near, far=hit_far, top=hit_top), relative='cart floor socket ahead of bearing',
             low=True),
)

ledger_path.write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma Trolley Wrap: three character cels exported; shared cart prop verified; independent trolley tuning calibrated')
