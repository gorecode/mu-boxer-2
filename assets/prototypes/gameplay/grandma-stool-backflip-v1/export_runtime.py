"""Export Grandma's approved Stool Backflip («Табуретка и сальто», #1142) to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins the approved
cels, the separate stool prop, the registration and the staged timeline. Ten pose slots
bind the ten authored beats (entries 1..10 of the `stool-backflip` timeline; entry 0 is
the pre-move stance hold) to their own registered drawing and measured rotated hurt
envelope, keeping each source cel's handoff anchor and scale (CALIBRATION = 1.0; runtime
draw scale applies GRANDMA_SCALE from #1134 through calibrateGrandmaFrame).

The cels deal no melee contact anywhere in the clip: the one blockable contact belongs
to the kicked stool projectile, which separates once at the take-off beat
(sum of placement, mount and perch milliseconds = 0.40 s) and tumbles forward on a short
low ballistic arc. Hurt boxes are measured on the rotated source alpha around the
registered anchor so the drawn body and the contact envelope share one placement.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import math
import numpy as np

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/grandma/specials-v2'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c'
BASE_CALIBRATED_SCALE = 1.35  # #1134 GRANDMA_SCALE, pinned for ledger verification
CALIBRATION = 1.0
CAM_SCALE = 0.58
FLOOR_Y = 551.0

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, rel = line.split(maxsplit=1)
        sums[rel.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
timeline = json.loads((handoff / 'timeline.json').read_text())
frames_reg = registration['frames']
approved_reg = registration['approved']
stool_reg = registration['props']['stool']

assert timeline['camScale'] == CAM_SCALE and timeline['floor'] == FLOOR_Y
assert timeline['referenceDirection'] == 'right'
entries = timeline['moves']['stool-backflip']
assert len(entries) == 11 and entries[0]['cel'] == 'idle-a' and entries[0]['phase'] == 'Стойка'

expected_beats = [
    ('crouch', 140, 0, 354, 0, 'stool-floor', 'windup'),
    ('stool-mount', 120, 0, 365, 20, 'stool-floor', 'windup'),
    ('stool-perch', 140, 0, 404, 0, 'stool-perch', 'windup'),
    ('stool-perch', 70, 17, 387, 76, 'stool-air', 'active'),
    ('stool-tuck', 80, 82, 350, 134, 'stool-air', 'active'),
    ('stool-tuck', 80, 174, 308, 152, 'stool-air', 'active'),
    ('stool-tuck', 80, 258, 267, 90, 'stool-air', 'active'),
    ('stool-tuck', 70, 326, 234, 35, 'stool-air', 'recovery'),
    ('crouch', 130, 0, 221, 0, '', 'recovery'),
    ('idle-a', 330, 0, 219, 0, '', 'recovery'),
]
for index, (cel_name, ms, rot, x, h, gear, _phase) in enumerate(expected_beats, start=1):
    row = entries[index]
    assert (row['cel'], row['ms'], row['rot'], row['x'], row['h'], row['gear']) == (cel_name, ms, rot, x, h, gear), f'timeline beat {index}'


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verified_source(rel: str) -> Path:
    path = handoff / rel
    data = path.read_bytes()
    assert sha256_bytes(data) == sums[rel], f'{rel} differs from pinned SHA256SUMS'
    if rel.endswith('.png'):
        assert data[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{rel} is a hydrated PNG'
    return path


# Verify every source PNG and the referenced GIF/sheet artifacts against the pinned sums.
for rel in ('registration.json', 'timeline.json', 'mechanics.json', 'poses/idle-a.png', 'poses/crouch.png',
            'poses/stool-mount.png', 'poses/stool-perch.png', 'poses/stool-tuck.png', 'props/stool.png',
            'audit/stool-backflip.jpg', 'gifs/stool-backflip.gif', 'gifs/stool-backflip-slow.gif'):
    verified_source(rel)


def item_for(pose_name: str) -> dict:
    return frames_reg[pose_name] if pose_name in frames_reg else approved_reg[pose_name]


def save_lossless_webp(source: Path, target: Path):
    original = Image.open(source).convert('RGBA')
    target.parent.mkdir(parents=True, exist_ok=True)
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == original.size and decoded.tobytes() == original.tobytes(), f'{target} not pixel-exact'
    return original, decoded


def rot_pixels(xs, ys, ax, ay, scale, canvas_deg):
    dx = (xs - ax) * scale
    dy = (ys - ay) * scale
    a = math.radians(canvas_deg)
    ca, sa = math.cos(a), math.sin(a)
    rx = dx * ca - dy * sa
    ry = dx * sa + dy * ca
    return rx, ry


def measure_anchor_in_gif(gif_frame_index: int, pose_name: str, rot: float, approx_xy):
    """Match the pinned cel in the decoded handoff GIF at scale*camScale and canvas angle -rot."""
    item = item_for(pose_name)
    scale = item['scale'] * CAM_SCALE
    orig = Image.open(handoff / item['file']).convert('RGBA')
    tw, th = round(orig.size[0] * scale), round(orig.size[1] * scale)
    im = orig.resize((tw, th), Image.BICUBIC)
    gif = Image.open(handoff / 'gifs/stool-backflip.gif')
    gif.seek(gif_frame_index)
    bg_im = gif.convert('RGB')
    bx, by = approx_xy
    half = 24
    x0, y0 = int(bx - half * 4 - 140), int(by - half * 4 - 140)
    pw, ph = int(half * 8 + 280), int(half * 8 + 280)
    bg_crop = bg_im.crop((x0, y0, x0 + pw, y0 + ph))
    a = math.radians(-rot)
    ca, sa = math.cos(a), math.sin(a)
    ax_im, ay_im = item['anchor'][0] * scale, item['anchor'][1] * scale
    best = (1e18, 0, 0)

    def score(cx, cy):
        A, B, C, D = ca, sa, -sa, ca
        ax_p, ay_p = cx - x0, cy - y0
        e = ax_im - (A * ax_p + B * ay_p)
        f = ay_im - (C * ax_p + D * ay_p)
        warped = im.transform((pw, ph), Image.AFFINE, (A, B, e, C, D, f), resample=Image.BICUBIC)
        comp = bg_crop.copy()
        comp.paste(warped, (0, 0), warped)
        alpha = np.asarray(warped)[:, :, 3] > 200
        diff = np.abs(np.asarray(comp, dtype=np.float32)[alpha] - np.asarray(bg_crop, dtype=np.float32)[alpha]).mean()
        return float(diff)

    for cy in range(by - 35, by + 36, 2):
        for cx in range(bx - 35, bx + 36, 2):
            s = score(cx, cy)
            if s < best[0]:
                best = (s, cx, cy)
    _, bcx, bcy = best
    for cy in np.arange(bcy - 3, bcy + 3.01, 0.25):
        for cx in np.arange(bcx - 3, bcx + 3.01, 0.25):
            s = score(cx, cy)
            if s < best[0]:
                best = (s, round(float(cx), 2), round(float(cy), 2))
    assert best[0] < 14.0 and abs(best[1] - bx) <= 20 and abs(best[2] - by) <= 20, f'GIF frame {gif_frame_index} {pose_name} did not match (-rot): {best}'
    return best[1], best[2], round(best[0], 3)


ROUGH_ANCHORS = [(354, 551), (365, 531), (404, 471), (414, 468), (421, 368), (322, 259), (197, 378), (203, 493), (221, 551), (219, 551)]


records = []
hurt_tables = []
anchor_dx_world = []
anchor_lift_world = []
fy_world_keyframes = []

for k, (cel_name, ms, rot, x_root, _h, _gear, phase) in enumerate(expected_beats):
    item = item_for(cel_name)
    source_rel = item['file']
    assert source_rel == f'poses/{cel_name}.png'
    source_path = handoff / source_rel
    digest = sha256_bytes(source_path.read_bytes())
    if 'sha256' in item:
        assert digest == item['sha256'], f'{cel_name} approved hash'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    target = runtime_dir / f'grandma-stool-backflip-{k}.webp'
    original, decoded = save_lossless_webp(source_path, target)
    w, h_px = original.size
    a_arr = np.asarray(original)[:, :, 3]
    ys, xs = np.where(a_arr >= 1)
    rx, ry = rot_pixels(xs, ys, ax, ay, scale, -rot)
    heights = -ry  # height above the registered anchor in uncalibrated units
    h_min = float(heights.min())
    rel_h = heights - h_min  # height above the lowest rotated silhouette point (>= 0)
    top_rel = round(float(rel_h.max()), 1)
    # Measure placement of this cel's anchor inside its own held GIF frame (GIF frame k+1).
    anchor_sx, anchor_sy, match_diff = measure_anchor_in_gif(k + 1, cel_name, rot, ROUGH_ANCHORS[k])
    dx_uncal = (anchor_sx - x_root) / CAM_SCALE
    lift_uncal = -h_min
    dx_world = round(dx_uncal * BASE_CALIBRATED_SCALE, 3)
    lift_world = round(lift_uncal * BASE_CALIBRATED_SCALE, 3)
    h_anchor_world = (FLOOR_Y - anchor_sy) / CAM_SCALE * BASE_CALIBRATED_SCALE
    fy_world = max(0.0, round(h_anchor_world - lift_world, 2))
    anchor_dx_world.append(dx_world)
    anchor_lift_world.append(lift_world)
    fy_world_keyframes.append(fy_world)

    # Three contiguous, non-overlapping hurt bands over [0, top_rel]; each band takes the
    # horizontal extent of its own rotated alpha pixels relative to the model root f.x.
    raw_edges = [0.0, top_rel / 3.0, 2.0 * top_rel / 3.0, top_rel]
    bands = []
    for bi in range(3):
        lo, hi = raw_edges[bi], raw_edges[bi + 1]
        if bi < 2:
            mask = (rel_h >= lo) & (rel_h < hi)
        else:
            mask = (rel_h >= lo) & (rel_h <= hi + 1e-6)
        assert mask.any(), f'pose {k} band {bi} has no pixels'
        bands.append({
            'left': round(dx_uncal + float(rx[mask].min()), 1),
            'bottom': round(lo, 1),
            'right': round(dx_uncal + float(rx[mask].max()), 1),
            'top': round(hi, 1),
        })
    for band in bands:
        assert 0 <= band['bottom'] < band['top'] <= 800 and -650 <= band['left'] < band['right'] <= 650, f'bad box {band}'
    hurt_tables.append(bands)

    pixels = decoded.tobytes()
    records.append({
        'key': 'grandmaStoolBackflip',
        'index': k,
        'id': f'grandma-stool-backflip-{k}-{cel_name}-r{rot}',
        'pose': k,
        'source_pose': cel_name,
        'phase': phase,
        'duration': ms / 1000.0,
        'rotDeg': rot,
        'canvasDeg': -rot,
        'source': f'handoff/fighters/grandma/specials-v2/{source_rel}',
        'source_revision': SOURCE_REVISION,
        'source_sha256': digest,
        'runtime': f'scene-lab/public/art/fight/grandma-stool-backflip-{k}.webp',
        'runtime_sha256': sha256_bytes(target.read_bytes()),
        'decoded_rgba_sha256': hashlib.sha256(pixels).hexdigest(),
        'registration': {'width': w, 'height': h_px, 'anchorX': ax, 'anchorY': ay, 'scale': scale},
        'provisional_scale': item['scale'],
        'rgba_matches_source': True,
        'previewAnchorScreen': [anchor_sx, anchor_sy],
        'gifMatchDiff': match_diff,
        'anchorDxWorld': dx_world,
        'anchorLiftWorld': lift_world,
        'perchFloorWorldRef': fy_world,
        'hurt': bands,
    })

# Smooth world trajectories of the model root: `f.y` is the lowest hurt pixel's height
# above the arena floor, and `f.x` displacement runs from the cast-start root.
# Placement stays on the floor [0, 0.14], mount reaches the seat at 0.26, the perch
# holds the seat height flat [0.26, 0.40], the flip peaks and lands at 0.78 and then
# stays planted through the landing and stance recovery [0.78, 1.24].
fy = fy_world_keyframes
elevation_table = [
    [0.0, 0.0],
    [0.14, 0.0],
    [0.20, fy[1]],
    [0.26, fy[2]],
    [0.40, fy[2]],
    [0.47, round((fy[3] + fy[4]) / 2.0, 2)],
    [0.55, round((fy[4] + fy[5]) / 2.0, 2)],
    [0.63, round((fy[5] + fy[6]) / 2.0, 2)],
    [0.71, round((fy[6] + fy[7]) / 2.0, 2)],
    [0.78, 0.0],
    [1.24, 0.0],
]
assert elevation_table[3][1] == elevation_table[4][1], 'perch seat height stays flat'
assert all(v >= 0 for _t, v in elevation_table), 'elevation never below floor'

x_root_prev = [b[3] for b in expected_beats]
root_dx_key = [(x - 354.0) / CAM_SCALE * BASE_CALIBRATED_SCALE for x in x_root_prev]
perch_dx = round(root_dx_key[2], 3)
land_dx = round(root_dx_key[8], 3)
travel_table = [
    [0.0, 0.0],
    [0.14, 0.0],
    [0.26, perch_dx],
    [0.40, perch_dx],
    [0.47, round((root_dx_key[3] + root_dx_key[4]) / 2.0, 3)],
    [0.55, round((root_dx_key[4] + root_dx_key[5]) / 2.0, 3)],
    [0.63, round((root_dx_key[5] + root_dx_key[6]) / 2.0, 3)],
    [0.71, round((root_dx_key[6] + root_dx_key[7]) / 2.0, 3)],
    [0.78, land_dx],
    [1.24, land_dx],
]
post_push = [v for _t, v in travel_table if _t >= 0.40]
assert all(post_push[i] >= post_push[i + 1] - 1e-9 for i in range(len(post_push) - 1)), 'backflip root never moves forward after take-off'

# Separate stool prop sprite: the approved props/stool.png at its center socket anchor.
prop_source = handoff / stool_reg['file']
prop_target = runtime_dir / 'vfx/stool.webp'
prop_im, _ = save_lossless_webp(prop_source, prop_target)
pw, ph = prop_im.size
preview_width = stool_reg['previewWidth']
prop_world_scale = round((preview_width / pw) / CAM_SCALE * BASE_CALIBRATED_SCALE, 6)
floor_sock = stool_reg['sockets']['floor']
center_sock = stool_reg['sockets']['center']
seat_sock = stool_reg['sockets']['seat']
launch_height = round((floor_sock[1] - center_sock[1]) * prop_world_scale, 3)
px0 = entries[1]['px']
launch_ahead = round(((px0 - x_root_prev[0]) / CAM_SCALE * BASE_CALIBRATED_SCALE) + (center_sock[0] - floor_sock[0]) * prop_world_scale, 3)
startup = round(sum(b[1] for b in expected_beats[:3]) / 1000.0, 6)
touchdown = round(sum(b[1] for b in expected_beats[:8]) / 1000.0, 6)
assert startup == 0.4 and touchdown == 0.78

prop_record = {
    'key': 'stoolProjectile',
    'index': 0,
    'id': 'stool-projectile',
    'source': f"handoff/fighters/grandma/specials-v2/{stool_reg['file']}",
    'source_revision': SOURCE_REVISION,
    'source_sha256': sha256_bytes(prop_source.read_bytes()),
    'source_sheet_sha256': stool_reg['sourceSheetSha256'],
    'runtime': 'scene-lab/public/art/fight/vfx/stool.webp',
    'runtime_sha256': sha256_bytes(prop_target.read_bytes()),
    'rgba_matches_source': True,
    'previewWidth': preview_width,
    'worldScale': prop_world_scale,
    'sockets': stool_reg['sockets'],
    'registration': {'width': pw, 'height': ph, 'anchorX': center_sock[0], 'anchorY': center_sock[1], 'scale': prop_world_scale},
}

STOOL_MOVE = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase=expected_beats[k][6], duration=expected_beats[k][1] / 1000.0, pose=k, hit=[], hurt=hurt_tables[k])
        for k in range(len(expected_beats))
    ],
)
STOOL_TUNING = dict(
    radius=40,
    forwardSpeed=900,
    upSpeed=620,
    gravity=1500,
    launchAhead=launch_ahead,
    launchHeight=launch_height,
    startup=startup,
    ttl=1.5,
    spin=13.5,
    damage=10,
    hitstun=0.32,
    stop=[0.04, 0.065],
    push=40,
    level='mid',
    maxActivePerOwner=1,
)

# Manifest entries: character set scales are the handoff's uncalibrated scales
# (calibrateGrandmaFrame multiplies by GRANDMA_SCALE at draw time); the standalone
# stool prop carries its calibrated world draw scale directly.
manifest = json.loads(manifest_path.read_text())
manifest['grandmaStoolBackflip'] = [r['registration'] for r in records]
manifest['stoolProjectile'] = [prop_record['registration']]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
assert json.loads(manifest_path.read_text())['grandmaStoolBackflip'] == manifest['grandmaStoolBackflip']

# combat-data.json: compact per-entry line inserts, never reformatting existing entries.
combat_lines = combat_path.read_text().splitlines()
geometry_line = '    "grandmaStoolBackflip": ' + json.dumps(hurt_tables, separators=(',', ':')) + ','
move_line = '    "grandmaStoolBackflip": ' + json.dumps(STOOL_MOVE, separators=(',', ':')) + ','

# Geometry entry (before "face":)
face_idx = next(i for i, line in enumerate(combat_lines) if line.startswith('    "face": {'))
geom_existing = [i for i, line in enumerate(combat_lines[:face_idx]) if line.strip().startswith('"grandmaStoolBackflip": [')]
if geom_existing:
    combat_lines[geom_existing[0]] = geometry_line
else:
    combat_lines.insert(face_idx, geometry_line)

# Projectile tuning inside "projectile" block (after "queue" entry, before closing of projectile).
proj_start = next(i for i, line in enumerate(combat_lines) if line == '  "projectile": {')
cooldowns_start = next(i for i, line in enumerate(combat_lines) if line == '  "cooldowns": {')
proj_existing = [i for i, line in enumerate(combat_lines[proj_start:cooldowns_start], start=proj_start) if line.strip().startswith('"stool": {')]
if proj_existing:
    idx = proj_existing[0]
    suffix = ',' if combat_lines[idx].rstrip().endswith(',') else ''
    combat_lines[idx] = f'    "stool": {json.dumps(STOOL_TUNING, separators=(",", ":"))}{suffix}'
else:
    # Insert as the last key of "projectile": the previous last entry gains its trailing comma.
    close_idx = cooldowns_start - 1
    assert combat_lines[close_idx].strip() == '},', f'unexpected projectile close: {combat_lines[close_idx]}'
    assert combat_lines[close_idx - 1].strip() == '}', f'unexpected last projectile entry close: {combat_lines[close_idx - 1]}'
    combat_lines[close_idx - 1] = '    },'
    combat_lines.insert(close_idx, '    "stool": ' + json.dumps(STOOL_TUNING, separators=(',', ':')))

# Move entry (before "lightLeft")
light_left_idx = next(i for i, line in enumerate(combat_lines) if line.startswith('    "lightLeft"'))
move_existing = [i for i, line in enumerate(combat_lines[:light_left_idx]) if line.strip().startswith('"grandmaStoolBackflip": {')]
if move_existing:
    combat_lines[move_existing[0]] = move_line
else:
    combat_lines.insert(light_left_idx, move_line)

combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaStoolBackflip'] == hurt_tables
assert combat['moves']['grandmaStoolBackflip'] == STOOL_MOVE
assert combat['projectile']['stool'] == STOOL_TUNING

staging = dict(
    key='previewStaging',
    id='grandma-stool-backflip-preview',
    source='handoff/fighters/grandma/specials-v2/timeline.json',
    source_revision=SOURCE_REVISION,
    registration='handoff/fighters/grandma/specials-v2/registration.json',
    calibration=dict(handoffCamScale=CAM_SCALE, groundScale=BASE_CALIBRATED_SCALE, factor=CALIBRATION, runtimeGrandmaScale='GRANDMA_SCALE (#1134)'),
    gif=dict(
        game_speed='handoff/fighters/grandma/specials-v2/gifs/stool-backflip.gif',
        slow='handoff/fighters/grandma/specials-v2/gifs/stool-backflip-slow.gif',
        left='handoff/fighters/grandma/specials-v2/gifs/stool-backflip-left.gif',
        frame_review='handoff/fighters/grandma/specials-v2/audit/stool-backflip.jpg',
        arena_review='handoff/fighters/grandma/specials-v2/audit/stool-backflip-arena.jpg',
        game_speed_sha256=sums['gifs/stool-backflip.gif'],
        left_sha256=sums['gifs/stool-backflip-left.gif'],
        frame_review_sha256=sums['audit/stool-backflip.jpg'],
    ),
    beats=dict(cels=['crouch', 'stool-mount', 'stool-perch', 'stool-perch', 'stool-tuck', 'stool-tuck', 'stool-tuck', 'stool-tuck', 'crouch', 'idle-a'],
               rotDeg=[b[2] for b in expected_beats], ms=[b[1] for b in expected_beats]),
    motion=dict(anchorDxWorld=anchor_dx_world, anchorLiftWorld=anchor_lift_world, elevation=elevation_table, travel=travel_table,
                startup=startup, touchdown=touchdown, total=1.24),
    projectile=STOOL_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(records + [prop_record, staging], indent=1) + '\n')

print(json.dumps({
    'propScale': prop_world_scale,
    'launchAhead': launch_ahead,
    'launchHeight': launch_height,
    'startup': startup,
    'touchdown': touchdown,
    'anchorDxWorld': anchor_dx_world,
    'anchorLiftWorld': anchor_lift_world,
    'elevation': elevation_table,
    'travel': travel_table,
    'hurt': hurt_tables,
}, indent=2))
