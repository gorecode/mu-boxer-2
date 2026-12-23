"""Export Angelika's approved crouching rear-kick sweep to the fight runtime.

The normals-v1 handoff at 296c881d02e91ff0226b3594fd10f9af1b8e09d4 pins the
whole approved normal kit. The sweeping slipper — «Сцена закрыта» / Crouching
Rear Kick (#1101) — is the three approved drawings registered here: the reused
base-kit crouch, the sweep-load preparation and the crouch-sweep contact. Each
attack drawing keeps the handoff's own anchor and scale, so the
high-resolution cels render at the same physical world size as the base kit's
crouch, and both soles stay on the kit's ground line. The bands follow the
staged crouch envelope (0..115.2..crown), and the active zone is the measured
sweeping-slipper contact region at the pinned mark near the floor.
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
SET_ORDER = ['crouch', 'sweep-load', 'crouch-sweep']
BAND_EDGES = [0.0, 115.2]
SOLE_TOLERANCE_WORLD = 8.0
STANDING_SHOULDER_EDGE = 235.4
CONTACT_WINDOW = 28
MOVE_KEY = 'angelikaCrouchSweep'
RUNTIME_PREFIX = 'angelika-crouch-sweep'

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


def verify_pinned(relative: str):
    path = handoff / relative
    digest = sha256(path)
    assert digest == sums[relative], f'{relative} does not match the pinned checksum'
    return path, digest


def verify_source(name: str):
    source, digest = verify_pinned(f'poses/{name}.png')
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def slipper_contact_box(im: Image.Image, name: str, scale: float):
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
    assert points, f'{name}: the slipper contact window is empty'
    xs = [point_[0] for point_ in points]
    ys = [point_[1] for point_ in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round(max(0.0, (ay - (max(ys) + 1)) * scale), 1),
        top=round((ay - min(ys)) * scale, 1),
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    if name == 'crouch':
        assert item.get('reuse') == 'crouch', f'{name}: the crouch cel is the reused base-kit drawing'
    else:
        assert item.get('stanceReference') == 'crouch', f'{name}: the kit stance reference'
        assert item.get('projectedSupport') == 'rear', f'{name}: the rear support keeps its weight'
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
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the slippers on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    assert crown < STANDING_SHOULDER_EDGE, f'{name}: the crouched silhouette stays below the standing shoulder band ({crown})'
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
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
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if name == 'crouch-sweep':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        record['slipper_box'] = slipper_contact_box(original, name, scale)
        record['hit'] = [record['slipper_box']]
    return record


for relative in ['gifs/crouch-sweep.gif', 'gifs/crouch-sweep-slow.gif', 'audit/crouch-sweep.jpg',
                 'source/sweep-load.png', 'source/sweep-contact.png']:
    verify_pinned(relative)

records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved crouch drawing of the #1092 base kit.
crouch = records[0]
assert crouch['source_sha256'] == base_sums['poses/crouch.png'], 'the crouch drawing must match the pinned base kit'
assert frames['crouch']['anchor'] == base_registration['frames']['crouch']['anchor']
assert frames['crouch']['scale'] == base_registration['frames']['crouch']['scale']

combat = json.loads(combat_path.read_text())
assert crouch['hurt'] == combat['geometry']['angelikaStates']['6'], 'the reused crouch envelope must equal the base crouch envelope'
for record in records[1:]:
    assert record['crown'] <= crouch['crown'], f"{record['pose']}: the crouched attack stays at or below the base crouch crown"
    assert record['pose_bounds']['facingRight']['back'] > 80, f"{record['pose']}: the coat keeps its back extent, the root stays planted"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD, f"{record['pose']}: the anchor keeps both slippers on the ground line"

# The torso twist loads the weight over the rear support and folds the leading
# side: the preparation pulls the silhouette back, and the contact keeps the
# reach in the marked sweeping slipper rather than a forward lunge.
load, contact = records[1], records[2]
assert load['pose_bounds']['facingRight']['back'] > crouch['pose_bounds']['facingRight']['back'], \
    'the preparation twists the weight over the rear support'
assert contact['pose_bounds']['facingRight']['front'] < crouch['pose_bounds']['facingRight']['front'], \
    'the sweep keeps the torso folded instead of lunging forward'

hit = contact['hit'][0]
point_x, point_height = contact['contact_scene']['x'], contact['contact_scene']['height']
assert hit['left'] <= point_x <= hit['right'] and hit['bottom'] <= point_height <= hit['top'], \
    'the active slipper zone covers the marked contact point'
assert hit['right'] >= contact['slipper_box']['right'], 'the active zone covers the drawn sweeping slipper tip'
assert hit['top'] <= BAND_EDGES[1], 'the slipper zone stays inside the low band under the crouch band edge'
assert hit['bottom'] >= 0.0, 'the slipper zone rides near the kit ground line'

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the crouching rear-kick sweep (#1101): one low
# contact with the ordinary knockdown on the shared low-sweep row (the Bandit
# crouching sweep #1059), the pinned preview rhythm (load-contact-return) with
# the visible preparation and the floor-level reach, and a planted root
# without a step.
SWEEP_MOVE = dict(
    damage=18, level='low', push=65, hitstun=0.65, stop=[0.055, 0.085], reaction='down', lift=0,
    cels=[
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({MOVE_KEY: SWEEP_MOVE}, separators=(',', ':'))[1:-1] + '\n'

combat_text = combat_path.read_text()
if f'"{MOVE_KEY}"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_line = '    "' + MOVE_KEY + '": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',\n'
    combat_text = combat_text.replace('    "face": {', geometry_line + '    "face": {', 1)
    suffix = '  }\n}\n'
    assert combat_text.endswith(suffix), 'the moves table ends with the last catalog move'
    head = combat_text[:-len(suffix)]
    assert head.endswith('}\n'), 'the last catalog move ends its own line'
    combat_text = head[:-1] + ',\n' + move_line + suffix
    combat = json.loads(combat_text)
    assert combat['geometry'][MOVE_KEY] == hurt_bands
    assert combat['moves'][MOVE_KEY] == SWEEP_MOVE
    combat_path.write_text(combat_text)

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['angelika'][6] == {
    'width': crouch['registration']['width'],
    'height': crouch['registration']['height'],
    'anchorX': crouch['registration']['anchorX'],
    'anchorY': crouch['registration']['anchorY'],
    'scale': crouch['registration']['scale'],
}, 'the reused crouch manifest frame must match the base kit crouch'
manifest[MOVE_KEY] = clip_frames
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=2) + '\n')
print('Angelika crouching rear-kick sweep: three approved cels certified at the pinned anchors and scale,')
print(f"sweeping slipper contact {point_x} at height {point_height}, slipper zone {hit['left']}..{hit['right']} x {hit['bottom']}..{hit['top']}")
