"""Export Bandit's approved Close grab and side throw («На другую сторону», #1124).

The specials-v1 handoff at 8e40da6592e39c32f3042b4ac9146d1f765c2b79 pins the
side-throw preview timeline and registration. Four approved drawings form the
runtime clip (`grab-open`, `grab-hold`, `grab-turn`, `grab-release`), exported
lossless to WebP at the handoff anchors and scales (`CALIBRATION = 1.0`); the
fifth pose slot is the exact reuse of the approved base `idle-a` drawing through
`reusedFrames`. The runtime applies the #1160 Bandit scale calibration (1.32)
uniformly at draw and geometry time, so this ledger keeps the handoff
registration and records the runtime multiplier separately.

Timeline: open-arms tell 210 ms (`windup`), short front catch 140 ms (`active`),
attached hold/turn 100 ms (`settle`), release arc 100 + 90 ms (`settle`) and the
reused idle stance recovery 460 ms (`recovery`). One front-only catch zone lives
on `grab-hold`; every other cel carries no hit zone. Hand sockets for the hold
and turn come from the registered `features.grip` points; the release socket
from `features.release`.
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
RUNTIME_SCALE = 1.32
KEY = 'banditSideThrow'
SET_ORDER = ['grab-open', 'grab-hold', 'grab-turn', 'grab-release', 'idle-a']
UNIQUE_COUNT = 4
CATCH_ZONE = {'left': 25.0, 'bottom': 0.0, 'right': 150.0, 'top': 365.0}
MOVE_STATS = dict(
    damage=16, level='mid', push=0, hitstun=0.65,
    stop=[0.055, 0.085], reaction='down', lift=300,
)
CELS = [
    dict(phase='windup', duration=0.21, pose=0),
    dict(phase='active', duration=0.14, pose=1),
    dict(phase='settle', duration=0.10, pose=2),
    dict(phase='settle', duration=0.10, pose=3),
    dict(phase='settle', duration=0.09, pose=3),
    dict(phase='recovery', duration=0.46, pose=4),
]


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
preview_timeline = registration['moves']['side-throw']['previewTimeline']
assert [entry['pose'] for entry in preview_timeline] == [
    'idle-a', 'grab-open', 'grab-hold', 'grab-turn', 'grab-release', 'grab-release', 'idle-a',
], 'the pinned side-throw preview pose order'
assert [entry['ms'] for entry in preview_timeline] == [340, 210, 140, 100, 100, 90, 460]
assert [entry['x'] for entry in preview_timeline] == [395, 395, 395, 395, 395, 395, 395]
assert [entry['facing'] for entry in preview_timeline] == [1, 1, 1, -1, -1, -1, -1]
assert [entry['ms'] for entry in preview_timeline[1:]] == [210, 140, 100, 100, 90, 460]
assert [entry['ms'] for entry in preview_timeline[1:]] == [round(c['duration'] * 1000) for c in CELS[:5]] + [460]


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


for rel in ('registration.json', 'mechanics.md', 'audit/side-throw.jpg',
            'gifs/side-throw.gif', 'gifs/side-throw-slow.gif',
            'source/grab.png', 'source/grab-turn.png'):
    if rel in sums:
        verify_source(rel)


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


def hurt_bands(im: Image.Image, anchor, scale, crown: float, bands=4):
    edges = [crown * index / bands for index in range(bands + 1)]
    out = []
    for lo, hi in zip(edges, edges[1:]):
        box = measured_box(im, anchor, scale, lo, hi)
        assert box, f'empty hurt band {lo}..{hi}'
        out.append(box)
    return out


def pose_bounds(bbox, anchor, scale):
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def feature_world(item, name):
    fx, fy = item['features'][name]
    ax, ay = item['anchor']
    scale = item['scale'] * CALIBRATION
    return dict(
        source=[fx, fy],
        world_x=round((fx - ax) * scale, 3),
        world_height=round((ay - fy) * scale, 3),
        runtime_x=round((fx - ax) * scale * RUNTIME_SCALE, 3),
        runtime_height=round((ay - fy) * scale * RUNTIME_SCALE, 3),
    )


combat = json.loads(combat_path.read_text())
base_idle_hurt = combat['geometry']['bandit']
manifest = json.loads(manifest_path.read_text())
base_idle_reg = manifest['bandit'][0]

records = []
unique_webps = {}
for index, name in enumerate(SET_ORDER):
    item = frames[name] if name in frames else approved[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source_path, digest = verify_source(item['file'])
    if index < UNIQUE_COUNT:
        original, decoded = save_lossless(source_path, runtime_dir / f'bandit-side-throw-{index}.webp')
        target = runtime_dir / f'bandit-side-throw-{index}.webp'
        runtime_sha = sha256(target)
        unique_webps[str(index)] = {'path': f'scene-lab/public/art/fight/bandit-side-throw-{index}.webp', 'sha256': runtime_sha}
    else:
        assert name == 'idle-a'
        assert digest == base_sums['poses/idle-a.png'] == approved['idle-a']['sha256']
        assert item['anchor'] == base_registration['frames']['idle-a']['anchor']
        assert abs(item['scale'] - base_registration['frames']['idle-a']['scale']) < 1e-9
        idle_size = Image.open(source_path).size
        assert base_idle_reg == {
            'width': idle_size[0],
            'height': idle_size[1],
            'anchorX': ax, 'anchorY': ay, 'scale': scale,
        }, 'base idle-a manifest entry matches the pinned approved idle'
        original = Image.open(source_path).convert('RGBA')
        decoded = original
        target = runtime_dir / 'bandit-0.webp'
        runtime_sha = sha256(target)
    width, height = original.size
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    crown = round((ay - bbox[1]) * scale, 1)
    if index == 4:
        hurt = base_idle_hurt
    else:
        hurt = hurt_bands(original, item['anchor'], scale, crown)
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
    features = {fname: feature_world(item, fname) for fname in item.get('features', {})}
    record = dict(
        key=KEY, index=index, id=f'bandit-side-throw-{index}-{name}', pose=name,
        source=f'handoff/fighters/bandit/specials-v1/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        **sheet_fields,
        calibration=CALIBRATION, runtime_scale=RUNTIME_SCALE,
        preview_camera=preview_camera,
        runtime=f'scene-lab/public/art/fight/{target.name}', runtime_sha256=runtime_sha,
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=index < UNIQUE_COUNT,
        reusedFrom=None if index < UNIQUE_COUNT else {'category': 'bandit', 'index': 0},
        bbox=bbox, transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        drawFaces=item.get('drawFaces', 'right'),
        features=features,
    )
    records.append(record)

assert records[4]['registration'] == base_idle_reg
assert records[0]['pose_bounds']['facingRight']['bottom'] == 0
assert records[3]['drawFaces'] == 'left' and records[2]['drawFaces'] == 'left'
hold = records[1]['features']['grip']
turn = records[2]['features']['grip']
release = records[3]['features']['release']
assert CATCH_ZONE['left'] < hold['world_x'] < CATCH_ZONE['right']
assert CATCH_ZONE['bottom'] < hold['world_height'] < CATCH_ZONE['top']
assert abs(records[0]['sole_above_anchor']) < 8 and abs(records[1]['sole_above_anchor']) < 8
assert abs(records[2]['sole_above_anchor']) < 8 and abs(records[3]['sole_above_anchor']) < 8

hurt_tables = [record['hurt'] for record in records]
move = dict(
    **MOVE_STATS,
    cels=[
        dict(**CELS[index], hit=[dict(CATCH_ZONE)] if CELS[index]['phase'] == 'active' else [], hurt=hurt_tables[CELS[index]['pose']])
        for index in range(len(CELS))
    ],
)
assert len(move['cels']) == 6
assert [cel['pose'] for cel in move['cels']] == [0, 1, 2, 3, 3, 4]
assert [cel['phase'] for cel in move['cels']] == [c['phase'] for c in CELS]
assert move['cels'][1]['hit'] == [CATCH_ZONE]
assert sum(cel['duration'] for cel in move['cels']) == 1.1

lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_tables, separators=(',', ':')) + ','
move_payload = f'    "{KEY}": ' + json.dumps(move, separators=(',', ':'))


def put_entry(lines, payload, after_key, before_table):
    if before_table:
        moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
        existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i < moves_start]
        if existing:
            lines[existing[0]] = payload if lines[existing[0]].endswith(',') else payload.rstrip(',')
            return lines
        anchor = next(i for i, line in enumerate(lines) if line.startswith(f'    "{after_key}": ') and i < moves_start)
        if not lines[anchor].endswith(','):
            lines[anchor] += ','
        return lines[:anchor + 1] + [payload] + lines[anchor + 1:]
    moves_start = next(i for i, line in enumerate(lines) if line == '  "moves": {')
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}": ') and i > moves_start]
    if existing:
        lines[existing[0]] = payload + (',' if lines[existing[0]].endswith(',') else '')
        return lines
    anchor = next(i for i, line in enumerate(lines) if line.startswith(f'    "{after_key}": ') and i > moves_start)
    trailing = lines[anchor].endswith(',')
    lines[anchor] = lines[anchor].rstrip(',') + ','
    return lines[:anchor + 1] + [payload + (',' if trailing else '')] + lines[anchor + 1:]


lines = put_entry(lines, geometry_payload, 'banditFloorTile', True)
lines = put_entry(lines, move_payload, 'banditFloorTile', False)
text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_tables
assert parsed['moves'][KEY] == move
combat_path.write_text(text)

new_frames = [record['registration'] for record in records]
manifest_text = manifest_path.read_text()
if KEY in manifest:
    manifest[KEY] = new_frames
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
else:
    mlines = manifest_text.splitlines()
    assert mlines[-1] == '}' and mlines[-2].strip() in ('}', ']')
    last_comma = next(i for i, line in enumerate(mlines) if line.startswith('  "'))  # not used
    # Convert final member close to a comma and append the new member.
    closer = mlines[-2]
    indent = closer[:len(closer) - len(closer.lstrip())]
    if closer.rstrip().endswith(']'):
        mlines[-2] = closer.rstrip() + ','
        body = '  "' + KEY + '": ' + json.dumps(new_frames, indent=2).replace('\n', '\n  ')
        mlines.insert(-1, body)
        manifest_path.write_text('\n'.join(mlines) + '\n')
    else:
        raise AssertionError('unexpected manifest tail')
assert json.loads(manifest_path.read_text())[KEY] == new_frames

ledger = dict(
    key=KEY, issue=1124, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    runtime_scale=RUNTIME_SCALE, preview_camera=preview_camera,
    preview_timeline=preview_timeline, slots=records,
    uniqueWebps=unique_webps,
    reusedFrames=[[KEY, 4, 'bandit', 0]],
    sockets=dict(
        hold=hold, turn=turn, release=release,
        target_body_center=270.0, clearance=200.0, arc_peak=125.0,
        body_gap=140.0, band=dict(low=350.0, high=1250.0),
    ),
    catch_zone=CATCH_ZONE,
    move=MOVE_STATS,
    boundaries=dict(
        catchStart=0.21, catchEnd=0.35, release=0.45, landing=0.64, recoveryStart=0.64, total=1.1,
    ),
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Bandit Side throw: five approved pose slots certified (four lossless WebPs + reused idle-a),')
print(f'catch zone {CATCH_ZONE}, hold grip {hold}, turn grip {turn}, release socket {release}')
