"""Export Grandma's approved standing rear-kick boot cels to the fight runtime.

The attacks-v1 handoff at bc6fa9cd40412de6399416dc78620cad6d9c4939 pins the
whole approved normal and special kit. The boot — «Освободите проход» (#1031) —
is the two approved drawings registered here: the kick-open preparation and the
boot contact. Each drawing keeps the handoff's own anchor and scale at the kit's
standing registration, the same convention the base kit (#1021), the palm clips
(#1027, #1028) and the lead-kick scuff (#1030) certified: the handoff scale is
the world scale, so the two cels measure at the kit scale and ride the kit's own
sole line.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/grandma/attacks-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'bc6fa9cd40412de6399416dc78620cad6d9c4939'
CALIBRATION = 1.0
SET_ORDER = ['kick-open', 'boot']
CLIP_LABEL = 'the standing rear-kick boot'
BAND_EDGES = [0, 83.7, 168.9, 254.1]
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
    assert points, f'{name}: the boot contact window is empty'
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
    assert item['stanceReference'] == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'grandma-boot-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='grandmaBoot', index=index, id=f'grandma-boot-{name}', pose=name,
        source=f'handoff/fighters/grandma/attacks-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/grandma-boot-{index}.webp',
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
    if name == 'boot':
        record['contact'] = contact_zone(original, name, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
contact = next(record for record in records if record['pose'] == 'boot')
assert contact['contact']['right'] > 100, 'the boot reaches further forward than the scuff poke (95.0)'
assert contact['contact']['bottom'] >= 83.7, 'the raised shoe stays above the kit low-band edge'
assert contact['contact']['top'] <= 168.9, 'the boot contact stays a mid kick below the kit mid-band edge'
# The planted-root contract: both attack cels keep the base kit's standing
# silhouette width, so the raised shoe extends the drawing without displacing
# the root, and the supporting boot stays the visible floor support.
for record in records:
    assert record['pose_bounds']['facingRight']['back'] > 80, f"{record['pose']}: the coat keeps its back extent"

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the standing rear-kick boot (#1031): the
# pinned preview timeline [130, 90, 100, 130] ms is the runtime rhythm — a
# slower, slightly longer kick than the scuff with an inactive preparation
# and recovery — one blockable mid on the shared kick class, one contact,
# the upper-body follow-through riding the measured envelope and a planted
# root without a step.
BOOT_MOVE = dict(
    damage=12, level='mid', push=40, hitstun=0.4, stop=[0.05, 0.075], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.13, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=0.09, pose=1,
             hit=[{key: contact['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.13, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'grandmaBoot': BOOT_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"grandmaBoot"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only grandmaBoot lines'
else:
    geometry_prefix = '    "grandmaBoot": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    anchor_move = next(index for index, line in enumerate(combat_lines) if line.startswith('    "lightLeft"'))
    combat_lines.insert(anchor_move, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['grandmaBoot'] == hurt_bands
    assert combat['moves']['grandmaBoot'] == BOOT_MOVE

gif = handoff / 'gifs/boot.gif'
gif_slow = handoff / 'gifs/boot-slow.gif'
audit_sheet = handoff / 'audit/boot.jpg'
manifest = json.loads(manifest_path.read_text())
if 'grandmaBoot' not in manifest:
    manifest['grandmaBoot'] = [record['registration'] for record in records]
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')

ledger_path = root / 'runtime-assets.json'
staging = dict(
    key='previewStaging', id='grandma-boot-preview',
    source='handoff/fighters/grandma/attacks-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(
        factor=CALIBRATION,
        bootContact=dict({key: contact['contact'][key] for key in ('left', 'bottom', 'right', 'top')},
                         sourcePoint=contact['contact']['sourcePoint']),
        stanceReference='idle-a',
        soleLine='the kit anchor convention',
    ),
    gif=dict(
        game_speed='handoff/fighters/grandma/attacks-v1/gifs/boot.gif',
        slow='handoff/fighters/grandma/attacks-v1/gifs/boot-slow.gif',
        frame_review='handoff/fighters/grandma/attacks-v1/audit/boot.jpg',
        game_speed_sha256=sha256(gif),
        slow_sha256=sha256(gif_slow),
        frame_review_sha256=sha256(audit_sheet),
    ),
    clips=dict(
        grandmaBoot=dict(label=CLIP_LABEL, poses=SET_ORDER, set='grandmaBoot', indices=[0, 1]),
        clipCels=[0, 1, 1, 0],
    ),
)
if not ledger_path.exists():
    ledger_path.write_text(json.dumps([*records, staging], indent=1) + '\n')
else:
    ledger_path.write_text(json.dumps([*records, staging], indent=1) + '\n')
print('grandma-boot export ok:', [record['id'] for record in records])
