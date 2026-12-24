"""Export Grandma's Umbrella Pop special to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins
Umbrella Pop («Раскрыть зонт», #1139). Two character drawings form the
registered clip and two separate prop drawings carry the umbrella itself:
the closed umbrella held ahead, the bloom and the open canopy. Runtime art is
lossless WebP; the character frames keep the handoff anchors and scales (the
runtime #1134 calibration multiplies every Grandma frame by 1.35), while the
props keep their own sockets and are calibrated by the same multiplier from the
staged preview width at the shared 0.58 preview camera. The active canopy zone
covers the space immediately in front of Grandma through the measured open
canopy tip; the four contact numbers live in the shared umbrella module and
combat catalog.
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
POSE_ORDER = ['umb-ready', 'umb-press']
PROP_ORDER = ['umb-closed', 'umb-open']
BAND_EDGES = [0.0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0
# The active canopy pulse: from the extended hand/space immediately in front of
# Grandma through the measured open canopy tip, inside the chest-height band.
HIT_ZONE = dict(left=100.0, bottom=121.2, right=304.9, top=334.7)
# Preview prop rotation per cel and local canopy compression of the 40 ms bloom.
PROP_TRACK = [
    dict(prop='closed', rotation=36, bloom=1.0),
    dict(prop='closed', rotation=1, bloom=1.0),
    dict(prop='open', rotation=-90, bloom=0.55),
    dict(prop='open', rotation=-90, bloom=1.0),
    dict(prop='open', rotation=-90, bloom=1.0),
    dict(prop='closed', rotation=37, bloom=1.0),
]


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
entries = timeline['moves']['umbrella-pop']
assert timeline['camScale'] == PREVIEW_CAMERA
assert [entry['ms'] for entry in entries] == [280, 140, 110, 40, 100, 100, 120, 320]
assert [entry['cel'] for entry in entries] == ['idle-a', 'umb-ready', 'umb-press', 'umb-press', 'umb-press', 'umb-press', 'umb-ready', 'idle-a']
assert [entry['gear'] for entry in entries] == ['', 'closed', 'closed', 'bloom', 'open', 'open', 'closed', '']
assert [entry['pr'] for entry in entries] == [0, 36, 1, -90, -90, -90, 37, 0]
# The gameplay cels skip the GIF viewing lead-in (280 ms) and tail (320 ms).
assert len(PROP_TRACK) == len(entries) - 2


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for _, y in points) + 1]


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
for name, index in [(name, index) for index, name in enumerate(POSE_ORDER)]:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'grandma-umbrella-pop-{index}.webp'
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
    sockets = item['sockets']
    records.append(dict(
        key='grandmaUmbrellaPop', index=index, id=f'grandma-umbrella-pop-{name}', pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        calibration=1.0,
        runtime=f'scene-lab/public/art/fight/grandma-umbrella-pop-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        source_sheet_sha256=item['sourceSheetSha256'],
        sockets=dict(grip=sockets['grip'], leadSole=sockets['leadSole']),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    ))

prop_records = []
prop_frames = {}
for name in PROP_ORDER:
    item = props[name]
    assert item['file'] == f'props/{name}.png'
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    filename = 'umbrella-closed.webp' if name == 'umb-closed' else 'umbrella-open.webp'
    target = runtime_dir / filename
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    grip = item['sockets']['grip']
    preview_scale = item['previewWidth'] / (PREVIEW_CAMERA * width)
    runtime_scale = preview_scale * CALIBRATION
    prop_frames[name] = dict(
        width=width, height=height, anchorX=grip[0], anchorY=grip[1], scale=round(runtime_scale, 8),
    )
    prop_records.append(dict(
        key='umbrellaClosed' if name == 'umb-closed' else 'umbrellaOpen', index=0,
        id=name, pose=name,
        source=f'handoff/fighters/grandma/specials-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        source_sheet_sha256=item['sourceSheetSha256'],
        calibration=CALIBRATION, preview_camera=PREVIEW_CAMERA,
        preview_width=item['previewWidth'], preview_scale=round(preview_scale, 8),
        runtime=f'scene-lab/public/art/fight/{filename}',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(decoded.tobytes()).hexdigest(),
        registration=dict(width=width, height=height, anchorX=grip[0], anchorY=grip[1], scale=round(runtime_scale, 8), previewScale=round(preview_scale, 8)),
        sockets=item['sockets'],
        bbox=alpha_bbox(original),
    ))

# Verify the open canopy front edge matches the authored hit zone.
open_prop = Image.open(handoff / 'props/umb-open.png').convert('RGBA')
open_reg = props['umb-open']
preview_scale = open_reg['previewWidth'] / (PREVIEW_CAMERA * open_prop.width)
grip_y = open_reg['sockets']['grip'][1]
axis_ahead = (frames['umb-press']['sockets']['grip'][0] - frames['umb-press']['anchor'][0]) * frames['umb-press']['scale']
assert 0 < HIT_ZONE['left'] < HIT_ZONE['right']
assert abs((axis_ahead + (grip_y - 0) * preview_scale) - HIT_ZONE['right']) < 1.0, 'the open canopy tip fronts the hit zone'
assert HIT_ZONE['bottom'] > 0 and HIT_ZONE['top'] > HIT_ZONE['bottom']

MOVE = dict(
    damage=15, level='mid', push=80, guardPush=35, hitstun=0.5,
    stop=[0.06, 0.09], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.14, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.11, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.04, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.10, pose=1, hit=[HIT_ZONE], hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.12, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'grandmaUmbrellaPop': MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"grandmaUmbrellaPop"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only grandmaUmbrellaPop lines'
else:
    for marker in ('    "face": {', '    "banditBellyShove":'):
        glued = [index for index, line in enumerate(combat_lines) if marker in line and not line.startswith(marker)]
        for index in glued:
            head, tail = combat_lines[index].split(marker, 1)
            combat_lines[index:index + 1] = [head, marker + tail]
    face_index = next(index for index, line in enumerate(combat_lines) if line.startswith('    "face": {'))
    combat_lines.insert(face_index, '    "grandmaUmbrellaPop": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    # Insert the move after the last move of the moves object (before its closing brace).
    moves_start = next(index for index, line in enumerate(combat_lines) if line.startswith('  "moves": {'))
    moves_end = next(index for index in range(moves_start + 1, len(combat_lines)) if combat_lines[index] == '  }')
    anchor_move = max(index for index, line in enumerate(combat_lines[:moves_end]) if line.startswith('    "banditBellyShove":'))
    if not combat_lines[anchor_move].rstrip().endswith(','):
        combat_lines[anchor_move] = combat_lines[anchor_move].rstrip() + ','
    # Place the new move before the object's closing brace, after the last existing entry.
    combat_lines.insert(moves_end, move_line.rstrip(','))
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['grandmaUmbrellaPop'] == hurt_bands
    assert combat['moves']['grandmaUmbrellaPop'] == MOVE

pose_frames = [dict(width=item['registration']['width'], height=item['registration']['height'],
                    anchorX=item['registration']['anchorX'], anchorY=item['registration']['anchorY'],
                    scale=item['registration']['scale']) for item in records]
manifest_additions = {
    'grandmaUmbrellaPop': pose_frames,
    'umbrellaClosed': [prop_frames['umb-closed']],
    'umbrellaOpen': [prop_frames['umb-open']],
}
manifest = json.loads(manifest_path.read_text())
for key, value in manifest_additions.items():
    if key in manifest:
        assert manifest[key] == value, f'{key}: manifest entry changed'
    else:
        manifest[key] = value
# Preserve the existing two-space pretty format by appending before the final brace.
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
if not any(line.startswith('  "grandmaUmbrellaPop": [') for line in lines):
    body = ',\n'.join('  ' + json.dumps(key) + ': ' + json.dumps(value, indent=2).replace('\n', '\n  ') for key, value in manifest_additions.items())
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
assert json.loads(manifest_path.read_text())['grandmaUmbrellaPop'] == pose_frames

staging = dict(
    key='previewStaging', id='grandma-umbrella-pop-preview',
    source='handoff/fighters/grandma/specials-v2/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, previewCamera=PREVIEW_CAMERA,
                     stanceReference='idle-a', previewCalibration=registration['previewCalibration']),
    gif=dict(game_speed='handoff/fighters/grandma/specials-v2/gifs/umbrella-pop.gif',
             slow='handoff/fighters/grandma/specials-v2/gifs/umbrella-pop-slow.gif',
             frame_review='handoff/fighters/grandma/specials-v2/audit/umbrella-pop.jpg',
             game_speed_sha256=sums['gifs/umbrella-pop.gif'], slow_sha256=sums['gifs/umbrella-pop-slow.gif']),
    clips=dict(grandmaUmbrellaPop=dict(label='the Umbrella Pop special', poses=POSE_ORDER, set='grandmaUmbrellaPop',
                                       indices=list(range(len(POSE_ORDER)))),
               clipCels=[0, 1, 1, 1, 1, 0]),
    props=dict(umbClosed=dict(set='umbrellaClosed', sockets=props['umb-closed']['sockets']),
               umbOpen=dict(set='umbrellaOpen', sockets=props['umb-open']['sockets'])),
    propTrack=PROP_TRACK,
    hit=dict(zone=HIT_ZONE, calibrated={k: round(v * CALIBRATION, 1) for k, v in HIT_ZONE.items()}),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + prop_records + [staging], indent=1) + '\n')
print('Grandma Umbrella Pop: two character cels and two separate props exported; hit zone calibrated')
