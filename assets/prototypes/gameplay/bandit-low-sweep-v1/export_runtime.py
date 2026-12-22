"""Export Bandit's approved crouching Rear Kick sweep to the fight runtime.

The normals-v1 handoff at 69755112d93e1d72bb2740d94f828925953de324 pins
all nine grounded normal previews. The crouching Rear Kick sweep — «Подсечка»
/ Sweep (#1059) — is the three approved drawings registered here: the reused
crouch opening, the low-kick-load preparation and the low-sweep contact. Each
attack drawing keeps the handoff's own anchor and scale at the kit's crouch
registration, the same convention the base kit (#1043) and the staged
crouching attacks (#1056, #1057, #1058) certified: the handoff scale is the
world scale, so the drawings measure at 0.372 and 0.324 and ride the kit's own
crouch sole line. The bands follow the staged crouch envelope (0..127.9..crown),
and the active low zone covers the working leg near floor height while the
supporting foot stays planted. The preview advances the whole body 4 px on the
preparation cel and 16 px on the contact cel; the runtime cumulative advance
schedule carries that measured shift across the selected cels.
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
SET_ORDER = ['crouch', 'low-kick-load', 'low-sweep']
BAND_EDGES = [0.0, 127.9]
SOLE_TOLERANCE_WORLD = 8.0
STANDING_CROWN = 370.9
STANDING_SHOULDER_EDGE = 277.8
# The measured working leg spans x +100..+147 through height ~8..55, and the
# pinned contact point sits at (142.8, 36.0) scene px. The active low zone
# covers the whole working shoe near the floor with the same forward margin
# tuning as the approved low kick and standing kicks.
HIT_ZONE = dict(left=60.0, bottom=8.0, right=160.0, top=58.0)
CONTACT_WINDOW = 28
ADVANCE = [4, 16, 16, 16, 16]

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


def foot_contact_box(im: Image.Image, name: str, scale: float):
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
    assert points, f'{name}: the shoe contact window is empty'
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
    target = runtime_dir / f'bandit-low-sweep-{index}.webp'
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
        key='banditLowSweep', index=index, id=f'bandit-low-sweep-{name}', pose=name,
        source=f'handoff/fighters/bandit/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/bandit-low-sweep-{index}.webp',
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
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        record['foot_box'] = foot_contact_box(original, name, scale)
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
    assert abs(record['crown'] - crouch['crown']) <= 15, f"{record['pose']}: the crouch height stays close to the base crouch"
    assert record['pose_bounds']['facingRight']['back'] > 80, f"{record['pose']}: the coat keeps its back extent, the root stays planted"
    assert abs(record['sole_above_anchor']) <= SOLE_TOLERANCE_WORLD, f"{record['pose']}: the anchor keeps both soles on the ground line"

contact = records[2]
assert contact['pose_bounds']['facingRight']['front'] > crouch['pose_bounds']['facingRight']['front'] + 25, \
    'the working leg projects forward of the crouch silhouette'
hit = contact['hit'][0]
assert hit['right'] > contact['contact_scene']['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['contact_scene']['x'] and hit['bottom'] < contact['contact_scene']['height'] < hit['top'], \
    'the active zone covers the drawn shoe contact'
assert hit['right'] > contact['foot_box']['right'] + 10, 'the active zone carries the forward reach margin'
assert hit['left'] < contact['foot_box']['left'] and hit['bottom'] < contact['foot_box']['bottom'] and contact['foot_box']['top'] < hit['top'], \
    'the active zone covers the visible working shoe drawing'
assert hit['bottom'] >= 5, 'the zone stays above the floor'
assert hit['top'] <= 60 and hit['top'] < BAND_EDGES[1], 'the low zone stays near floor height under the crouch band edge'
assert abs(contact['contact_scene']['x'] - (825 - 384.296) * 0.324) < 0.2
assert abs(contact['contact_scene']['height'] - (764 - 653) * 0.324) < 0.2
planted = registration['plantedSoleAudit'].get('low-kick-load')
assert planted is not None, 'the pinned sole audit covers the low-kick-load preparation'
assert all(abs(delta) <= SOLE_TOLERANCE_WORLD for delta in planted['previewSoleDeltaPx']), \
    'the low-kick-load preparation keeps the supporting sole planted'

preview_move = next(entry for entry in registration['moves'] if entry[0] == 'low-sweep')
assert preview_move[2:5] == ['crouch', 'low-kick-load', 'low-sweep'], 'the preview entry names the selected cels'
assert preview_move[5] == [140, 90, 100, 140], 'the pinned preview durations'
assert preview_move[6] == 16 and preview_move[7] == 'hit', 'the pinned preview advance and contact outcome'
preview_timeline = registration['timelines']['low-sweep']
assert [entry[0] for entry in preview_timeline] == ['crouch', 'low-kick-load', 'low-sweep', 'low-sweep', 'low-kick-load', 'crouch']
assert [entry[6] for entry in preview_timeline] == [360, 140, 90, 100, 140, 430]

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of the crouching Rear Kick sweep (#1059): one committed
# blockable low on the shared sweep row, the pinned preview timeline
# (prepare-contact-recoil-return) with the Bandit crouch settle, the measured
# 4 -> 16 px whole-body advance across the selected cels, and the ordinary
# knockdown response.
LOW_SWEEP_MOVE = dict(
    damage=18, level='low', push=65, hitstun=0.65, stop=[0.055, 0.085], reaction='down', lift=0,
    advance=ADVANCE,
    cels=[
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.09, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({'banditLowSweep': LOW_SWEEP_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_text = combat_path.read_text()
if '"banditLowSweep"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_prefix = '    "banditLowSweep": '
    combat_text = combat_text.replace(
        '    "face": {',
        geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',\n    "face": {',
        1,
    )
    lines = combat_text.splitlines()
    anchor = next(index for index, line in enumerate(lines) if line.startswith('    "banditLowShoe":{'))
    lines.insert(anchor + 1, move_line)
    combat_text = '\n'.join(lines) + ('\n' if combat_path.read_text().endswith('\n') else '')
    combat_path.write_text(combat_text)
    combat = json.loads(combat_text)
    assert combat['geometry']['banditLowSweep'] == hurt_bands
    assert combat['moves']['banditLowSweep'] == LOW_SWEEP_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['bandit'][6] == {
    'width': crouch['registration']['width'],
    'height': crouch['registration']['height'],
    'anchorX': crouch['registration']['anchorX'],
    'anchorY': crouch['registration']['anchorY'],
    'scale': crouch['registration']['scale'],
}, 'the reused crouch manifest frame must match the base kit crouch'
if 'banditLowSweep' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "banditLowSweep": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['banditLowSweep'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Bandit crouching Rear Kick sweep: three approved cels certified at the crouch registration,')
print(f"working shoe contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}, advance {ADVANCE}")
