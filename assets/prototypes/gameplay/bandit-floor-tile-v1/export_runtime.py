"""Export Bandit's approved Floor slab projectile («Кусок пола», #1129) to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
floor-tile preview timeline and registration. Runtime cels of `banditFloorTile`:
`tile-grab` bend and grip at the crack (`0`, 0.21 s), `tile-lift` raise to the
wrists (`1`, 0.19 s) and the open-hand `tile-release` throw (`2` active 0.09 s,
`3` settle 0.09 s reusing slot 2's WebP), then follow-through `belly-out` (`4`,
reusing `banditBellyShove[3]`) and reused base `idle-a` recovery (`5`, `6`,
reusing `bandit[0]`). Every cel keeps the handoff's anchor and scale
(CALIBRATION = 1.0) on the shared floor line, and the cast carries no melee
strike zone: at the hand-open windup boundary (`release = windup = 0.40 s`, the
start of the visible `tile-release` open-finger cel) it releases one independent
slab projectile tuned through `projectile.banditTile`.

Separate prop sprites (`fx/slab.png`, `fx/crack.png`, `fx/tile-chips.png`) are
exported losslessly into one non-pose VFX set `banditFloorTileFx` (slots 0, 1, 2).
Their anchors and scales were measured against the decoded handoff GIF
(`gifs/floor-tile.gif`) at `previewCamera` (floor 422, worldToPreviewPx 0.68):
slab world scale 0.064 drawn bottom-center at `(ex, ey)` in preview frames
3/4/5 (center at `(ex, ey - halfHeight*0.68)`), crack world scale 0.08 centered
on `(scar, floor)`, chips world scale `0.33 / 0.68` drawn bottom-center at
`(ex, ey)` in the preview.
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
KEY = 'banditFloorTile'
FX_KEY = 'banditFloorTileFx'
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0

SLAB_SCALE = 0.064
CRACK_SCALE = 0.08
CHIPS_SCALE = round(0.33 / 0.68, 4)  # 0.4853

# Runtime slot specs: (slot, pose, ms, phase, rel_file, reuse)
SLOT_SPECS = [
    (0, 'tile-grab', 210, 'windup', 'poses/tile-grab.png', None),
    (1, 'tile-lift', 190, 'windup', 'poses/tile-lift.png', None),
    (2, 'tile-release', 90, 'active', 'poses/tile-release.png', None),
    (3, 'tile-release', 90, 'settle', 'poses/tile-release.png', {'category': KEY, 'index': 2}),
    (4, 'belly-out', 90, 'recovery', 'poses/belly-out.png', {'category': 'banditBellyShove', 'index': 3}),
    (5, 'idle-a', 150, 'recovery', 'poses/idle-a.png', {'category': 'bandit', 'index': 0}),
    # Preview holds idle-a 150 ms hit beat + 370 ms stance; the return trims the trailing stance to 220 ms
    # so the cast recovery stays bounded and punishable like sibling specials (~1.04 s total clip).
    (6, 'idle-a', 220, 'recovery', 'poses/idle-a.png', {'category': 'bandit', 'index': 0}),
]

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for _, y in points) + 1]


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


registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
preview_camera = registration['previewCamera']
CAM_SCALE = preview_camera['worldToPreviewPx']
FLOOR_Y = preview_camera['floor']

preview_timeline = registration['moves']['floor-tile']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'tile-grab', 'tile-lift', 'tile-release', 'tile-release', 'belly-out', 'idle-a', 'idle-a',
], 'the pinned floor-tile preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [350, 210, 190, 90, 90, 90, 150, 370]
assert [entry['effect'] for entry in preview_timeline] == [
    '', 'tile-chips', '', 'slab', 'slab', 'slab', 'tile-chips', '',
]
assert [entry['scar'] for entry in preview_timeline] == [0, 0, 366, 366, 366, 366, 0, 0]
assert [preview_timeline[i]['ex'] for i in (3, 4, 5)] == [478, 571, 655]
assert [preview_timeline[i]['ey'] for i in (3, 4, 5)] == [294, 282, 293]
assert preview_timeline[3]['x'] == 344 and preview_timeline[0]['x'] == 302

for rel in ('registration.json', 'mechanics.md', 'audit/floor-tile.jpg', 'audit/floor-tile-overlay.jpg',
            'gifs/floor-tile.gif', 'gifs/floor-tile-slow.gif', 'source/tile.png'):
    if rel in sums:
        verify_source(rel)

combat = json.loads(combat_path.read_text())
base_idle_hurt = combat['geometry']['bandit']
manifest = json.loads(manifest_path.read_text())

# Unique new pose WebPs (slots 0..2); slots 3..6 bind reused frames.
unique_webps = {}
for slot in (0, 1, 2):
    name = SLOT_SPECS[slot][1]
    item = frames[name]
    source, digest = verify_source(item['file'])
    target = runtime_dir / f'bandit-floor-tile-{slot}.webp'
    original, decoded = save_lossless(source, target)
    unique_webps[slot] = (target, original, decoded)

records = []
hurt_bands = []
for slot, name, ms, phase, rel_file, reuse in SLOT_SPECS:
    item = frames[name]
    assert item['file'] == rel_file
    source_path, digest = verify_source(rel_file)
    w, h_px = Image.open(source_path).size
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)

    if reuse is not None:
        src_set, src_index = reuse['category'], reuse['index']
        registration_entry = dict(records[src_index]['registration']) if src_set == KEY else dict(manifest[src_set][src_index])
        assert registration_entry == dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale), (
            f'{name} slot {slot} registration differs from reused {src_set}[{src_index}]'
        )
        if src_set == KEY:
            hurt = hurt_bands[2]
            target = unique_webps[2][0]
        elif src_set == 'banditBellyShove':
            hurt = combat['geometry']['banditBellyShove'][src_index]
            target = runtime_dir / f'bandit-belly-shove-{src_index}.webp'
        else:
            hurt = base_idle_hurt
            target = runtime_dir / 'bandit-0.webp'
    else:
        target, original, _ = unique_webps[slot]
        registration_entry = dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale)
        bbox = alpha_bbox(original)
        sole = round((ay - last_solid_row(original)) * scale, 3)
        assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: soles on the floor ({sole})'
        crown = round((ay - bbox[1]) * scale, 1)
        splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
        hurt = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
        assert hurt and all(b['left'] < b['right'] and b['bottom'] < b['top'] for b in hurt)

    hurt_bands.append(hurt)
    target_rgba = Image.open(target).convert('RGBA').tobytes()
    assert target_rgba == Image.open(source_path).convert('RGBA').tobytes(), f'slot {slot} pixels match source PNG'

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
    records.append(dict(
        key=KEY, index=slot, id=f'bandit-floor-tile-{slot}-{name}', pose=name, phase=phase, ms=ms,
        duration=round(ms / 1000.0, 6),
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest, **sheet_fields,
        calibration=CALIBRATION, preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/{target.name}', runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(target_rgba).hexdigest(),
        rgba_matches_source=True, reusedFrom=reuse,
        registration=registration_entry, provisional_scale=item['scale'],
        hurt=hurt,
    ))

assert records[5]['registration'] == records[6]['registration'] == manifest['bandit'][0]
assert records[4]['registration'] == manifest['banditBellyShove'][3]
assert records[3]['registration'] == records[2]['registration']

# Separate prop sprites in one 3-slot VFX category: 0 = slab, 1 = crack, 2 = tile-chips.
slab_source, slab_digest = verify_source('fx/slab.png')
slab_im, _ = save_lossless(slab_source, runtime_dir / 'vfx/bandit-slab.webp')
sw, sh = slab_im.size
slab_prop = dict(
    key=FX_KEY, index=0, id='bandit-floor-tile-slab', pose='slab',
    source='handoff/fighters/bandit/specials-v1/fx/slab.png',
    source_revision=SOURCE_REVISION, source_sha256=slab_digest,
    calibration=CALIBRATION, preview_camera=preview_camera,
    runtime='scene-lab/public/art/fight/vfx/bandit-slab.webp',
    runtime_sha256=sha256(runtime_dir / 'vfx/bandit-slab.webp'),
    rgba_matches_source=True, worldScale=SLAB_SCALE,
    worldWidth=round(sw * SLAB_SCALE, 3), worldHeight=round(sh * SLAB_SCALE, 3),
    previewAnchor='bottom-center',
    registration=dict(width=sw, height=sh, anchorX=round(sw / 2), anchorY=round(sh / 2), scale=SLAB_SCALE),
)

crack_source, crack_digest = verify_source('fx/crack.png')
crack_im, _ = save_lossless(crack_source, runtime_dir / 'vfx/bandit-tile-crack.webp')
cw, ch = crack_im.size
crack_prop = dict(
    key=FX_KEY, index=1, id='bandit-floor-tile-crack', pose='crack',
    source='handoff/fighters/bandit/specials-v1/fx/crack.png',
    source_revision=SOURCE_REVISION, source_sha256=crack_digest,
    calibration=CALIBRATION, preview_camera=preview_camera,
    runtime='scene-lab/public/art/fight/vfx/bandit-tile-crack.webp',
    runtime_sha256=sha256(runtime_dir / 'vfx/bandit-tile-crack.webp'),
    rgba_matches_source=True, worldScale=CRACK_SCALE,
    worldWidth=round(cw * CRACK_SCALE, 3), worldHeight=round(ch * CRACK_SCALE, 3),
    previewAnchor='center',
    registration=dict(width=cw, height=ch, anchorX=round(cw / 2), anchorY=round(ch / 2), scale=CRACK_SCALE),
)

chips_source, chips_digest = verify_source('fx/tile-chips.png')
chips_im, _ = save_lossless(chips_source, runtime_dir / 'vfx/bandit-tile-chips.webp')
pw, ph = chips_im.size
chips_prop = dict(
    key=FX_KEY, index=2, id='bandit-floor-tile-chips', pose='tile-chips',
    source='handoff/fighters/bandit/specials-v1/fx/tile-chips.png',
    source_revision=SOURCE_REVISION, source_sha256=chips_digest,
    calibration=CALIBRATION, preview_camera=preview_camera,
    runtime='scene-lab/public/art/fight/vfx/bandit-tile-chips.webp',
    runtime_sha256=sha256(runtime_dir / 'vfx/bandit-tile-chips.webp'),
    rgba_matches_source=True, worldScale=CHIPS_SCALE,
    worldWidth=round(pw * CHIPS_SCALE, 3), worldHeight=round(ph * CHIPS_SCALE, 3),
    previewAnchor='bottom-center',
    registration=dict(width=pw, height=ph, anchorX=round(pw / 2), anchorY=round(ph / 2, 1), scale=CHIPS_SCALE),
)

# Release socket measured from the pinned preview: slab bottom-center lands at (ex=478, ey=294)
# while the tile-release cast root is at x=344 and the floor at y=422.
slab_half_w = round(sw * SLAB_SCALE / 2, 3)
slab_half_h = round(sh * SLAB_SCALE / 2, 3)
launch_ahead = round((preview_timeline[3]['ex'] - preview_timeline[3]['x']) / CAM_SCALE, 1)
launch_bottom_height = round((FLOOR_Y - preview_timeline[3]['ey']) / CAM_SCALE, 1)
launch_height = round(launch_bottom_height + slab_half_h, 1)
crack_ahead = round((preview_timeline[2]['scar'] - preview_timeline[0]['x']) / CAM_SCALE, 1)

# Release socket cross-check against registration feature `release` of tile-release:
# open leading wrist sits right at the slab's leading-top hand-off point.
release_item = frames['tile-release']
rx_feat, ry_feat = release_item['features']['release']
release_feat_dx = (rx_feat - release_item['anchor'][0]) * release_item['scale']
release_feat_h = (release_item['anchor'][1] - ry_feat) * release_item['scale']
assert abs(launch_ahead - release_feat_dx) < 1.5, (launch_ahead, release_feat_dx)
assert abs((launch_height + slab_half_h) - release_feat_h) < 5.0, (launch_height + slab_half_h, release_feat_h)

# Crack timing from preview `scar` beats: scar turns 366 at index 2 start (210 ms) and 0 at index 6 start (670 ms).
crack_start = round(preview_timeline[1]['ms'] / 1000.0, 6)
crack_end = round(sum(entry['ms'] for entry in preview_timeline[1:6]) / 1000.0, 6)
assert (crack_start, crack_end) == (0.21, 0.67)

MOVE_DATA = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase=SLOT_SPECS[k][3], duration=round(SLOT_SPECS[k][2] / 1000.0, 6), pose=k,
             hit=[], hurt=records[k]['hurt'])
        for k in range(len(SLOT_SPECS))
    ],
)

BANDIT_TILE_TUNING = dict(
    release=round(sum(c['duration'] for c in MOVE_DATA['cels'] if c['phase'] == 'windup'), 6),
    forwardSpeed=1440,
    launchAhead=launch_ahead,
    launchHeight=launch_height,
    upSpeed=420,
    gravity=3100,
    halfWidth=slab_half_w,
    halfHeight=slab_half_h,
    ttl=0.62,
    fade=0.24,
    crackAhead=crack_ahead,
    crackStart=crack_start,
    crackEnd=crack_end,
    damage=14,
    hitstun=0.34,
    stop=[0.045, 0.065],
    push=44,
    guardPush=14,
    level='mid',
    maxActivePerOwner=1,
    reuseCooldown=1.6,
)
assert abs(BANDIT_TILE_TUNING['release'] - 0.4) < 1e-9
assert BANDIT_TILE_TUNING['ttl'] > 0.5  # flight reaches the floor in ~0.51 s; TTL backstops it

lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_payload = f'    "{KEY}": ' + json.dumps(MOVE_DATA, separators=(',', ':'))
projectile_payload = '    "banditTile": ' + json.dumps(BANDIT_TILE_TUNING, separators=(',', ':'))

moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
existing_geo = [i for i in range(moves_start) if lines[i].startswith(f'    "{KEY}": ')]
if existing_geo:
    i = existing_geo[0]
    lines[i] = geometry_payload if lines[i].endswith(',') else geometry_payload.rstrip(',')
else:
    idx = next(i for i in range(moves_start) if lines[i].startswith('    "banditTumble": '))
    lines = lines[:idx + 1] + [geometry_payload] + lines[idx + 1:]

moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
existing_move = [i for i in range(moves_start, len(lines)) if lines[i].startswith(f'    "{KEY}": ')]
if existing_move:
    i = existing_move[0]
    lines[i] = move_payload + (',' if lines[i].endswith(',') else '')
else:
    idx = next(i for i in range(moves_start, len(lines)) if lines[i].startswith('    "banditTumble": '))
    assert lines[idx].endswith(','), 'banditTumble move is followed by more moves'
    lines = lines[:idx + 1] + [move_payload + ','] + lines[idx + 1:]

proj_start = next(i for i, line in enumerate(lines) if line == '  "projectile": {')
proj_end = next(i for i in range(proj_start + 1, len(lines)) if lines[i] == '  },')
existing_proj = [i for i in range(proj_start, proj_end) if lines[i].strip().startswith('"banditTile":')]
if existing_proj:
    i = existing_proj[0]
    lines[i] = projectile_payload + (',' if lines[i].endswith(',') else '')
else:
    last = proj_end - 1
    lines[last] = lines[last].rstrip(',') + ','
    lines = lines[:last + 1] + [projectile_payload] + lines[last + 1:]

text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_bands
assert parsed['moves'][KEY] == MOVE_DATA
assert parsed['projectile']['banditTile'] == BANDIT_TILE_TUNING
mkeys = list(parsed['moves'].keys())
assert mkeys.index(KEY) == mkeys.index('banditTumble') + 1
combat_path.write_text(text)

# Write our two manifest sets surgically so pre-existing manifest lines stay byte-identical (idempotent).
manifest[KEY] = [record['registration'] for record in records]
manifest[FX_KEY] = [slab_prop['registration'], crack_prop['registration'], chips_prop['registration']]


def render_set(name, value, trailing_comma):
    rows = json.dumps(value, indent=2, ensure_ascii=False).splitlines()
    out = [f'  "{name}": ' + rows[0]] + ['  ' + row for row in rows[1:]]
    if trailing_comma:
        out[-1] += ','
    return out


man_lines = manifest_path.read_text().splitlines()
for name in (KEY, FX_KEY):
    starts = [i for i, line in enumerate(man_lines) if line.startswith(f'  "{name}": ')]
    if starts:
        st = starts[0]
        en = next((i for i in range(st + 1, len(man_lines)) if man_lines[i].startswith('  "') and not man_lines[i].startswith('    "') or man_lines[i] == '}'), len(man_lines))
        is_last = man_lines[en].strip() == '}' if en < len(man_lines) else True
        man_lines = man_lines[:st] + render_set(name, manifest[name], not is_last) + man_lines[en:]
    else:
        close_idx = next(i for i in range(len(man_lines) - 1, -1, -1) if man_lines[i] == '}')
        prev = close_idx - 1
        assert man_lines[prev].rstrip(',').endswith(']'), f'expected last set closing bracket before root brace, got {man_lines[prev]!r}'
        man_lines[prev] = man_lines[prev].rstrip(',') + ','
        man_lines = man_lines[:close_idx] + render_set(name, manifest[name], name == KEY) + man_lines[close_idx:]

manifest_path.write_text('\n'.join(man_lines) + '\n')
check_man = json.loads(manifest_path.read_text())
assert check_man[KEY] == manifest[KEY] and check_man[FX_KEY] == manifest[FX_KEY]

ledger = dict(
    key=KEY, issue=1129, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    preview_camera=preview_camera, preview_timeline=preview_timeline,
    slots=records,
    reusedFrames=[
        [KEY, 3, KEY, 2], [KEY, 4, 'banditBellyShove', 3],
        [KEY, 5, 'bandit', 0], [KEY, 6, 'bandit', 0],
    ],
    uniqueWebps=[
        {'slot': 0, 'path': 'scene-lab/public/art/fight/bandit-floor-tile-0.webp', 'sha256': sha256(runtime_dir / 'bandit-floor-tile-0.webp')},
        {'slot': 1, 'path': 'scene-lab/public/art/fight/bandit-floor-tile-1.webp', 'sha256': sha256(runtime_dir / 'bandit-floor-tile-1.webp')},
        {'slot': 2, 'path': 'scene-lab/public/art/fight/bandit-floor-tile-2.webp', 'sha256': sha256(runtime_dir / 'bandit-floor-tile-2.webp')},
    ],
    fx_sprites=dict(slab=slab_prop, crack=crack_prop, chips=chips_prop),
    move=MOVE_DATA,
    tile_tuning=BANDIT_TILE_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Bandit Floor Tile: 7 slots certified (3 unique WebPs + 4 exact reuse slots), slab/crack/chips FX sprites exported.')
print(f"hand-open release at {BANDIT_TILE_TUNING['release']}s from socket ({BANDIT_TILE_TUNING['launchAhead']}, {BANDIT_TILE_TUNING['launchHeight']}), slab {BANDIT_TILE_TUNING['halfWidth']*2:.2f}x{BANDIT_TILE_TUNING['halfHeight']*2:.2f} world px at scale {SLAB_SCALE}")
