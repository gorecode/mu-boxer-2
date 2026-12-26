"""Export Angelika's Back to Your Mark («На своё место», #1178).

The specials-v1 handoff at 3eb6ed9ee2bf415e0cae77b00ccbef463edee91f pins the
put-in-place preview timeline, registration and sockets. Six approved drawings
form the runtime clip (`mark-invite`, `mark-hold`, `mark-turn-front`,
`mark-turn-back`, `mark-release`, `mark-point`), exported lossless to WebP at
the handoff anchors and scales (`CALIBRATION = 1.0`); the seventh pose slot is
the exact reuse of the approved base `idle-a` drawing through `reusedFrames`.
The runtime applies the #1171 segment calibration to standing pose art and the
matching hurt/hit/support geometry, so this ledger keeps the handoff
registration and records the calibrated multipliers separately.

Timeline: open-hands invitation 180 ms (`windup`), one short front catch 130 ms
(`active`), the visible hands-extended whiff tail 220 ms (`settle`), the linked
pivot 90 + 120 ms (`settle`), the release 100 ms and the pointing 200 ms
(`settle`), then the reused idle stance recovery 400 ms (`recovery`). One
front-only catch zone lives on `mark-hold`; every other cel carries no hit zone.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/specials-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '3eb6ed9ee2bf415e0cae77b00ccbef463edee91f'
CALIBRATION = 1.0
KEY = 'angelikaBackToMark'
SET_ORDER = ['mark-invite', 'mark-hold', 'mark-turn-front', 'mark-turn-back', 'mark-release', 'mark-point', 'idle-a']
UNIQUE_COUNT = 6
REUSED_INDEX = 6
# Front-only catch zone on `mark-hold`, in uncalibrated handoff world px: it
# opens just past her own chest and reaches the registered far hand, and spans
# the floor to above the standing crown so a grounded standing or crouching
# rival inside either held guard is reachable.
CATCH_ZONE = {'left': 30.0, 'bottom': 0.0, 'right': 132.0, 'top': 318.0}
MOVE_STATS = dict(
    damage=12, level='mid', push=0, hitstun=0.38,
    stop=[0.03, 0.05], reaction='heavy', lift=0,
)
# The runtime clip: the invitation, the catch, the whiff tail that keeps the
# hands extended, the linked pivot, the release, the pointing and the stance.
CELS = [
    dict(phase='windup', duration=0.18, pose=0),
    dict(phase='active', duration=0.13, pose=1),
    dict(phase='settle', duration=0.22, pose=0),
    dict(phase='settle', duration=0.09, pose=2),
    dict(phase='settle', duration=0.12, pose=3),
    dict(phase='settle', duration=0.10, pose=4),
    dict(phase='settle', duration=0.20, pose=5),
    dict(phase='recovery', duration=0.40, pose=6),
]
PREVIEW_ORDER = ['idle-a', 'mark-invite', 'mark-hold', 'mark-turn-front',
                 'mark-turn-back', 'mark-release', 'mark-point', 'idle-a']


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, rel = line.split(maxsplit=1)
        sums[rel.strip().lstrip('./')] = digest

registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
approved = registration['approved']
timeline = json.loads((handoff / 'timeline.json').read_text())
preview = timeline['moves']['put-in-place']
assert [entry['cel'] for entry in preview] == PREVIEW_ORDER, 'the pinned put-in-place preview pose order'
# The preview stages the successful path only; the whiff tail (cel 2) is a
# runtime cel that keeps the open hands visible when the catch window closes.
assert [entry['ms'] for entry in preview[1:]] == [
    round(cel['duration'] * 1000) for cel in CELS if cel is not CELS[2]
]
assert CELS[2]['pose'] == CELS[0]['pose'] == 0
assert registration['baseRevision'] == '9aacf2122a4fcd667e7bdc9c0139f4562f6b6061'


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


def socket_world(item, name):
    fx, fy = item['sockets'][name]
    ax, ay = item['anchor']
    scale = item['scale'] * CALIBRATION
    return dict(
        source=[fx, fy],
        world_x=round((fx - ax) * scale, 3),
        world_height=round((ay - fy) * scale, 3),
    )


combat = json.loads(combat_path.read_text())
base_idle_hurt = combat['geometry']['angelika']
manifest = json.loads(manifest_path.read_text())
base_idle_reg = manifest['angelika'][0]

records = []
unique_webps = {}
hurt_tables = []
for index, name in enumerate(SET_ORDER):
    item = frames[name] if name in frames else approved[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source_path, digest = verify_source(item['file'])
    if index < UNIQUE_COUNT:
        target = runtime_dir / f'angelika-back-to-mark-{index}.webp'
        original, decoded = save_lossless(source_path, target)
        unique_webps[str(index)] = {
            'path': f'scene-lab/public/art/fight/angelika-back-to-mark-{index}.webp',
            'sha256': sha256(target),
        }
        registration_entry = {'width': original.size[0], 'height': original.size[1],
                              'anchorX': ax, 'anchorY': ay, 'scale': scale}
        hurt = hurt_bands(original, item['anchor'], scale, round((ay - alpha_bbox(original)[1]) * scale, 1))
    else:
        assert name == 'idle-a'
        assert digest == approved['idle-a']['sha256']
        original = Image.open(source_path).convert('RGBA')
        registration_entry = dict(base_idle_reg)
        assert registration_entry == {'width': original.size[0], 'height': original.size[1],
                                      'anchorX': ax, 'anchorY': ay, 'scale': scale}, \
            'base idle-a manifest entry matches the pinned approved idle'
        hurt = base_idle_hurt
    assert hurt and all(0 <= b['bottom'] < b['top'] <= 800 and -650 <= b['left'] < b['right'] <= 650 for b in hurt)
    hurt_tables.append(hurt)
    record = dict(
        pose=name, slot=index, source=item['file'], sha256=digest,
        nativeFacing=item.get('nativeFacing', 1),
        registration=registration_entry, hurt=hurt,
    )
    if 'sockets' in item:
        record['sockets'] = {key: socket_world(item, key) for key in item['sockets']}
    if name == 'mark-hold':
        near = socket_world(item, 'nearHand')
        far = socket_world(item, 'farHand')
        record['contact_scene'] = {
            'x': round((near['world_x'] + far['world_x']) / 2, 3),
            'height': round((near['world_height'] + far['world_height']) / 2, 3),
        }
    records.append(record)

assert len(hurt_tables) == REUSED_INDEX + 1

move = dict(MOVE_STATS)
move['cels'] = [
    dict(phase=cel['phase'], duration=cel['duration'], pose=cel['pose'],
         hit=[CATCH_ZONE] if cel['phase'] == 'active' else [],
         hurt=hurt_tables[cel['pose']])
    for cel in CELS
]

lines = combat_path.read_text().splitlines()


def put_entry(lines, payload, after_key, geometry):
    section = '  "geometry": {' if geometry else '  "moves": {'
    start = next(i for i, line in enumerate(lines) if line == section)
    existing = [i for i, line in enumerate(lines) if line.startswith(f'    "{KEY}":') and i > start]
    if existing:
        lines[existing[0]] = payload + (',' if lines[existing[0]].endswith(',') else '')
        return lines
    anchor = next(i for i, line in enumerate(lines) if line.startswith(f'    "{after_key}":') and i > start)
    trailing = lines[anchor].endswith(',')
    lines[anchor] = lines[anchor].rstrip(',') + ','
    return lines[:anchor + 1] + [payload + (',' if trailing else '')] + lines[anchor + 1:]


compact = lambda value: json.dumps(value, separators=(',', ':'))
geometry_payload = f'    "{KEY}": ' + compact(hurt_tables)
move_payload = f'    "{KEY}": ' + compact(move)
lines = put_entry(lines, geometry_payload, 'angelikaCrouchSweep', True)
lines = put_entry(lines, move_payload, 'angelikaCrouchSweep', False)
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
    body = '  "' + KEY + '": ' + json.dumps(new_frames, indent=2).replace('\n', '\n  ')
    members = [i for i, line in enumerate(mlines) if line.startswith('  "') and line.rstrip().endswith('[')]
    after = [i for i in members if mlines[i][3:].split('"')[0] > KEY]
    mlines.insert(after[0] if after else len(mlines) - 1, body + ',')
    if not after:
        mlines[-2] = mlines[-2].rstrip(',')
    manifest_path.write_text('\n'.join(mlines) + '\n')
assert json.loads(manifest_path.read_text())[KEY] == new_frames

boundaries = dict(
    catchStart=0.18, catchEnd=0.31, whiffEnd=0.53, pivot=0.53, release=0.74,
    point=0.84, recoveryStart=1.04, total=1.44,
)
ledger = dict(
    key=KEY, issue=1178, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    preview_camera=dict(size=[timeline['width'], timeline['height']], floor=timeline['floor'],
                        worldToPreviewPx=timeline['worldToPreviewPixels']),
    preview_timeline=preview, slots=records, uniqueWebps=unique_webps,
    reusedFrames=[[KEY, REUSED_INDEX, 'angelika', 0]],
    segment_calibration=registration['previewStandCalibration'],
    catch_zone=CATCH_ZONE, contact_scene_slot=1, move=MOVE_STATS, boundaries=boundaries,
    clearance=230.0, body_gap=140.0,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print(f'Angelika Back to Your Mark: {len(SET_ORDER)} approved pose slots certified '
      f'({UNIQUE_COUNT} lossless WebPs + reused idle-a), catch zone {CATCH_ZONE}')
