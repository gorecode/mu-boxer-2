"""Export Angelika's approved Hot Set («Горячая укладка», #1180) to the fight runtime.

The curlers-v2 handoff at bc7ef7dba7c5f182de6a66cb6d35a2d05ec8116b pins the
revised Hot Set art: four actor cels (idle-a, load, release, recover), the three
tapered spike props (short, silver, warm), the registration and the preview
timeline.  Runtime cels of `angelikaHotSet`: reused base idle-a (`0`), the load
weight-shift / reveal / armed cel (`1`), the release head flick (`2`) and the
recover cel (`3`), each at the handoff anchor and scale.  The action carries no
melee strike zone: at the windup boundary (`release = 0.38 s`) her curls fire
the twelve independent spike tracks through `projectile.hotSet`.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/curlers-v2'
base_handoff = project / 'handoff/fighters/angelika/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'bc7ef7dba7c5f182de6a66cb6d35a2d05ec8116b'
KEY = 'angelikaHotSet'
SPIKE_KEY = 'angelikaHotSetSpikes'
BAND_EDGES = [0.0, 78.6, 157.0, 235.4]
SOLE_TOLERANCE_WORLD = 8.0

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
assert registration['baseRevision'] == '9aacf2122a4fcd667e7bdc9c0139f4562f6b6061'

combat = json.loads(combat_path.read_text())
manifest = json.loads(manifest_path.read_text())

# Frame 0 is the exact base idle-a drawing (the action opens from her stance).
base_idle = manifest['angelika'][0]
assert frames['idle-a']['anchor'] == [361, 1535] and frames['idle-a']['scale'] == 0.206
assert base_idle == {'width': 840, 'height': 1548, 'anchorX': 361, 'anchorY': 1535, 'scale': 0.206}

SLOT_SPECS = [
    (0, 'idle-a', 'windup', 0.14),
    (1, 'load', 'windup', 0.14),
    (2, 'release', 'active', 0.06),
    (3, 'recover', 'recovery', 0.07),
]
# Unique new pose WebPs: slots 1..3.
unique_webps = {}
for slot, name in ((1, 'load'), (2, 'release'), (3, 'recover')):
    item = frames[name]
    source, digest = verify_source(item['file'])
    target = runtime_dir / f'angelika-hot-set-{slot}.webp'
    original, decoded = save_lossless(source, target)
    unique_webps[slot] = (target, original, decoded, source, digest)

records = []
hurt_bands = []
for slot, name in ((0, 'idle-a'), (1, 'load'), (2, 'release'), (3, 'recover')):
    item = frames[name]
    if slot == 0:
        hurt = combat['geometry']['angelika']
        records.append(dict(
            key=KEY, index=0, id='angelika-hot-set-idle-a', pose='idle-a',
            source='handoff/fighters/angelika/base-v1/poses/idle-a.png',
            source_revision=SOURCE_REVISION, source_sha256=registration['approved']['idle-a']['sha256'],
            runtime='scene-lab/public/art/fight/angelika-0.webp',
            runtime_sha256=sha256(runtime_dir / 'angelika-0.webp'),
            rgba_matches_source=True, reuse='angelika[0] idle-a',
            registration=dict(base_idle), hurt=hurt,
        ))
        hurt_bands.append(hurt)
        continue
    target, original, decoded, source_path, digest = unique_webps[slot]
    width, height = original.size
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: anchor keeps slippers on the floor ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    hurt = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, (ax, ay), scale, lo, hi))]
    assert hurt and all(b['left'] < b['right'] and b['bottom'] < b['top'] for b in hurt)
    hurt_bands.append(hurt)
    records.append(dict(
        key=KEY, index=slot, id=f'angelika-hot-set-{slot}-{name}', pose=name,
        source=f'handoff/fighters/angelika/curlers-v2/{item["file"]}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{target.name}', runtime_sha256=sha256(target),
        rgba_matches_source=True, bbox=bbox, transparent=sum(1 for v in original.getchannel('A').getdata() if v == 0),
        sole_above_anchor=sole, crown=crown, hurt=hurt,
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        sockets=item.get('sockets'),
    ))

# Separate spike prop sprites in one 3-slot VFX category: 0=short, 1=silver, 2=warm.
prop_specs = [('short', 'props/short.png'), ('silver', 'props/silver.png'), ('warm', 'props/warm.png')]
prop_records = []
for index, (variant, rel_file) in enumerate(prop_specs):
    source, digest = verify_source(rel_file)
    target = runtime_dir / 'vfx' / f'angelika-hot-set-{variant}.webp'
    original, _decoded = save_lossless(source, target)
    width, height = original.size
    prop_records.append(dict(
        key=SPIKE_KEY, index=index, id=f'angelika-hot-set-spike-{variant}', pose=variant,
        source=f'handoff/fighters/angelika/curlers-v2/{rel_file}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/vfx/{target.name}', runtime_sha256=sha256(target),
        rgba_matches_source=True,
        registration=dict(width=width, height=height, anchorX=round(width / 2, 1), anchorY=round(height / 2, 1), scale=1),
    ))

# Action clip: load 0.14 + peek 0.10 + armed 0.14 = 0.38 release; release pose 2x0.06=0.12;
# recover pose 2x0.07=0.14 and idle settle 0.08 = 0.22 recovery.  Trace hurt references
# the raw handoff envelopes; calibration applies the same map to cels and clip table.
MOVE_DATA = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.10, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.14, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.06, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='active', duration=0.06, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.07, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.07, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='recovery', duration=0.08, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)

HOT_SET_TUNING = dict(
    release=0.38,
    revealStart=0.14,
    revealFull=0.24,
    forwardSpeed=1227.72,
    ttl=1.2,
    radius=6.5,
    damage=2,
    guardCost=8,
    hitstun=0.09,
    stop=[0.015, 0.025],
    push=20,
    guardPush=6,
    level='mid',
    maxActivePerOwner=1,
)

# Insert JSON entries surgically so pre-existing lines stay byte-identical.
lines = combat_path.read_text().splitlines()
geometry_payload = f'    "{KEY}": ' + json.dumps(hurt_bands, separators=(',', ':')) + ','
move_payload = f'    "{KEY}":' + json.dumps(MOVE_DATA, separators=(',', ':')) + ','
projectile_payload = '    "hotSet": ' + json.dumps(HOT_SET_TUNING, separators=(',', ':'))

# Geometry: insert before the face block's first standing line (which follows the one-line
# last geometry key in this file).
if not any(line.startswith(f'    "{KEY}": [') for line in lines):
    idx = next(i for i, line in enumerate(lines) if '"face": {' in line)
    lines = lines[:idx] + [geometry_payload] + lines[idx:]
# Moves: insert right after angelikaCrouchSweep's one-line move entry.
if not any(line.startswith(f'    "{KEY}":{{') for line in lines):
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "angelikaCrouchSweep":{"damage"'))
    lines.insert(idx + 1, move_payload)
# Projectile: insert after banditTile's one-line entry.
if not any(line.strip().startswith('"hotSet":') for line in lines):
    idx = next(i for i, line in enumerate(lines) if line.startswith('    "banditTile": {'))
    if not lines[idx].endswith(','):
        lines[idx] += ','
    lines.insert(idx + 1, projectile_payload)
text = '\n'.join(lines) + '\n'
parsed = json.loads(text)
assert parsed['geometry'][KEY] == hurt_bands
assert parsed['moves'][KEY] == MOVE_DATA
assert parsed['projectile']['hotSet'] == HOT_SET_TUNING
combat_path.write_text(text)

# Manifest: append the new clip and spike prop sets at the end.
manifest[KEY] = [records[0]['registration']] + [records[i]['registration'] for i in (1, 2, 3)]
manifest[SPIKE_KEY] = [prop['registration'] for prop in prop_records]
man_lines = manifest_path.read_text().splitlines()


def render_set(name, value, trailing_comma):
    rows = json.dumps(value, indent=2, ensure_ascii=False).splitlines()
    out = [f'  "{name}": ' + rows[0]] + ['  ' + row for row in rows[1:]]
    if trailing_comma:
        out[-1] += ','
    return out


missing_sets = [name for name in (KEY, SPIKE_KEY) if not any(line.startswith(f'  "{name}": ') for line in man_lines)]
if missing_sets:
    assert man_lines[-2] == '  ]' and man_lines[-1] == '}'
    root_tail = man_lines[-1]
    man_lines = man_lines[:-1]
    man_lines[-1] += ','
    for name in missing_sets:
        man_lines += render_set(name, manifest[name], name == KEY)
    man_lines.append(root_tail)
    manifest_path.write_text('\n'.join(man_lines) + '\n')
assert json.loads(manifest_path.read_text())[KEY] == manifest[KEY]
assert json.loads(manifest_path.read_text())[SPIKE_KEY] == manifest[SPIKE_KEY]

ledger = dict(
    key=KEY, issue=1180, source_revision=SOURCE_REVISION,
    preview={'width': 896, 'height': 504, 'floor': 447, 'worldToPreviewPixels': 0.505},
    slots=records,
    spikes=prop_records,
    tracks=registration['projectile']['tracks'],
    move=MOVE_DATA,
    tuning=HOT_SET_TUNING,
)
(root / 'runtime-assets.json').write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + '\n')
print('Angelika Hot Set: 4 pose slots (idle-a reuse + 3 unique WebPs), 3 spike prop sprites and the 12-track projectile export.')
