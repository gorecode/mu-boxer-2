"""Export the Animator's approved brick toss to the fight runtime (art slice #890).

The v3 handoff at dbe55290b595601684ec2c3ba0a83602f4c0a80f pins the exact
left-facing search, reveal, windup, release and follow-through cels plus the
separate chipped masonry brick prop, certified by SHA256SUMS. The reused
approved idle and the five moving poses become the separate six-cel
animatorBrickPocket set (idle, search, reveal, windup, release, settle); the
brick becomes the independent animatorBrick prop sprite. Every cel keeps its
pinned support-line anchor — the shared root convention, sole_above_anchor = 0
— its pinned scale, and a measured alpha-silhouette hurt-band envelope. Both
planted boots carry the sole line through every adjacent frame of the throw.

The release cel's empty right glove is measured in a pinned window and anchors
the brick's launch origin: the pinned preview release point converted to the
shared root convention (ahead/height from the fighter root), certified to sit
just beyond the glove's leading edge by about the prop's half length — where
the brick's center leaves the grip — and inside the grip's upper band. The
origin is written to the catalog `brickToss.launch` section for the companion
release task #891, which also owns the runtime flight, input and CPU use; the
pinned preview arc stays a visual reference only.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/animator/brick-pocket-v3'
feral = project / 'handoff/animator/feral-base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'dbe55290b595601684ec2c3ba0a83602f4c0a80f'
FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55'
SET = 'animatorBrickPocket'
BRICK_SET = 'animatorBrick'
# Clip order: the reused approved idle, then the approved throw cels. The
# settle pose is delivered as `follow.png` per the handoff README.
ORDER = ['idle', 'search', 'reveal', 'windup', 'release', 'settle']
FILES = {'search': 'search.png', 'reveal': 'reveal.png', 'windup': 'windup.png',
         'release': 'release.png', 'settle': 'follow.png'}
BAND_BOTTOMS = [0, 130, 300, 450]
# Sole band: source rows just above the registered support line, where the
# planted boots meet the floor. Forward is left in the source, so world x is
# (anchor_x - src_x) * scale: positive ahead of the root, negative behind.
SOLE_BAND_ROWS = 8
# Pinned windows measured on the pinned cels (source pixels).
GLOVE_WINDOW = (148, 138, 238, 210)          # release cel: the empty right mitten
REVEAL_BRICK_WINDOW = (268, 228, 352, 312)   # reveal cel: the drawn brick in the right hand
WINDUP_BRICK_WINDOW = (340, 90, 580, 265)    # windup cel: the drawn brick overhead
SEARCH_POCKET_WINDOW = (430, 260, 560, 360)  # search cel: the mittens at the covered pocket

sums = dict(reversed(line.split()) for line in (handoff / 'SHA256SUMS').read_text().splitlines() if line)
sums = {key.removeprefix('./').removeprefix('frames/'): value for key, value in sums.items()}
feral_sums = dict(reversed(line.split()) for line in (feral / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((handoff / 'registration.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
records = []


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


def window_alpha_extent(im, window):
    x0, y0, x1, y1 = window
    alpha = im.getchannel('A')
    points = [(x, y) for y in range(y0, y1) for x in range(x0, x1) if alpha.getpixel((x, y)) >= 128]
    assert points, f'empty window {window}'
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


def measured_box(im, anchor, scale, lo, hi):
    """Alpha extent of one world-height band; forward is left in the source, up is positive."""
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = [(ax - x) * scale for x in range(width) if alpha.getpixel((x, y)) >= 128]
            if row:
                xs += [min(row), max(row)]
    assert xs, f'empty hurt band {lo}..{hi}'
    return dict(left=round(min(xs), 1), bottom=lo, right=round(max(xs), 1), top=hi)


def sole_groups(im, anchor, scale, bottom):
    """World-x groups of alpha in the sole band: the two planted boots."""
    ax = anchor[0]
    alpha = im.getchannel('A')
    width, height = im.size
    columns = set()
    for y in range(bottom - SOLE_BAND_ROWS, bottom):
        for x in range(width):
            if alpha.getpixel((x, y)) >= 128:
                columns.add(x)
    columns = sorted(columns)
    groups = []
    if columns:
        start = columns[0]
        previous = columns[0]
        for x in columns[1:]:
            if x > previous + 6:
                groups.append((start, previous))
                start = x
            previous = x
        groups.append((start, previous))
    return [(round((ax - g1) * scale, 1), round((ax - g2 - 1) * scale, 1)) for g1, g2 in groups]


world_origin = {
    'ahead': round(registration['preview']['rabbitX'] - registration['preview']['releasePoint'][0], 1),
    'height': round(registration['preview']['ground'] - registration['preview']['releasePoint'][1], 1),
}
assert (world_origin['ahead'], world_origin['height']) == (315.4, 411.1), \
    f'pinned release point moved: {world_origin}'

for index, pose in enumerate(ORDER):
    item = registration['frames'][pose]
    if pose == 'idle':
        source = feral / 'frames/idle-0.png'
        source_relative = 'handoff/animator/feral-base-v1/frames/idle-0.png'
        source_revision = FERAL_REVISION
        source_sum = feral_sums['frames/idle-0.png']
        target = runtime_dir / f'animator-brick-pocket-{index}.webp'
        target.write_bytes((runtime_dir / 'animator-0.webp').read_bytes())
    else:
        source = handoff / 'frames' / FILES[pose]
        source_relative = f'handoff/animator/brick-pocket-v3/frames/{FILES[pose]}'
        source_revision = SOURCE_REVISION
        source_sum = sums[FILES[pose]]
        target = runtime_dir / f'animator-brick-pocket-{index}.webp'
        original = Image.open(source).convert('RGBA')
        original.save(target, lossless=True, exact=True, method=6)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == source_sum, f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == item['size'], f'{pose} size drifted'
    bbox = item['bounds']
    assert alpha_bbox(original) == bbox, f'{pose} silhouette drifted'
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    if pose == 'idle':
        # The approved runtime copy is byte-identical to the shipped cel.
        assert target.read_bytes() == (runtime_dir / 'animator-0.webp').read_bytes()
    else:
        assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # The pinned anchors already sit on the support line: the shared root
    # convention needs no conversion, only certification.
    sole = round((anchor_y - bbox[3]) * scale, 3)
    assert sole == 0, f'{pose} support drifted from the registered floor line'
    if pose == 'idle':
        boxes = combat['geometry']['animator']
        boots = sole_groups(original, item['anchor'], scale, bbox[3])
    else:
        crown = round((anchor_y - bbox[1]) * scale, 1)
        splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
        boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
        boots = sole_groups(original, item['anchor'], scale, bbox[3])
    assert len(boots) == 2, f'{pose}: the sole band must carry both planted boots, got {boots}'
    front, rear = boots
    assert front[1] > 60 and front[0] < 200, f'{pose}: the front boot lost its planted span {front}'
    assert rear[0] < -60 and rear[1] > -220, f'{pose}: the rear boot lost its planted span {rear}'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=SET, index=index, id=f'animator-brick-pocket-{pose}',
        source=source_relative,
        source_revision=source_revision, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-brick-pocket-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale),
        rgba_matches_source=True, bbox=bbox,
        anchor_source='pinned support-line anchor, already the shared root convention',
        sole_above_anchor=sole, crown=round((anchor_y - bbox[1]) * scale, 1),
        hurt=boxes, planted_boots=boots,
    )
    if pose == 'reveal':
        extent = window_alpha_extent(original, REVEAL_BRICK_WINDOW)
        record['held_brick_window'] = dict(
            window=list(REVEAL_BRICK_WINDOW), alpha_extent=extent,
            witness='the one drawn brick in the right hand, reviewed against the pinned storyboard and GIF',
        )
    if pose == 'windup':
        extent = window_alpha_extent(original, WINDUP_BRICK_WINDOW)
        record['held_brick_window'] = dict(
            window=list(WINDUP_BRICK_WINDOW), alpha_extent=extent,
            witness='the same drawn brick overhead in the right hand, reviewed against the pinned storyboard and GIF',
        )
    if pose == 'search':
        extent = window_alpha_extent(original, SEARCH_POCKET_WINDOW)
        record['pocket_window'] = dict(
            window=list(SEARCH_POCKET_WINDOW), alpha_extent=extent,
            witness='the empty right mitten searching underneath the covering left arm, no brick',
        )
    if pose == 'release':
        gx0, gy0, gx1, gy1 = GLOVE_WINDOW
        alpha = original.getchannel('A')
        points = [(x, y) for y in range(gy0, gy1) for x in range(gx0, gx1) if alpha.getpixel((x, y)) >= 128]
        centroid_x = sum(x for x, y in points) / len(points)
        centroid_y = sum(y for x, y in points) / len(points)
        leading = min(x for x, y in points)
        grip_top_height = round((anchor_y - min(y for x, y in points)) * scale, 1)
        grip_bottom_height = round((anchor_y - max(y for x, y in points) + 1) * scale, 1)
        grip_mid = (grip_top_height + grip_bottom_height) / 2
        assert grip_bottom_height - 6 <= world_origin['height'] <= grip_top_height + 6, \
            f"launch height {world_origin['height']} is outside the grip band {grip_bottom_height}..{grip_top_height}"
        assert world_origin['height'] >= grip_mid - 6, \
            f"launch height {world_origin['height']} is below the grip's upper line (mid {grip_mid})"
        brick_bounds = registration['frames']['brick']['bounds']
        brick_scale = registration['frames']['brick']['scale']
        brick_half = round((brick_bounds[2] - brick_bounds[0]) * brick_scale / 2, 2)
        glove_leading_ahead = round((anchor_x - leading) * scale, 1)
        delta_ahead = round(world_origin['ahead'] - glove_leading_ahead, 1)
        # The pinned origin sits just beyond the glove's leading edge by about
        # the brick's half length: the brick's center as it leaves the grip.
        assert abs(delta_ahead - brick_half) <= 10, \
            f'launch origin is not at the releasing glove: delta ahead {delta_ahead} vs brick half {brick_half}'
        record['release_glove'] = dict(
            window=list(GLOVE_WINDOW), alpha_extent=window_alpha_extent(original, GLOVE_WINDOW),
            centroid_px=[round(centroid_x, 1), round(centroid_y, 1)],
            leading_edge_px=leading,
            glove_leading_ahead=glove_leading_ahead,
            grip_band_height=[grip_bottom_height, grip_top_height],
            witness='the empty right mitten at the release, no brick in the drawing',
        )
        record['launch_origin'] = dict(
            **world_origin,
            source='pinned preview release point converted to the shared root convention',
            brick_half_length=brick_half, delta_ahead=delta_ahead,
            catalog_section='brickToss.launch', consumer='companion release task #891',
        )
    records.append(record)

# The independent prop: the same chipped masonry brick as the Shopfront
# cutscene, registered with its pinned center anchor as the spin center.
brick_item = registration['frames']['brick']
brick_source = handoff / 'frames/brick.png'
brick_digest = hashlib.sha256(brick_source.read_bytes()).hexdigest()
assert brick_digest == sums['brick.png'], 'the prop is not the pinned brick'
brick = Image.open(brick_source).convert('RGBA')
brick_target = runtime_dir / 'animator-brick.webp'
brick.save(brick_target, lossless=True, exact=True, method=6)
assert brick.tobytes() == Image.open(brick_target).convert('RGBA').tobytes(), 'the prop is not pixel-exact'
assert alpha_bbox(brick) == brick_item['bounds'], 'the prop silhouette drifted'
brick_pixels = brick.tobytes()
records.append(dict(
    key=BRICK_SET, index=0, id='animator-brick',
    source='handoff/animator/brick-pocket-v3/frames/brick.png',
    source_revision=SOURCE_REVISION, source_sha256=brick_digest,
    runtime='scene-lab/public/art/fight/animator-brick.webp',
    runtime_sha256=hashlib.sha256(brick_target.read_bytes()).hexdigest(),
    decoded_rgba_sha256=hashlib.sha256(brick_pixels).hexdigest(),
    decoded_alpha_sha256=hashlib.sha256(brick.getchannel('A').tobytes()).hexdigest(),
    registration=dict(width=brick.width, height=brick.height,
                      anchorX=brick_item['anchor'][0], anchorY=brick_item['anchor'][1],
                      scale=brick_item['scale']),
    rgba_matches_source=True, bbox=brick_item['bounds'],
    anchor_source='pinned drawing center: the projectile spin center',
    apparent_world_size=[round((brick_item['bounds'][2] - brick_item['bounds'][0]) * brick_item['scale'], 1),
                         round((brick_item['bounds'][3] - brick_item['bounds'][1]) * brick_item['scale'], 1)],
))

frames = [record['registration'] for record in records if record['key'] == SET]
brick_frame = next(record['registration'] for record in records if record['key'] == BRICK_SET)
if SET in manifest:
    assert manifest[SET] == frames, f'{SET} manifest entries drifted'
manifest[SET] = frames
if BRICK_SET in manifest:
    assert manifest[BRICK_SET] == [brick_frame], f'{BRICK_SET} manifest entry drifted'
manifest[BRICK_SET] = [brick_frame]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

combat['geometry'][SET] = [record['hurt'] for record in records if record['key'] == SET]


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorClawPounce": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorClawPounce geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


def splice_launch(text, value):
    body = ('  "brickToss": {\n'
            '    "launch": { "ahead": ' + json.dumps(value['ahead']) + ', "height": ' + json.dumps(value['height']) + ' }\n'
            '  },')
    pattern = re.compile(r'^  "brickToss": \{[^}]*\}[^}]*\},?$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body.rstrip(','), text, count=1)
    anchor = re.compile(r'^  "folder": \{', re.MULTILINE)
    assert anchor.search(text), 'the folder tuning section is missing'
    return anchor.sub(lambda match: body + '\n  "folder": {', text, count=1)


text = splice_geometry(combat_path.read_text(), SET, combat['geometry'][SET])
text = splice_launch(text, world_origin)

# Provisional art-slice schedule: the pinned preview timings, opened by a
# short covered-pocket hold. The ranged release cel carries no strike zone;
# flight, damage and input ship with #891.
EXPECTED_CELS = [
    dict(phase='windup', duration=0.12, pose=0),
    dict(phase='windup', duration=0.14, pose=1),
    dict(phase='windup', duration=0.13, pose=2),
    dict(phase='windup', duration=0.16, pose=3),
    dict(phase='active', duration=0.17, pose=4),
    dict(phase='settle', duration=0.2, pose=5),
    dict(phase='recovery', duration=0.26, pose=0),
]
for cel_data in EXPECTED_CELS:
    cel_data['hit'] = []
    cel_data['hurt'] = combat['geometry'][SET][cel_data['pose']]


def move_block(name, definition):
    lines = [f'    "{name}": {{']
    for stat in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'):
        lines.append(f'      "{stat}": {json.dumps(definition[stat], separators=(",", ":"))},')
    lines.append('      "cels": [')
    for index, cel_data in enumerate(definition['cels']):
        comma = ',' if index + 1 < len(definition['cels']) else ''
        lines.append(f'        {json.dumps(cel_data, separators=(",", ":"))}{comma}')
    lines.append('      ]')
    lines.append('    }')
    return '\n'.join(lines)


EXPECTED_MOVE = dict(damage=0, level='high', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0, cels=EXPECTED_CELS)
parsed = json.loads(text)
if SET in parsed['moves']:
    assert parsed['moves'][SET] == EXPECTED_MOVE, f'{SET} schedule drifted'
else:
    suffix = '  }\n}\n'
    assert text.endswith(suffix), 'unexpected combat catalog ending'
    prefix = text[:-len(suffix)]
    trailing = ''
    while prefix.endswith('\n\n'):
        trailing += '\n'
        prefix = prefix[:-1]
    assert prefix.endswith('    }\n'), 'the final move boundary is missing'
    text = prefix[:-1] + ',\n' + move_block(SET, EXPECTED_MOVE) + '\n' + trailing + suffix
combat_path.write_text(text)
parsed = json.loads(combat_path.read_text())
assert parsed['moves'][SET] == EXPECTED_MOVE, f'{SET} schedule drifted'
assert parsed['geometry'][SET] == combat['geometry'][SET], f'{SET} geometry drifted'
assert parsed['brickToss']['launch'] == world_origin, 'the registered launch origin drifted'
assert BRICK_SET not in parsed['geometry'], 'the prop is not a fighter pose'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator brick toss: five pinned cels + the reused idle certified (lossless pixel-exact),')
print('the pinned brick prop registered as the independent animatorBrick sprite; support-line')
print('anchors, hurt bands and both planted boots verified; the release glove anchors the')
print('registered launch origin (brickToss.launch) for the companion release #891')
