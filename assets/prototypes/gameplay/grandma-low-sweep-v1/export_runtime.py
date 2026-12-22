"""Export Grandma's approved crouching sweep cels to the fight runtime.

The attacks-v1 handoff at bc6fa9cd40412de6399416dc78620cad6d9c4939 pins the
whole approved normal and special kit. The crouching sweep — «В хвост»
(#1035) — is the two approved drawings registered here: the low-kick-open
preparation and the grounded sweep contact. Each drawing keeps the handoff's
own anchor and scale at the kit's crouching registration, the same convention
the base kit (#1021) and the merged attack clips certified: the handoff scale
is the world scale, so the two cels measure at 0.384 and 0.209 and ride the
kit's own sole line. The bands follow the staged crouch envelope
(0..133.6..269.2), and every phase keeps the crouched silhouette below the
standing idle crown.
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
SET_ORDER = ['low-kick-open', 'low-sweep']
CLIP_LABEL = 'the crouching sweep'
BAND_EDGES = [0, 133.6]
SOLE_TOLERANCE_WORLD = 8.0
CONTACT_WINDOW = 28
STANDING_CROWN = 339.2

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
    assert points, f'{name}: the sweep contact window is empty'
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
    assert item['stanceReference'] == 'crouch', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'grandma-low-sweep-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    assert crown < STANDING_CROWN, f'{name}: the crouched drawing stays below the standing silhouette ({crown})'
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='grandmaLowSweep', index=index, id=f'grandma-low-sweep-{name}', pose=name,
        source=f'handoff/fighters/grandma/attacks-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/grandma-low-sweep-{index}.webp',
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
    if name == 'low-sweep':
        record['contact'] = contact_zone(original, name, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
contact = next(record for record in records if record['pose'] == 'low-sweep')
assert contact['contact']['right'] > 60, 'the sweep reaches forward of the root'
assert contact['contact']['right'] < 120, 'the sweep stays a short grounded poke'
assert contact['contact']['left'] > 0, 'the zone stays in front of the root'
assert contact['contact']['top'] <= 83.7, 'the sweep zone stays inside the low band'
assert contact['contact']['bottom'] >= 0, 'the sweep zone rides on the floor band'
# The planted-root contract: both attack cels keep the crouch silhouette's
# back extent, so the sweeping leg redraws the drawing without displacing the
# root, and both boots stay the visible floor support.
for record in records:
    assert record['pose_bounds']['facingRight']['back'] > 60, f"{record['pose']}: the coat keeps its back extent"

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the crouching sweep (#1035): one committed low
# on the sweep class the Officer and Boxer lows share, the GIF's prepare-
# contact-recoil-return rhythm, the whole-body advance the pinned registration
# declares (24 world px held from the preparation) and a planted sole line.
# A clean grounded hit takes the ordinary knockdown; a low guard or a whiff
# preserves position and leaves the punish window.
LOW_SWEEP_MOVE = dict(
    damage=18, level='low', push=65, hitstun=0.65, stop=[0.055, 0.085], reaction='down', lift=0,
    advance=[24, 24, 24, 24],
    cels=[
        dict(phase='windup', duration=0.14, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=0.09, pose=1,
             hit=[{key: contact['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.14, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'grandmaLowSweep': LOW_SWEEP_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"grandmaLowSweep"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only grandmaLowSweep lines'
else:
    geometry_prefix = '    "grandmaLowSweep": '
    # The merged file may keep the face opener joined to the previous geometry
    # line: split that join first, then insert before the standalone face line.
    for index, line in enumerate(combat_lines):
        if '    "face": {' in line and not line.lstrip().startswith('"face"'):
            head, tail = line.split('    "face": {', 1)
            combat_lines[index:index + 1] = [head.rstrip(), '    "face": {' + tail]
            break
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    anchor_move = next(index for index, line in enumerate(combat_lines) if line.startswith('    "grandmaLowRise":{"damage"') or line.startswith('    "grandmaLowSweep":{"damage"'))
    if combat_lines[anchor_move].startswith('    "grandmaLowRise"'):
        # keep the sweep beside its sibling; if the rise line is joined with the
        # next opener, split that join first
        if '    "lightLeft": {' in combat_lines[anchor_move]:
            head, tail = combat_lines[anchor_move].split('    "lightLeft": {', 1)
            combat_lines[anchor_move:anchor_move + 1] = [head, '    "lightLeft": {' + tail]
    combat_lines.insert(anchor_move, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['grandmaLowSweep'] == hurt_bands
    assert combat['moves']['grandmaLowSweep'] == LOW_SWEEP_MOVE

sweep_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
if not any(line.startswith('  "grandmaLowSweep": [') for line in lines):
    body = '  "grandmaLowSweep": ' + json.dumps(sweep_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['grandmaLowSweep'] == sweep_frames

staging = dict(
    key='previewStaging', id='grandma-low-sweep-preview',
    source='handoff/fighters/grandma/attacks-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, sweepContact=contact['contact'],
                     stanceReference='crouch', soleLine='the kit anchor convention'),
    gif=dict(game_speed='handoff/fighters/grandma/attacks-v1/gifs/low-sweep.gif',
             slow='handoff/fighters/grandma/attacks-v1/gifs/low-sweep-slow.gif',
             frame_review='handoff/fighters/grandma/attacks-v1/audit/low-sweep.jpg',
             game_speed_sha256=sums['gifs/low-sweep.gif'], slow_sha256=sums['gifs/low-sweep-slow.gif']),
    clips=dict(grandmaLowSweep=dict(label=CLIP_LABEL, poses=SET_ORDER, set='grandmaLowSweep',
                                    indices=list(range(len(SET_ORDER)))),
               clipCels=[0, 1, 1, 0]),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma low sweep: two approved cels certified at the crouch registration,')
print(f"sweep contact {contact['contact']['left']}..{contact['contact']['right']}, "
      f"band {contact['contact']['bottom']}..{contact['contact']['top']}")
