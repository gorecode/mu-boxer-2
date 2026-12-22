"""Export Bandit's approved standing downward heavy punch to the fight runtime.

The normals-v1 handoff at 69755112d93e1d72bb2740d94f828925953de324 pins
all nine grounded normal previews. The downward heavy — «Сверху вниз» /
Heavy Drop (#1053) — is the three approved drawings registered here: the
reused idle-a opening, the hand-load preparation and the heavy-drop contact.
Each attack drawing keeps the handoff's own anchor and scale at the kit's
standing registration, the same convention the base kit (#1043) certified:
the handoff scale is the world scale, so the two new cels measure at 0.522
and ride the kit's own sole line. The bands follow the staged standing
envelope (0..91.6..184.7..277.8..crown), and the active zone covers the drawn
downward arm from the turned shoulder to the lowered fist while the partner
foot stays planted on the same ground line.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/bandit/normals-v1'
base_handoff = project / 'handoff/fighters/bandit/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '69755112d93e1d72bb2740d94f828925953de324'
CALIBRATION = 1.0
SET_ORDER = ['idle-a', 'hand-load', 'heavy-drop']
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0
# The measured downward arm spans x +60.0..+150.3 through height 140..210,
# and the pinned contact point sits at (142.0, 161.8) scene px. The active
# mid zone covers the whole working limb with the same forward margin tuning
# as the approved straights and the standing heavy palm pair.
HIT_ZONE = dict(left=60.0, bottom=130.0, right=164.0, top=205.0)
CONTACT_WINDOW = 28

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_sums = {}
for line in (base_handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        base_sums[path.strip().lstrip('./')] = digest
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


def verify_source(name: str):
    source = handoff / 'poses' / f'{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{name} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def hand_contact_box(im: Image.Image, name: str, scale: float):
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
    assert points, f'{name}: the hand contact window is empty'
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
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'bandit-heavy-drop-{index}.webp'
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
        key='banditHeavyDrop', index=index, id=f'bandit-heavy-drop-{name}', pose=name,
        source=f'handoff/fighters/bandit/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/bandit-heavy-drop-{index}.webp',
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
    if name == 'heavy-drop':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        record['hand_box'] = hand_contact_box(original, name, scale)
        record['hit'] = [HIT_ZONE]
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1043 base kit.
idle = records[0]
assert idle['source_sha256'] == base_sums['poses/idle-a.png'], 'the idle-a drawing must match the pinned base kit'
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']

combat = json.loads(combat_path.read_text())
assert idle['hurt'] == combat['geometry']['bandit'], 'the reused idle-a envelope must equal the base standing envelope'
# The kit scale registration keeps the approved stance opening through the
# preparation and the heavy drop: both new drawings are wider than the
# standing idle silhouette while the boots stay on the same floor line.
idle_width = idle['pose_bounds']['facingRight']['front'] + idle['pose_bounds']['facingRight']['back']
prep = records[1]
contact = records[2]
for record in records[1:]:
    width = record['pose_bounds']['facingRight']['front'] + record['pose_bounds']['facingRight']['back']
    assert width > idle_width + 4, f"{record['pose']}: the prep and strike keep the stance opening"
    assert record['pose_bounds']['facingRight']['back'] > 80, f"{record['pose']}: the coat keeps its back extent"
assert abs(prep['crown'] - idle['crown']) <= 2, 'the hand-load preparation stays at the kit standing height'
assert idle['crown'] - 25 <= contact['crown'] <= idle['crown'] - 10, \
    'the authored shoulder tilt lowers the crown without changing the physical scale'
assert contact['pose_bounds']['facingRight']['front'] > idle['pose_bounds']['facingRight']['front'] + 40, \
    'the downward strike extends the far arm past the standing reach'
assert contact['pose_bounds']['facingRight']['back'] > idle['pose_bounds']['facingRight']['back'] + 4, \
    'the shoulder tilt leans the upper body without lifting the planted feet'

hit = contact['hit'][0]
assert hit['right'] > contact['contact_scene']['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['contact_scene']['x'] and hit['bottom'] < contact['contact_scene']['height'] < hit['top'], \
    'the active zone covers the drawn downward fist contact'
assert hit['right'] > contact['hand_box']['right'] + 10, 'the active zone carries the forward reach margin'
assert hit['left'] < contact['hand_box']['left'] and hit['bottom'] < contact['hand_box']['bottom'] and contact['hand_box']['top'] < hit['top'], \
    'the active zone covers the lowered fist drawing'
assert 120 <= hit['bottom'] and hit['top'] <= 220, 'the zone stays in the standing downward mid band'
assert abs(contact['contact_scene']['x'] - (491 - 219.029) * 0.522) < 0.2
assert abs(contact['contact_scene']['height'] - (684 - 374) * 0.522) < 0.2

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of the standing downward heavy (#1053): one committed
# blockable mid on the shared heavy row, the pinned preview timeline
# (prepare-contact-recoil-return), the authored 5 px preview follow-through
# and a grounded root that stays inside normal body separation.
HEAVY_DROP_MOVE = dict(
    damage=14, level='mid', push=36, hitstun=0.42, stop=[0.055, 0.085], reaction='heavy', lift=0,
    advance=[5, 5, 5, 5, 5],
    cels=[
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.10, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.13, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'banditHeavyDrop': HEAVY_DROP_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_text = combat_path.read_text()
if '"banditHeavyDrop"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_prefix = '    "banditHeavyDrop": '
    combat_text = combat_text.replace(
        '    "face": {',
        geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',\n    "face": {',
        1,
    )
    lines = combat_text.splitlines()
    anchor = next(index for index, line in enumerate(lines) if line.startswith('    "banditFarStraight":{'))
    lines.insert(anchor + 1, move_line)
    combat_text = '\n'.join(lines) + ('\n' if combat_path.read_text().endswith('\n') else '')
    combat_path.write_text(combat_text)
    combat = json.loads(combat_text)
    assert combat['geometry']['banditHeavyDrop'] == hurt_bands
    assert combat['moves']['banditHeavyDrop'] == HEAVY_DROP_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['bandit'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'banditHeavyDrop' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "banditHeavyDrop": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['banditHeavyDrop'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Bandit heavy drop: three approved cels certified at the kit registration,')
print(f"downward contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}")
