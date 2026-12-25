"""Export Bandit's approved Red '9' can («Красная девятка», #1130) to the fight runtime.

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
nine-can preview timeline, registration and directional overrides. Runtime cels
of `banditNineCan` (five slots):
- `can-draw` (`0`, 0.26 s windup): can revealed from the jacket; the single round
  charge is spent here and the cast carries no defensive coverage;
- `can-tear` (`1`, 0.32 s windup): mouth-gag tear; windup boundary is exactly
  `completion = 0.58 s`, the start of the named completion frame;
- `can-heal` (`2`, 0.27 s active, `hit: []`): lower the dented can; one heal of 8%
  max health capped at max HP is paid once at `action.time >= completion`;
- `idle-a` (`3`, 0.21 s recovery, `4` 0.22 s recovery): exact reuse of base
  `bandit[0]`, totaling the preview's 0.43 s stance recovery (total clip 1.28 s).

Left-facing override set `banditNineCanLeft` (3 slots) binds the supplied
`can-draw-left`, `can-tear-left`, `can-heal-left` drawings, each declared with
`drawFaces: "left"` in `registration.json` `directionalOverrides`. Those drawings
already face left and carry an unmirrored white 9, so the runtime draws them with
no horizontal mirror when model `f.facing === -1`. Their hurt envelopes in
`combat-data.json` `geometry.banditNineCanLeft` are measured from the left PNG
alpha and mirrored into the engine's right-facing local box convention so
`fighterGeometry` (`world(b)` with `f.facing = -1`) returns the exact world
envelope of the unflipped drawing.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/bandit/specials-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79'
CALIBRATION = 1.0
KEY = 'banditNineCan'
LEFT_KEY = 'banditNineCanLeft'
BAND_EDGES = [0.0, 91.6, 184.7, 277.8]
SOLE_TOLERANCE_WORLD = 8.0

# Runtime slot specs: (slot, pose, ms, phase, rel_file, reuse)
SLOT_SPECS = [
    (0, 'can-draw', 260, 'windup', 'poses/can-draw.png', None),
    (1, 'can-tear', 320, 'windup', 'poses/can-tear.png', None),
    (2, 'can-heal', 270, 'active', 'poses/can-heal.png', None),
    (3, 'idle-a', 210, 'recovery', 'poses/idle-a.png', {'category': 'bandit', 'index': 0}),
    (4, 'idle-a', 220, 'recovery', 'poses/idle-a.png', {'category': 'bandit', 'index': 0}),
]

LEFT_SPECS = [
    (0, 0, 'can-draw', 'can-draw-left', 'poses/can-draw-left.png', 'bandit-nine-can-left-0.webp'),
    (1, 1, 'can-tear', 'can-tear-left', 'poses/can-tear-left.png', 'bandit-nine-can-left-1.webp'),
    (2, 2, 'can-heal', 'can-heal-left', 'poses/can-heal-left.png', 'bandit-nine-can-left-2.webp'),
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


def measured_hurt(im: Image.Image, item):
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    sole = round((ay - last_solid_row(im)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f"{item['file']}: soles on the floor ({sole})"
    bbox = alpha_bbox(im)
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    hurt = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(im, item['anchor'], scale, lo, hi))]
    assert hurt and all(b['left'] < b['right'] and b['bottom'] < b['top'] for b in hurt)
    return hurt


registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
preview_camera = registration['previewCamera']

expected_overrides = {
    'can-draw': {'left': 'can-draw-left'},
    'can-tear': {'left': 'can-tear-left'},
    'can-heal': {'left': 'can-heal-left'},
}
assert registration['directionalOverrides'] == expected_overrides, 'pinned directionalOverrides mapping'

preview_timeline = registration['moves']['nine-can']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'can-draw', 'can-tear', 'can-heal', 'idle-a',
], 'the pinned nine-can preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [380, 260, 320, 270, 430]
assert [entry['phase'] for entry in preview_timeline] == [
    'Стойка', 'Достаёт банку', 'Рвёт банку зубами', 'Восстановление +8%', 'Стойка',
]
assert [entry['hp'] for entry in preview_timeline] == [51, 51, 51, 59, 59], 'one +8% preview meter update at can-heal'
assert all(entry['height'] == 0 and entry['angle'] == 0 and entry['effect'] == '' for entry in preview_timeline)

for rel in ('registration.json', 'mechanics.md', 'audit/nine-can.jpg', 'audit/nine-can-overlay.jpg',
            'gifs/nine-can.gif', 'gifs/nine-can-slow.gif', 'source/can.png', 'source/can-left.png',
            'source/can-heal-left.png', 'source/can-first.png'):
    if rel in sums:
        verify_source(rel)

combat = json.loads(combat_path.read_text())
base_idle_hurt = combat['geometry']['bandit']
manifest = json.loads(manifest_path.read_text())

# Unique right-facing pose WebPs (slots 0..2).
unique_webps = {}
for slot in (0, 1, 2):
    name = SLOT_SPECS[slot][1]
    item = frames[name]
    source, _ = verify_source(item['file'])
    target = runtime_dir / f'bandit-nine-can-{slot}.webp'
    original, decoded = save_lossless(source, target)
    unique_webps[slot] = (target, original, decoded)


def source_fields(item, digest):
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
    return dict(
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest, **sheet_fields,
        calibration=CALIBRATION, preview_camera=preview_camera,
    )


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
        registration_entry = dict(manifest[src_set][src_index])
        assert registration_entry == dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale), (
            f'{name} slot {slot} registration differs from reused {src_set}[{src_index}]'
        )
        hurt = base_idle_hurt
        target = runtime_dir / f'bandit-{src_index}.webp'
    else:
        target, original, _ = unique_webps[slot]
        registration_entry = dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale)
        hurt = measured_hurt(original, item)

    hurt_bands.append(hurt)
    target_rgba = Image.open(target).convert('RGBA').tobytes()
    assert target_rgba == Image.open(source_path).convert('RGBA').tobytes(), f'slot {slot} pixels match source PNG'

    records.append(dict(
        key=KEY, index=slot, id=f'bandit-nine-can-{slot}-{name}', pose=name, phase=phase, ms=ms,
        duration=round(ms / 1000.0, 6), **source_fields(item, digest),
        runtime=f'scene-lab/public/art/fight/{target.name}', runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(target_rgba).hexdigest(),
        rgba_matches_source=True, reusedFrom=reuse,
        registration=registration_entry, provisional_scale=item['scale'],
        hurt=hurt,
    ))

assert records[3]['registration'] == records[4]['registration'] == manifest['bandit'][0]

# Left-facing unmirrored override drawings (white 9 reads correctly in both facings).
left_records = []
left_hurt_bands = []
for left_slot, pose_slot, pose_name, left_name, rel_file, webp_name in LEFT_SPECS:
    item = frames[left_name]
    assert item['file'] == rel_file and item['drawFaces'] == 'left'
    assert registration['directionalOverrides'][pose_name]['left'] == left_name
    source_path, digest = verify_source(rel_file)
    target = runtime_dir / webp_name
    original, _ = save_lossless(source_path, target)
    w, h_px = original.size
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    registration_entry = dict(width=w, height=h_px, anchorX=ax, anchorY=ay, scale=scale)
    image_hurt = measured_hurt(original, item)
    # Engine local convention is right-facing (mirrored by fighterGeometry at f.facing = -1).
    local_hurt = [
        dict(left=round(-b['right'], 1), bottom=b['bottom'], right=round(-b['left'], 1), top=b['top'])
        for b in image_hurt
    ]
    for img_b, loc_b in zip(image_hurt, local_hurt):
        assert abs((-loc_b['right']) - img_b['left']) < 1e-9
        assert abs((-loc_b['left']) - img_b['right']) < 1e-9
        assert loc_b['left'] < loc_b['right'] and loc_b['bottom'] < loc_b['top']
    left_hurt_bands.append(local_hurt)
    left_records.append(dict(
        key=LEFT_KEY, index=left_slot, id=f'bandit-nine-can-left-{left_slot}-{left_name}',
        pose=left_name, poseSlot=pose_slot, forPose=pose_name, drawFaces='left', canvasScaleX=1,
        **source_fields(item, digest),
        runtime=f'scene-lab/public/art/fight/{webp_name}', runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(original.tobytes()).hexdigest(),
        rgba_matches_source=True, reusedFrom=None,
        registration=registration_entry, provisional_scale=item['scale'],
        hurtImageSpace=image_hurt, hurt=local_hurt,
    ))

MOVE_DATA = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase=SLOT_SPECS[k][3], duration=round(SLOT_SPECS[k][2] / 1000.0, 6), pose=k,
             hit=[], hurt=records[k]['hurt'])
        for k in range(len(SLOT_SPECS))
    ],
)

completion = round(sum(c['duration'] for c in MOVE_DATA['cels'] if c['phase'] == 'windup'), 6)
NINE_CAN_TUNING = dict(
    healShare=0.08,
    chargesPerRound=1,
    completion=completion,
    cpuHpShare=0.5,
)
assert abs(NINE_CAN_TUNING['completion'] - 0.58) < 1e-9
assert abs((sum(c['duration'] for c in MOVE_DATA['cels']) - completion) - sum(c['duration'] for c in MOVE_DATA['cels'][2:])) < 1e-9

lines = combat_path.read_text().splitlines()
geometry_payloads = [
    f'    "{KEY}": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',',
    f'    "{LEFT_KEY}": ' + json.dumps(left_hurt_bands, separators=(',', ':')) + ',',
]
move_payload = f'    "{KEY}": ' + json.dumps(MOVE_DATA, separators=(',', ':'))

moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
for key, payload in zip((KEY, LEFT_KEY), geometry_payloads):
    existing_geo = [i for i in range(moves_start) if lines[i].startswith(f'    "{key}": ')]
    if existing_geo:
        i = existing_geo[0]
        lines[i] = payload if lines[i].endswith(',') else payload.rstrip(',')
    else:
        idx = next(i for i in range(moves_start) if lines[i].startswith('    "banditFloorTile": '))
        lines = lines[:idx + 1] + [payload] + lines[idx + 1:]
        moves_start += 1

moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
existing_move = [i for i in range(moves_start, len(lines)) if lines[i].startswith(f'    "{KEY}": ')]
if existing_move:
    i = existing_move[0]
    lines[i] = move_payload + (',' if lines[i].endswith(',') else '')
else:
    idx = next(i for i in range(moves_start, len(lines)) if lines[i].startswith('    "banditFloorTile": '))
    assert lines[idx].endswith(','), 'banditFloorTile move is followed by more moves'
    lines = lines[:idx + 1] + [move_payload + ','] + lines[idx + 1:]

# Root tuning object next to umbrellaFlight (surgical line insertion to keep other lines byte-identical).
root_tuning_line = '  "banditNineCan": ' + json.dumps(NINE_CAN_TUNING, separators=(',', ':')) + ','
existing_tuning = [i for i, line in enumerate(lines) if line.startswith('  "banditNineCan": ')]
if existing_tuning:
    lines[existing_tuning[0]] = root_tuning_line
else:
    idx = next(i for i, line in enumerate(lines) if line.startswith('  "umbrellaFlight": '))
    assert lines[idx].endswith('},'), f'Unexpected umbrellaFlight line: {lines[idx]!r}'
    lines = lines[:idx + 1] + [root_tuning_line] + lines[idx + 1:]

text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_bands
assert parsed['geometry'][LEFT_KEY] == left_hurt_bands
assert parsed['moves'][KEY] == MOVE_DATA
assert parsed['banditNineCan'] == NINE_CAN_TUNING
mkeys = list(parsed['moves'].keys())
assert mkeys.index(KEY) == mkeys.index('banditFloorTile') + 1
combat_path.write_text(text)

# Write our two manifest sets surgically so pre-existing manifest lines stay byte-identical (idempotent).
manifest[KEY] = [record['registration'] for record in records]
manifest[LEFT_KEY] = [record['registration'] for record in left_records]


def render_set(name, value, trailing_comma):
    rows = json.dumps(value, indent=2, ensure_ascii=False).splitlines()
    out = [f'  "{name}": ' + rows[0]] + ['  ' + row for row in rows[1:]]
    if trailing_comma:
        out[-1] += ','
    return out


man_lines = manifest_path.read_text().splitlines()
for name in (KEY, LEFT_KEY):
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
assert check_man[KEY] == manifest[KEY] and check_man[LEFT_KEY] == manifest[LEFT_KEY]

ledger = dict(
    key=KEY, leftKey=LEFT_KEY, issue=1130, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    preview_camera=preview_camera, preview_timeline=preview_timeline,
    directionalOverrides=registration['directionalOverrides'],
    directionalBinding=dict(
        drawFaces='left', canvasScaleX=1, modelFacing=-1,
        leftPoseSlots=[0, 1, 2],
        note='Supplied left-facing drawings already face left with an upright white 9: drawn with canvas scaleX = 1 (no mirror) while model f.facing = -1. Their hurt boxes are measured in image space and stored mirrored into right-facing local convention so fighterGeometry world() reproduces exact drawn spans.',
    ),
    slots=records,
    leftSlots=left_records,
    reusedFrames=[[KEY, 3, 'bandit', 0], [KEY, 4, 'bandit', 0]],
    uniqueWebps=[
        {'slot': 0, 'path': 'scene-lab/public/art/fight/bandit-nine-can-0.webp', 'sha256': sha256(runtime_dir / 'bandit-nine-can-0.webp')},
        {'slot': 1, 'path': 'scene-lab/public/art/fight/bandit-nine-can-1.webp', 'sha256': sha256(runtime_dir / 'bandit-nine-can-1.webp')},
        {'slot': 2, 'path': 'scene-lab/public/art/fight/bandit-nine-can-2.webp', 'sha256': sha256(runtime_dir / 'bandit-nine-can-2.webp')},
    ],
    leftUniqueWebps=[
        {'slot': 0, 'path': f'scene-lab/public/art/fight/{webp_name}', 'sha256': sha256(runtime_dir / webp_name)}
        for (_, _, _, _, _, webp_name) in LEFT_SPECS
    ],
    move=MOVE_DATA,
    nineCanTuning=NINE_CAN_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Bandit Red 9 Can: 5 runtime slots certified (3 unique right WebPs + 2 exact idle-a reuse slots), 3 left-facing override WebPs exported.')
print(f"completion at {NINE_CAN_TUNING['completion']}s, heal {NINE_CAN_TUNING['healShare']*100:.0f}% max HP, one charge per round, left override drawn unflipped at f.facing=-1")
