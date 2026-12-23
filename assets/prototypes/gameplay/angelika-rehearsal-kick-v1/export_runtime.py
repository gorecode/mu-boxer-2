"""Export Angelika's approved standing Rear Kick to the fight runtime.

The normals-v1 handoff at 296c881d02e91ff0226b3594fd10f9af1b8e09d4 pins the
nine normal attack previews. Angelika's rehearsal kick — «Раз, два!» (#1097) —
is the three approved drawings registered here: the reused idle-a opening, the
rear-load preparation and the rehearsal-kick contact. Each drawing keeps the
handoff's own anchor and scale at the kit's standing registration, the same
convention the base kit (#1092) certified: the handoff scale is the world
scale, so the two new cels measure at 0.403 and 0.269 and ride the kit's own
sole line with the front slipper as the projected support. The bands follow
the staged standing envelope (0..78.6..157.0..235.4..crown), and the active
zone is the measured kick slipper at the pinned contact point while the
supporting sole stays on the ground line.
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
SET_ORDER = ['idle-a', 'rear-load', 'rehearsal-kick']
BAND_EDGES = [0.0, 78.6, 157.0, 235.4]
SOLE_TOLERANCE_WORLD = 8.0
# The contact window spans the drawn kick slipper and ankle around the marked
# contact point (about 30 world pixels at the pinned 0.269 scale), so the
# measured active zone still reaches a body at the shared 140 px separation.
CONTACT_WINDOW = 110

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


def contact_zone(im: Image.Image, name: str, scale: float):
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
    assert points, f'{name}: the kick contact window is empty'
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
    if name != 'idle-a':
        assert item['projectedSupport'] == 'front', f'{name}: the handoff projects the front slipper as support'
        assert item['floorSoleOffsetsPreviewPx'] == [item['registeredSolePreviewPx']], \
            f'{name}: the supporting slipper keeps the registered sole offset'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'angelika-rehearsal-kick-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the slipper on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='angelikaRehearsalKick', index=index, id=f'angelika-rehearsal-kick-{name}', pose=name,
        source=f'handoff/fighters/angelika/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/angelika-rehearsal-kick-{index}.webp',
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
    if name == 'rehearsal-kick':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        zone = contact_zone(original, name, scale)
        record['kick_box'] = zone
        record['hit'] = [{key: zone[key] for key in ('left', 'bottom', 'right', 'top')}]
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1092 base kit.
idle = records[0]
assert idle['source_sha256'] == base_sums['poses/idle-a.png'], 'the idle-a drawing must match the pinned base kit'
base_registration = json.loads((base_handoff / 'registration.json').read_text())
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']

combat = json.loads(combat_path.read_text())
assert idle['hurt'] == combat['geometry']['angelika'], 'the reused idle-a envelope must equal the base standing envelope'
assert records[1]['crown'] <= idle['crown'], 'the rear-load preparation stays at or below the kit standing height'
assert records[2]['crown'] <= idle['crown'], 'the kick contact stays at or below the kit standing height'
assert records[1]['pose_bounds']['facingRight']['front'] < records[2]['pose_bounds']['facingRight']['front'], \
    'the bent-knee preparation stays chambered behind the contact extension'
assert 10 <= records[2]['pose_bounds']['facingRight']['front'] - records[1]['pose_bounds']['facingRight']['front'] <= 40, \
    'the rehearsal kick adds one short waist-height extension'
assert records[2]['pose_bounds']['facingRight']['front'] > idle['pose_bounds']['facingRight']['front'] + 100, \
    'the rehearsal kick extends the slipper past the standing reach'
for record in records[1:]:
    assert record['pose_bounds']['facingRight']['back'] > 25, f"{record['pose']}: the robe keeps its back extent"

hit = records[2]['hit'][0]
contact = records[2]['contact_scene']
assert hit['right'] > contact['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['x'] and hit['bottom'] < contact['height'] < hit['top'], \
    'the active zone covers the drawn kick contact'
assert hit == records[2]['kick_box'], 'the active zone is the measured slipper at the contact window'
assert 140.0 <= hit['bottom'] and hit['top'] <= 235.4, 'the zone stays at the waist-height mid band'
assert hit['left'] <= 200, 'the measured kick zone reaches a body at the shared 140 px separation'
assert 157.0 <= contact['height'] <= 235.4, 'the marked contact sits at waist height'
assert abs(contact['x'] - (952 - 122.015) * 0.269) < 0.2
assert abs(contact['height'] - (1161 - 496) * 0.269) < 0.2

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of the standing Rear Kick (#1097): one committed blockable mid
# on the shared kick class, the pinned preview rhythm
# (rear-load 150 ms, rehearsal-kick 90 ms, rear-load return 140 ms) with the
# held contact recoil and the Angelika idle settle, a planted root and no step.
REHEARSAL_KICK_MOVE = dict(
    damage=12, level='mid', push=40, hitstun=0.4, stop=[0.05, 0.075], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.15, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'angelikaRehearsalKick': REHEARSAL_KICK_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_text = combat_path.read_text()
geometry_line = '    "angelikaRehearsalKick": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
lines = combat_text.splitlines()
geometry_index = next((index for index, line in enumerate(lines) if line.startswith('    "angelikaRehearsalKick": ')), None)
if geometry_index is None:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_index = next(index for index, line in enumerate(lines) if line == '    "face": {')
    lines.insert(geometry_index, geometry_line)
else:
    lines[geometry_index] = geometry_line
move_index = next((index for index, line in enumerate(lines) if line.startswith('    "angelikaRehearsalKick":{')), None)
if move_index is None:
    anchor = next(index for index, line in enumerate(lines) if line.startswith('    "lightLeft": {'))
    lines.insert(anchor, move_line)
else:
    lines[move_index] = move_line
combat_text = '\n'.join(lines) + ('\n' if combat_path.read_text().endswith('\n') else '')
combat_path.write_text(combat_text)
combat = json.loads(combat_text)
assert combat['geometry']['angelikaRehearsalKick'] == hurt_bands
assert combat['moves']['angelikaRehearsalKick'] == REHEARSAL_KICK_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['angelika'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'angelikaRehearsalKick' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "angelikaRehearsalKick": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['angelikaRehearsalKick'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Angelika rehearsal kick: three approved cels certified at the kit registration,')
print(f"kick contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}")
