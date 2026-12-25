"""Export Bandit's approved Ground Wave special («Взрывная волна», #1126) to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
ground-wave timeline: the reused approved base `idle-a` opening, the `slam-load`
both-fists-overhead preparation, the `slam-hit` both-knuckles-on-floor release
and the reused base `crouch` recovery (drawn twice in the preview timeline).
Each attack drawing keeps the handoff's own anchor and scale (CALIBRATION = 1.0)
on the shared floor line, and `idle-a` / `crouch` reuse the base registrations and
measured envelopes. The cast itself carries no melee strike zone: emission happens
at the clip's windup boundary (`release = windup`, when both knuckles touch floor)
and spawns one independent floor hazard tuned in `combat-data.json`
`projectile.banditWave`. The wave sprite is the pinned `fx/wave.png` at its measured
preview anchor (bottom-center 347, 133) and world scale (1/3), verified by
template-matching the decoded handoff GIF frame (`ex` = sprite center x, `ey` = floor).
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
KEY = 'banditGroundWave'
SET_ORDER = ['idle-a', 'slam-load', 'slam-hit', 'crouch']
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0
WAVE_SCALE = round(1.0 / 3.0, 6)
WAVE_ANCHOR = (347, 133)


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

preview_timeline = registration['moves']['ground-wave']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'slam-load', 'slam-hit', 'slam-hit', 'crouch', 'crouch', 'idle-a',
], 'the pinned ground-wave preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [350, 260, 120, 100, 100, 130, 380]
assert [preview_timeline[i]['effect'] for i in range(2, 6)] == ['wave', 'wave', 'wave', 'wave']
assert preview_timeline[2]['ex'] == 382 and preview_timeline[2]['ey'] == preview_camera['floor']
wave_launch_ahead = round((preview_timeline[2]['ex'] - preview_timeline[0]['x']) / preview_camera['worldToPreviewPx'], 1)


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


def verify_source(rel_file: str):
    source = handoff / rel_file
    digest = sha256(source)
    assert digest == sums[rel_file], f'{rel_file} is not the pinned handoff file'
    return source, digest


def save_lossless(source: Path, target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    original = Image.open(source).convert('RGBA')
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == original.size and decoded.tobytes() == original.tobytes(), f'{target} is not pixel-exact'
    return original, decoded


combat = json.loads(combat_path.read_text())
base_crouch_hurt = combat['geometry']['banditStates']['6']
base_idle_hurt = combat['geometry']['bandit']
manifest = json.loads(manifest_path.read_text())

records = []
for index, name in enumerate(SET_ORDER):
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, digest = verify_source(item['file'])
    original, decoded = save_lossless(source, runtime_dir / f'bandit-ground-wave-{index}.webp')
    width, height = original.size
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps soles on the floor ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    if name == 'idle-a':
        assert base_sums['poses/idle-a.png'] == sums['poses/idle-a.png'] == approved['idle-a']['sha256']
        assert item['anchor'] == base_registration['frames']['idle-a']['anchor'] and scale == base_registration['frames']['idle-a']['scale']
        hurt = base_idle_hurt
    elif name == 'crouch':
        assert base_sums['poses/crouch.png'] == sums['poses/crouch.png'] == approved['crouch']['sha256']
        assert item['anchor'] == base_registration['frames']['crouch']['anchor'] and scale == base_registration['frames']['crouch']['scale']
        hurt = base_crouch_hurt
    else:
        splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
        hurt = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert hurt and all(b['left'] < b['right'] and b['bottom'] < b['top'] for b in hurt)
    source_info = item.get('source')
    sheet_fields = {}
    if source_info is not None:
        sheet_name = source_info['sheet']
        sheet_digest = sha256(handoff / sheet_name)
        assert sums.get(sheet_name) == sheet_digest
        sheet_fields = dict(
            source_sheet=f'handoff/fighters/bandit/specials-v1/{sheet_name}',
            source_sheet_sha256=sheet_digest,
            source_origin_for_padded_cel=source_info['sourceOriginForPaddedCel'],
        )
    record = dict(
        key=KEY, index=index, id=f'bandit-ground-wave-{name}', pose=name,
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        **sheet_fields,
        calibration=CALIBRATION,
        preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/bandit-ground-wave-{index}.webp',
        runtime_sha256=sha256(runtime_dir / f'bandit-ground-wave-{index}.webp'),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if name == 'slam-hit':
        fist_near = item['features']['fist-near']
        fist_far = item['features']['fist-far']
        record['knuckles_scene'] = {
            'near': dict(x=round((fist_near[0] - ax) * scale, 1), height=round((ay - fist_near[1]) * scale, 1)),
            'far': dict(x=round((fist_far[0] - ax) * scale, 1), height=round((ay - fist_far[1]) * scale, 1)),
        }
    records.append(record)

idle, load, hit, crouch = records
assert idle['registration'] == manifest['bandit'][0]
assert crouch['registration'] == manifest['bandit'][6]
assert abs(load['crown'] - idle['crown']) <= 40 and hit['crown'] < load['crown'] - 60
for knuckle in ('near', 'far'):
    assert 0 <= hit['knuckles_scene'][knuckle]['height'] <= 12, 'both knuckles touch the floor on slam-hit'
assert hit['knuckles_scene']['far']['x'] > 0 and hit['knuckles_scene']['near']['x'] < hit['knuckles_scene']['far']['x']

# Separate wave layer sprite: the approved fx/wave.png at its measured preview anchor and scale.
wave_source, wave_digest = verify_source('fx/wave.png')
wave_im, _ = save_lossless(wave_source, runtime_dir / 'vfx/bandit-wave.webp')
ww, wh = wave_im.size
wave_prop_record = dict(
    key='banditWaveFx', index=0, id='bandit-ground-wave-fx', pose='wave',
    source='handoff/fighters/bandit/specials-v1/fx/wave.png',
    source_revision=SOURCE_REVISION, source_sha256=wave_digest,
    calibration=CALIBRATION, preview_camera=preview_camera,
    runtime='scene-lab/public/art/fight/vfx/bandit-wave.webp',
    runtime_sha256=sha256(runtime_dir / 'vfx/bandit-wave.webp'),
    rgba_matches_source=True,
    worldScale=WAVE_SCALE,
    sockets=dict(center=[WAVE_ANCHOR[0], WAVE_ANCHOR[1]], floor=[WAVE_ANCHOR[0], wh]),
    worldWidth=round(ww * WAVE_SCALE, 3), worldHeight=round(wh * WAVE_SCALE, 3),
    registration=dict(width=ww, height=wh, anchorX=WAVE_ANCHOR[0], anchorY=WAVE_ANCHOR[1], scale=WAVE_SCALE),
)

hurt_bands = [record['hurt'] for record in records]
# Clip timing follows the pinned preview ms of the non-opening beats: 260 ms raised-fist load,
# 120 ms knuckles-on-floor release cel, 100 ms floor settle, 100 + 130 ms crouch recovery,
# and a short idle-a return. Windup is exactly the release boundary (both knuckles touch floor).
GROUND_WAVE_MOVE = dict(
    damage=0, level='low', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.26, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.12, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='settle', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.10, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.13, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.14, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)

# Low floor shockwave hazard: one forward-travelling low wave, jump and low block as answers.
# Speed 1390 px/s is the measured preview travel rate (~94.5 preview px per 100 ms / 0.68);
# launchAhead 153 px is the measured wave center at knuckle-floor contact ((382-278)/0.68).
BANDIT_WAVE_TUNING = dict(
    release=0.26,
    forwardSpeed=1390,
    launchAhead=round(wave_launch_ahead),
    range=780,
    ttl=1.2,
    fade=0.16,
    hitNear=-95,
    hitFar=110,
    hitTop=48,
    damage=14,
    hitstun=0.36,
    stop=[0.045, 0.065],
    push=46,
    guardPush=18,
    level='low',
    maxActivePerOwner=1,
)
assert abs(BANDIT_WAVE_TUNING['release'] - GROUND_WAVE_MOVE['cels'][0]['duration']) < 1e-9
assert BANDIT_WAVE_TUNING['ttl'] > sum(c['duration'] for c in GROUND_WAVE_MOVE['cels'])
assert BANDIT_WAVE_TUNING['ttl'] * BANDIT_WAVE_TUNING['forwardSpeed'] >= BANDIT_WAVE_TUNING['range']

lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_payload = f'    "{KEY}": ' + json.dumps(GROUND_WAVE_MOVE, separators=(',', ':'))


def put_geometry(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i < moves_start]
    if existing:
        i = existing[0]
        lines[i] = geometry_payload if lines[i].endswith(',') else geometry_payload.rstrip(',')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditHeadlong": ') and i < moves_start)
    return lines[:idx + 1] + [geometry_payload] + lines[idx + 1:]


def put_move(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i > moves_start]
    if existing:
        i = existing[0]
        lines[i] = move_payload + (',' if lines[i].endswith(',') else '')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditHeadlong": ') and i > moves_start)
    trailing = lines[idx].endswith(',')
    lines[idx] = lines[idx].rstrip(',') + ','
    return lines[:idx + 1] + [move_payload + (',' if trailing else '')] + lines[idx + 1:]


def put_projectile(lines):
    proj_start = next(i for i, line in enumerate(lines) if line == '  "projectile": {')
    proj_end = next(i for i in range(proj_start + 1, len(lines)) if lines[i] == '  },')
    existing = [i for i in range(proj_start, proj_end) if lines[i].strip().startswith('"banditWave":')]
    payload = '    "banditWave": ' + json.dumps(BANDIT_WAVE_TUNING, separators=(',', ':'))
    if existing:
        i = existing[0]
        lines[i] = payload + (',' if lines[i].endswith(',') else '')
        return lines
    last = proj_end - 1
    lines[last] = lines[last].rstrip(',') + ','
    return lines[:last + 1] + [payload] + lines[last + 1:]


lines = put_projectile(put_move(put_geometry(lines)))
text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_bands
assert parsed['moves'][KEY] == GROUND_WAVE_MOVE
assert parsed['projectile']['banditWave'] == BANDIT_WAVE_TUNING
combat_path.write_text(text)

manifest[KEY] = [record['registration'] for record in records]
manifest['banditWaveFx'] = [wave_prop_record['registration']]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')

ledger = dict(
    key=KEY,
    issue=1126,
    source_revision=SOURCE_REVISION,
    calibration=CALIBRATION,
    preview_camera=preview_camera,
    preview_timeline=preview_timeline,
    cels=records,
    wave_sprite=wave_prop_record,
    move=GROUND_WAVE_MOVE,
    wave_tuning=BANDIT_WAVE_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Bandit Ground Wave: four cels certified (idle-a, slam-load, slam-hit, crouch), wave sprite at 1/3 scale on floor anchor.')
print(f"knuckle-floor release at {BANDIT_WAVE_TUNING['release']}s, origin {BANDIT_WAVE_TUNING['launchAhead']}px ahead, speed {BANDIT_WAVE_TUNING['forwardSpeed']}px/s, range {BANDIT_WAVE_TUNING['range']}px, level {BANDIT_WAVE_TUNING['level']}")
