"""Exports Angelika's approved far-hand backhand to the fight runtime.

The normals-v1 handoff at 296c881d02e91ff0226b3594fd10f9af1b8e09d4 pins all
nine grounded normal previews. The diagonal far-arm backhand — «За дверь!» /
far-hand backhand (#1094) — is the three approved drawings registered here:
the reused idle-a opening, the light-load preparation and the far-backhand
contact. Each attack drawing keeps the handoff's own anchor and scale at its
pinned normals-package registration (0.206 / 0.312 / 0.386), the same
convention the base kit (#1092) certified: the handoff scale is the world
scale, every drawing rides its own sole line and stays grounded. The bands
follow the staged standing envelope (0..78.6..157.0..235.4..crown), and the
active zone sits on the drawn hand at the marked contact: the far sleeve
crosses the front of the robe through the opposing torso turn while the near
hand stays held back at the waist.

Re-running is idempotent: every assertion must hold again.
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
SET_ORDER = ['idle-a', 'light-load', 'far-backhand']
BAND_EDGES = [0.0, 78.6, 157.0, 235.4]
SOLE_TOLERANCE_WORLD = 8.0
# The measured forward reach of the far-hand backhand: the drawn hand from
# the far sleeve spans x +144.4..+160.2 through height 240.9..257.1 with the
# marked contact at x +155.2, height 252.1; the active zone covers that hand
# and the crossing forearm with the same forward margin tuning as the
# approved sibling lights, reading chest-high under the standing crown.
HIT_ZONE = dict(left=85.0, bottom=210.0, right=180.0, top=283.0)
CONTACT_WINDOW = 28
MID_BAND_BOTTOM = 157.0
STANDING_CROWN = 313.7

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_sums = {}
for line in (base_handoff / 'SHA256SUMS').read_text().splitlines():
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
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is not a hydrated PNG'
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
    target = runtime_dir / f'angelika-far-backhand-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the slippers on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='angelikaFarBackhand', index=index, id=f'angelika-far-backhand-{name}', pose=name,
        source=f'handoff/fighters/angelika/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/angelika-far-backhand-{index}.webp',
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
    if name == 'far-backhand':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        record['hand_box'] = hand_contact_box(original, name, scale)
        record['hit'] = [HIT_ZONE]
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1092 base kit.
idle = records[0]
assert idle['source_sha256'] == base_sums['poses/idle-a.png'], 'the idle-a drawing must match the pinned base kit'
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']

# The kit scale registration keeps the approved stance opening through the
# preparation and the far backhand: the gathered load stays inside the
# standing silhouette, the backhand reach extends past it, and the opposing
# shoulder turn never rises above the standing crown while the slippers stay
# grounded.
idle_width = idle['pose_bounds']['facingRight']['front'] + idle['pose_bounds']['facingRight']['back']
load, contact = records[1], records[2]
load_width = load['pose_bounds']['facingRight']['front'] + load['pose_bounds']['facingRight']['back']
contact_width = contact['pose_bounds']['facingRight']['front'] + contact['pose_bounds']['facingRight']['back']
assert load_width < idle_width, 'the preparation gathers inside the standing silhouette'
assert contact_width > idle_width + 4, 'the far backhand opens the stance through the strike'
assert contact['pose_bounds']['facingRight']['front'] > idle['pose_bounds']['facingRight']['front'], \
    'the backhand extends the forward reach'
for record in records[1:]:
    assert record['crown'] <= idle['crown'] + 2, f"{record['pose']}: the shoulder turn never rises above the standing crown"

hit = contact['hit'][0]
assert hit['right'] > contact['contact_scene']['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['contact_scene']['x'] and hit['bottom'] < contact['contact_scene']['height'] < hit['top'], \
    'the active zone covers the drawn hand contact'
assert hit['right'] > contact['hand_box']['right'] + 10, 'the active zone carries the forward reach margin'
assert MID_BAND_BOTTOM <= hit['bottom'] and hit['top'] <= STANDING_CROWN, 'the zone stays under the standing crown'

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the far-hand backhand (#1094): one quick
# blockable standing mid on the shared light class, the pinned preview
# timeline (prepare-contact-recoil-return) and a planted root with no step.
FAR_BACKHAND_MOVE = dict(
    damage=9, level='mid', push=18, hitstun=0.32, stop=[0.04, 0.065], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.07, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.07, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.07, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.09, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'angelikaFarBackhand': FAR_BACKHAND_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_text = combat_path.read_text()
if '"angelikaFarBackhand"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_prefix = '    "angelikaFarBackhand": '
    combat_text = combat_text.replace(
        '    "face": {',
        '\n' + geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',\n    "face": {',
        1,
    )
    assert combat_text.count('    "lightLeft": {') == 1, 'the move catalog has one lightLeft opening'
    combat_text = combat_text.replace('    "lightLeft": {', '\n' + move_line + '\n    "lightLeft": {', 1)
    combat_path.write_text(combat_text)
    combat = json.loads(combat_text)
    assert combat['geometry']['angelikaFarBackhand'] == hurt_bands
    assert combat['moves']['angelikaFarBackhand'] == FAR_BACKHAND_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['angelika'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'angelikaFarBackhand' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "angelikaFarBackhand": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['angelikaFarBackhand'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Angelika far backhand: three approved cels certified at the pinned registration,')
print(f"hand contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}")
