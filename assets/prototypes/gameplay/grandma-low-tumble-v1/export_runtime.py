"""Export Grandma's approved Low Tumble («Кувырок под ноги», #1144) to the fight runtime.

The specials-v2 handoff at 0fd8cedbf271488e547cea79854be5ff28363e0c pins the approved
cels and the staged `low-tumble` timeline. Timeline entry 0 (`idle-a`, «Стойка») is the
pre-move stance hold; entries 1..9 bind the nine pose slots of `grandmaLowTumble`:
crouch (`0`), toe-off tuck (`1`, -32°), four curled active poses (`2..5`, -100°..-301°),
turn completion (`6`, -357°), rising crouch (`7`) and stance return (`8`). Only one
new character cel (`roll-tuck`) plus the approved `crouch` and `idle-a` cels are drawn;
rotation of the fixed-scale cel supplies the progressive forward somersault, and every
pose's lowest rotated alpha pixel sits exactly on the arena floor (`f.y` stays 0).

Each pose carries its own measured rotated alpha hurt bands and its measured anchor
offset from the model root, so `spriteMatrix` placement and `fighterGeometry` boxes
coincide in both facings. Contact is one blockable low melee hit on her own curled body
(never a separate prop and never a side transfer).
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
motion_ts_path = project / 'scene-lab/src/fight/grandma-tumble.ts'

SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c'
BASE_CALIBRATED_SCALE = 1.35  # #1134 GRANDMA_SCALE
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

assert timeline['camScale'] == CAM_SCALE and timeline['floor'] == FLOOR_Y
assert timeline['referenceDirection'] == 'right'
entries = timeline['moves']['low-tumble']
assert len(entries) == 10 and entries[0]['cel'] == 'idle-a' and entries[0]['phase'] == 'Стойка'

expected_beats = [
    ('crouch', 120, 0, 267, 'Подсед', 'windup'),
    ('roll-tuck', 70, -32, 308, 'Начало кувырка', 'windup'),
    ('roll-tuck', 60, -100, 356, 'Плечо к полу', 'active'),
    ('roll-tuck', 60, -170, 413, 'Кувырок под ударом', 'active'),
    ('roll-tuck', 60, -237, 463, 'Кувырок', 'active'),
    ('roll-tuck', 80, -301, 505, 'Контакт у ног', 'active'),
    ('roll-tuck', 80, -357, 524, 'Завершает оборот', 'recovery'),
    ('crouch', 120, 0, 530, 'Поднимается', 'recovery'),
    ('idle-a', 320, 0, 530, 'Стойка и нокдаун', 'recovery'),
]
for index, (cel_name, ms, rot, x_root, phase_ru, _phase) in enumerate(expected_beats, start=1):
    row = entries[index]
    assert (row['cel'], row['ms'], row['rot'], row['x'], row['phase']) == (cel_name, ms, rot, x_root, phase_ru), f'timeline beat {index}'
    assert row['effect'] == ('low' if index == 6 else ''), f'timeline effect marker at beat {index}'


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verified_source(rel: str) -> Path:
    path = handoff / rel
    data = path.read_bytes()
    assert sha256_bytes(data) == sums[rel], f'{rel} differs from pinned SHA256SUMS'
    if rel.endswith('.png'):
        assert data[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{rel} is not a hydrated PNG'
    return path


for rel in ('registration.json', 'timeline.json', 'mechanics.json', 'poses/idle-a.png', 'poses/crouch.png',
            'poses/roll-tuck.png', 'audit/low-tumble.jpg', 'audit/low-tumble-arena.jpg',
            'gifs/low-tumble.gif', 'gifs/low-tumble-slow.gif', 'gifs/low-tumble-left.gif'):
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


def measure_anchor_in_gif(gif_frame_index: int, pose_name: str, rot: float, x_root: float):
    """Place the source anchor so the lowest rotated pixel sits on the floor and match opaque pixels in the GIF."""
    item = item_for(pose_name)
    scale = item['scale'] * CAM_SCALE
    orig = Image.open(handoff / item['file']).convert('RGBA')
    tw, th = round(orig.size[0] * scale), round(orig.size[1] * scale)
    im = orig.resize((tw, th), Image.BICUBIC)
    arr = np.asarray(orig)
    ys, xs = np.where(arr[:, :, 3] >= 1)
    ax, ay = item['anchor']
    a = math.radians(-rot)
    ca, sa = math.cos(a), math.sin(a)
    ry_u = (xs - ax) * item['scale'] * sa + (ys - ay) * item['scale'] * ca
    nominal_cy = FLOOR_Y - float(ry_u.max()) * CAM_SCALE

    gif = Image.open(handoff / 'gifs/low-tumble.gif')
    gif.seek(gif_frame_index)
    bg_im = gif.convert('RGB')
    ax_im, ay_im = ax * scale, ay * scale

    def score(cx, cy):
        half = 160
        x0, y0 = int(cx) - half, int(cy) - half
        pw = ph = half * 2
        dx_o, dy_o = x0 - cx, y0 - cy
        e = ax_im + (ca * dx_o + sa * dy_o)
        f = ay_im + (-sa * dx_o + ca * dy_o)
        warped = im.transform((pw, ph), Image.AFFINE, (ca, sa, e, -sa, ca, f), resample=Image.BICUBIC)
        bg_crop = bg_im.crop((x0, y0, x0 + pw, y0 + ph))
        comp = bg_crop.copy()
        comp.paste(warped, (0, 0), warped)
        alpha = np.asarray(warped)[:, :, 3] > 200
        return float(np.abs(np.asarray(comp, dtype=np.float32)[alpha] - np.asarray(bg_crop, dtype=np.float32)[alpha]).mean())

    best = (1e18, 0.0, 0.0)
    cy = nominal_cy - 6.0
    while cy <= nominal_cy + 6.001:
        cx = x_root - 70.0
        while cx <= x_root + 70.001:
            s = score(cx, cy)
            if s < best[0]:
                best = (s, cx, cy)
            cx += 1.0
        cy += 1.0
    _, bx, by = best
    cy = by - 1.5
    while cy <= by + 1.501:
        cx = bx - 2.0
        while cx <= bx + 2.001:
            s = score(cx, cy)
            if s < best[0]:
                best = (s, round(cx, 2), round(cy, 2))
            cx += 0.25
        cy += 0.25
    lowest = best[2] + float(ry_u.max()) * CAM_SCALE
    assert best[0] < 10.0 and abs(lowest - FLOOR_Y) <= 2.0, f'GIF frame {gif_frame_index} {pose_name} anchor mismatch: {best} lowest={lowest}'
    return best[1], best[2], round(best[0], 3)


records = []
hurt_tables = []
anchor_dx_world = []
anchor_lift_world = []
travel_table = [[0.0, 0.0]]
time_acc = 0.0
start_root_x = float(entries[0]['x'])

for k, (cel_name, ms, rot, x_root, phase_ru, phase) in enumerate(expected_beats):
    item = item_for(cel_name)
    source_rel = item['file']
    assert source_rel == f'poses/{cel_name}.png'
    source_path = handoff / source_rel
    digest = sha256_bytes(source_path.read_bytes())
    if 'sha256' in item:
        assert digest == item['sha256'], f'{cel_name} approved hash'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    target = runtime_dir / f'grandma-low-tumble-{k}.webp'
    original, decoded = save_lossless_webp(source_path, target)
    w, h_px = original.size

    arr = np.asarray(original)
    ys, xs = np.where(arr[:, :, 3] >= 1)
    a = math.radians(-rot)
    ca, sa = math.cos(a), math.sin(a)
    dx_u = (xs - ax) * scale
    dy_u = (ys - ay) * scale
    rx = dx_u * ca - dy_u * sa
    ry = dx_u * sa + dy_u * ca
    heights = -ry  # height above source anchor in uncalibrated world units
    h_min = float(heights.min())
    rel_h = heights - h_min  # height above lowest rotated silhouette point
    top_rel = round(float(rel_h.max()), 1)

    anchor_sx, anchor_sy, match_diff = measure_anchor_in_gif(k + 1, cel_name, rot, x_root)
    dx_uncal = (anchor_sx - x_root) / CAM_SCALE
    dx_world = round(dx_uncal * BASE_CALIBRATED_SCALE, 3)
    lift_world = round(-h_min * BASE_CALIBRATED_SCALE, 3)
    anchor_dx_world.append(dx_world)
    anchor_lift_world.append(lift_world)

    raw_edges = [0.0, top_rel / 3.0, 2.0 * top_rel / 3.0, top_rel]
    bands = []
    for bi in range(3):
        lo, hi = raw_edges[bi], raw_edges[bi + 1]
        mask = (rel_h >= lo) & (rel_h < hi) if bi < 2 else (rel_h >= lo) & (rel_h <= hi + 1e-6)
        assert mask.any(), f'pose {k} band {bi} empty'
        bands.append({
            'left': round(dx_uncal + float(rx[mask].min()), 1),
            'bottom': round(lo, 1),
            'right': round(dx_uncal + float(rx[mask].max()), 1),
            'top': round(hi, 1),
        })
    for band in bands:
        assert 0 <= band['bottom'] < band['top'] <= 800 and -650 <= band['left'] < band['right'] <= 650, f'bad band {band}'

    hit = []
    if phase == 'active':
        # Low leading-edge contact at the opponent's feet: the front of this pose's
        # low silhouette plus its short ankle reach, 12..68 world px above the floor.
        front_low = dx_uncal + float(rx[rel_h <= 50.0].max())
        left_u = round(front_low - 10.0, 1)
        right_u = round(front_low + 48.0, 1)
        assert 0 < left_u < right_u <= 200, f'active hit bounds pose {k}: {left_u}..{right_u}'
        hit = [{'left': left_u, 'bottom': 8.0, 'right': right_u, 'top': 50.0}]

    silhouette = {
        'left': round(dx_world + float(rx.min()) * BASE_CALIBRATED_SCALE, 2),
        'bottom': round(lift_world + h_min * BASE_CALIBRATED_SCALE, 3),
        'right': round(dx_world + float(rx.max()) * BASE_CALIBRATED_SCALE, 2),
        'top': round(lift_world + float(heights.max()) * BASE_CALIBRATED_SCALE, 2),
    }
    assert abs(silhouette['bottom']) < 0.01, f'pose {k} silhouette bottom tangent: {silhouette}'
    hurt_left = min(b['left'] for b in bands) * BASE_CALIBRATED_SCALE
    hurt_right = max(b['right'] for b in bands) * BASE_CALIBRATED_SCALE
    hurt_top = top_rel * BASE_CALIBRATED_SCALE
    assert hurt_left <= silhouette['left'] + 4 and hurt_right >= silhouette['right'] - 4, f'pose {k} hurt width covers silhouette'
    assert abs(hurt_top - silhouette['top']) < 4, f'pose {k} hurt top matches silhouette top: {hurt_top} vs {silhouette}'

    hurt_tables.append(bands)
    pixels = decoded.tobytes()
    records.append({
        'key': 'grandmaLowTumble',
        'index': k,
        'id': f'grandma-low-tumble-{k}-{cel_name}-r{rot}',
        'pose': k,
        'source_pose': cel_name,
        'phase': phase,
        'phase_ru': phase_ru,
        'duration': round(ms / 1000.0, 6),
        'ms': ms,
        'rotDeg': rot,
        'canvasDeg': -rot,
        'source': f'handoff/fighters/grandma/specials-v2/{source_rel}',
        'source_revision': SOURCE_REVISION,
        'source_sha256': digest,
        'runtime': f'scene-lab/public/art/fight/grandma-low-tumble-{k}.webp',
        'runtime_sha256': sha256_bytes(target.read_bytes()),
        'decoded_rgba_sha256': hashlib.sha256(pixels).hexdigest(),
        'registration': {'width': w, 'height': h_px, 'anchorX': ax, 'anchorY': ay, 'scale': scale},
        'provisional_scale': item['scale'],
        'rgba_matches_source': True,
        'previewAnchorScreen': [anchor_sx, anchor_sy],
        'gifMatchDiff': match_diff,
        'anchorDxWorld': dx_world,
        'anchorLiftWorld': lift_world,
        'hurt': bands,
        'silhouette': silhouette,
        'hit': hit,
    })

    time_acc = round(time_acc + ms / 1000.0, 6)
    travel_table.append([time_acc, round((x_root - start_root_x) / CAM_SCALE * BASE_CALIBRATED_SCALE, 3)])

assert abs(time_acc - 0.97) < 1e-9, f'total duration {time_acc}'
travel_values = [v for _t, v in travel_table]
assert all(travel_values[i] <= travel_values[i + 1] + 1e-9 for i in range(len(travel_values) - 1)), 'forward root travel never reverses'

MOVE_STATS = dict(
    damage=16, level='low', push=110, guardPush=35, hitstun=0.65, stop=[0.055, 0.085], reaction='down', lift=0,
)
MOVE_DATA = dict(
    **MOVE_STATS,
    cels=[
        dict(phase=expected_beats[k][5], duration=round(expected_beats[k][1] / 1000.0, 6), pose=k,
             hit=records[k]['hit'], hurt=hurt_tables[k])
        for k in range(len(expected_beats))
    ],
)

manifest = json.loads(manifest_path.read_text())
manifest['grandmaLowTumble'] = [r['registration'] for r in records]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
assert json.loads(manifest_path.read_text())['grandmaLowTumble'] == manifest['grandmaLowTumble']

combat_lines = combat_path.read_text().splitlines()
geometry_line = '    "grandmaLowTumble": ' + json.dumps(hurt_tables, separators=(',', ':')) + ','
move_line = '    "grandmaLowTumble": ' + json.dumps(MOVE_DATA, separators=(',', ':'))

face_idx = next(i for i, line in enumerate(combat_lines) if line.startswith('    "face": {'))
geom_existing = [i for i, line in enumerate(combat_lines[:face_idx]) if line.strip().startswith('"grandmaLowTumble": [')]
if geom_existing:
    combat_lines[geom_existing[0]] = geometry_line
else:
    assert combat_lines[face_idx - 1].rstrip().endswith(','), 'expected preceding geometry entry with trailing comma'
    combat_lines.insert(face_idx, geometry_line)

# Insert move as the last entry of `moves` (before its closing brace at end of file).
closing_idx = len(combat_lines) - 2
assert combat_lines[closing_idx].strip() == '}', f'unexpected moves close: {combat_lines[closing_idx]}'
last_entry_idx = closing_idx - 1
assert combat_lines[last_entry_idx].strip().endswith('}'), f'unexpected last move line: {combat_lines[last_entry_idx][-40:]}'
existing_move = [i for i, line in enumerate(combat_lines[:closing_idx]) if line.strip().startswith('"grandmaLowTumble": {') or line.strip().startswith('"grandmaLowTumble":{')]
if existing_move:
    idx = existing_move[0]
    suffix = ',' if combat_lines[idx].rstrip().endswith(',') else ''
    combat_lines[idx] = '    "grandmaLowTumble": ' + json.dumps(MOVE_DATA, separators=(',', ':')) + suffix
else:
    combat_lines[last_entry_idx] = combat_lines[last_entry_idx].rstrip() + ','
    combat_lines.insert(closing_idx, move_line)

combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['grandmaLowTumble'] == hurt_tables
assert combat['moves']['grandmaLowTumble'] == MOVE_DATA

staging = dict(
    key='previewStaging',
    id='grandma-low-tumble-preview',
    source='handoff/fighters/grandma/specials-v2/timeline.json',
    source_revision=SOURCE_REVISION,
    registration='handoff/fighters/grandma/specials-v2/registration.json',
    calibration=dict(handoffCamScale=CAM_SCALE, groundScale=BASE_CALIBRATED_SCALE, factor=CALIBRATION, runtimeGrandmaScale='GRANDMA_SCALE (#1134)'),
    gif=dict(
        game_speed='handoff/fighters/grandma/specials-v2/gifs/low-tumble.gif',
        slow='handoff/fighters/grandma/specials-v2/gifs/low-tumble-slow.gif',
        left='handoff/fighters/grandma/specials-v2/gifs/low-tumble-left.gif',
        frame_review='handoff/fighters/grandma/specials-v2/audit/low-tumble.jpg',
        arena_review='handoff/fighters/grandma/specials-v2/audit/low-tumble-arena.jpg',
        game_speed_sha256=sums['gifs/low-tumble.gif'],
        left_sha256=sums['gifs/low-tumble-left.gif'],
        frame_review_sha256=sums['audit/low-tumble.jpg'],
    ),
    beats=dict(cels=[b[0] for b in expected_beats], rotDeg=[b[2] for b in expected_beats], ms=[b[1] for b in expected_beats],
               phases=[b[5] for b in expected_beats]),
    motion=dict(anchorDxWorld=anchor_dx_world, anchorLiftWorld=anchor_lift_world, travel=travel_table,
                startup=0.19, activeEnd=0.45, total=0.97, rootHeightAboveFloor=0.0),
    move=MOVE_STATS,
)
(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')

# Pure core motion/rotation helper kept in lockstep with the ledger.
ts = f'''/**
 * Pure motion and pose math of Grandma's Low Tumble («Кувырок под ноги», #1144).
 *
 * Generated by `assets/prototypes/gameplay/grandma-low-tumble-v1/export_runtime.py`
 * from the approved `specials-v2` `low-tumble` timeline and `registration.json`
 * (pinned at `{SOURCE_REVISION}`). Timeline entries 1..9 are the nine pose slots;
 * entry 0 is the pre-cast stance. Fixed source-cel scales and rigid canvas angles
 * (`-rot`) give toe-off plus one full progressive forward revolution (0° → -357°
 * → upright crouch at 0° = 360°) with the lowest rotated pixel tangent to the floor
 * (`f.y` stays 0). Root travel is a pure function of action time, so incremental
 * steps never replay displacement refused by a wall or the opponent's body.
 */

/** Authored startup (crouch + toe-off) boundary in seconds. */
export const LOW_TUMBLE_STARTUP = 0.19;
/** End of the curled active contact window (`-100°` through `-301°`). */
export const LOW_TUMBLE_ACTIVE_END = 0.45;
/** Total action lifetime of the nine beat cels (control returns here). */
export const LOW_TUMBLE_TOTAL = 0.97;

/** Authored forward-somersault cel angles (`rot` in timeline degrees) per pose slot 0..8. */
export const TUMBLE_POSE_ROT_DEG: readonly number[] = {json.dumps([b[2] for b in expected_beats])};

/** Horizontal offset (calibrated world px, facing direction) of the source anchor from model root `f.x`. */
const ANCHOR_DX_WORLD: readonly number[] = {json.dumps(anchor_dx_world)};

/** Vertical offset (calibrated world px) of the source anchor above `f.y` (0 = lowest hurt pixel). */
const ANCHOR_LIFT_WORLD: readonly number[] = {json.dumps(anchor_lift_world)};

const TRAVEL_TABLE: ReadonlyArray<readonly [number, number]> = {json.dumps(travel_table)};

function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {{
  if (time <= table[0]![0]!) return table[0]![1]!;
  for (let index = 1; index < table.length; index++) {{
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue! + (toValue! - fromValue!) * (time - from) / (to - from);
  }}
  return table.at(-1)![1]!;
}}

const poseSlot = (pose: number): number => Math.max(0, Math.min(TUMBLE_POSE_ROT_DEG.length - 1, Math.trunc(pose)));

/** Canvas rotation angle (radians) of the curled cel for a pose identity (`-rot` clockwise for right-facing). */
export function lowTumbleRotation(pose: number): number {{
  return -TUMBLE_POSE_ROT_DEG[poseSlot(pose)]! * Math.PI / 180;
}}

/** Signed horizontal anchor offset from `f.x` in the facing-right local frame (multiply by `facing` for screen x). */
export function lowTumbleAnchorDx(pose: number): number {{
  return ANCHOR_DX_WORLD[poseSlot(pose)]!;
}}

/** Vertical offset of the source anchor above `f.y` (`f.y` stays 0 on the ground-tangent roll). */
export function lowTumbleAnchorLift(pose: number): number {{
  return ANCHOR_LIFT_WORLD[poseSlot(pose)]!;
}}

/** Signed forward root displacement from cast-start root in world px (monotonic, never reverses). */
export function lowTumbleTravel(time: number): number {{
  return piecewise(TRAVEL_TABLE, Math.max(0, time));
}}
'''
motion_ts_path.write_text(ts)
print(json.dumps({'records': len(records), 'travel': travel_table, 'anchorDxWorld': anchor_dx_world, 'anchorLiftWorld': anchor_lift_world}, indent=2))
