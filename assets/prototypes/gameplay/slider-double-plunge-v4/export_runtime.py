"""Export the Slider's approved Double Plunge cels to the fight runtime.

The double-plunge-v4 handoff at 8b8023cde4be20aa92f01968b11c392707a95079 pins
the owner-selected C arc: grounded reverse-load, airborne reverse, the
corrected aim and the simultaneous two-dagger thrust. The preview anchors sit
on the body root, so the runtime plants each drawing's lowest solid boot on
the ground line and the fight model lifts that sole-aligned root through the
authored airborne arc. The kit's common x2.0 world-scale calibration (#947)
is the only scale factor.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/double-plunge-v4'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '8b8023cde4be20aa92f01968b11c392707a95079'
CALIBRATION = 2.0
SET_ORDER = ['reverse-load', 'reverse', 'aim', 'thrust']
CLIP_LABEL = 'the Double Plunge'
BAND_EDGES = [0, 140, 320, 480]
BLADE_FORWARD = 200

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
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
    bottom = round(max(0.0, (anchor[1] - bbox[3]) * scale), 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=bottom),
        'facingLeft': dict(front=back, back=front, top=top, bottom=bottom),
    }


def visible_matches_source(source: Image.Image, decoded: Image.Image) -> bool:
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


def verify_source(name: str):
    source = handoff / 'poses' / f'{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{name} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def blade_zone(im: Image.Image, anchor, scale) -> dict:
    ax, ay = anchor
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width)
              if alpha.getpixel((x, y)) >= 128 and (x - ax) * scale >= BLADE_FORWARD]
    assert points, 'the thrust cel keeps both forward blades'
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round(max(0.0, (ay - (max(ys) + 1)) * scale), 1),
        top=round((ay - min(ys)) * scale, 1),
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    source, original, digest = verify_source(name)
    width, height = original.size
    scale = round(item['scale'] * CALIBRATION, 6)
    sole_row = last_solid_row(original)
    ax = item['anchor'][0]
    ay = sole_row
    target = runtime_dir / f'slider-double-plunge-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - sole_row) * scale, 3)
    assert abs(sole) <= 0.001, f'{name}: the runtime anchor plants the lowest boot ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, (ax, ay), scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderDoublePlunge', index=index, id=f'slider-double-plunge-{name}', pose=name,
        source=f'handoff/fighters/slider/double-plunge-v4/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-double-plunge-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        handoff_anchor=item['anchor'],
        sole_align=dict(handoffAnchorY=item['anchor'][1], runtimeAnchorY=ay),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, (ax, ay), scale),
    )
    if name == 'thrust':
        record['contact'] = blade_zone(original, (ax, ay), scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
thrust = next(record for record in records if record['pose'] == 'thrust')
assert thrust['contact']['right'] > 200, 'both blades reach forward of the planted root'
assert thrust['contact']['top'] > thrust['contact']['bottom'], 'the merged blade box has height'

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of Double Plunge (#979): one mid two-hand thrust
# on the descent, the preview-timed arc at the kit x2 calibration, and a
# readable landed recovery. CPU selection stays #980.
hit = {key: thrust['contact'][key] for key in ('left', 'bottom', 'right', 'top')}
DOUBLE_PLUNGE_MOVE = dict(
    damage=16, level='mid', push=70, hitstun=0.45, stop=[0.055, 0.085], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.31, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.20, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='active', duration=0.08, pose=3, hit=[hit], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.06, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.06, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.16, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='recovery', duration=0.34, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'sliderDoublePlunge': DOUBLE_PLUNGE_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"sliderDoublePlunge"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderDoublePlunge lines'
else:
    geometry_prefix = '    "sliderDoublePlunge": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    hair_index = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderHairWhirl":{'))
    combat_lines.insert(hair_index + 1, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderDoublePlunge'] == hurt_bands
    assert combat['moves']['sliderDoublePlunge'] == DOUBLE_PLUNGE_MOVE

plunge_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged sliderHairWhirlSpin block closes the manifest file'
if not any(line.startswith('  "sliderDoublePlunge": [') for line in lines):
    body = '  "sliderDoublePlunge": ' + json.dumps(plunge_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderDoublePlunge'] == plunge_frames

staging = dict(
    key='previewStaging', id='slider-double-plunge-preview',
    source='handoff/fighters/slider/double-plunge-v4/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, soleAlign='lowest-solid-boot',
                     impactBootClearancePx=registration['impactBootClearancePx'],
                     thrustContact=thrust['contact']),
    gif=dict(game_speed='handoff/fighters/slider/double-plunge-v4/c-airborne.gif',
             slow='handoff/fighters/slider/double-plunge-v4/c-airborne-slow.gif',
             frame_review='handoff/fighters/slider/double-plunge-v4/beats.jpg',
             game_speed_sha256=sums['c-airborne.gif'], slow_sha256=sums['c-airborne-slow.gif']),
    clips=dict(sliderDoublePlunge=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderDoublePlunge',
                                      indices=list(range(len(SET_ORDER))))),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider Double Plunge: four approved cels certified at the kit x2 calibration,')
print(f"thrust blades {thrust['contact']['left']}..{thrust['contact']['right']} "
      f"y {thrust['contact']['bottom']}..{thrust['contact']['top']}")
for record in records:
    print(record['pose'], record['registration'], 'crown', record['crown'], 'hurt', record['hurt'])
