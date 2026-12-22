"""Export Bandit's approved crouching rising heavy punch to the fight runtime.

The normals-v1 handoff at 69755112d93e1d72bb2740d94f828925953de324 pins
all nine grounded normal previews. The crouching rising heavy — «Снизу
вверх» / Rising Heavy (#1057) — is the three approved drawings registered
here: the reused crouch opening, the low-hand-load preparation and the
low-rising contact. Each attack drawing keeps the handoff's own anchor and
scale at the kit's crouch registration, the same convention the base kit
(#1043) and the staged crouch straight (#1056) certified: the handoff scale
is the world scale, so the drawings measure at 0.37 and 0.371 and ride the
kit's own crouch sole line. The bands follow the staged crouch envelope
(0..127.9..crown), and the active zone covers the visible raised fist and
forearm while the knees stay bent.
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
SET_ORDER = ['crouch', 'low-hand-load', 'low-rising']
BAND_EDGES = [0.0, 127.9]
SOLE_TOLERANCE_WORLD = 8.0
STANDING_CROWN = 370.9
STANDING_SHOULDER_EDGE = 277.8
# The measured raised fist and forearm span x +55..+110 through height
# ~190..248, and the pinned contact point sits at (105.9, 230.4) scene px.
# The active mid zone covers the working fist and forearm with the same
# forward margin tuning as the approved standing heavy and crouch straight.
HIT_ZONE = dict(left=60.0, bottom=190.0, right=130.0, top=250.0)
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
    assert points, f'{name}: the fist contact window is empty'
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
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'bandit-low-rising-{index}.webp'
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
        key='banditLowRising', index=index, id=f'bandit-low-rising-{name}', pose=name,
        source=f'handoff/fighters/bandit/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/bandit-low-rising-{index}.webp',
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
    if name == 'low-rising':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        record['hand_box'] = hand_contact_box(original, name, scale)
        record['hit'] = [HIT_ZONE]
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved crouch drawing of the #1043 base kit.
crouch = records[0]
assert crouch['source_sha256'] == base_sums['poses/crouch.png'], 'the crouch drawing must match the pinned base kit'
assert frames['crouch']['anchor'] == base_registration['frames']['crouch']['anchor']
assert frames['crouch']['scale'] == base_registration['frames']['crouch']['scale']

combat = json.loads(combat_path.read_text())
assert crouch['hurt'] == combat['geometry']['banditStates']['6'], 'the reused crouch envelope must equal the base crouch envelope'
for record in records[1:]:
    assert record['crown'] < STANDING_SHOULDER_EDGE, f"{record['pose']}: the crouched silhouette stays below the standing shoulder band"
    assert abs(record['crown'] - crouch['crown']) <= 10, f"{record['pose']}: the crouch height stays close to the base crouch"
    assert record['pose_bounds']['facingRight']['back'] > 80, f"{record['pose']}: the coat keeps its back extent, the root stays planted"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD, f"{record['pose']}: the anchor keeps both soles on the ground line"

contact = records[2]
assert contact['pose_bounds']['facingRight']['front'] > crouch['pose_bounds']['facingRight']['front'] + 10, \
    'the raised crouching fist projects forward of the crouch silhouette'
hit = contact['hit'][0]
assert hit['right'] > contact['contact_scene']['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['contact_scene']['x'] and hit['bottom'] < contact['contact_scene']['height'] < hit['top'], \
    'the active zone covers the drawn fist contact'
assert hit['right'] > contact['hand_box']['right'] + 10, 'the active zone carries the forward reach margin'
assert hit['left'] < contact['hand_box']['left'] and hit['bottom'] < contact['hand_box']['bottom'] and contact['hand_box']['top'] < hit['top'], \
    'the active zone covers the visible raised fist drawing'
assert hit['bottom'] >= BAND_EDGES[1], 'the zone rides above the crouch low band edge'
assert hit['top'] <= 258.0, 'the zone stays below the crouched crown edge'
assert abs(contact['contact_scene']['x'] - (608 - 322.636) * 0.371) < 0.2
assert abs(contact['contact_scene']['height'] - (697 - 76) * 0.371) < 0.2

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the crouching rising heavy (#1057): one committed
# blockable mid on the shared heavy row, the pinned preview timeline
# (prepare-contact-recoil-return-ready) and a planted root without a step.
LOW_RISING_MOVE = dict(
    damage=14, level='mid', push=36, hitstun=0.42, stop=[0.055, 0.085], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.12, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.09, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.12, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.1, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'banditLowRising': LOW_RISING_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_text = combat_path.read_text()
if '"banditLowRising"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_prefix = '    "banditLowRising": '
    combat_text = combat_text.replace(
        '    "face": {',
        geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',\n    "face": {',
        1,
    )
    lines = combat_text.splitlines()
    anchor = next(index for index, line in enumerate(lines) if line.startswith('    "banditLowStraight":{'))
    lines.insert(anchor + 1, move_line)
    combat_text = '\n'.join(lines) + ('\n' if combat_path.read_text().endswith('\n') else '')
    combat_path.write_text(combat_text)
    combat = json.loads(combat_text)
    assert combat['geometry']['banditLowRising'] == hurt_bands
    assert combat['moves']['banditLowRising'] == LOW_RISING_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['bandit'][6] == {
    'width': crouch['registration']['width'],
    'height': crouch['registration']['height'],
    'anchorX': crouch['registration']['anchorX'],
    'anchorY': crouch['registration']['anchorY'],
    'scale': crouch['registration']['scale'],
}, 'the reused crouch manifest frame must match the base kit crouch'
if 'banditLowRising' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "banditLowRising": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['banditLowRising'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Bandit rising heavy: three approved cels certified at the crouch registration,')
print(f"raised fist contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}")
