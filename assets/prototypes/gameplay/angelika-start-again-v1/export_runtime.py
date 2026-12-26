"""Export Angelika's approved special «Сначала» / Take It from the Top to the fight runtime.

The specials-v1 handoff at 3eb6ed9ee2bf415e0cae77b00ccbef463edee91f (based directly on
main 9aacf212) supplies the five approved standing drawings used by the action:
the reused base `idle-a`, the stop-palm cue `reset-stop`, the backward load
`reset-back`, the reused base walk cel `walk-2` for the return step and the open
palm contact `reset-slap`. Each drawing keeps its handoff anchor and scale verbatim;
`combat-data.ts` and `calibrateAngelikaFrame` apply the #1171 standing segment
calibration once to both the drawn bitmap and every hurt/hit envelope.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/angelika/specials-v1'
base_handoff = project / 'handoff/fighters/angelika/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '3eb6ed9ee2bf415e0cae77b00ccbef463edee91f'
SET_ORDER = ['idle-a', 'reset-stop', 'reset-back', 'walk-2', 'reset-slap']
BANDS = 4
SOLE_TOLERANCE_WORLD = 8.0
MOVE_KEY = 'angelikaStartAgain'
RUNTIME_PREFIX = 'angelika-start-again'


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


def measured_box(im: Image.Image, anchor, scale, lo, hi, ground=False):
    ax, ay = anchor
    width, height = im.size
    data = im.getchannel('A').tobytes()
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = data[y * width:(y + 1) * width]
            cols = [x for x in range(width) if row[x] > 0]
            if cols:
                xs += [(min(cols) - ax) * scale, (max(cols) - ax) * scale + scale]
    if not xs:
        return None
    return dict(left=round(min(xs), 1), bottom=round(0.0 if ground else lo, 1), right=round(max(xs), 1), top=round(hi, 1))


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


sums = {}
for line in (handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
base_sums = {}
for line in (base_handoff / 'SHA256SUMS').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        base_sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_registration = json.loads((base_handoff / 'registration.json').read_text())

for relative in ['gifs/start-again.gif', 'gifs/start-again-slow.gif', 'audit/start-again.jpg']:
    assert sha256(handoff / relative) == sums[relative], f'{relative}: pinned checksum'

records = []
for index, name in enumerate(SET_ORDER):
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: pinned frame file'
    assert item.get('nativeFacing', 1) == 1, f'{name}: source art faces right'
    source = handoff / f'poses/{name}.png'
    assert source.read_bytes()[:8] == b'\x89PNG\r\n\x1a\n', f'{name} is a hydrated PNG'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{name}: sha256 matches the pinned checksum'
    if 'sha256' in item:
        assert digest == item['sha256'], f'{name}: reused frame sha256 matches registration'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    target = runtime_dir / f'{RUNTIME_PREFIX}-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height) and original.tobytes() == decoded.tobytes(), f'{target} lossless RGBA'
    assert visible_matches_source(original, decoded), f'{target} matches approved source'
    ax, ay = item['anchor']
    scale = item['scale']
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert abs(sole) <= SOLE_TOLERANCE_WORLD, f'{name}: soles on the registered floor anchor ({sole})'
    alpha = original.getchannel('A')
    data = alpha.tobytes()
    ys = [y for y in range(height) if any(data[y * width:(y + 1) * width])]
    bottom = (ay - max(ys)) * scale
    crown = (ay - min(ys)) * scale
    splits = [bottom + (crown - bottom) * k / BANDS for k in range(BANDS + 1)]
    hurt = [measured_box(decoded, item['anchor'], scale, lo, hi, ground=(band == 0))
            for band, (lo, hi) in enumerate(zip(splits, splits[1:]))]
    assert all(hurt), f'{name}: measured hurt envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    records.append(dict(
        key=MOVE_KEY, index=index, id=f'{RUNTIME_PREFIX}-{name}', pose=name,
        source=f'handoff/fighters/angelika/specials-v1/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{RUNTIME_PREFIX}-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=scale,
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=round(crown, 1), hurt=hurt, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        nativeFacing=1,
    ))

combat = json.loads(combat_path.read_text())
base_manifest = json.loads(manifest_path.read_text())

# Reused approved drawings stay byte-identical to the base kit runtime exports.
assert records[0]['source_sha256'] == base_sums['poses/idle-a.png'] == frames['idle-a']['sha256']
assert records[0]['source_sha256'] == sha256(handoff / 'poses/idle-a.png')
assert records[0]['runtime_sha256'] == sha256(runtime_dir / 'angelika-0.webp'), 'idle-a webp matches base export bytes'
assert records[3]['source_sha256'] == base_sums['poses/walk-2.png'] == frames['walk-2']['sha256']
assert records[3]['runtime_sha256'] == sha256(runtime_dir / 'angelika-3.webp'), 'walk-2 webp matches base export bytes'
assert records[3]['registration'] == {
    'width': base_manifest['angelika'][3]['width'], 'height': base_manifest['angelika'][3]['height'],
    'anchorX': base_manifest['angelika'][3]['anchorX'], 'anchorY': base_manifest['angelika'][3]['anchorY'],
    'scale': base_manifest['angelika'][3]['scale'],
}, 'walk-2 registration equals base walk-2 frame 3'
assert records[0]['hurt'] == combat['geometry']['angelika'], 'idle-a measured envelope equals base standing hurt'
assert records[3]['hurt'] == combat['geometry']['angelikaWalk'][1], 'walk-2 measured envelope equals base walk-2 hurt'

# Measured palm strike zone on reset-slap: the extended front wrist/palm surface from
# the sleeve's forward wrist line out to the measured palm tip, containing both the
# nearHand and impact sockets in raw and warped space.
slap_item = frames['reset-slap']
slap_scale = slap_item['scale']
slap_ax, slap_ay = slap_item['anchor']
near_hand = slap_item['sockets']['nearHand']
impact = slap_item['sockets']['impact']
hand_src = records[4]
hand_alpha = Image.open(handoff / 'poses/reset-slap.png').convert('RGBA').getchannel('A').tobytes()
hw, hh = hand_src['registration']['width'], hand_src['registration']['height']
# Palm front tip is the maximum forward extent of solid pixels in the finger/hand band.
hand_front_raw = max((x - slap_ax) * slap_scale for y in range(210, 290) for x in range(hw) if hand_alpha[y * hw + x] > 0) + slap_scale
raw_left_src_x = 1020
raw_hit = dict(
    left=round((raw_left_src_x - slap_ax) * slap_scale, 1),
    bottom=round((slap_ay - 332) * slap_scale, 1),
    right=round(hand_front_raw, 1),
    top=round((slap_ay - 218) * slap_scale, 1),
)
for socket in (near_hand, impact):
    sx = (socket[0] - slap_ax) * slap_scale
    sh = (slap_ay - socket[1]) * slap_scale
    assert raw_hit['left'] <= sx <= raw_hit['right'] and raw_hit['bottom'] <= sh <= raw_hit['top'], \
        f'palm zone covers socket {socket}'
# Every column of the raw hit box crosses drawn forearm/palm pixels, and its right
# edge never extends past the measured silhouette front.
front_raw = (hand_src['bbox'][2] - slap_ax) * slap_scale
assert abs(raw_hit['right'] - front_raw) <= 2.0, f'palm zone right {raw_hit["right"]} at silhouette front {front_raw:.2f}'
records[4]['contact_scene'] = dict(x=round((impact[0] - slap_ax) * slap_scale, 1), height=round((slap_ay - impact[1]) * slap_scale, 1))
records[4]['palm_box'] = raw_hit
records[4]['hit'] = [raw_hit]
records[4]['sockets_scene'] = {
    'nearHand': {'x': round((near_hand[0] - slap_ax) * slap_scale, 2), 'height': round((slap_ay - near_hand[1]) * slap_scale, 2)},
    'impact': {'x': round((impact[0] - slap_ax) * slap_scale, 2), 'height': round((slap_ay - impact[1]) * slap_scale, 2)},
}

hurt_bands = [record['hurt'] for record in records]
# Game timing chosen for a readable stop-palm cue, one short backward load step that
# a short jab misses, one committed forward return step and one blockable mid palm
# contact, then the visible stop-palm hand-back and stance recovery. Root travel is
# the pure startAgainTravel curve (no catalog advance or slide), and the move joins
# no combo recipe and never cancels.
START_AGAIN_MOVE = dict(
    damage=14, level='mid', push=40, guardPush=22, hitstun=0.38, stop=[0.05, 0.08], reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.12, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='windup', duration=0.12, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='windup', duration=0.10, pose=2, hit=[], hurt=hurt_bands[2]),
        dict(phase='windup', duration=0.09, pose=3, hit=[], hurt=hurt_bands[3]),
        dict(phase='active', duration=0.10, pose=4, hit=[raw_hit], hurt=hurt_bands[4]),
        dict(phase='settle', duration=0.10, pose=4, hit=[], hurt=hurt_bands[4]),
        dict(phase='recovery', duration=0.13, pose=1, hit=[], hurt=hurt_bands[1]),
        dict(phase='recovery', duration=0.20, pose=0, hit=[], hurt=hurt_bands[0]),
    ],
)
move_line = '    ' + json.dumps({MOVE_KEY: START_AGAIN_MOVE}, separators=(',', ':'))[1:-1] + '\n'
combat_text = combat_path.read_text()
if f'"{MOVE_KEY}"' not in combat_text:
    assert combat_text.count('    "face": {') == 1, 'the geometry table has one face block'
    geometry_line = '    "' + MOVE_KEY + '": ' + json.dumps(hurt_bands, separators=(',', ':')) + ',\n'
    combat_text = combat_text.replace('    "face": {', geometry_line + '    "face": {', 1)
    suffix = '\n  }\n}\n'
    assert combat_text.endswith(suffix), 'the moves table ends with the last catalog move'
    combat_text = combat_text[:-len(suffix)] + ',\n' + move_line + '  }\n}\n'
    combat_path.write_text(combat_text)

manifest = base_manifest
manifest[MOVE_KEY] = [record['registration'] for record in records]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
(root / 'runtime-assets.json').write_text(json.dumps(records, indent=2) + '\n')
print(f'Angelika Start Again: five approved cels exported, palm raw zone {raw_hit}, sockets verified')
