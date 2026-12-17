"""Export the Animator's approved off-screen claw jump to the fight runtime (art slice #895).

The v3 handoff at 107c0ce19298d29be34944f64faeca3b45511748 pins the exact
transparent cels: the calibrated edge takeoff, the returning two-paw windup
and the committed strike, certified by SHA256SUMS. The returning windup and
strike are the same pixels and anchors #886 already registered, so the five-cel
animatorEdgeReturn set (idle, crouch, exit, windup, strike) copies the approved
runtime drawings byte for byte and adds only the new takeoff cel as lossless
WebP. Every cel keeps its pinned support-line anchor — the shared root
convention, sole_above_anchor = 0 — its pinned scale, and a measured
alpha-silhouette hurt-band envelope.

The takeoff's calibration is verified against landmarks.json: the nose to
near-eye distance at each cel's registered scale must stay within the pinned
6 % tolerance of the idle reference, which is what restores the v2 airborne
cels from their 0.420 regression back to the approved 0.515. The ledger records
per-cel front/back pose bounds in both facings and the intended claw contact
envelope measured from the strike drawing; the original claw-pounce windup and
slash registration is preserved exactly. Runtime trajectory, damage and
commands belong to the companion task #896.
"""
from collections import deque
from pathlib import Path
from PIL import Image
import hashlib
import json
import math
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/animator/edge-return-v3'
feral = project / 'handoff/animator/feral-base-v1'
claw = project / 'handoff/animator/claw-pounce-v3'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '107c0ce19298d29be34944f64faeca3b45511748'
FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55'
CLAW_REVISION = '9521fdd8f9ba491b722d561faa01097e97a24009'
SET = 'animatorEdgeReturn'
# Clip order: the reused approved idle and crouch, the new calibrated takeoff,
# then the reused approved returning windup and strike.
ORDER = ['idle', 'crouch', 'exit', 'windup', 'strike']
FERAL_RUNTIME = {'idle': 'animator-0.webp', 'crouch': 'animator-2.webp'}
CLAW_RUNTIME = {'windup': 'animator-claw-pounce-2.webp', 'strike': 'animator-claw-pounce-3.webp'}
SOURCE_FILE = {'exit': 'exit.png', 'windup': 'windup.png', 'strike': 'slash.png'}
BAND_BOTTOMS = [0, 130, 300]
CLAW_HIT_LEFT = 160
CLAW_HIT_MARGIN = 8

sums = dict(reversed(line.split()) for line in (handoff / 'SHA256SUMS').read_text().splitlines() if line)
sums = {path.removeprefix('./').removeprefix('frames/'): digest for path, digest in sums.items()}
feral_sums = dict(reversed(line.split()) for line in (feral / 'SHA256SUMS').read_text().splitlines() if line)
claw_sums = {path.removeprefix('./'): digest for path, digest in
             (reversed(line.split()) for line in (claw / 'SHA256SUMS').read_text().splitlines() if line)}
