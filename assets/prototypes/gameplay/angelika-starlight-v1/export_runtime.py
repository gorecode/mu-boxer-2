"""Export Angelika's Starlight Entrance («Звёздный выход», #1184).

The starlight-v1 handoff at a8b4f9e6680da272a611823c3bdde7d7aa90c23f pins the
preview timeline, registration, lining polygon and flash origin. Two approved
drawings form the runtime clip (`ready`, `open`), exported lossless to WebP at
the handoff anchors and scales (`CALIBRATION = 1.0`); the third pose slot is the
exact reuse of the approved base `idle-a` drawing through `reusedFrames`. The
runtime applies the #1171 segment calibration to the standing pose art and to
the matching hurt/hit geometry, so this ledger keeps the handoff registration
and records the calibrated multipliers separately.

Timeline: lapel grip 140 + 130 ms (`windup`), robe opening and star spin-up
70 + 70 ms (`settle`, counted in the windup), the released forward flash 120 ms
(`active`), the contact beat and its fade 100 + 80 + 80 ms (`settle`), the
closing grip 80 ms (`settle`) and the reused idle stance 100 ms (`recovery`).
One front-only flash volume lives on the active cel; every other cel carries no
hit zone, and the contact resolves exactly once per started action.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/starlight-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'a8b4f9e6680da272a611823c3bdde7d7aa90c23f'
CALIBRATION = 1.0
KEY = 'angelikaStarlight'
SET_ORDER = ['ready', 'open', 'idle-a']
UNIQUE_COUNT = 2
REUSED_INDEX = 2
# Front-only flash volume on the active cel, in uncalibrated handoff world px:
# it opens just past the registered flash origin and reaches the short forward
# range the preview stages, and spans from below the crouched guard to above the
# standing crown so a grounded standing or crouching rival inside either guard
# is reachable while a rival behind her or outside the volume is not.
FLASH_ZONE = {'left': 8.0, 'bottom': 60.0, 'right': 190.0, 'top': 330.0}
MOVE_STATS = dict(
    damage=0, level='mid', push=0, hitstun=0,
    stop=[0.03, 0.05], reaction='light', lift=0,
)
# The runtime clip: the lapel grip, the opening and star spin-up, the released
# flash, its contact beat and fade, the closing grip and the stance return.
CELS = [
    dict(phase='windup', duration=0.14, pose=0),
    dict(phase='windup', duration=0.13, pose=0),
    dict(phase='settle', duration=0.07, pose=1),
    dict(phase='settle', duration=0.07, pose=1),
    dict(phase='active', duration=0.12, pose=1),
    dict(phase='settle', duration=0.10, pose=1),
    dict(phase='settle', duration=0.08, pose=1),
    dict(phase='settle', duration=0.08, pose=1),
    dict(phase='settle', duration=0.08, pose=0),
    dict(phase='recovery', duration=0.10, pose=2),
]
# The preview's own attacker cels, in order: every authored beat is kept, only
# the two forward-light beats merge into the one released flash window.
PREVIEW_CELS = ['ready', 'ready', 'open', 'open', 'open', 'open', 'open', 'open', 'ready', 'idle-a']
PREVIEW_MS = [140, 130, 70, 70, 120, 100, 80, 80, 80, 100]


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
steps = timeline['steps']
assert registration['baseRevision'] == '9aacf2122a4fcd667e7bdc9c0139f4562f6b6061'
# The preview opens on the stance and closes on the blind tail of the target;
# the runtime clip is the attacker part between the first grip and the stance.
attacker_steps = [step for step in steps if step['time'] >= 300 and step['time'] < 1270]
raw = [(step['cel'], step['ms']) for step in attacker_steps]
assert raw == [('ready', 140), ('ready', 130), ('open', 70), ('open', 70), ('open', 60),
               ('open', 60), ('open', 100), ('open', 80), ('open', 80), ('ready', 80),
               ('idle-a', 100)], 'the pinned attacker beats'
# The two forward-light beats of the preview are the one released flash window.
merged = raw[:4] + [('open', raw[4][1] + raw[5][1])] + raw[6:]
assert [cel for cel, _ in merged] == PREVIEW_CELS, 'the pinned attacker pose order'
assert [ms for _, ms in merged] == PREVIEW_MS, 'the pinned attacker beat lengths'
assert [round(cel['duration'] * 1000) for cel in CELS] == PREVIEW_MS
# The flash resolves at the contact beat: the active window ends exactly where
# the preview's contact step begins.
assert steps[7]['phase'] == 'Контакт' and steps[7]['time'] == 830
assert CELS[4]['phase'] == 'active' and CELS[5]['duration'] == 0.10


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


def world_point(item, point):
    ax, ay = item['anchor']
    scale = item['scale'] * CALIBRATION
    return [round((point[0] - ax) * scale, 3), round((ay - point[1]) * scale, 3)]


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
        target = runtime_dir / f'angelika-starlight-{index}.webp'
        original, decoded = save_lossless(source_path, target)
        unique_webps[str(index)] = {
            'path': f'scene-lab/public/art/fight/angelika-starlight-{index}.webp',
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
    if 'hands' in item:
        record['hands'] = [world_point(item, hand) for hand in item['hands']]
    if name == 'open':
        # The opaque lining and the flash origin are runtime effect anchors of
        # the star layer and the outward flash, in uncalibrated handoff world px.
        record['nightLining'] = [world_point(item, point) for point in item['nightLining']]
        origin = world_point(item, item['flashOrigin'])
        record['flashOrigin'] = origin
        # The drawn contact landmark of the active cel: the released flash leaves
        # the registered origin, which must lie inside the live strike zone.
        record['contact_scene'] = {'x': origin[0], 'height': origin[1]}
    records.append(record)

assert len(hurt_tables) == REUSED_INDEX + 1

move = dict(MOVE_STATS)
move['cels'] = [
    dict(phase=cel['phase'], duration=cel['duration'], pose=cel['pose'],
         hit=[FLASH_ZONE] if cel['phase'] == 'active' else [],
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
    gripEnd=0.27, revealStart=0.27, flashStart=0.41, flashEnd=0.53,
    contactBeat=0.53, closeStart=0.79, recoveryStart=0.87, total=0.97,
)
ledger = dict(
    key=KEY, issue=1184, source_revision=SOURCE_REVISION, calibration=CALIBRATION,
    preview_camera=dict(size=[timeline['width'], timeline['height']], floor=timeline['floor'],
                        worldToPreviewPx=timeline['worldToPreviewPixels']),
    preview_timeline=steps, slots=records, uniqueWebps=unique_webps,
    reusedFrames=[[KEY, REUSED_INDEX, 'angelika', 0]],
    segment_calibration=registration['previewStandCalibration'],
    flash_zone=FLASH_ZONE, flash_slot=1, move=MOVE_STATS, boundaries=boundaries,
    blind_seconds=0.9,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print(f'Angelika Starlight Entrance: {len(SET_ORDER)} approved pose slots certified '
      f'({UNIQUE_COUNT} lossless WebPs + reused idle-a), flash zone {FLASH_ZONE}')
print('open lining', records[1]['nightLining'])
print('flash origin', records[1]['flashOrigin'])
