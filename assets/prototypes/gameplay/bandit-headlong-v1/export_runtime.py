"""Export Bandit's approved Running Headbutt special («С разбега», #1125) to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins
Running headbutt («С разбега», #1125). Five runtime cels form its registered set:
the reused approved idle-a opening (byte-identical to base-v1 idle-a), run-load,
run-stride, run-pass and the forehead contact run-hit. Each drawing keeps the
handoff's own anchor and scale (CALIBRATION = 1.0) and sole ground line.
The preview timeline's run beats (`run-stride` 90 ms, `run-pass` 60 ms,
`run-stride` 80 ms; x deltas +80, +78, +64 = 222 arena px) map to one smooth
continuous grounded slide (`slide.distance = 222` over cels 1..3), while the load
stays planted on the spot. Only the terminal active `run-hit` cel carries a hit
zone: the marked forehead mid zone around `features.forehead`, disjoint from the
tucked-back hands. Early load, early run and braking recovery carry no hit zone.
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
KEY = 'banditHeadlong'
SET_ORDER = ['idle-a', 'run-load', 'run-stride', 'run-pass', 'run-hit']
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0
# The marked forehead mid zone: covers the measured brow/forehead box and
# features.forehead, sits strictly inside the standing mid band (184.7..277.8),
# and stays far disjoint from the tucked-back hands behind the shoulders.
HIT_ZONE = dict(left=94.0, bottom=234.0, right=128.0, top=265.0)
# Preview run budget: x 210 -> 290 -> 368 -> 432 gives +80 +78 +64 = 222 px.
RUN_BUDGET = 222
SLIDE_CELS = [1, 2, 3]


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

preview_timeline = registration['moves']['headlong']['previewTimeline']
assert [(entry['pose'], entry['ms']) for entry in preview_timeline] == [
    ('idle-a', 360), ('run-load', 160), ('run-stride', 90), ('run-pass', 60),
    ('run-stride', 80), ('run-hit', 90), ('run-load', 190), ('idle-a', 360),
], 'the pinned preview beat sequence'
assert [preview_timeline[i]['x'] - preview_timeline[i - 1]['x'] for i in range(2, 5)] == [80, 78, 64]
assert 80 + 78 + 64 == RUN_BUDGET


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


def measured_box(im: Image.Image, anchor, scale, lo, hi, top_label=None):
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
    return dict(left=round(min(xs), 1), bottom=round(lo, 1), right=round(max(xs), 1),
                top=top_label if top_label is not None else round(hi, 1))


def hurt_bands_for(name: str, im: Image.Image, anchor, scale, bbox):
    ax, ay = anchor
    crown_exact = (ay - bbox[1]) * scale
    crown = round(crown_exact, 1)
    if crown < BAND_EDGES[-1] + 5.0:
        # run-hit lunges the head into the mid band: three clean height bands.
        spans = [(BAND_EDGES[0], BAND_EDGES[1], BAND_EDGES[1]),
                 (BAND_EDGES[1], BAND_EDGES[2], BAND_EDGES[2]),
                 (BAND_EDGES[2], crown_exact + 1e-6, crown)]
    else:
        spans = [(BAND_EDGES[i], BAND_EDGES[i + 1], BAND_EDGES[i + 1]) for i in range(len(BAND_EDGES) - 1)]
        spans.append((BAND_EDGES[-1], crown_exact + 1e-6, crown))
    boxes = [measured_box(im, anchor, scale, lo, hi, top) for lo, hi, top in spans]
    assert all(boxes), f'{name}: empty hurt band'
    return boxes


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
for index, name in enumerate(SET_ORDER):
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, digest = verify_source(item['file'])
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'bandit-headlong-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown_exact = (ay - bbox[1]) * scale
    crown = round(crown_exact, 1)
    boxes = hurt_bands_for(name, original, item['anchor'], scale, bbox)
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
        key=KEY, index=index, id=f'bandit-headlong-{name}', pose=name,
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        **sheet_fields,
        calibration=CALIBRATION,
        preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/bandit-headlong-{index}.webp',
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
    if name == 'run-hit':
        bx, by = item['features']['forehead']
        forehead_scene = dict(x=round((bx - ax) * scale, 1), height=round((ay - by) * scale, 1))
        forehead_box = box_in_world(original, item['anchor'], scale, 98, 238, 130, 262)
        hands_box = box_in_world(original, item['anchor'], scale, -120, 120, -15, 238)
        record.update(
            contact_scene=forehead_scene, forehead_box=forehead_box,
            hands_box=hands_box, hit=[HIT_ZONE],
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
for record in records[1:4]:
    assert record['crown'] > 340 and abs(record['crown'] - idle['crown']) <= 25, f"{record['pose']}: the run scale stays close to the kit's ({record['crown']})"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD
contact = records[4]
assert abs(contact['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD
zone = contact['hit'][0]
forehead_box = contact['forehead_box']
assert zone['left'] <= forehead_box['left'] and forehead_box['right'] <= zone['right'], 'the active zone covers the drawn brow width'
assert zone['bottom'] <= forehead_box['bottom'] and forehead_box['top'] <= zone['top'], 'the active zone covers the drawn brow height'
assert zone['left'] < contact['contact_scene']['x'] < zone['right'] and zone['bottom'] < contact['contact_scene']['height'] < zone['top'], (
    'the active zone contains the pinned features.forehead point'
)
assert not overlaps(zone, contact['hands_box']), 'the active forehead zone never touches the tucked-back hands'
assert 184.7 < zone['bottom'] and zone['top'] < 277.8, 'the active zone stays strictly inside the standing mid band'

hurt_bands = [record['hurt'] for record in records]


def hurt_for_pose(pose_index: int):
    return hurt_bands[pose_index]


# Combat tuning of Running Headbutt (#1125): planted run-load startup (0.16 s),
# committed early run on three stride cels (0.23 s) with no hit zone and a smooth
# 222 px travel budget, one terminal mid forehead contact (0.10 s) and braking
# recovery on run-load (0.22 s) + idle-a (0.14 s). Clean hit pushes away with no
# launch, knockdown or side swap; guard push is smaller; block or interrupt stops
# momentum and opens a punish. Travel stops on block/contact in worker-motion.
HEADLONG_MOVE = dict(
    damage=16, level='mid', push=52, guardPush=24, hitstun=0.44, stop=[0.05, 0.08], reaction='heavy', lift=0,
    slide=dict(distance=RUN_BUDGET, cels=SLIDE_CELS),
    cels=[
        dict(phase='windup', duration=0.16, pose=1, hit=[], hurt=hurt_for_pose(1)),
        dict(phase='windup', duration=0.09, pose=2, hit=[], hurt=hurt_for_pose(2)),
        dict(phase='windup', duration=0.06, pose=3, hit=[], hurt=hurt_for_pose(3)),
        dict(phase='windup', duration=0.08, pose=2, hit=[], hurt=hurt_for_pose(2)),
        dict(phase='active', duration=0.10, pose=4, hit=[{key: zone[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_for_pose(4)),
        dict(phase='recovery', duration=0.22, pose=1, hit=[], hurt=hurt_for_pose(1)),
        dict(phase='recovery', duration=0.14, pose=0, hit=[], hurt=hurt_for_pose(0)),
    ],
)

combat_text = combat_path.read_text()
lines = combat_text.splitlines()
geometry_payload = '    "banditHeadlong": ' + json.dumps(hurt_bands, separators=(',', ':'))
move_payload = '    "banditHeadlong": ' + json.dumps(HEADLONG_MOVE, separators=(',', ':'))
moves_section_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
geometry_idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditBellyShove": ') and i < moves_section_start)
move_idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditBellyShove": ') and i > moves_section_start)


def put_after(index: int, payload: str):
    global lines
    if index + 1 < len(lines) and lines[index + 1].startswith('    "banditHeadlong": '):
        lines[index + 1] = payload + (',' if lines[index + 1].endswith(',') else '')
        return
    comma = '' if lines[index + 1].lstrip().startswith('}') else ','
    prev = lines[index].rstrip(',') + ','
    lines = lines[:index] + [prev, payload + comma] + lines[index + 1:]


put_after(move_idx, move_payload)
put_after(geometry_idx, geometry_payload)
new_text = '\n'.join(lines) + '\n'
parsed = json.loads(new_text)
assert parsed['geometry']['banditHeadlong'] == hurt_bands
assert parsed['moves']['banditHeadlong'] == HEADLONG_MOVE
combat_path.write_text(new_text)

manifest = json.loads(manifest_path.read_text())
assert manifest['bandit'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'banditHeadlong' not in manifest:
    mlines = manifest_path.read_text().splitlines()
    assert mlines[-1] == '}' and mlines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "banditHeadlong": ' + json.dumps([record['registration'] for record in records], indent=2).replace('\n', '\n  ')
    mlines[-2] = '  ],'
    mlines[-1] = body
    mlines.append('}')
    manifest_path.write_text('\n'.join(mlines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['banditHeadlong'][0] == manifest['bandit'][0]
assert manifest['banditHeadlong'][1:] == [record['registration'] for record in records[1:]]

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Bandit Running Headbutt: five cels certified at their handoff registration,')
print(f"forehead contact {zone['left']}..{zone['right']} x {zone['bottom']}..{zone['top']}, forehead point {contact['contact_scene']}")
print(f"run budget {RUN_BUDGET} px over slide cels {SLIDE_CELS}, hands stay at x < {contact['hands_box']['right']}")
