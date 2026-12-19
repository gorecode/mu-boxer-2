"""Export the Slider's approved standing knee normal cels to the fight runtime.

The knee-normals-v1 handoff at 72dc21655237dff7399b5c96c7d8951f4c98e923 pins
both approved knee normals. Variant A — the standing knee (#981) — is the
three approved drawings registered here: the dip preparation, the raised-knee
contact and the stand-down recovery. Each drawing keeps the handoff's own
anchor. The kit's common x2.0 world-scale calibration (#947) is the only
factor, so the three cels measure at 0.848 and the handoff's idle-a checks as
the byte-exact kit idle it reuses.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/knee-normals-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '72dc21655237dff7399b5c96c7d8951f4c98e923'
CALIBRATION = 2.0
SET_ORDER = ['dip', 'stand-hit', 'stand-down']
CLIP_LABEL = 'the standing knee normal'
BAND_EDGES = [0, 140, 320, 480]
SOLE_TOLERANCE_WORLD = 8.0
CONTACT_WINDOW = 28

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
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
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


def contact_zone(im: Image.Image, name: str, scale: float) -> dict:
    point = frames[name]['contact']
    ax, ay = frames[name]['anchor']
    alpha = im.getchannel('A')
    width, height = im.size
    window_left = max(0, point[0] - CONTACT_WINDOW)
    window_right = min(width, point[0] + CONTACT_WINDOW + 1)
    window_top = max(0, point[1] - CONTACT_WINDOW)
    window_bottom = min(height, point[1] + CONTACT_WINDOW + 1)
    points = [(x, y) for y in range(window_top, window_bottom) for x in range(window_left, window_right)
              if alpha.getpixel((x, y)) >= 128]
    assert points, f'{name}: the knee contact window is empty'
    xs = [point_[0] for point_ in points]
    ys = [point_[1] for point_ in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round(max(0.0, (ay - (max(ys) + 1)) * scale), 1),
        top=round((ay - min(ys)) * scale, 1),
        sourcePoint=point,
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'slider-standing-knee-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert sole <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderStandingKnee', index=index, id=f'slider-standing-knee-{name}', pose=name,
        source=f'handoff/fighters/slider/knee-normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-standing-knee-{index}.webp',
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
    if name == 'stand-hit':
        record['contact'] = contact_zone(original, name, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
contact = next(record for record in records if record['pose'] == 'stand-hit')
assert contact['contact']['right'] > 80, 'the raised knee reaches forward of the root'
assert 300 <= contact['contact']['bottom'] and contact['contact']['top'] <= 520, 'the knee contact stays in the mid band'
kit_idle = Image.open(runtime_dir / 'slider-0.webp').convert('RGBA')
handoff_idle = Image.open(handoff / 'poses/idle-a.png').convert('RGBA')
assert kit_idle.tobytes() == handoff_idle.tobytes(), 'the handoff idle-a is not the byte-exact kit idle'

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the standing knee normal (#981): one quick
# blockable close-range contact between the jabs and the Encore, the GIF's
# preparation-contact-recoil-recover rhythm and a planted supporting boot.
STANDING_KNEE_MOVE = dict(
    damage=12, level='mid', push=40, hitstun=0.36, stop=[0.05, 0.075], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.07, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=0.06, pose=1,
             hit=[{key: contact['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.06, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.07, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.06, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'sliderKnee': STANDING_KNEE_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"sliderKnee"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderKnee lines'
else:
    geometry_prefix = '    "sliderStandingKnee": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    jab_left = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderJabLeft"'))
    combat_lines.insert(jab_left, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderStandingKnee'] == hurt_bands
    assert combat['moves']['sliderKnee'] == STANDING_KNEE_MOVE

knee_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the registered sliderKneeSlide block closes the manifest file'
if not any(line.startswith('  "sliderStandingKnee": [') for line in lines):
    body = '  "sliderStandingKnee": ' + json.dumps(knee_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderStandingKnee'] == knee_frames

staging = dict(
    key='previewStaging', id='slider-standing-knee-preview',
    source='handoff/fighters/slider/knee-normals-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, kneeContact=contact['contact'],
                     idleReuse=dict(handoff='poses/idle-a.png', runtime='scene-lab/public/art/fight/slider-0.webp')),
    gif=dict(game_speed='handoff/fighters/slider/knee-normals-v1/standing.gif',
             slow='handoff/fighters/slider/knee-normals-v1/standing-slow.gif',
             frame_review='handoff/fighters/slider/knee-normals-v1/frames.jpg',
             game_speed_sha256=sums['standing.gif'], slow_sha256=sums['standing-slow.gif']),
    clips=dict(sliderKnee=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderStandingKnee',
                               indices=list(range(len(SET_ORDER)))),
               clipCels=[0, 1, 1, 2, 0]),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider standing knee: three approved cels certified at the kit x2 calibration,')
print(f"knee contact {contact['contact']['left']}..{contact['contact']['right']}, "
      f"band {contact['contact']['bottom']}..{contact['contact']['top']}")
