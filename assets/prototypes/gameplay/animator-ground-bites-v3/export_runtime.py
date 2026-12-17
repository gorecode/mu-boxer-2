"""Export the Animator's approved standing and crouching Light bite cels to the fight runtime.

The v3 handoff at c098995783bb54118030cfba7519849109c6e13b pins the four exact
transparent cels and their registration: the open-jaw frames share the canonical
idle and crouch frame layout, scale and floor anchor, and the snapped frames carry
their own re-registered anchors. Both chains become separately registered
three-cel sets — animator-standing-bite-0..2.webp (idle, open, bite) and
animator-crouching-bite-0..2.webp (crouch, open, bite) — where the neutral cels
copy the approved runtime drawings and the four handoff cels become pixel-exact
lossless WebP. Each source supplies measured alpha-silhouette hurt bands, the
manual head landmarks are converted to the shared root convention, and the
visible fangs of the snapped cels supply the jaw contact bounds the companion
release task #908 consumes.
"""
from collections import deque
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/animator/ground-bites-v3'
feral = project / 'handoff/animator/feral-base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'c098995783bb54118030cfba7519849109c6e13b'
FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55'
BAND_BOTTOMS = [0, 130, 300, 450]
# The visible fangs: pale ivory groups inside the manual head window.
TEETH_MIN = 175
TEETH_SATURATION = 60
TEETH_MIN_PIXELS = 40
TEETH_ABOVE_NOSE = 40
TEETH_BELOW_NOSE = 200
JAW_MARGIN = 8

SETS = [
    dict(key='animatorStandingBite', prefix='animator-standing-bite',
         order=['idle', 'standingOpen', 'standingBite'],
         neutral={'file': 'idle-0.png', 'runtime': 'animator-0.webp', 'geometry': ('animator', None)}),
    dict(key='animatorCrouchingBite', prefix='animator-crouching-bite',
         order=['crouch', 'crouchingOpen', 'crouchingBite'],
         neutral={'file': 'crouch.png', 'runtime': 'animator-2.webp', 'geometry': ('animatorStates', '2')}),
]

sums = dict(reversed(line.split()) for line in (handoff / 'SHA256SUMS').read_text().splitlines() if line)
sums = {path.removeprefix('./'): digest for path, digest in sums.items()}
feral_sums = dict(reversed(line.split()) for line in (feral / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((handoff / 'registration.json').read_text())['registration']
combat = json.loads(combat_path.read_text())
base_ledger = json.loads((project / 'assets/prototypes/gameplay/animator-base-v1/runtime-assets.json').read_text())
records = []


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for _, y in points) + 1]


def transparent_count(im):
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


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


def visible_matches_source(source, decoded):
    """The approved runtime compares equal on every drawn pixel and the full alpha channel."""
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


def ivory_components(im, window):
    """Connected pale-ivory groups inside one source window."""
    x_lo, y_lo, x_hi, y_hi = window
    alpha = im.getchannel('A').load()
    rgb = im.convert('RGB').load()

    def bright(x, y):
        r, g, b = rgb[x, y]
        return alpha[x, y] >= 128 and min(r, g, b) >= TEETH_MIN and max(r, g, b) - min(r, g, b) <= TEETH_SATURATION

    seen = set()
    components = []
    for y in range(y_lo, y_hi):
        for x in range(x_lo, x_hi):
            if (x, y) in seen or not bright(x, y):
                continue
            queue = deque([(x, y)])
            seen.add((x, y))
            points = []
            while queue:
                cx, cy = queue.popleft()
                points.append((cx, cy))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        nx, ny = cx + dx, cy + dy
                        if x_lo <= nx < x_hi and y_lo <= ny < y_hi and (nx, ny) not in seen and bright(nx, ny):
                            seen.add((nx, ny))
                            queue.append((nx, ny))
            if len(points) >= TEETH_MIN_PIXELS:
                components.append(points)
    return components


def teeth_bounds(im, item):
    """Measured fangs of one cel in the shared root convention: forward positive, up positive."""
    head = item['headWidth']
    nose = item['nose']
    window = [0, max(0, nose[1] - TEETH_ABOVE_NOSE), head[1], min(im.size[1], nose[1] + TEETH_BELOW_NOSE)]
    components = ivory_components(im, window)
    assert components, 'no visible fangs in the manual head window'
    points = [point for component in components for point in component]
    xs = [x for x, _ in points]
    ys = [y for _, y in points]
    ax, ay = item['anchor']
    scale = item['scale']
    return dict(
        window=window,
        components=len(components),
        pixels=len(points),
        source_x=[min(xs), max(xs) + 1],
        source_y=[min(ys), max(ys) + 1],
        forwardMin=round((ax - (max(xs) + 1)) * scale, 3),
        forwardMax=round((ax - min(xs)) * scale, 3),
        bottom=round((ay - (max(ys) + 1)) * scale, 3),
        top=round((ay - min(ys)) * scale, 3),
    )


def jaw_contact(teeth):
    """The closure contact envelope: the measured fangs, extended 8 world px past the leading tip."""
    return dict(
        left=round(teeth['forwardMin'], 1),
        bottom=round(teeth['bottom'], 1),
        right=round(teeth['forwardMax'] + JAW_MARGIN, 1),
        top=round(teeth['top'], 1),
    )


def landmarks_world(item):
    """The manual head, shoulder and support points in the shared root convention."""
    ax, ay = item['anchor']
    scale = item['scale']
    point = lambda xy: dict(forward=round((ax - xy[0]) * scale, 3), height=round((ay - xy[1]) * scale, 3))
    return dict(
        nose=point(item['nose']),
        nearEye=point(item['nearEye']),
        shoulder=point(item['shoulder']),
        supports=[round((ax - x) * scale, 3) for x in item['supports']],
        headWidth=round((item['headWidth'][1] - item['headWidth'][0]) * scale, 3),
    )


