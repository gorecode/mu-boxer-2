"""Export Grandma's approved Ticket No. 111 casting cels to the fight runtime.

The attacks-v1 handoff at bc6fa9cd40412de6399416dc78620cad6d9c4939 pins the
whole approved normal and special kit. The ticket — «Талон №111» (#1036) — is
the two approved casting drawings registered here: the call preparation and
the point gesture. Each drawing keeps the handoff's own anchor and scale at
the kit's standing registration (the kit's own idle-a stance reference), the
same convention the base kit (#1021) and the merged attack clips certified.
The casting gesture deals no damage: every cel carries its measured hurt
envelope and no hit zone — the one blockable contact belongs to the flying
ticket projectile, not to the gesture.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/grandma/attacks-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'bc6fa9cd40412de6399416dc78620cad6d9c4939'
CALIBRATION = 1.0
SET_ORDER = ['call', 'point']
CLIP_LABEL = 'the Ticket No. 111 special'
BAND_EDGES = [0, 83.7, 168.9, 254.1]
SOLE_TOLERANCE_WORLD = 8.0
STANDING_CROWN = 339.2

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
records = []


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    assert item['stanceReference'] == 'idle-a', f'{name}: the kit stance reference'
    ax, ay = item['anchor']
    scale = round(item['scale'] * CALIBRATION, 6)
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'grandma-ticket-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the boots on the ground line ({sole})'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [box for lo, hi in zip(splits, splits[1:]) if (box := measured_box(original, item['anchor'], scale, lo, hi))]
    assert boxes, f'{name}: empty hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='grandmaTicket', index=index, id=f'grandma-ticket-{name}', pose=name,
        source=f'handoff/fighters/grandma/attacks-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/grandma-ticket-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
# The casting gesture owns no hit zone anywhere in the clip; the one blockable
# contact belongs to the flying ticket projectile.
for record in records:
    assert record['pose_bounds']['facingRight']['back'] > 40, f"{record['pose']}: the coat keeps its back extent"

hurt_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the Ticket No. 111 special (#1036): the casting
# gesture deals nothing; the flying ticket carries one ordinary blockable mid
# contact on the light class. The projectile tuning rides combatData.projectile.
TICKET_MOVE = dict(
    damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.16, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='active', duration=0.07, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='settle', duration=0.10, pose=0, hit=[], hurt=hurt_bands[0]),
        dict(phase='recovery', duration=0.13, pose=1, hit=[], hurt=hurt_bands[1]),
    ],
)
move_line = '    ' + json.dumps({'grandmaTicket': TICKET_MOVE}, separators=(',', ':'))[1:-1] + ','

combat_lines = combat_path.read_text().splitlines()
already = [index for index, line in enumerate(combat_lines) if '"grandmaTicket"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only grandmaTicket lines'
else:
    # Earlier inserts glued their anchor onto the entry line; split every anchor
    # back onto its own line before locating the insertion point.
    for marker in ('    "face": {', '    "lightLeft": {'):
        glued = [index for index, line in enumerate(combat_lines) if marker in line and not line.startswith(marker)]
        for index in glued:
            head, tail = combat_lines[index].split(marker, 1)
            combat_lines[index:index + 1] = [head, marker + tail]
    geometry_prefix = '    "grandmaTicket": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.startswith('    "face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(hurt_bands, separators=(',', ':')) + ',')
    anchor_move = next(index for index, line in enumerate(combat_lines) if line.startswith('    "lightLeft"'))
    combat_lines.insert(anchor_move, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['grandmaTicket'] == hurt_bands
    assert combat['moves']['grandmaTicket'] == TICKET_MOVE

ticket_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the last manifest block closes the file'
if not any(line.startswith('  "grandmaTicket": [') for line in lines):
    body = '  "grandmaTicket": ' + json.dumps(ticket_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['grandmaTicket'] == ticket_frames

staging = dict(
    key='previewStaging', id='grandma-ticket-preview',
    source='handoff/fighters/grandma/attacks-v1/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, ticketSpawn='the flying ticket effect, not a cel zone',
                     stanceReference='idle-a', soleLine='the kit anchor convention'),
    gif=dict(game_speed='handoff/fighters/grandma/attacks-v1/gifs/ticket.gif',
             slow='handoff/fighters/grandma/attacks-v1/gifs/ticket-slow.gif',
             frame_review='handoff/fighters/grandma/attacks-v1/audit/ticket.jpg',
             game_speed_sha256=sums['gifs/ticket.gif'], slow_sha256=sums['gifs/ticket-slow.gif']),
    clips=dict(grandmaTicket=dict(label=CLIP_LABEL, poses=SET_ORDER, set='grandmaTicket',
                                  indices=list(range(len(SET_ORDER)))),
               clipCels=[0, 1, 0, 1]),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Grandma ticket: two approved casting cels certified at the standing registration,')
print('no hit zone on the gesture; the flying ticket carries the one blockable contact')
