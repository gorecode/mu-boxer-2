"""Export the Slider's approved Mane Windmill cels to the fight runtime.

The headbang-v1 handoff at c479d10020bdaad964772bc365b81189dec90be1 pins the
owner-selected three-lash headbang: the downward pass, the backswing and the
forward mane lash, plus the stance idle the series settles into. Each drawing
keeps the handoff's own anchor. The kit's common x2.0 world-scale calibration
(#947) is the only factor, so the reused idle measures at 0.72 like the staged
base kit and the three headbang poses ride their own pinned scales.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/headbang-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'c479d10020bdaad964772bc365b81189dec90be1'
CALIBRATION = 2.0
SET_ORDER = ['down', 'back', 'whip', 'idle']
CLIP_LABEL = 'the Mane Windmill'
BAND_EDGES = [0, 140, 320, 480]
SOLE_TOLERANCE_WORLD = 14.0
# The extended mane ahead of the body silhouette: the whip drawing carries the
# hair past source x 460 in the head/chest band, while the down and back poses
# never reach past 486. The alpha window below isolates that forward mass.
HAIR_LEFT_SOURCE = 460
HAIR_TOP_SOURCE = 420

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


def mane_zone(im: Image.Image, anchor, scale) -> dict:
    ax, ay = anchor
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(HAIR_LEFT_SOURCE, width)
              if y <= HAIR_TOP_SOURCE and alpha.getpixel((x, y)) >= 128]
    assert points, 'the forward mane window is empty'
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round(max(0.0, (ay - max(ys) - 1) * scale), 1),
        top=round((ay - min(ys)) * scale, 1),
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'slider-mane-windmill-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert sole <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    assert crown > 400, f'{name}: the bent silhouette keeps a fighting height ({crown})'
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderManeWindmill', index=index, id=f'slider-mane-windmill-{name}', pose=name,
        source=f'handoff/fighters/slider/headbang-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-mane-windmill-{index}.webp',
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
    if name == 'whip':
        zone = mane_zone(original, item['anchor'], scale)
        assert zone['right'] >= 350, f'the mane reaches forward of the root ({zone})'
        assert 200 <= zone['bottom'] < zone['top'] <= 520, f'the lash stays in the standing mid band ({zone})'
        record['contact'] = zone
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
whip = next(record for record in records if record['pose'] == 'whip')
idle = next(record for record in records if record['pose'] == 'idle')
# The handoff idle is the approved base-kit stance drawing: its registration is
# the kit's own and its envelope keeps the flat idle table verbatim.
kit_idle = json.loads(combat_path.read_text())['geometry']['slider']
assert idle['registration']['scale'] == 0.72 and idle['registration']['anchorX'] == 263.22
idle['hurt'] = kit_idle

hurt_bands = [record['hurt'] for record in records]
contact = {key: whip['contact'][key] for key in ('left', 'bottom', 'right', 'top')}
# Provisional combat tuning of the Mane Windmill (#977): three identical mid
# lashes at jab-class damage on the approved preview rhythm — a short readable
# startup, one hit, block or miss per forward swing, a hitstun shorter than the
# lash spacing so a landed swing never locks the defender through the next one,
# and a long planted recovery a whiff or a nearby block can punish. CPU
# selection stays #978.
MANE_WINDMILL_MOVE = dict(
    damage=9, level='mid', push=30, hitstun=0.25, stop=[0.045, 0.07], reaction='light', lift=0,
    strikes=[{}, {}, {}],
    cels=[
        dict(phase='windup', duration=0.20, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='windup', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.12, pose=2, hit=[dict(contact)], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='settle', duration=0.08, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.12, pose=2, hit=[dict(contact)], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.09, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='settle', duration=0.08, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.12, pose=2, hit=[dict(contact)], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.12, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='recovery', duration=0.59, pose=3, hit=[], hurt=hurt_bands[3]),
    ],
)
move_line = '    ' + json.dumps({'sliderManeWindmill': MANE_WINDMILL_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"sliderManeWindmill"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderManeWindmill lines'
else:
    geometry_prefix = '    "sliderManeWindmill": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    jab_left = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderJabLeft"'))
    combat_lines.insert(jab_left, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderManeWindmill'] == hurt_bands
    assert combat['moves']['sliderManeWindmill'] == MANE_WINDMILL_MOVE

windmill_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged sliderKneeSlide block closes the manifest file'
if not any(line.startswith('  "sliderManeWindmill": [') for line in lines):
    body = '  "sliderManeWindmill": ' + json.dumps(windmill_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderManeWindmill'] == windmill_frames

staging = dict(
    key='previewStaging', id='slider-mane-windmill-preview',
    source='handoff/fighters/slider/headbang-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, hairWindow=dict(leftSource=HAIR_LEFT_SOURCE, topSource=HAIR_TOP_SOURCE),
                     lashContact=contact, idleEnvelope='geometry.slider verbatim'),
    gif=dict(game_speed='handoff/fighters/slider/headbang-v1/windmill.gif',
             slow='handoff/fighters/slider/headbang-v1/windmill-slow.gif',
             frame_review='handoff/fighters/slider/headbang-v1/poses.jpg',
             closeup='handoff/fighters/slider/headbang-v1/contact.jpg',
             game_speed_sha256=sums['windmill.gif'], slow_sha256=sums['windmill-slow.gif']),
    clips=dict(sliderManeWindmill=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderManeWindmill',
                                       indices=list(range(len(SET_ORDER))))),
    previewTimeline=registration['previewTimeline'],
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider mane windmill: four approved cels certified at the kit x2 calibration,')
print(f"lash zone {contact['left']}..{contact['right']} world px, band {contact['bottom']}..{contact['top']}")
