"""Export Bandit's approved Rolling knockdown and side transfer («Кувырком», #1128).

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
tumble preview timeline and registration: entry 0 (`idle-a`, «Стойка») is the
pre-move stance; entries 1..8 are the eight runtime cels of `banditTumble`:
`roll-load` deep tuck (`0`, 0°), five `roll-tuck` rotation beats (`-35°`, `-120°`,
`-205°`, `-280°`, `-355°`) and two planted base `crouch` recovery beats (`0°`).
Each slot draws the fixed-scale source cel rotated rigidly by `-rot` around its
registered anchor (`CALIBRATION = 1.0`, no zoom, no squash); `anchorDxWorld` and
`anchorLiftWorld` place the rotated source anchor so the drawn silhouette matches
the approved GIF frame and its lowest opaque pixel is tangent to the floor
(`f.y = 0`). Only the two consecutive active roll frames (slots 3 and 4) carry a
single shared mid strike window (`strikeAt` index 0, at most one contact per
start); preload, early roll and recovery carry no hit zone. Slots 2..5 reuse the
`roll-tuck` runtime WebP of slot 1 and slots 6..7 reuse the approved base
`bandit[6]` `crouch` frame through `reusedFrames`.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import math
import numpy as np

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/bandit/specials-v1'
base_handoff = project / 'handoff/fighters/bandit/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'
motion_ts_path = project / 'scene-lab/src/fight/bandit-tumble.ts'

SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79'
CALIBRATION = 1.0
KEY = 'banditTumble'
CAM_SCALE = 0.68

# Runtime slot order (8 cels = preview entries 1..8).
SLOT_SPECS = [
    # (slot, pose, ms, rot, phase, source)
    (0, 'roll-load', 190, 0, 'windup', 'poses/roll-load.png'),
    (1, 'roll-tuck', 90, -35, 'windup', 'poses/roll-tuck.png'),
    (2, 'roll-tuck', 80, -120, 'windup', 'poses/roll-tuck.png'),
    (3, 'roll-tuck', 80, -205, 'active', 'poses/roll-tuck.png'),
    (4, 'roll-tuck', 90, -280, 'active', 'poses/roll-tuck.png'),
    (5, 'roll-tuck', 90, -355, 'recovery', 'poses/roll-tuck.png'),
    (6, 'crouch', 170, 0, 'recovery', 'poses/crouch.png'),
    (7, 'crouch', 330, 0, 'recovery', 'poses/crouch.png'),
]

# One mid body contact zone on the leading rolled body of the active frames.
MID_HIT_ZONE = {'left': 90.0, 'bottom': 70.0, 'right': 170.0, 'top': 175.0}

MOVE_STATS = dict(
    damage=14, level='mid', push=60, guardPush=20, hitstun=0.85,
    stop=[0.055, 0.085], reaction='down', lift=300,
)
TUMBLE_TRANSFER = dict(duration=0.62, peak=190, clearance=200, low=350, high=1250)

sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, rel = line.split(maxsplit=1)
        sums[rel.strip().lstrip('./')] = digest
base_sums = {}
for line in (base_handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, rel = line.split(maxsplit=1)
        base_sums[rel.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
approved = registration['approved']
base_registration = json.loads((base_handoff / 'registration.json').read_text())
preview_camera = registration['previewCamera']
CAM_SCALE = preview_camera['worldToPreviewPx']
FLOOR_Y = preview_camera['floor']
assert CAM_SCALE == 0.68 and FLOOR_Y == 422 and preview_camera['size'] == [832, 480]

preview_timeline = registration['moves']['tumble']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'roll-load', 'roll-tuck', 'roll-tuck', 'roll-tuck',
    'roll-tuck', 'roll-tuck', 'crouch', 'idle-a',
], 'the pinned tumble preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [350, 190, 90, 80, 80, 90, 90, 170, 390]
assert [entry['angle'] for entry in preview_timeline] == [0, 0, -35, -120, -205, -280, -355, 0, 0]
assert [entry['x'] for entry in preview_timeline] == [205, 215, 256, 340, 430, 498, 525, 537, 537]
assert [entry['facing'] for entry in preview_timeline] == [1, 1, 1, 1, 1, 1, 1, -1, -1]
# Slots 0..6 match preview ms verbatim; slot 7 turns the preview's trailing idle-a hold
# (390 ms after 170 ms crouch) into planted crouch recovery per the issue's
# "clear planted crouch recovery" contract (330 ms of crouch, zero root travel).
assert [preview_timeline[index]['ms'] for index in range(1, 7)] == [row[2] for row in SLOT_SPECS[:6]]
assert preview_timeline[7]['pose'] == 'crouch' and preview_timeline[8]['pose'] == 'idle-a'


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


for rel in ('registration.json', 'mechanics.md', 'audit/tumble.jpg', 'audit/tumble-overlay.jpg',
            'gifs/tumble.gif', 'gifs/tumble-slow.gif', 'source/roll.png'):
    if rel in sums:
        verify_source(rel)
assert sums['poses/roll-load.png'] and sums['poses/roll-tuck.png'] and sums['source/roll.png']


def measure_anchor_in_gif(gif, gif_index: int, item: dict, rot: float, x_root: float):
    """Template-match the rigid rotated source drawing inside the decoded preview GIF frame."""
    scale_p = item['scale'] * CAM_SCALE
    orig = Image.open(handoff / item['file']).convert('RGBA')
    im_small = orig.resize((round(orig.size[0] * scale_p), round(orig.size[1] * scale_p)), Image.BICUBIC)
    ax, ay = item['anchor']
    ax_im, ay_im = ax * scale_p, ay * scale_p
    a = math.radians(-rot)
    ca, sa = math.cos(a), math.sin(a)
    scale = item['scale'] * CALIBRATION
    arr = np.asarray(orig)
    ys, xs = np.where(arr[:, :, 3] >= 1)
    u = (xs - ax) * scale
    v = (ys - ay) * scale
    ry_world = u * sa + v * ca
    nominal_cy = FLOOR_Y - float(ry_world.max() * CAM_SCALE)

    gif.seek(gif_index)
    bg_im = gif.convert('RGB')

    def score(cx, cy):
        half = 130
        x0, y0 = int(round(cx)) - half, int(round(cy)) - half
        pw = ph = half * 2
        c = ax_im + ca * (x0 - cx) + sa * (y0 - cy)
        f = ay_im - sa * (x0 - cx) + ca * (y0 - cy)
        warped = im_small.transform((pw, ph), Image.AFFINE, (ca, sa, c, -sa, ca, f), resample=Image.BICUBIC)
        bg_crop = bg_im.crop((x0, y0, x0 + pw, y0 + ph))
        comp = bg_crop.copy()
        comp.paste(warped, (0, 0), warped)
        alpha = np.asarray(warped)[:, :, 3] > 200
        assert alpha.sum() > 100
        return float(np.abs(np.asarray(comp, dtype=np.float32)[alpha] - np.asarray(bg_crop, dtype=np.float32)[alpha]).mean())

    best = (1e18, 0.0, 0.0)
    for cx2 in range(int((x_root - 90) * 2), int((x_root + 90) * 2) + 1, 4):
        for cy2 in range(int((nominal_cy - 30) * 2), int((nominal_cy + 30) * 2) + 1, 4):
            cx, cy = cx2 / 2.0, cy2 / 2.0
            s = score(cx, cy)
            if s < best[0]:
                best = (s, cx, cy)
    _, bx, by = best
    cx = bx - 2.0
    while cx <= bx + 2.001:
        cy = by - 2.0
        while cy <= by + 2.001:
            s = score(cx, cy)
            if s < best[0]:
                best = (s, round(cx, 3), round(cy, 3))
            cy += 0.125
        cx += 0.125
    lowest_preview = best[2] + float(ry_world.max() * CAM_SCALE)
    assert best[0] < 8.0 and abs(lowest_preview - FLOOR_Y) <= 2.5, f'GIF frame {gif_index} mismatch: {best} lowest={lowest_preview}'
    return best[1], best[2], round(best[0], 3)


combat = json.loads(combat_path.read_text())
base_crouch_hurt = combat['geometry']['banditStates']['6']
manifest = json.loads(manifest_path.read_text())
base_crouch_reg = manifest['bandit'][6]
crouch_size = Image.open(handoff / frames['crouch']['file']).size
assert base_crouch_reg == {
    'width': crouch_size[0], 'height': crouch_size[1],
    'anchorX': frames['crouch']['anchor'][0], 'anchorY': frames['crouch']['anchor'][1],
    'scale': round(frames['crouch']['scale'] * CALIBRATION, 6),
}, 'base bandit[6] is the approved crouch registration'

gif = Image.open(handoff / 'gifs/tumble.gif')
assert gif.n_frames == 9 and gif.size == (832, 480)

# Export the two unique new WebP drawings once; later slots reuse them via reusedFrames.
unique_webps = {}
for slot, name in ((0, 'roll-load'), (1, 'roll-tuck')):
    item = frames[name]
    source_path, digest = verify_source(item['file'])
    target = runtime_dir / f'bandit-tumble-{slot}.webp'
    original, decoded = save_lossless(source_path, target)
    unique_webps[slot] = (target, original, decoded, digest)

records = []
anchor_dx_world = []
anchor_lift_world = []
rot_deg = []

for slot, name, ms, rot, phase, rel_file in SLOT_SPECS:
    item = frames[name] if name in frames else approved[name]
    assert item['file'] == rel_file
    source_path, digest = verify_source(rel_file)
    w, h_px = Image.open(source_path).size

    if slot <= 5:
        ax, ay = item['anchor']
        scale = round(item['scale'] * CALIBRATION, 6)
        entry_x = preview_timeline[slot + 1]['x']
        anchor_sx, anchor_sy, gif_diff = measure_anchor_in_gif(gif, slot + 1, item, rot, entry_x)
        a = math.radians(-rot)
        ca, sa = math.cos(a), math.sin(a)
        arr = np.asarray(Image.open(source_path).convert('RGBA'))
        ys, xs = np.where(arr[:, :, 3] >= 1)
        u = (xs - ax) * scale
        v = (ys - ay) * scale
        rx = u * ca - v * sa
        ry = u * sa + v * ca
        hmin = float((-ry).min())
        dx_world = round((anchor_sx - entry_x) / CAM_SCALE * CALIBRATION, 3)
        lift_world = round(-hmin, 3)
        height_above_root = lift_world - ry  # height of each pixel above model root f.y
        top_rel = round(float(height_above_root.max()), 1)
        raw_edges = [0.0, top_rel / 3.0, 2.0 * top_rel / 3.0, top_rel]
        bands = []
        for bi in range(3):
            lo, hi = raw_edges[bi], raw_edges[bi + 1]
            mask = (height_above_root >= lo) & (height_above_root < hi) if bi < 2 else (height_above_root >= lo) & (height_above_root <= hi + 1e-6)
            assert mask.any(), f'slot {slot} hurt band {bi} empty'
            bands.append({
                'left': round(dx_world + float(rx[mask].min()), 1),
                'bottom': round(lo, 1),
                'right': round(dx_world + float(rx[mask].max()), 1),
                'top': round(hi, 1),
            })
        registration_entry = dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale)
        webp_slot = 0 if slot == 0 else 1
        target, original, decoded, _ = unique_webps[webp_slot]
        pixels = decoded.tobytes()
        sheet_info = item.get('source') or {}
        sheet_rel = sheet_info.get('sheet')
        sheet_fields = {}
        if sheet_rel:
            sheet_path, sheet_digest = verify_source(sheet_rel)
            assert sheet_info['sourceOriginForPaddedCel'] is not None
            sheet_fields = dict(
                source_sheet=f'handoff/fighters/bandit/specials-v1/{sheet_rel}',
                source_sheet_sha256=sheet_digest,
                source_origin_for_padded_cel=sheet_info['sourceOriginForPaddedCel'],
            )
        silhouette = {
            'left': round(dx_world + float(rx.min()), 2),
            'bottom': (0.0 if abs(lift_world + hmin) < 1e-9 else round(lift_world + hmin, 3)),
            'right': round(dx_world + float(rx.max()), 2),
            'top': round(lift_world + float((-ry).max()), 2),
        }
        assert abs(silhouette['bottom']) < 0.01
        reused_from = None if slot in (0, 1) else {'category': KEY, 'index': webp_slot}
    else:
        scale = base_crouch_reg['scale']
        registration_entry = dict(base_crouch_reg)
        dx_world, lift_world, anchor_sx, anchor_sy, gif_diff = 0.0, 0.0, None, None, None
        bands = base_crouch_hurt
        silhouette = {
            'left': round(min(b['left'] for b in bands), 2), 'bottom': 0.0,
            'right': round(max(b['right'] for b in bands), 2), 'top': round(max(b['top'] for b in bands), 2),
        }
        _crouch_png, base_crouch_digest = verify_source('poses/crouch.png')
        assert base_sums['poses/crouch.png'] == base_crouch_digest == sums['poses/crouch.png']
        target = runtime_dir / 'bandit-6.webp'
        sheet_fields = {}
        reused_from = {'category': 'bandit', 'index': 6}

    source_rgba = Image.open(source_path).convert('RGBA').tobytes()
    target_rgba = Image.open(target).convert('RGBA').tobytes()
    assert source_rgba == target_rgba, f'slot {slot} decoded runtime pixels match its approved source PNG'

    rot_deg.append(rot)
    anchor_dx_world.append(dx_world)
    anchor_lift_world.append(lift_world)

    hit = [dict(MID_HIT_ZONE)] if phase == 'active' else []
    for box in hit + bands:
        assert -650 <= box['left'] < box['right'] <= 650 and 0 <= box['bottom'] < box['top'] <= 800, f'bad box {box}'

    record = dict(
        key=KEY, index=slot, id=f'bandit-tumble-{slot}-{name}-r{rot}', pose=name, rotDeg=rot, canvasDeg=-rot,
        phase=phase, duration=round(ms / 1000.0, 6), ms=ms,
        source=f'handoff/fighters/bandit/specials-v1/{rel_file}', source_sha256=digest,
        source_revision=SOURCE_REVISION, calibration=CALIBRATION, **sheet_fields,
        runtime=f'scene-lab/public/art/fight/{target.name}', runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(target_rgba).hexdigest(),
        rgba_matches_source=True,
        reusedFrom=reused_from,
        registration=registration_entry, provisional_scale=item['scale'],
        preview_root_x=preview_timeline[slot + 1]['x'],
        previewAnchorScreen=[anchor_sx, anchor_sy] if anchor_sx is not None else None,
        gifMatchDiff=gif_diff,
        anchorDxWorld=dx_world, anchorLiftWorld=lift_world,
        hurt=bands, silhouette=silhouette, hit=hit,
    )
    records.append(record)

assert records[6]['registration'] == records[7]['registration'] == manifest['bandit'][6]
for slot in range(2, 6):
    assert records[slot]['registration'] == records[1]['registration']

# Shared travel/rotation phase: root travel table keyed by beat start times, reaching
# the pinned crouch exit X by rollTravelEnd and holding flat through crouch recovery.
cast_root_preview_x = preview_timeline[1]['x']  # 215
durations = [row[2] / 1000.0 for row in SLOT_SPECS]
beat_starts = []
t_acc = 0.0
for k in range(len(SLOT_SPECS)):
    beat_starts.append((round(t_acc, 6), preview_timeline[k + 1]['x']))
    t_acc = round(t_acc + durations[k], 6)
tuck_end = round(durations[0], 6)
active_start = round(sum(durations[:3]), 6)
active_end = round(sum(durations[:5]), 6)
roll_end = round(sum(durations[:6]), 6)
crouch_start = roll_end
total = round(sum(durations), 6)
assert (tuck_end, active_start, active_end, roll_end, total) == (0.19, 0.36, 0.53, 0.62, 1.12)

travel_table = [[0.0, 0.0]]
# Beat starts 1..6 advance the roll through the end of the last roll-tuck beat at
# roll_end (0.62 s), where preview root reaches the crouch landing x (537).
for index in range(1, 7):
    t_start, x_root = beat_starts[index]
    travel_table.append([round(t_start, 6), round((x_root - cast_root_preview_x) / CAM_SCALE * CALIBRATION, 3)])
# Flat planted crouch recovery from roll_end to total.
travel_table.append([total, travel_table[-1][1]])
assert all(travel_table[i][1] <= travel_table[i + 1][1] + 1e-9 for i in range(len(travel_table) - 1)), 'travel never reverses'
assert travel_table[-2][0] == roll_end and travel_table[-1][1] == travel_table[-2][1], 'planted recovery has zero travel'

MOVE_DATA = dict(
    **MOVE_STATS,
    cels=[
        dict(phase=SLOT_SPECS[k][4], duration=round(SLOT_SPECS[k][2] / 1000.0, 6), pose=k,
             hit=records[k]['hit'], hurt=records[k]['hurt'])
        for k in range(len(SLOT_SPECS))
    ],
)

hurt_tables = [records[k]['hurt'] for k in range(len(SLOT_SPECS))]

lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_tables, separators=(',', ':')) + ','
move_payload = f'    "{KEY}": ' + json.dumps(MOVE_DATA, separators=(',', ':'))


def put_geometry(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i < moves_start]
    if existing:
        i = existing[0]
        lines[i] = geometry_payload if lines[i].endswith(',') else geometry_payload.rstrip(',')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditSkyBelly": ') and i < moves_start)
    return lines[:idx + 1] + [geometry_payload] + lines[idx + 1:]


def put_move(lines):
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i > moves_start]
    if existing:
        i = existing[0]
        lines[i] = move_payload + (',' if lines[i].endswith(',') else '')
        return lines
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditSkyBelly": ') and i > moves_start)
    trailing = lines[idx].endswith(',')
    lines[idx] = lines[idx].rstrip(',') + ','
    return lines[:idx + 1] + [move_payload + (',' if trailing else '')] + lines[idx + 1:]


lines = put_move(put_geometry(lines))
text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_tables
assert parsed['moves'][KEY] == MOVE_DATA
combat_path.write_text(text)

manifest[KEY] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
assert json.loads(manifest_path.read_text())[KEY] == manifest[KEY]

ledger = dict(
    key=KEY, issue=1128, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    preview_camera=preview_camera, preview_timeline=preview_timeline,
    slots=records,
    reusedFrames=[
        [KEY, 2, KEY, 1], [KEY, 3, KEY, 1], [KEY, 4, KEY, 1], [KEY, 5, KEY, 1],
        [KEY, 6, 'bandit', 6], [KEY, 7, 'bandit', 6],
    ],
    uniqueWebps=[
        {'slot': 0, 'path': 'scene-lab/public/art/fight/bandit-tumble-0.webp', 'sha256': sha256(runtime_dir / 'bandit-tumble-0.webp')},
        {'slot': 1, 'path': 'scene-lab/public/art/fight/bandit-tumble-1.webp', 'sha256': sha256(runtime_dir / 'bandit-tumble-1.webp')},
    ],
    motion=dict(
        tuckEnd=tuck_end, activeStart=active_start, activeEnd=active_end, rollEnd=roll_end, crouchStart=crouch_start, total=total,
        rotDeg=rot_deg, anchorDxWorld=anchor_dx_world, anchorLiftWorld=anchor_lift_world, travel=travel_table,
        rootHeightAboveFloor=0.0,
    ),
    transfer=dict(**TUMBLE_TRANSFER, bodyGap=140),
    move=MOVE_STATS,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')


def js_array(values):
    return json.dumps(values, separators=(',', ':'))


ts = f'''import {{ combatData }} from './combat-data.ts';
import type {{ CombatContext, FighterId }} from './context.ts';

/**
 * Pure motion, rotation and bounded side-swap math of Bandit's rolling knockdown
 * and side transfer («Кувырком», #1128).
 *
 * Generated by `assets/prototypes/gameplay/bandit-tumble-v1/export_runtime.py`
 * from the approved `specials-v1` `tumble` preview timeline and
 * `registration.json` (pinned at `{SOURCE_REVISION}`). Slots 0..7 are the eight
 * runtime cels (`roll-load` deep tuck, five `roll-tuck` somersault beats and two
 * planted `crouch` recovery cels). Rigid canvas rotation (`-rot`) and fixed source
 * scales (CALIBRATION = 1.0) come from one shared action-time roll phase: the
 * root travel table advances along the same beat clock and holds flat through
 * crouch recovery, with the lowest rotated pixel tangent to the floor (`f.y` = 0).
 */

export const TUMBLE_TUCK_END = {tuck_end};
export const TUMBLE_ACTIVE_START = {active_start};
export const TUMBLE_ACTIVE_END = {active_end};
export const TUMBLE_ROLL_END = {roll_end};
export const TUMBLE_CROUCH_START = {crouch_start};
export const TUMBLE_TOTAL = {total};

/** Shared bounded side-transfer parameters (identical composition band and arc to `ContactResolver` transfers). */
export const TUMBLE_TRANSFER = {json.dumps(TUMBLE_TRANSFER)} as const;
export const TUMBLE_SWAP_CLEARANCE = {TUMBLE_TRANSFER['clearance']};
const TUMBLE_BODY_GAP = 140;

/** Authored preview somersault angles (`rot` in timeline degrees) per slot 0..7. */
export const TUMBLE_ROT_DEG: readonly number[] = {js_array(rot_deg)};

/** Horizontal offset (world px, facing-right local frame) of the source anchor from model root `f.x`. */
const ANCHOR_DX_WORLD: readonly number[] = {js_array(anchor_dx_world)};

/** Vertical offset (world px above `f.y`) of the source anchor so the lowest rotated pixel sits on the floor. */
const ANCHOR_LIFT_WORLD: readonly number[] = {js_array(anchor_lift_world)};

/** Cumulative forward root travel from cast-start root in world px, monotonic and flat through recovery. */
const TRAVEL_TABLE: ReadonlyArray<readonly [number, number]> = {js_array(travel_table)};

function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {{
  if (time <= table[0]![0]) return table[0]![1];
  for (let index = 1; index < table.length; index++) {{
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue + (toValue - fromValue) * (time - from) / (to - from);
  }}
  return table.at(-1)![1];
}}

const poseSlot = (pose: number): number => Math.max(0, Math.min(TUMBLE_ROT_DEG.length - 1, Math.trunc(pose)));

/** Canvas rotation angle (radians, clockwise forward somersault for right-facing art) of slot `pose`. */
export function tumbleRotation(pose: number): number {{
  return -TUMBLE_ROT_DEG[poseSlot(pose)]! * Math.PI / 180;
}}

/** Signed horizontal source-anchor offset from `f.x` in the facing-right local frame. */
export function tumbleAnchorDx(pose: number): number {{
  return ANCHOR_DX_WORLD[poseSlot(pose)]!;
}}

/** Source-anchor height above `f.y` for slot `pose` (`f.y` stays 0 on the floor-tangent roll). */
export function tumbleAnchorLift(pose: number): number {{
  return ANCHOR_LIFT_WORLD[poseSlot(pose)]!;
}}

/** Pure forward root displacement from cast-start root at action time `time` in seconds. */
export function tumbleTravel(time: number): number {{
  return piecewise(TRAVEL_TABLE, Math.max(0, time));
}}

export interface TumbleSwapSlots {{
  readonly attackerEndX: number;
  readonly victimEndX: number;
}}

function legalSwapSlots(attackerEndX: number, victimEndX: number): TumbleSwapSlots | null {{
  if (attackerEndX < combatData.arena.minX || attackerEndX > combatData.arena.maxX) return null;
  if (victimEndX < TUMBLE_TRANSFER.low || victimEndX > TUMBLE_TRANSFER.high) return null;
  if (Math.abs(attackerEndX - victimEndX) < TUMBLE_BODY_GAP) return null;
  return {{ attackerEndX, victimEndX }};
}}

/**
 * Both legal landing slots at the live clean contact instant, or `null` when a
 * wall or the shared composition band refuses the swap. Bandit finishes his
 * remaining curve travel from his actual root; the target lands `clearance` px
 * behind him on Bandit's entry side, separated past `BODY_GAP`.
 */
export function tumbleSwapSlots(fromX: number, time: number, facing: number): TumbleSwapSlots | null {{
  const dir = facing >= 0 ? 1 : -1;
  const remaining = Math.max(0, tumbleTravel(TUMBLE_ROLL_END) - tumbleTravel(Math.min(Math.max(0, time), TUMBLE_ROLL_END)));
  const attackerEndX = fromX + dir * remaining;
  return legalSwapSlots(attackerEndX, attackerEndX - dir * TUMBLE_SWAP_CLEARANCE);
}}

/**
 * Cast-time prediction of the landing slots for the policy's observed-position
 * read: on contact Bandit uncoils near the target's root (bounded by his full
 * curve travel from the cast root), and the target lands `clearance` behind him.
 */
export function tumbleCastSwapSlots(meX: number, targetX: number, facing: number): TumbleSwapSlots | null {{
  const dir = facing >= 0 ? 1 : -1;
  const curveEnd = meX + dir * tumbleTravel(TUMBLE_ROLL_END);
  const nearTarget = targetX + dir * 10;
  const attackerEndX = dir === 1 ? Math.min(nearTarget, curveEnd) : Math.max(nearTarget, curveEnd);
  return legalSwapSlots(attackerEndX, attackerEndX - dir * TUMBLE_SWAP_CLEARANCE);
}}

export const TUMBLE_SWAP_VALUE_MARGIN = 120;

/**
 * Whether completing the swap from `meX` on `facing` leaves Bandit with a better
 * back-wall position than the target and than he has now: after landing Bandit
 * turns to face the target behind him (back toward the +facing wall) while the
 * downed target rises facing Bandit (back toward the -facing wall). Pure geometry
 * of observed positions, so the named policy reads position-swap value without
 * hidden state.
 */
export function tumbleSwapHasValue(meX: number, facing: number, slots: TumbleSwapSlots): boolean {{
  const dir = facing >= 0 ? 1 : -1;
  const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
  const backWallNow = dir === 1 ? meX - minX : maxX - meX;
  const banditBackAfter = dir === 1 ? maxX - slots.attackerEndX : slots.attackerEndX - minX;
  const targetBackAfter = dir === 1 ? slots.victimEndX - minX : maxX - slots.victimEndX;
  return banditBackAfter > targetBackAfter + TUMBLE_SWAP_VALUE_MARGIN && banditBackAfter > backWallNow + 60;
}}

/** Position-swap value at cast-time predicted landing slots from observed roots. */
export function tumbleCastSwapHasValue(meX: number, targetX: number, facing: number): boolean {{
  const slots = tumbleCastSwapSlots(meX, targetX, facing);
  return slots !== null && tumbleSwapHasValue(meX, facing, slots);
}}


/**
 * Fixed-step root travel of a live Tumble action, shared by human and policy seats
 * through `advanceWorkerTravel`. A block stops the roll in front and cuts straight
 * to the planted `crouch` recovery; whiffs and same-side knockdowns keep body-gap
 * separation; while a side-transfer transport carries the victim over Bandit he
 * finishes his committed roll on the far side. Each step spends only its own curve
 * delta, so displacement refused by a wall or a body is never replayed.
 */
export function advanceTumbleTravel(context: CombatContext, id: FighterId, dt: number): void {{
  const s = context.state, f = s[id], action = f.action;
  if (!action || action.kind !== 'banditTumble') return;
  if (dt <= 0 || s.phase !== 'fighting') {{
    f.velocity = 0;
    return;
  }}
  if (action.result === 'block') {{
    action.time = Math.max(action.time, TUMBLE_CROUCH_START);
    context.fighter(id).motion.move(0, dt);
    f.crouch = false;
    return;
  }}
  const delta = Math.max(0, tumbleTravel(action.time) - tumbleTravel(Math.max(0, action.time - dt)));
  const other = s[id === 'player' ? 'worker' : 'player'];
  const ahead = (other.x - f.x) * f.facing;
  const crossing = action.result === 'hit' && s.transfer !== null && s.transfer.victim !== id;
  const allowedByBody = crossing || ahead <= 0 ? Number.POSITIVE_INFINITY : Math.max(0, ahead - TUMBLE_BODY_GAP);
  const step = Math.min(delta, allowedByBody);
  if (step > 1e-9) context.fighter(id).motion.move(f.facing * step / dt, dt);
  else context.fighter(id).motion.move(0, dt);
  f.crouch = false;
}}
'''
motion_ts_path.write_text(ts)
print(json.dumps({
    'slots': len(records), 'travelTable': travel_table, 'dx': anchor_dx_world, 'lift': anchor_lift_world,
    'boundaries': [tuck_end, active_start, active_end, roll_end, total],
}, indent=2))
