"""Export the Animator's approved two-paw claw pounce to the fight runtime.

The v3 handoff at 9521fdd8f9ba491b722d561faa01097e97a24009 pins the exact
left-facing windup and slash frames and repeats the approved idle and crouch
registrations. The four moving-pose entries become the separate
animator-claw-pounce-0..3.webp set (idle, crouch, windup, slash) at the pinned
anchors and scales. Idle and crouch copy the approved runtime drawings; windup
and slash become pixel-exact lossless WebP. Each source supplies measured
alpha-silhouette hurt bands, the committed slash's two visible full claw tips
supply the one strike zone, and the windup's two partially exposed mittens
stay behind the root with no active strike.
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
handoff = project / 'handoff/animator/claw-pounce-v3'
feral = project / 'handoff/animator/feral-base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '9521fdd8f9ba491b722d561faa01097e97a24009'
FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55'
SET = 'animatorClawPounce'
ORDER = ['idle', 'crouch', 'windup', 'slash']
BAND_BOTTOMS = [0, 130, 300, 450]
CLAW_HIT_LEFT = 160
CLAW_HIT_MARGIN = 8

sums = dict(reversed(line.split()) for line in (handoff / 'SHA256SUMS').read_text().splitlines() if line)
sums = {path.removeprefix('./'): digest for path, digest in sums.items()}
feral_sums = dict(reversed(line.split()) for line in (feral / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((handoff / 'registration.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
base_ledger = json.loads((project / 'assets/prototypes/gameplay/animator-base-v1/runtime-assets.json').read_text())
assert len(base_ledger) >= 3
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


def visible_matches_source(source, decoded):
    """The approved runtime compares equal on every drawn pixel and the full alpha channel."""
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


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
        if pose == 'slash':
            # The leading alpha edge in the 45 source-pixel claw window, like
            # the approved standing swipes' contact measurement.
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


def slash_hit(tips):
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


for index, pose in enumerate(ORDER):
    item = registration['poses'][pose]
    if pose in ('idle', 'crouch'):
        source = feral / 'frames' / item['file']
        source_relative = f'handoff/animator/feral-base-v1/frames/{item["file"]}'
        source_revision = FERAL_REVISION
        source_sum = feral_sums[f'frames/{item["file"]}']
        approved_runtime = runtime_dir / f'animator-{0 if pose == "idle" else 2}.webp'
        target = runtime_dir / f'animator-claw-pounce-{index}.webp'
        target.write_bytes(approved_runtime.read_bytes())
    else:
        source = handoff / 'frames' / item['file']
        source_relative = f'handoff/animator/claw-pounce-v3/frames/{item["file"]}'
        source_revision = SOURCE_REVISION
        source_sum = sums[f'frames/{item["file"]}']
        target = runtime_dir / f'animator-claw-pounce-{index}.webp'
        original = Image.open(source).convert('RGBA')
        original.save(target, lossless=True, exact=True, method=6)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == item['sha256'] == source_sum, f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == [item['width'], item['height']]
    bbox = item['bounds']
    assert alpha_bbox(original) == bbox, f'{pose} silhouette drifted'
    assert transparent_count(original) == item['transparent'], f'{pose} alpha layout drifted'
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    if pose in ('windup', 'slash'):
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
    assert sole == 0, f'{pose} support drifted from the registered foot line'
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=SET, index=index, id=f'animator-claw-pounce-{pose}',
        source=source_relative,
        source_revision=source_revision, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-claw-pounce-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox,
        transparent=item['transparent'], sole_above_anchor=sole,
        crown=crown, hurt=boxes,
    )
    if pose == 'windup':
        tips = claw_tips(original, item['anchor'], scale, pose)
        assert all(tip['tipForward'] < 0 for tip in tips), 'windup mittens must stay behind the root'
        record['clawTips'] = tips
    if pose == 'slash':
        tips = claw_tips(original, item['anchor'], scale, pose)
        assert all(tip['leadingForward'] > 0 for tip in tips), 'slash claws must reach forward'
        hit = slash_hit(tips)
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
        if key == 'animatorHighKick':
            reordered[SET] = frames
    reordered[SET] = frames
    manifest = reordered
manifest_text = json.dumps(manifest, indent=2)
manifest_text = re.sub(
    r'"visibleBounds": \[\s*([\d,\s]+?)\s*\]',
    lambda match: '"visibleBounds": [' + ', '.join(part.strip() for part in match.group(1).split(',')) + ']',
    manifest_text,
)
manifest_path.write_text(manifest_text + '\n')

combat['geometry'][SET] = [record['hurt'] for record in records]


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorHighKick": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorHighKick geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


text = splice_geometry(combat_path.read_text(), SET, combat['geometry'][SET])
combat_path.write_text(text)
assert json.loads(combat_path.read_text())['geometry'][SET] == combat['geometry'][SET], f'{SET} geometry drifted'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator claw pounce: four pinned drawings certified (idle/crouch reuse the approved runtime,')
print('windup/slash lossless pixel-exact); foot-line anchors, hurt bands, two claw tips and strike zone exported')
