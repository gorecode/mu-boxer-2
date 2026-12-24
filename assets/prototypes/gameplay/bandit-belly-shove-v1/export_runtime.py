"""Export Bandit's approved Belly Shove special to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins
Belly shove («Пузом вперёд», #1123). Four runtime cels form its registered clip:
the reused approved idle-a opening (byte-identical to the base-v1 idle-a drawing),
the belly-load puff-up preparation, the belly-hit shirted-belly contact and the
belly-out recovery drawing. Each attack drawing keeps the handoff's own anchor
and scale (the handoff scale is the world scale, CALIBRATION = 1.0) and rides the
kit's own ground line. The active zone covers the marked shirted belly contact
(`features.belly` and the drawn belly window around it) and stays disjoint from
the near hand, the far-hand fingers below the belly and the forehead/head. The
preview root step (x 318 -> 322 -> 335) maps to the non-decreasing cumulative
advance [4, 17, ...]; the shared worker travel caps it at body separation and
the arena wall and a guarded contact stops the remaining root advance.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/bandit/specials-v1'
base_handoff = project / 'handoff/fighters/bandit/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79'
CALIBRATION = 1.0
KEY = 'banditBellyShove'
SET_ORDER = ['idle-a', 'belly-load', 'belly-hit', 'belly-out']
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0
CONTACT_WINDOW = 28
# The marked shirted-belly mid zone: covers belly_box and features.belly, sits
# strictly inside the standing mid band (184.7..277.8), and stays disjoint from
# the measured far-hand finger box, near-hand box and forehead box.
HIT_ZONE = dict(left=50.0, bottom=186.0, right=132.0, top=244.0)
ADVANCE = [4, 17, 17, 17, 17]


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
base_sums = {}
for line in (base_handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        base_sums[path.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
approved = registration['approved']
base_registration = json.loads((base_handoff / 'registration.json').read_text())
preview_camera = registration['previewCamera']

assert sums.get('poses/idle-a.png') == base_sums.get('poses/idle-a.png') == approved['idle-a']['sha256'], (
    'the specials-v1 idle-a cel is the byte-exact approved base idle-a'
)
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert abs(frames['idle-a']['scale'] - base_registration['frames']['idle-a']['scale']) < 1e-9

preview_timeline = next(m['previewTimeline'] for m in [registration['moves']['belly-shove']])
assert [entry['pose'] for entry in preview_timeline] == ['idle-a', 'belly-load', 'belly-hit', 'belly-hit', 'belly-out', 'idle-a']
assert [entry['ms'] for entry in preview_timeline] == [340, 160, 100, 80, 160, 380]
base_px = preview_timeline[0]['x']
assert preview_timeline[1]['x'] - base_px == ADVANCE[0]
assert preview_timeline[2]['x'] - base_px == ADVANCE[1]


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


def box_in_world(im: Image.Image, anchor, scale, lw, hw, rw, hh):
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs, ys = [], []
    for y in range(height):
        wh = (ay - y) * scale
        if not (hw <= wh < hh):
            continue
        for x in range(width):
            wx = (x - ax) * scale
            if lw <= wx < rw and alpha.getpixel((x, y)) >= 128:
                xs.append(x)
                ys.append(y)
    assert xs, f'empty measurement window {(lw, hw, rw, hh)}'
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        bottom=round(max(0.0, (ay - (max(ys) + 1)) * scale), 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        top=round((ay - min(ys)) * scale, 1),
    )


def pose_bounds(bbox, anchor, scale):
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def overlaps(a, b) -> bool:
    return a['left'] <= b['right'] and b['left'] <= a['right'] and a['bottom'] <= b['top'] and b['bottom'] <= a['top']


def verify_source(rel_file: str):
    source = handoff / rel_file
    digest = sha256(source)
    assert digest == sums[rel_file], f'{rel_file} is not the pinned handoff file'
    return source, digest


records = []
for name, index in [(name, index) for index, name in enumerate(SET_ORDER)]:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'bandit-belly-shove-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    source_info = item.get('source')
    sheet_fields = {}
    if source_info is not None:
        sheet_name = source_info['sheet']
        sheet_digest = sha256(handoff / sheet_name)
        assert sums.get(sheet_name) == sheet_digest, f'{name}: source sheet matches SHA256SUMS'
        sheet_fields = dict(
            source_sheet=f'handoff/fighters/bandit/specials-v1/{sheet_name}',
            source_sheet_sha256=sheet_digest,
            source_origin_for_padded_cel=source_info['sourceOriginForPaddedCel'],
        )
    record = dict(
        key=KEY, index=index, id=f'bandit-belly-shove-{name}', pose=name,
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        **sheet_fields,
        calibration=CALIBRATION,
        preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/bandit-belly-shove-{index}.webp',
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
    if name == 'belly-hit':
        bx, by = item['features']['belly']
        belly_scene = dict(x=round((bx - ax) * scale, 1), height=round((ay - by) * scale, 1))
        # Measurement windows in world coordinates of the drawn parts (pixel-verified below).
        belly_box = box_in_world(original, item['anchor'], scale, 86, 190, 113, 232)
        far_hand_box = box_in_world(original, item['anchor'], scale, 88, 148, 122, 180)
        near_hand_box = box_in_world(original, item['anchor'], scale, -118, 120, -35, 178)
        forehead_box = box_in_world(original, item['anchor'], scale, -30, 285, 56, 353)
        record.update(
            contact_scene=belly_scene, belly_box=belly_box,
            far_hand_box=far_hand_box, near_hand_box=near_hand_box, forehead_box=forehead_box,
            hit=[HIT_ZONE],
        )
    records.append(record)

# The opening cel is the exact approved idle-a drawing of the #1043 base kit.
idle = records[0]
base_idle_sums = base_sums['poses/idle-a.png']
assert idle['source_sha256'] == base_idle_sums == approved['idle-a']['sha256']
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']

combat = json.loads(combat_path.read_text())
assert idle['hurt'] == combat['geometry']['bandit'], 'the reused idle-a envelope must equal the base standing envelope'
idle_width = idle['pose_bounds']['facingRight']['front'] + idle['pose_bounds']['facingRight']['back']
for record in records[1:]:
    assert record['crown'] > 340 and abs(record['crown'] - idle['crown']) <= 22, f"{record['pose']}: the standing scale stays close to the kit's ({record['crown']})"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD
    assert len(record['hurt']) == len(idle['hurt']), f"{record['pose']}: the standing envelope keeps its measured bands"

contact = records[2]
zone = contact['hit'][0]
belly_box = contact['belly_box']
assert zone['left'] <= belly_box['left'] and belly_box['right'] <= zone['right'], 'the active zone covers the drawn belly width'
assert zone['bottom'] <= belly_box['bottom'] and belly_box['top'] <= zone['top'], 'the active zone covers the drawn belly height'
assert zone['left'] < contact['contact_scene']['x'] < zone['right'] and zone['bottom'] < contact['contact_scene']['height'] < zone['top'], (
    'the active zone contains the pinned features.belly point'
)
for label in ('near_hand_box', 'far_hand_box', 'forehead_box'):
    assert not overlaps(zone, contact[label]), f'the active belly zone never touches {label}'
assert 184.7 < zone['bottom'] and zone['top'] < 277.8, 'the active zone stays strictly inside the standing mid band'

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of Belly Shove (#1123): one blockable mid belly contact on a
# close startup and punishable recovery, modest clean damage (12) with moderate
# clean push (44) and smaller guard push (guardPush 20, ~44 px vs ~20 px slide),
# light standing reaction with lift 0 (no crossing and no knockdown), and the
# bounded 4 -> 17 px small step derived from the pinned preview root x offsets.
BELLY_SHOVE_MOVE = dict(
    damage=12, level='mid', push=44, guardPush=20, hitstun=0.34, stop=[0.045, 0.07], reaction='light', lift=0,
    advance=ADVANCE,
    cels=[
        dict(phase='windup', duration=0.16, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.10, pose=2, hit=[{key: zone[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.08, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.16, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)

combat_text = combat_path.read_text()
geometry_line = '    "banditBellyShove": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_body = '    "banditBellyShove": ' + json.dumps(BELLY_SHOVE_MOVE, separators=(',', ':'))
lines = combat_text.splitlines()
if not any(line.startswith('    "banditBellyShove": ') for line in lines):
    face_index = next(i for i, line in enumerate(lines) if line == '    "face": {')
    lines.insert(face_index, geometry_line)
    moves_close = next(i for i in range(len(lines) - 1, -1, -1) if lines[i] == '  }')
    last_entry = moves_close - 1
    assert lines[last_entry].startswith('    "') and not lines[last_entry].endswith(',')
    lines[last_entry] = lines[last_entry] + ','
    lines.insert(moves_close, move_body)
else:
    for index, line in enumerate(lines):
        if line.startswith('    "banditBellyShove": '):
            lines[index] = geometry_line if line.endswith('],') else (move_body + ',' if line.endswith(',') else move_body)
combat_path.write_text('\n'.join(lines) + '\n')

combat = json.loads(combat_path.read_text())
assert combat['geometry']['banditBellyShove'] == hurt_bands
assert combat['moves']['banditBellyShove'] == BELLY_SHOVE_MOVE

manifest = json.loads(manifest_path.read_text())
assert manifest['bandit'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'banditBellyShove' not in manifest:
    mlines = manifest_path.read_text().splitlines()
    assert mlines[-1] == '}' and mlines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "banditBellyShove": ' + json.dumps([record['registration'] for record in records], indent=2).replace('\n', '\n  ')
    mlines[-2] = '  ],'
    mlines[-1] = body
    mlines.append('}')
    manifest_path.write_text('\n'.join(mlines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['banditBellyShove'][0] == manifest['bandit'][0]
assert manifest['banditBellyShove'][1:] == [record['registration'] for record in records[1:]]

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Bandit Belly Shove: four approved cels certified at their handoff registration,')
print(f"belly contact {zone['left']}..{zone['right']} x {zone['bottom']}..{zone['top']}, belly point {contact['contact_scene']}")
print(f"non-contact separation: near hand < {contact['near_hand_box']['right']}, far finger < {contact['far_hand_box']['top']}, forehead > {contact['forehead_box']['bottom']}")