registration = json.loads((handoff / 'registration.json').read_text())
landmarks = json.loads((handoff / 'landmarks.json').read_text())
claw_registration = json.loads((claw / 'registration.json').read_text())
claw_ledger = json.loads((project / 'assets/prototypes/gameplay/animator-claw-pounce-v3/runtime-assets.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
records = []


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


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


def pose_bounds(bbox, anchor, scale):
    """Measured whole-silhouette extents around the root, in both facings.

    The source is left-facing, so the source-left side is the drawing's front:
    in the catalog's facing-right convention the front extends to +x and the
    mirror swaps front and back. Heights ride the shared support line.
    """
    front = round((anchor[0] - bbox[0]) * scale, 1)
    back = round((bbox[2] - anchor[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def ivory_components(im, x_lo, x_hi):
    """Connected pale-ivory claw groups inside one source-column window."""
    width, height = im.size
    alpha = im.getchannel('A')
    rgb = im.convert('RGB')

    def bright(x, y):
        r, g, b = rgb.getpixel((x, y))
        return alpha.getpixel((x, y)) >= 128 and min(r, g, b) >= 165 and max(r, g, b) - min(r, g, b) < 75

    seen = set()
    components = []
    for y in range(height):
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
                        if 0 <= nx < width and 0 <= ny < height and (nx, ny) not in seen and bright(nx, ny):
                            seen.add((nx, ny))
                            queue.append((nx, ny))
            if len(points) >= 8:
                components.append(points)
    assert len(components) >= 2, 'no visible claw components'
    components.sort(key=lambda points: sum(y for _, y in points) / len(points))
    # One mitten's three claws sit close together; the largest gap between
    # component centers separates the upper and lower mittens.
    centers = [sum(y for _, y in points) / len(points) for points in components]
    gaps = [centers[index + 1] - centers[index] for index in range(len(centers) - 1)]
    split = gaps.index(max(gaps)) + 1
    return [components[:split], components[split:]]


def claw_tips(im, anchor, scale, pose):
    ax, ay = anchor
    if pose == 'windup':
        groups = ivory_components(im, 600, im.width)
    else:
        groups = ivory_components(im, 0, 260)
    assert len(groups) == 2, f'{pose}: expected two distinct mittens'
    tips = []
    for paw, claws in zip(('upper', 'lower'), groups):
        points = [point for claw in claws for point in claw]
        xs = [x for x, _ in points]
        ys = [y for _, y in points]
        tip = dict(
            paw=paw,
            forwardMin=round((ax - (max(xs) + 1)) * scale, 3),
            tipForward=round((ax - min(xs)) * scale, 3),
            bottom=round((ay - (max(ys) + 1)) * scale, 3),
            top=round((ay - min(ys)) * scale, 3),
            clawPixels=len(points),
        )
        if pose == 'strike':
            # The leading alpha edge in the 45 source-pixel claw window, like
            # the approved claw-pounce contact measurement.
            y_lo, y_hi = max(0, min(ys) - 15), min(im.height, max(ys) + 15)
            alpha = im.getchannel('A')
            lead_x = min(x for y in range(y_lo, y_hi) for x in range(im.width) if alpha.getpixel((x, y)) >= 128)
            rows = [y for y in range(y_lo, y_hi)
                    for x in range(lead_x, min(lead_x + 45, im.width)) if alpha.getpixel((x, y)) >= 128]
            tip.update(
                leadingForward=round((ax - lead_x) * scale, 3),
                leadingBottom=round((ay - (max(rows) + 1)) * scale, 3),
                leadingTop=round((ay - min(rows)) * scale, 3),
            )
        tips.append(tip)
    return tips


def strike_hit(tips):
    upper = next(tip for tip in tips if tip['paw'] == 'upper')
    lower = next(tip for tip in tips if tip['paw'] == 'lower')
    hit = dict(
        left=CLAW_HIT_LEFT,
        bottom=round(min(lower['leadingBottom'], lower['bottom']), 1),
        right=round(max(upper['leadingForward'], lower['leadingForward']) + CLAW_HIT_MARGIN, 1),
        top=math.ceil(max(upper['leadingTop'], upper['top']) * 10) / 10,
    )
    assert 7 <= hit['right'] - max(upper['leadingForward'], lower['leadingForward']) <= 9
    assert hit['right'] >= upper['leadingForward'] and hit['right'] >= lower['leadingForward']
    assert hit['left'] <= min(upper['forwardMin'], lower['forwardMin']), 'the zone must cover both full claw fans'
    assert hit['bottom'] <= min(upper['bottom'], lower['bottom'])
    assert hit['top'] >= max(upper['top'], lower['top'])
    return hit


# The landmark calibration (#895): the nose to near-eye span at each cel's
# registered scale must stay within the pinned tolerance of the idle reference.
points = landmarks['points']
tolerance = landmarks['distanceTolerance']


def head_size(name, scale):
    nose, eye = points[name]['nose'], points[name]['nearEye']
    distance = math.dist(nose, eye)
    return round(distance * scale, 3)


head_reference = head_size('idle', registration['frames']['idle']['scale'])
head_world = {'idle': head_reference}
for pose in ('crouch', 'exit', 'windup', 'strike'):
    size = head_size(pose, registration['frames'][pose]['scale'])
    head_world[pose] = size
    assert abs(size / head_reference - 1) <= tolerance, \
        f'{pose}: head size {size} drifts {abs(size / head_reference - 1) * 100:.1f}% from the idle reference {head_reference}'

# The v2 scale regression (#893): the two airborne cels at 0.420 instead of the
# approved 0.515. At that scale the landmark check fails — the recorded control
# the guard exists to catch.
v2_control = {}
for pose in ('windup', 'strike'):
    size = head_size(pose, 0.420)
    v2_control[pose] = dict(scale=0.420, head=size,
                            drift=round(abs(size / head_reference - 1), 4))
    assert v2_control[pose]['drift'] > tolerance, 'the v2 regression must fail the landmark guard'

for index, pose in enumerate(ORDER):
    item = registration['frames'][pose]
    if pose in ('idle', 'crouch'):
        item = dict(item, **claw_registration['poses'][pose])
        source = feral / 'frames' / item['file']
        source_relative = f'handoff/animator/feral-base-v1/frames/{item["file"]}'
        source_revision = FERAL_REVISION
        source_sum = feral_sums[f'frames/{item["file"]}']
        approved_runtime = runtime_dir / FERAL_RUNTIME[pose]
        target = runtime_dir / f'animator-edge-return-{index}.webp'
        target.write_bytes(approved_runtime.read_bytes())
    elif pose in ('windup', 'strike'):
        claw_pose = 'slash' if pose == 'strike' else 'windup'
        claw_item = claw_registration['poses'][claw_pose]
        source = claw / 'frames' / claw_item['file']
        source_relative = f'handoff/animator/claw-pounce-v3/frames/{claw_item["file"]}'
        source_revision = CLAW_REVISION
        source_sum = claw_sums[f'frames/{claw_item["file"]}']
        # The reuse precondition (#895): #886 registered the identical pixels
        # and anchors, so the edge-return registration names the same cel.
        assert item['anchor'] == claw_item['anchor'] and item['scale'] == claw_item['scale'], \
            f'{pose}: the approved claw registration drifted from #886'
        assert item['size'] == [claw_item['width'], claw_item['height']]
        assert item['bounds'] == claw_item['bounds'], f'{pose}: silhouette bounds drifted from #886'
        approved_runtime = runtime_dir / CLAW_RUNTIME[pose]
        target = runtime_dir / f'animator-edge-return-{index}.webp'
        target.write_bytes(approved_runtime.read_bytes())
    else:
        source = handoff / 'frames' / SOURCE_FILE[pose]
        source_relative = f'handoff/animator/edge-return-v3/frames/{SOURCE_FILE[pose]}'
        source_revision = SOURCE_REVISION
        source_sum = sums[SOURCE_FILE[pose]]
        target = runtime_dir / f'animator-edge-return-{index}.webp'
        original = Image.open(source).convert('RGBA')
        original.save(target, lossless=True, exact=True, method=6)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == source_sum, f'{source} is not the pinned cel'
    if 'sha256' in item:
        assert digest == item['sha256'], f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == item['size'], f'{pose} size drifted'
    bbox = item['bounds']
    assert alpha_bbox(original) == bbox, f'{pose} silhouette drifted'
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    if pose in ('windup', 'strike'):
        # The shared drawing must stay byte-identical to the approved runtime cel.
        assert target.read_bytes() == (runtime_dir / CLAW_RUNTIME[pose]).read_bytes(), \
            f'{pose}: the reused runtime drawing drifted'
        assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    elif pose == 'exit':
        assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    else:
        # The approved runtime copy is byte-identical to the shipped cel.
        assert target.read_bytes() == (runtime_dir / FERAL_RUNTIME[pose]).read_bytes()
    # The pinned anchors already sit on the support line: the shared root
    # convention needs no conversion, only certification.
    sole = round((anchor_y - bbox[3]) * scale, 3)
    assert sole == 0, f'{pose} support drifted from the registered floor line'
    crown = round((anchor_y - bbox[1]) * scale, 1)
    if pose == 'idle':
        boxes = combat['geometry']['animator']
    elif pose == 'crouch':
        boxes = combat['geometry']['animatorStates']['2']
    else:
        splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
        boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    if pose == 'windup':
        assert boxes == combat['geometry']['animatorClawPounce'][2], \
            'the returning windup must preserve the original claw-pounce envelope'
    if pose == 'strike':
        assert boxes == combat['geometry']['animatorClawPounce'][3], \
            'the strike must preserve the original claw-pounce envelope'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=SET, index=index, id=f'animator-edge-return-{pose}',
        source=source_relative,
        source_revision=source_revision, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-edge-return-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale),
        rgba_matches_source=True, bbox=bbox,
        transparent=item.get('transparent', transparent_count(original)),
        anchor_source='pinned support-line anchor, already the shared root convention',
        sole_above_anchor=sole, crown=crown, hurt=boxes,
        pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        head_landmark=dict(nose=points[pose]['nose'], nearEye=points[pose]['nearEye'],
                           world=head_world[pose], reference='idle',
                           drift=round(abs(head_world[pose] / head_reference - 1), 4)),
    )
    if pose == 'windup':
        tips = claw_tips(original, item['anchor'], scale, pose)
        assert all(tip['tipForward'] < 0 for tip in tips), 'windup mittens must stay behind the root'
        assert tips == next(entry['clawTips'] for entry in claw_ledger if entry['index'] == 2), \
            'the returning windup must preserve the original partial-claw measurement'
        record['clawTips'] = tips
    if pose == 'strike':
        tips = claw_tips(original, item['anchor'], scale, pose)
        assert all(tip['leadingForward'] > 0 for tip in tips), 'strike claws must reach forward'
        hit = strike_hit(tips)
        claw_hit = next(entry['hit'] for entry in claw_ledger if entry['index'] == 3)
        assert hit == claw_hit, f'the strike envelope must preserve the approved claw-pounce zone {claw_hit}'
        record['clawTips'] = tips
        record['hit'] = hit
    records.append(record)

frames = [record['registration'] for record in records]
if SET in manifest:
    assert manifest[SET] == frames, f'{SET} manifest entries drifted'
    manifest[SET] = frames
else:
    reordered = {}
    for key, value in manifest.items():
        reordered[key] = value
        if key == 'animatorBrickPocket':
            reordered[SET] = frames
    manifest = reordered
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

combat['geometry'][SET] = [record['hurt'] for record in records]


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorBrickPocket": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorBrickPocket geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


text = splice_geometry(combat_path.read_text(), SET, combat['geometry'][SET])

# Provisional art-slice schedule: the pinned preview dwell times from the first
# takeoff through the staged contact and the staged recovery, opened on input
# from either existing starting stance (one direct takeoff drawing serves both).
# The strike cel carries the preserved claw contact envelope; flight, damage and
# commands ship with #896.
EXPECTED_CELS = [
    dict(phase='windup', duration=0.06, pose=2),
    dict(phase='windup', duration=0.06, pose=2),
    dict(phase='windup', duration=0.06, pose=2),
    dict(phase='windup', duration=0.05, pose=2),
    dict(phase='windup', duration=0.1, pose=2),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='windup', duration=0.05, pose=3),
    dict(phase='active', duration=0.08, pose=4),
    dict(phase='recovery', duration=0.07, pose=2),
    dict(phase='recovery', duration=0.07, pose=2),
    dict(phase='recovery', duration=0.12, pose=1),
    dict(phase='recovery', duration=0.37, pose=0),
]
claw_hit = next(record['hit'] for record in records if record['index'] == 4)
for cel_data in EXPECTED_CELS:
    cel_data['hit'] = [dict(claw_hit)] if cel_data['phase'] == 'active' else []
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


EXPECTED_MOVE = dict(damage=0, level='mid', push=0, hitstun=0, stop=[0, 0], reaction='light', lift=0, cels=EXPECTED_CELS)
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

# The pinned preview staging facts: measured bounds of the staged beats. The
# first takeoff is fully visible, the departure's final beat extends past the
# world edge, and the reentry's last windup, the staged contact and the landing
# whiff are fully visible. The preview projects x as 1600 - x, so its world
# stays inside [0, 1600] exactly where the game camera sees the cel; the mirrored
# staging used by the preview draws with the front side toward +x.
CAMERA = registration['preview']['camera']['width']
preview_bounds = {}
for beat, pose, x, y in [
    ('takeoff', 'exit', 1322, 667),
    ('departure-edge', 'exit', 1766, 399),
    ('reentry-windup', 'windup', 408, 585),
    ('contact', 'strike', 457, 633),
    ('landing-whiff', 'strike', 498, 820),
]:
    bounds = next(record['pose_bounds'] for record in records if record['id'] == f'animator-edge-return-{pose}')
    extent = [round(x - bounds['facingRight']['back'], 1), round(x + bounds['facingRight']['front'], 1)]
    preview_bounds[beat] = dict(pose=pose, x=x, y=y, worldExtent=extent)
    if beat == 'takeoff':
        assert extent[0] >= 0 and extent[1] <= CAMERA, f'{beat} must stage fully visible: {extent}'
    if beat == 'departure-edge':
        assert extent[1] > CAMERA, f'{beat} must extend past the world edge: {extent}'
    if beat in ('reentry-windup', 'contact', 'landing-whiff'):
        assert extent[0] >= 0 and extent[1] <= CAMERA, f'{beat} must reenter fully visible: {extent}'

records.append(dict(
    key='previewStaging', id='edge-return-preview-staging',
    source='handoff/animator/edge-return-v3/registration.json',
    source_revision=SOURCE_REVISION,
    camera_width=CAMERA,
    beats=preview_bounds,
    landmark_reference=dict(pose='idle', world=head_reference, tolerance=tolerance),
    v2_scale_regression_control=v2_control,
    note='Runtime trajectory, damage and commands belong to the companion task #896.',
))

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator edge return: five pinned cels certified — the calibrated takeoff is lossless pixel-exact,')
print('the idle, crouch, returning windup and strike reuse the approved runtime drawings byte for byte;')
print('support-line anchors, landmark head calibration, pose bounds in both facings and the preserved')
print('claw contact envelope exported for the companion runtime task #896')
