"""Export Bandit's approved Offscreen belly drop («Пузом с потолка», #1127) to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
sky-belly preview timeline: the reused approved base `crouch` preload, the three
`drop-ascent` climb beats, the hidden `drop-descent` landing-marker hold, the three
visible `drop-descent` re-entry beats, the `drop-land` landing hit, and the reused
base `crouch` / `idle-a` recovery beats. Each drawing keeps the handoff's own
anchor and scale (CALIBRATION = 1.0); `idle-a` and `crouch` reuse the base
registrations and measured envelopes. Only the `drop-land` active cel carries one
small overhead landing hit zone; ascent, hidden hold and re-entry carry no hit
zone. The separate `fx/landing-dust.png` layer is bound as `banditDustFx` at its
measured preview anchor (bottom-center) and world scale (0.32, verified by
template-matching decoded preview GIF frame 9: center (568, floor 422)).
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
KEY = 'banditSkyBelly'
FX_KEY = 'banditDustFx'
SET_ORDER = ['idle-a', 'crouch', 'drop-ascent', 'drop-descent', 'drop-land']
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0
DUST_SCALE = 0.32
DUST_ANCHOR = (460, 161)  # bottom-center of the 920x161 source (460, 161)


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

preview_timeline = registration['moves']['sky-belly']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'crouch', 'drop-ascent', 'drop-ascent', 'drop-ascent',
    'drop-descent', 'drop-descent', 'drop-descent', 'drop-descent',
    'drop-land', 'crouch', 'idle-a',
], 'the pinned sky-belly preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [340, 180, 80, 90, 100, 370, 70, 80, 70, 140, 220, 390]
assert [entry['warning'] for entry in preview_timeline] == [0, 0, 0, 0, 0, 568, 568, 568, 568, 0, 0, 0]
assert preview_timeline[9]['effect'] == 'landing-dust' and preview_timeline[9]['ex'] == 568 and preview_timeline[9]['ey'] == preview_camera['floor']
preview_marker_ms = sum(entry['ms'] for entry in preview_timeline if entry['warning'] > 0)
assert preview_marker_ms == 590, 'the preview marker-to-land staging is 590 ms'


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
    original, decoded = save_lossless(source, runtime_dir / f'bandit-sky-belly-{index}.webp')
    width, height = original.size
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    crown = round((ay - bbox[1]) * scale, 1)
    if name == 'idle-a':
        assert abs(sole) <= SOLE_TOLERANCE_WORLD
        assert base_sums['poses/idle-a.png'] == sums['poses/idle-a.png'] == approved['idle-a']['sha256']
        assert item['anchor'] == base_registration['frames']['idle-a']['anchor'] and scale == base_registration['frames']['idle-a']['scale']
        hurt = base_idle_hurt
    elif name == 'crouch':
        assert abs(sole) <= SOLE_TOLERANCE_WORLD
        assert base_sums['poses/crouch.png'] == sums['poses/crouch.png'] == approved['crouch']['sha256']
        assert item['anchor'] == base_registration['frames']['crouch']['anchor'] and scale == base_registration['frames']['crouch']['scale']
        hurt = base_crouch_hurt
    else:
        splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
        hurt = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert hurt and all(0 <= b['bottom'] < b['top'] <= 800 and -650 <= b['left'] < b['right'] <= 650 for b in hurt)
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
        key=KEY, index=index, id=f'bandit-sky-belly-{name}', pose=name,
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        **sheet_fields,
        calibration=CALIBRATION,
        preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/bandit-sky-belly-{index}.webp',
        runtime_sha256=sha256(runtime_dir / f'bandit-sky-belly-{index}.webp'),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if name == 'drop-descent':
        belly = item['features']['belly']
        record['belly_scene'] = {
            'x': round((belly[0] - ax) * scale, 1),
            'height': round((ay - belly[1]) * scale, 1),
        }
    records.append(record)

idle, crouch, ascent, descent, land = records
assert idle['registration'] == manifest['bandit'][0]
assert crouch['registration'] == manifest['bandit'][6]
assert abs(ascent['crown'] - idle['crown']) <= 12, 'drop-ascent keeps Bandit at the unchanged idle world scale'
assert land['pose_bounds']['facingRight']['bottom'] == 0

# Separate landing-dust layer sprite: approved fx/landing-dust.png at its measured preview anchor and scale.
dust_source, dust_digest = verify_source('fx/landing-dust.png')
dust_im, _ = save_lossless(dust_source, runtime_dir / 'vfx/bandit-landing-dust.webp')
dw, dh = dust_im.size
dust_prop_record = dict(
    key=FX_KEY, index=0, id='bandit-sky-belly-landing-dust-fx', pose='landing-dust',
    source='handoff/fighters/bandit/specials-v1/fx/landing-dust.png',
    source_revision=SOURCE_REVISION, source_sha256=dust_digest,
    calibration=CALIBRATION, preview_camera=preview_camera,
    runtime='scene-lab/public/art/fight/vfx/bandit-landing-dust.webp',
    runtime_sha256=sha256(runtime_dir / 'vfx/bandit-landing-dust.webp'),
    rgba_matches_source=True,
    worldScale=DUST_SCALE,
    sockets=dict(center=[DUST_ANCHOR[0], dh // 2], floor=[DUST_ANCHOR[0], dh]),
    worldWidth=round(dw * DUST_SCALE, 3), worldHeight=round(dh * DUST_SCALE, 3),
    registration=dict(width=dw, height=dh, anchorX=DUST_ANCHOR[0], anchorY=DUST_ANCHOR[1], scale=DUST_SCALE),
)

hurt_bands = [record['hurt'] for record in records]
# Landing impact zone: one compact symmetric overhead area around the locked landing point
# (half-width 100 inside the drawn marker ring), reaching standing and crouching bodies.
LANDING_HIT_ZONE = dict(left=-100, bottom=0, right=100, top=200)

# Durations follow the pinned preview non-opening beats after the stance lead-in:
# crouch preload 180 ms, ascent 80/90/100 ms (exit at 450 ms), hidden marker hold 750 ms
# (preview 370 ms widened so a reactive walk-out clears measured walk-stride leg envelopes),
# visible belly-first descent 70/80/70 ms (touchdown at 1420 ms), drop-land contact 140 ms,
# crouch rise 220 ms and idle-a return 390 ms. Marker-to-land = 750 + 70 + 80 + 70 = 970 ms.
SKY_BELLY_MOVE = dict(
    damage=14, level='overhead', push=60, guardPush=24, hitstun=0.65, stop=[0.05, 0.08], reaction='down', lift=0,
    cels=[
        dict(phase='windup', duration=0.18, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.08, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='windup', duration=0.09, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='windup', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='windup', duration=0.75, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='windup', duration=0.07, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='windup', duration=0.08, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='windup', duration=0.07, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='active', duration=0.14, pose=4, hit=[LANDING_HIT_ZONE], hurt=hurt_bands[4]),
        dict(phase='recovery', duration=0.22, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.39, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
ascent_end = round(sum(c['duration'] for c in SKY_BELLY_MOVE['cels'][:4]), 6)
hidden_end = round(ascent_end + SKY_BELLY_MOVE['cels'][4]['duration'], 6)
touchdown = round(sum(c['duration'] for c in SKY_BELLY_MOVE['cels'][:8]), 6)
assert ascent_end == 0.45 and hidden_end == 1.2 and touchdown == 1.42

lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_payload = f'    "{KEY}": ' + json.dumps(SKY_BELLY_MOVE, separators=(',', ':'))


def put_geometry(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i < moves_start]
    if existing:
        i = existing[0]
        lines[i] = geometry_payload if lines[i].endswith(',') else geometry_payload.rstrip(',')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditGroundWave": ') and i < moves_start)
    return lines[:idx + 1] + [geometry_payload] + lines[idx + 1:]


def put_move(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i > moves_start]
    if existing:
        i = existing[0]
        lines[i] = move_payload + (',' if lines[i].endswith(',') else '')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditGroundWave": ') and i > moves_start)
    trailing = lines[idx].endswith(',')
    lines[idx] = lines[idx].rstrip(',') + ','
    return lines[:idx + 1] + [move_payload + (',' if trailing else '')] + lines[idx + 1:]


lines = put_move(put_geometry(lines))
text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_bands
assert parsed['moves'][KEY] == SKY_BELLY_MOVE
combat_path.write_text(text)

manifest[KEY] = [record['registration'] for record in records]
manifest[FX_KEY] = [dust_prop_record['registration']]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')

ledger = dict(
    key=KEY,
    fx_key=FX_KEY,
    issue=1127,
    source_revision=SOURCE_REVISION,
    calibration=CALIBRATION,
    preview_camera=preview_camera,
    preview_timeline=preview_timeline,
    cels=records,
    dust_sprite=dust_prop_record,
    move=SKY_BELLY_MOVE,
    flight=dict(
        ascentEnd=ascent_end,
        hiddenEnd=hidden_end,
        touchdown=touchdown,
        landingEnd=round(touchdown + SKY_BELLY_MOVE['cels'][8]['duration'], 6),
        total=round(sum(c['duration'] for c in SKY_BELLY_MOVE['cels']), 6),
        markerWindowSeconds=round((hidden_end + 0.22 - ascent_end), 3),
        previewMarkerWindowSeconds=preview_marker_ms / 1000,
        markerRadius=LANDING_HIT_ZONE['right'],
        hitZone=LANDING_HIT_ZONE,
    ),
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Bandit Sky Belly: five cels certified (idle-a, crouch, drop-ascent, drop-descent, drop-land), landing-dust sprite at measured anchor/scale.')
print(f'exit at {ascent_end}s, marker hold to {hidden_end}s, touchdown at {touchdown}s, marker-to-land {round((hidden_end + 0.22 - ascent_end) * 1000)} ms')
