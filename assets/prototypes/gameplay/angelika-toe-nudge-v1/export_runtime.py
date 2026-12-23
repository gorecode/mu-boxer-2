"""Exports the approved Angelika slipper toe nudge to the fight runtime (#1096).

Source of truth: handoff/fighters/angelika/normals-v1 at revision 296c881d
(certified by its SHA256SUMS and registration.json). The standing Lead Kick —
«Подвинься» — is the three approved drawings registered here: the reused
base-kit idle-a opening, the toe-load preparation and the toe-nudge contact.
Each attack drawing keeps the handoff's own anchor and scale at the kit's
standing registration, the same convention the base kit (#1092) certified: the
handoff scale is the world scale, so the two new cels measure at 0.403 and ride
the kit's own sole line. Each drawing's alpha>0 silhouette supplies its four
measured hurt bands at the pinned standing height, the first band clamped to
the ground line. The active zone is the measured front slipper inside the
pinned contact window while the rear support stays grounded and the root stays
fixed. Re-running is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/normals-v1'
base_handoff = project / 'handoff/fighters/angelika/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '296c881d02e91ff0226b3594fd10f9af1b8e09d4'
SET_ORDER = ['idle-a', 'toe-load', 'toe-nudge']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
CONTACT_WINDOW = 28

sums = {}
for line_text in (handoff / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, relative = line_text.split()
    sums[relative.removeprefix('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_sums = {}
for line_text in (base_handoff / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, relative = line_text.split()
    base_sums[relative.removeprefix('./')] = digest
base_registration = json.loads((base_handoff / 'registration.json').read_text())
records = []


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def alpha_points(im):
    alpha = im.getchannel('A').load()
    width, height = im.size
    return [(x, y) for y in range(height) for x in range(width) if alpha[x, y] > 0]


def measured_box(im, anchor, scale, lo, hi, ground=False):
    """Alpha extent of one world-height band; the drawing faces right."""
    ax, ay = anchor
    alpha = im.getchannel('A').load()
    width, height = im.size
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            for x in range(width):
                if alpha[x, y] > 0:
                    xs.append((x - ax) * scale)
                    xs.append((x + 1 - ax) * scale)
    assert xs, f'empty hurt band {lo}..{hi}'
    return dict(left=round(min(xs), 1), bottom=round(0.0 if ground else lo, 1),
                right=round(max(xs), 1), top=round(hi, 1))


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, _ in points) + 1, max(y for _, y in points) + 1]


def transparent_count(im: Image.Image) -> int:
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


def last_solid_row(im: Image.Image) -> int:
    alpha = im.getchannel('A')
    width, height = im.size
    return max(y for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128)


def pose_bounds(bbox, anchor, scale):
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def visible_matches_source(source: Image.Image, decoded: Image.Image) -> bool:
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


def verify_source(name: str):
    source = handoff / 'poses' / f'{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{name} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{name} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def slipper_contact_box(im: Image.Image, name: str, scale: float):
    point = frames[name]['contact']
    ax, ay = frames[name]['anchor']
    alpha = im.getchannel('A')
    width, height = im.size
    window_left = max(0, point[0] - CONTACT_WINDOW)
    window_right = min(width, point[0] + CONTACT_WINDOW + 1)
    window_top = max(0, point[1] - CONTACT_WINDOW)
    window_bottom = min(height, point[1] + CONTACT_WINDOW + 1)
    points = [(x, y) for y in range(window_top, window_bottom) for x in range(window_left, window_right)
              if alpha.getpixel((x, y)) >= 128]
    assert points, f'{name}: the slipper contact window is empty'
    xs = [point_[0] for point_ in points]
    ys = [point_[1] for point_ in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round(max(0.0, (ay - (max(ys) + 1)) * scale), 1),
        top=round((ay - min(ys)) * scale, 1),
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item.get('stanceReference', 'idle-a') == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'], 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'angelika-toe-nudge-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the slippers on the ground line ({sole})'
    points = alpha_points(decoded)
    crown = (ay - min(y for _, y in points)) * scale
    bottom = (ay - max(y for _, y in points)) * scale
    splits = [bottom + (crown - bottom) * k / BANDS for k in range(BANDS + 1)]
    hurt = [measured_box(decoded, item['anchor'], scale, lo, hi, ground=index == 0)
            for index, (lo, hi) in enumerate(zip(splits, splits[1:]))]
    assert hurt, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='angelikaToeNudge', index=index, id=f'angelika-toe-nudge-{name}', pose=name,
        source=f'handoff/fighters/angelika/normals-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/angelika-toe-nudge-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=round(crown, 1), hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if name == 'toe-nudge':
        point = item['contact']
        record['contact_scene'] = dict(
            x=round((point[0] - ax) * scale, 1),
            height=round((ay - point[1]) * scale, 1),
        )
        slipper = slipper_contact_box(original, name, scale)
        record['slipper_box'] = slipper
        record['hit'] = [{key: slipper[key] for key in ('left', 'bottom', 'right', 'top')}]
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The opening cel is the exact approved idle-a drawing of the #1092 base kit.
idle = records[0]
assert idle['source_sha256'] == base_sums['poses/idle-a.png'], 'the idle-a drawing must match the pinned base kit'
assert frames['idle-a']['anchor'] == base_registration['frames']['idle-a']['anchor']
assert frames['idle-a']['scale'] == base_registration['frames']['idle-a']['scale']

combat = json.loads(combat_path.read_text())
assert idle['hurt'] == combat['geometry']['angelika'], 'the reused idle-a envelope must equal the base standing envelope'
# The kit scale registration keeps the approved stance opening through the
# preparation and the nudge: both new drawings are wider than the standing
# idle silhouette while the supporting rear slipper stays on the same floor
# line and the upper body keeps its standing height.
idle_width = idle['pose_bounds']['facingRight']['front'] + idle['pose_bounds']['facingRight']['back']
prep = records[1]
contact = records[2]
for record in records[1:]:
    width = record['pose_bounds']['facingRight']['front'] + record['pose_bounds']['facingRight']['back']
    assert width > idle_width + 4, f"{record['pose']}: the prep and the nudge keep the stance opening"
    assert record['pose_bounds']['facingRight']['back'] > 60, f"{record['pose']}: the figure keeps its back extent"
assert prep['crown'] <= idle['crown'], 'the toe-load preparation stays at or below the kit standing height'
assert contact['crown'] <= idle['crown'], 'the toe-nudge contact stays at or below the kit standing height'
assert contact['pose_bounds']['facingRight']['front'] > idle['pose_bounds']['facingRight']['front'] + 25, \
    'the short nudge extends the raised slipper past the standing reach'

hit = contact['hit'][0]
assert hit['right'] > contact['contact_scene']['x'], 'the active zone reaches past the drawn contact point'
assert hit['left'] < contact['contact_scene']['x'] and hit['bottom'] < contact['contact_scene']['height'] < hit['top'], \
    'the active zone covers the drawn slipper contact'
assert hit == contact['slipper_box'], 'the active zone is the measured slipper at the contact window'
assert 5 <= hit['bottom'] and hit['top'] <= prep['hurt'][0]['top'], \
    'the zone stays in the low band under the first standing band edge'
assert abs(contact['contact_scene']['x'] - (652 - 346.258) * 0.403) < 0.2
assert abs(contact['contact_scene']['height'] - (788 - 683) * 0.403) < 0.2

hurt_bands = [record['hurt'] for record in records]
# Combat tuning of the standing Lead Kick (#1096): one short blockable low on
# the pinned preview timeline (chamber, contact, return through toe-load,
# idle), a fixed root, the grounded rear support and the ordinary light row.
TOE_NUDGE_MOVE = dict(
    damage=9, level='low', push=18, hitstun=0.32, stop=[0.04, 0.065], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.07, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='active', duration=0.07, pose=2, hit=[{key: hit[key] for key in ('left', 'bottom', 'right', 'top')}], hurt=hurt_bands[2]),
        dict(phase='recovery', duration=0.09, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)

combat_text = combat_path.read_text()
if '"angelikaToeNudge"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_prefix = '    "angelikaToeNudge": '
    combat_text = combat_text.replace(
        '    "face": {',
        geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',\n    "face": {',
        1,
    )
    lines = combat_text.splitlines()
    anchor = next(index for index, line in enumerate(lines) if line == '    "grandmaQueue": {')
    close = next(index for index in range(anchor + 1, len(lines)) if lines[index] == '    },')
    move_line = '    ' + json.dumps({'angelikaToeNudge': TOE_NUDGE_MOVE}, separators=(',', ':'))[1:-1] + ','
    lines.insert(close + 1, move_line)
    combat_text = '\n'.join(lines) + '\n'
    combat_path.write_text(combat_text)
    combat = json.loads(combat_text)
    assert combat['geometry']['angelikaToeNudge'] == hurt_bands
    assert combat['moves']['angelikaToeNudge'] == TOE_NUDGE_MOVE

clip_frames = [record['registration'] for record in records]
manifest = json.loads(manifest_path.read_text())
assert manifest['angelika'][0] == {
    'width': idle['registration']['width'],
    'height': idle['registration']['height'],
    'anchorX': idle['registration']['anchorX'],
    'anchorY': idle['registration']['anchorY'],
    'scale': idle['registration']['scale'],
}, 'the reused idle-a manifest frame must match the base kit idle-a'
if 'angelikaToeNudge' not in manifest:
    lines = manifest_path.read_text().splitlines()
    assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
    body = '  "angelikaToeNudge": ' + json.dumps(clip_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['angelikaToeNudge'] == clip_frames

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Angelika slipper toe nudge: three approved cels certified at the kit registration,')
print(f"slipper contact {hit['left']}..{hit['right']}, band {hit['bottom']}..{hit['top']}")