def record_for(definition, index, pose):
    item = registration[pose]
    target = runtime_dir / f'{definition["prefix"]}-{index}.webp'
    if pose in ('idle', 'crouch'):
        neutral = definition['neutral']
        source = feral / 'frames' / neutral['file']
        source_relative = f'handoff/animator/feral-base-v1/frames/{neutral["file"]}'
        source_revision = FERAL_REVISION
        source_sum = feral_sums[f'frames/{neutral["file"]}']
        approved_runtime = runtime_dir / neutral['runtime']
        target.write_bytes(approved_runtime.read_bytes())
    else:
        source = handoff / 'frames' / f'{pose}.png'
        source_relative = f'handoff/animator/ground-bites-v3/frames/{pose}.png'
        source_revision = SOURCE_REVISION
        source_sum = sums[f'frames/{pose}.png']
        Image.open(source).convert('RGBA').save(target, lossless=True, exact=True, method=6)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == source_sum, f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == item['size'], f'{pose}: the pinned frame size'
    bbox = alpha_bbox(original)
    transparent = transparent_count(original)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    if pose not in ('idle', 'crouch'):
        assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    frame = dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale)
    crown = round((anchor_y - bbox[1]) * scale, 1)
    if pose == 'idle':
        boxes = combat['geometry']['animator']
    elif pose == 'crouch':
        boxes = combat['geometry']['animatorStates']['2']
    else:
        splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
        boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    sole = round((anchor_y - bbox[3]) * scale, 3)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=definition['key'], index=index, id=f'{definition["prefix"]}-{pose}', pose=pose,
        source=source_relative,
        source_revision=source_revision, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{definition["prefix"]}-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox,
        transparent=transparent, sole_above_anchor=sole,
        crown=crown, hurt=boxes,
        landmarks=landmarks_world(item),
    )
    if pose not in ('idle', 'crouch'):
        teeth = teeth_bounds(original, item)
        record['teeth'] = teeth
        if pose.endswith('Bite'):
            record['jaw'] = jaw_contact(teeth)
    return record


for definition in SETS:
    for index, pose in enumerate(definition['order']):
        records.append(record_for(definition, index, pose))

# The reused neutral cels keep the canonical registration of the base set.
for definition in SETS:
    neutral = definition['neutral']
    pinned = registration[definition['order'][0]]
    base = next(entry for entry in base_ledger if entry['runtime'].endswith(neutral['runtime']))
    assert base['registration'] == dict(width=pinned['size'][0], height=pinned['size'][1],
                                        anchorX=pinned['anchor'][0], anchorY=pinned['anchor'][1], scale=pinned['scale']), \
        f'{definition["key"]}: the neutral cel must keep the canonical registration'
    neutral_record = next(record for record in records if record['pose'] == definition['order'][0])
    assert neutral_record['registration'] == base['registration']

# The open cels share the canonical frame layout, scale and floor anchor of their stance.
for definition in SETS:
    neutral_pose, open_pose = definition['order'][0], definition['order'][1]
    for field in ('anchor', 'scale', 'size'):
        assert registration[open_pose][field] == registration[neutral_pose][field], \
            f'{open_pose}: {field} must match the canonical {neutral_pose}'
    open_record = next(record for record in records if record['pose'] == open_pose)
    neutral_record = next(record for record in records if record['pose'] == neutral_pose)
    # The pinned floor anchor carries the root; the open drawing's lowest alpha row may
    # sit one source pixel below it, never a re-anchored support line.
    assert abs(open_record['sole_above_anchor'] - neutral_record['sole_above_anchor']) <= registration[open_pose]['scale'], \
        f'{open_pose}: the floor anchor must carry the same support line as {neutral_pose}'


def splice_manifest(text, key, frames):
    body = f'  "{key}": ' + json.dumps(frames, indent=2).replace('\n', '\n  ') + ','
    pattern = re.compile(rf'^  "{key}": \[.*?^  \],\n', re.MULTILINE | re.DOTALL)
    if pattern.search(text):
        return pattern.sub(lambda _: body + '\n', text, count=1)
    anchor = re.compile(r'^  "animatorBrick": \[', re.MULTILINE)
    assert anchor.search(text), 'the animatorBrick manifest block is missing'
    return anchor.sub(lambda match: body + '\n' + match.group(0), text, count=1)


manifest_text = manifest_path.read_text()
for definition in SETS:
    frames = [record['registration'] for record in records if record['key'] == definition['key']]
    manifest_text = splice_manifest(manifest_text, definition['key'], frames)
manifest_path.write_text(manifest_text)
manifest = json.loads(manifest_path.read_text())
for definition in SETS:
    expected = [record['registration'] for record in records if record['key'] == definition['key']]
    assert manifest[definition['key']] == expected, f'{definition["key"]} manifest entries drifted'


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorClawPounce": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorClawPounce geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


combat_text = combat_path.read_text()
for definition in SETS:
    value = [record['hurt'] for record in records if record['key'] == definition['key']]
    combat_text = splice_geometry(combat_text, definition['key'], value)
combat_path.write_text(combat_text)
written = json.loads(combat_path.read_text())['geometry']
for definition in SETS:
    expected = [record['hurt'] for record in records if record['key'] == definition['key']]
    assert written[definition['key']] == expected, f'{definition["key"]} geometry drifted'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator ground bites: six pinned drawings certified (idle/crouch reuse the approved runtime,')
print('four handoff cels lossless pixel-exact); floor anchors, hurt bands, head landmarks, fangs and')
print('jaw contact bounds exported')
