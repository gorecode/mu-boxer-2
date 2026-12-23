"""Export Angelika's approved standing heavy shoulder bump to the fight runtime.

The normals-v1 handoff at 296c881d02e91ff0226b3594fd10f9af1b8e09d4 pins the
whole approved normal kit. The curt sideways shoulder bump — «Мы закрыты!» /
Standing Heavy (#1095) — is the three approved drawings registered here: the
reused base-kit idle-a opening, the heavy-load preparation and the
shoulder-bump contact. Each attack drawing keeps the handoff's own anchor and
scale, so the high-resolution cels render at the same physical world size as
the base kit's standing idle, and both soles stay on the kit's ground line.
The active shoulder box follows the measured front-shoulder silhouette around
the pinned contact marker, and the contact frame's 8 preview-px lunge maps to
the world advance at the pinned preview camera (0.72).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/normals-v1'
base_handoff = project / 'handoff/fighters/angelika/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '296c881d02e91ff0226b3594fd10f9af1b8e09d4'
CALIBRATION = 1.0
SET_ORDER = ['idle-a', 'heavy-load', 'shoulder-bump']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
# The front of the shoulder at the visible contact marker: the forward 35
# world px of the silhouette in the +/-25 world px band around the pinned
# contact height. The pinned marker sits inside this measured shoulder box.
SHOULDER_DEPTH = 35.0
SHOULDER_HALF_BAND = 25.0
MOVE_KEY = 'angelikaShoulderBump'
RUNTIME_PREFIX = 'angelika-shoulder-bump'

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
base_sums = {}
for line in (base_handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        base_sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_registration = json.loads((base_handoff / 'registration.json').read_text())
records = []


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, _ in points) + 1, max(y for _, y in points) + 1]


def transparent_count(im: Image.Image) -> int:
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


def last_solid_row(im: Image.Image) -> int:
    alpha = im.getchannel('A')
    width, height = im.size
    return max(y for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128)


def measured_box(im: Image.Image, anchor, scale, lo, hi, ground=False):
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = [(x - ax) * scale for x in range(width) if alpha.getpixel((x, y)) > 0]
            if row:
                xs += [min(row), max(row) + scale]
    if not xs:
        return None
    return dict(left=round(min(xs), 1), bottom=round(0.0 if ground else lo, 1), right=round(max(xs), 1), top=round(hi, 1))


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


def verify_pinned(relative: str):
    path = handoff / relative
    digest = sha256(path)
    assert digest == sums[relative], f'{relative} does not match the pinned checksum'
    return path, digest


def verify_source(name: str):
    source, digest = verify_pinned(f'poses/{name}.png')
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def shoulder_contact_box(im: Image.Image, item: dict, scale: float):
    """Measured front-shoulder silhouette around the pinned contact marker."""
    ax, ay = item['anchor']
    point = item['contact']
    point_x = (point[0] - ax) * scale
    point_height = (ay - point[1]) * scale
    alpha = im.getchannel('A')
    width, height = im.size
    xs, ys = [], []
    for y in range(height):
        world_h = (ay - y) * scale
        if not (point_height - SHOULDER_HALF_BAND <= world_h <= point_height + SHOULDER_HALF_BAND):
            continue
        for x in range(width):
            if alpha.getpixel((x, y)) < 1:
                continue
            world_x = (x - ax) * scale
            if world_x >= point_x - SHOULDER_DEPTH:
                xs.append(world_x)
                ys.append(world_h)
    assert xs and ys, 'shoulder-bump: the measured front-shoulder region is empty'
    box = dict(
        left=round(min(xs), 1),
        bottom=round(point_height - SHOULDER_HALF_BAND, 1),
        right=round(max(xs) + scale, 1),
        top=round(point_height + SHOULDER_HALF_BAND, 1),
    )
    assert box['left'] <= point_x <= box['right'] and box['bottom'] <= point_height <= box['top'], \
        'shoulder-bump: the measured front shoulder covers the pinned contact marker'
    return box, point_x, point_height


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit standing stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'{RUNTIME_PREFIX}-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the soles on the ground line ({sole})'
    alpha = original.getchannel('A')
    points_y = [y for y in range(height) if any(alpha.getpixel((x, y)) > 0 for x in range(width))]
    crown = (ay - min(points_y)) * scale
    bottom = (ay - max(points_y)) * scale
    splits = [bottom + (crown - bottom) * k / BANDS for k in range(BANDS + 1)]
    hurt = [measured_box(decoded, item['anchor'], scale, lo, hi, ground=band == 0)
            for band, (lo, hi) in enumerate(zip(splits, splits[1:]))]
    assert all(hurt), f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=MOVE_KEY, index=index, id=f'{RUNTIME_PREFIX}-{name}', pose=name,
        source=f'handoff/fighters/angelika/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{RUNTIME_PREFIX}-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=round(crown, 1), hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if name == 'shoulder-bump':
        box, point_x, point_height = shoulder_contact_box(original, item, scale)
        record['contact_scene'] = dict(x=round(point_x, 1), height=round(point_height, 1))
        record['shoulder_box'] = box
        record['hit'] = [box]
    return record


for relative in ['gifs/shoulder-bump.gif', 'gifs/shoulder-bump-slow.gif', 'audit/shoulder-bump.jpg', 'source/shoulder-contact.png']:
    verify_pinned(relative)

records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1092 base kit.
idle = records[0]
assert idle['source_sha256'] == base_sums['poses/idle-a.png'], 'the idle-a drawing must match the pinned base kit'
assert idle['source_sha256'] == registration['approved']['idle-a']['sha256'], 'the reused idle matches the normals package approval'
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']
assert idle['runtime_sha256'] == sha256(runtime_dir / 'angelika-0.webp'), 'the reused idle runtime stays byte-identical to the base export'

combat = json.loads(combat_path.read_text())
assert idle['hurt'] == combat['geometry']['angelika'], 'the reused idle-a envelope must equal the base standing envelope'
prep = records[1]
contact = records[2]
for record in records[1:]:
    assert record['pose_bounds']['facingRight']['back'] > 60, f"{record['pose']}: the figure keeps its back extent, the root stays planted"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD, f"{record['pose']}: the anchor keeps the soles on the ground line"
    assert record['crown'] <= idle['crown'], f"{record['pose']}: the heavy preparation and contact stay at or below the standing crown"
assert contact['pose_bounds']['facingRight']['front'] > prep['pose_bounds']['facingRight']['front'] + 4, \
    'the shoulder bump drives the front shoulder past the loaded preparation'

# The pinned preview draws the contact frame 8 preview px forward and returns
# its sprite offset to 0 on the load return. The runtime cumulative advance
# starts on the active contact cel at the world scale of that preview camera,
# then holds the committed step through the recovery (never rewinding the root).
preview_camera = registration['previewCamera']
assert preview_camera['worldToPreviewPx'] == 0.72, 'the pinned preview camera scale'
contact_timeline = next(entry for entry in registration['moves']['shoulder-bump']['previewTimeline']
                        if entry['phase'] == 'Контакт')
assert contact_timeline['pose'] == 'shoulder-bump'
preview_offset = contact_timeline['previewOffsetX']
world_advance = round(preview_offset / preview_camera['worldToPreviewPx'], 3)
assert abs(world_advance * preview_camera['worldToPreviewPx'] - preview_offset) < 0.001
contact['preview_offset_px'] = preview_offset
contact['world_advance'] = world_advance

hit = contact['hit'][0]
point_x, point_height = contact['contact_scene']['x'], contact['contact_scene']['height']
assert hit == contact['shoulder_box'], 'the active zone is the measured front shoulder at the contact marker'
assert hit['left'] <= point_x <= hit['right'] and hit['bottom'] <= point_height <= hit['top'], \
    'the active front-shoulder zone covers the marked contact point'
assert abs(point_x - (886 - 418.913) * 0.183) < 0.2
assert abs(point_height - (1692 - 415) * 0.183) < 0.2
assert 150 <= point_height <= 300, 'the shoulder marker sits at chest-to-shoulder mid height'
assert hit['bottom'] >= 150 and hit['top'] <= idle['hurt'][2]['top'] + 30, \
    'the shoulder zone stays around the standing chest-to-shoulder mid band'

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of the standing Heavy (#1095): one committed blockable mid on
# the shared heavy row, the pinned preview rhythm (heavy-load preparation,
# shoulder-bump contact, recoil on the contact drawing, heavy-load return and
# idle-a settle) with the 8 preview-px lunge translated to world advance.
SHOULDER_BUMP_MOVE = dict(
    damage=14, level='mid', push=36, hitstun=0.42, stop=[0.055, 0.085], reaction='heavy', lift=0,
    advance=[0, world_advance, world_advance, world_advance, world_advance],
    cels=[
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.10, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({MOVE_KEY: SHOULDER_BUMP_MOVE}, separators=(',', ':'))[1:-1] + '\n'

combat_text = combat_path.read_text()
if f'"{MOVE_KEY}"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_line = '    "' + MOVE_KEY + '": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',\n'
    combat_text = combat_text.replace('    "face": {', geometry_line + '    "face": {', 1)
    suffix = '\n  }\n}\n'
    assert combat_text.endswith(suffix), 'the moves table ends with the last catalog move'
    combat_text = combat_text[:-len(suffix)] + ',\n' + move_line + '  }\n}\n'
    combat = json.loads(combat_text)
    assert combat['geometry'][MOVE_KEY] == hurt_bands
    assert combat['moves'][MOVE_KEY] == SHOULDER_BUMP_MOVE
    combat_path.write_text(combat_text)

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['angelika'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
manifest[MOVE_KEY] = clip_frames
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=2) + '\n')
print('Angelika shoulder bump: three approved cels certified at the pinned anchors and scale,')
print(f"front-shoulder contact {point_x} at height {point_height}, shoulder zone {hit['left']}..{hit['right']} x {hit['bottom']}..{hit['top']}, preview lunge {preview_offset}px -> world advance {world_advance}")
