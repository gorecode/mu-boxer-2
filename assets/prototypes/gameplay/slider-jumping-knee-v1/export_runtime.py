"""Export the Slider's approved jumping knee normal cels to the fight runtime.

The knee-normals-v1 handoff at 72dc21655237dff7399b5c96c7d8951f4c98e923 pins
both approved knee normals. Variant B — the jumping knee (#982) — is the
three approved airborne drawings registered here: the takeoff lift, the
airborne knee contact and the landing. Each drawing keeps the handoff's own
anchor at its own source scale, and the kit's common x2.0 world-scale
calibration (#947) is the only factor, so the three cels measure at 0.858.
The preparation reuses the standing knee's dip drawing through its existing
registration, and the handoff's idle-a checks as the byte-exact kit idle the
landing recovery returns to.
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
# The clip's four registered poses: the shared dip preparation as the certified
# exact copy of the standing knee's dip drawing, then the airborne lift,
# contact and landing at their own handoff registration.
SET_ORDER = ['dip', 'lift', 'air-hit', 'land']
CLIP_LABEL = 'the jumping knee normal'
BAND_EDGES = [0, 140, 320, 480]
SOLE_TOLERANCE_WORLD = 8.0
CONTACT_WINDOW = 28
# The GIF's root run: the airborne span (0.08..0.34 s) carries the body about
# 108 stage px forward at the stage camera 0.79, and the contact frame peaks
# about 106 stage px above the floor; the calibrated world tuning keeps both.
KNEE_JUMP_TUNING = dict(distance=135, height=135)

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
    target = runtime_dir / f'slider-jumping-knee-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    if name == 'dip':
        # The shared preparation binds as the exact certified copy of the
        # standing knee's dip runtime drawing (#981).
        standing = (runtime_dir / 'slider-standing-knee-0.webp').read_bytes()
        assert target.read_bytes() == standing, 'the dip copy is not byte-exact with the certified standing-knee dip'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    if name in ('dip', 'land'):
        assert sole <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderJumpingKnee', index=index, id=f'slider-jumping-knee-{name}', pose=name,
        source=f'handoff/fighters/slider/knee-normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-jumping-knee-{index}.webp',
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
    if name == 'dip':
        record['sourceBinding'] = dict(set='sliderStandingKnee', frame=0,
                                       runtime='scene-lab/public/art/fight/slider-standing-knee-0.webp',
                                       runtime_sha256=sha256(runtime_dir / 'slider-standing-knee-0.webp'))
    if name == 'air-hit':
        record['contact'] = contact_zone(original, name, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
contact = next(record for record in records if record['pose'] == 'air-hit')
assert contact['contact']['right'] > 120, 'the airborne knee reaches forward of the root'
assert 150 <= contact['contact']['bottom'] and contact['contact']['top'] <= 420, 'the airborne knee contact stays above the mid band floor'
kit_idle = Image.open(runtime_dir / 'slider-0.webp').convert('RGBA')
handoff_idle = Image.open(handoff / 'poses/idle-a.png').convert('RGBA')
assert kit_idle.tobytes() == handoff_idle.tobytes(), 'the handoff idle-a is not the byte-exact kit idle'
# The certified dip copy matches the standing knee's ledgered registration.
standing_ledger = json.loads((root.parent / 'slider-standing-knee-v1' / 'runtime-assets.json').read_text())
dip_standing = next(record for record in standing_ledger if record.get('pose') == 'dip')
dip_record = records[0]
assert dip_record['registration'] == dip_standing['registration'], 'the dip copy keeps the certified standing-knee registration'
assert dip_record['decoded_rgba_sha256'] == dip_standing['decoded_rgba_sha256'], 'the dip copy is the same decoded drawing'
assert dip_record['hurt'] == dip_standing['hurt'], 'the dip copy measures the same envelope'

hurt_bands = [record['hurt'] for record in records]

# Provisional combat tuning of the jumping knee normal (#982): one committed
# forward arc with the single blockable airborne contact near the arc peak, the
# GIF's dip-takeoff-contact-recoil-descent-landing rhythm and a grounded
# landing recovery that leaves the player's response window open. The dip
# preparation keeps the shared drawing's certified envelope (hurt_bands[0]).
JUMPING_KNEE_MOVE = dict(
    damage=14, level='mid', push=50, hitstun=0.4, stop=[0.055, 0.08], reaction='heavy', lift=0,
    kneeJump=dict(KNEE_JUMP_TUNING),
    cels=[
        dict(phase='windup', duration=0.08, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.07, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.06, pose=2,
             hit=[{key: contact['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.06, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.07, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.11, pose=3, hit=[], hurt=hurt_bands[3]),
    ],
)

combat = json.loads(combat_path.read_text())
if 'sliderKneeJump' not in combat['moves']:
    lines = combat_path.read_text().splitlines()
    geometry_prefix = '    "sliderJumpingKnee": '
    assert not any(line.startswith(geometry_prefix) for line in lines), 'the geometry table already carries the set'
    face_index = next(index for index, line in enumerate(lines) if line.strip().startswith('"face": {'))
    lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    knee_line = next(index for index, line in enumerate(lines) if line.startswith('    "sliderKnee":'))
    move_line = '    ' + json.dumps({'sliderKneeJump': JUMPING_KNEE_MOVE}, separators=(',', ':'))[1:-1] + ','
    lines.insert(knee_line + 1, move_line)
    combat_path.write_text('\n'.join(lines) + '\n')
    combat = json.loads(combat_path.read_text())
assert combat['geometry']['sliderJumpingKnee'] == hurt_bands
assert combat['moves']['sliderKneeJump'] == JUMPING_KNEE_MOVE

knee_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2].endswith(']'), 'the last registered block closes the manifest file'
if not any(line.startswith('  "sliderJumpingKnee": [') for line in lines):
    body = '  "sliderJumpingKnee": ' + json.dumps(knee_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = lines[-2] + ','
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderJumpingKnee'] == knee_frames

staging = dict(
    key='previewStaging', id='slider-jumping-knee-preview',
    source='handoff/fighters/slider/knee-normals-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, kneeContact=contact['contact'],
                     arc=KNEE_JUMP_TUNING,
                     dipReuse=dict(handoff='poses/dip.png', set='sliderStandingKnee', frame=0,
                                   runtime='scene-lab/public/art/fight/slider-standing-knee-0.webp'),
                     idleReuse=dict(handoff='poses/idle-a.png', runtime='scene-lab/public/art/fight/slider-0.webp')),
    gif=dict(game_speed='handoff/fighters/slider/knee-normals-v1/airborne.gif',
             slow='handoff/fighters/slider/knee-normals-v1/airborne-slow.gif',
             frame_review='handoff/fighters/slider/knee-normals-v1/frames.jpg',
             game_speed_sha256=sums['airborne.gif'], slow_sha256=sums['airborne-slow.gif']),
    clips=dict(sliderKneeJump=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderJumpingKnee',
                                   indices=list(range(len(SET_ORDER)))),
               clipCels=[0, 1, 2, 2, 1, 3]),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider jumping knee: four approved clip poses certified at the kit x2 calibration')
print(f'(the shared dip as the certified standing-knee copy, then lift, contact and landing),')
print(f"knee contact {contact['contact']['left']}..{contact['contact']['right']}, "
      f"band {contact['contact']['bottom']}..{contact['contact']['top']}")
