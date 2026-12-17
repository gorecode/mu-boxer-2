"""Export the Animator's approved Air Wheel to the fight runtime (art/pose slice #884).

The six left-facing RGBA sources are pinned at aa8ebc696321ac8eb7361bf6d8bc188cd8d4a0ad
and certified by the handoff SHA256SUMS. They become lossless
animator-air-wheel-0..5.webp at the exact per-cel origins and scales. Each
source also supplies measured alpha-silhouette hurt bands taken from the cel's
own support line; the near-kick cel's extended patched leg supplies the first
strike zone and the far-kick cel's extended far boot the second.

Anchor conversion (preview staging -> the shared renderer convention): the
pinned registration stages airborne cels by the pelvis anchor and the landing
by the floor contact, while the renderer maps one manifest anchor per cel to
the fighter root — the support point that rests on the floor when grounded and
carries the fighter's height while airborne. Every airborne cel therefore
keeps the pinned pelvis anchor x and moves the anchor to that cel's own
support line, the lowest visible pixel of the drawing (sole_above_anchor = 0,
the same convention the grounded Animator cels and the #849 high kick
register). The landing cel keeps its pinned floor anchor: the second mitten is
the deepest floor contact and sits on the anchor line, the folded boots rest
above it exactly as drawn. The preview frameSchedule then reads as one smooth
leap arc of root heights that leaves the floor at takeoff and returns to it at
the four-point landing; the script asserts that arc below.

Production grants, input and CPU selection ship with the companion release
task #885; this exporter stages the art, registration and contact geometry
only.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/animator/air-wheel-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'aa8ebc696321ac8eb7361bf6d8bc188cd8d4a0ad'
SET = 'animatorAirWheel'
ORDER = ['spring', 'near-kick', 'rising-far', 'far-kick', 'return-near', 'landing']
BAND_BOTTOMS = [0, 130, 300]
# Strike-zone windows in source pixels: the extended patched near leg of the
# near-kick cel and the extended far boot of the far-kick cel, cut away from
# the tucked or folded other leg and from the balance mittens.
NEAR_LEG_WINDOW = (60, 314, 276, 460)
FAR_BOOT_WINDOW = (80, 300, 110, 330)

sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
sums = {key.removeprefix('./'): value for key, value in sums.items()}
registration = json.loads((source_dir / 'registration.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
records = []


def alpha_points(im):
    alpha = im.getchannel('A')
    width, height = im.size
    return [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]


def alpha_bbox(im):
    points = alpha_points(im)
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


def window_extent(im, window):
    x0, x1, y0, y1 = window
    alpha = im.getchannel('A')
    points = [(x, y) for y in range(y0, y1) for x in range(x0, x1) if alpha.getpixel((x, y)) >= 128]
    assert points, f'empty strike window {window}'
    return (min(x for x, y in points), max(x for x, y in points) + 1,
            min(y for x, y in points), max(y for x, y in points) + 1)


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
    return dict(left=round(min(xs), 1), bottom=round(lo, 1), right=round(max(xs), 1), top=round(hi, 1))


def world_window_box(im, anchor, scale, window):
    """One measured region as a world box relative to the anchor."""
    ax, ay = anchor
    x0, x1, y0, y1 = window_extent(im, window)
    return dict(
        left=round((ax - x1) * scale, 1), bottom=round((ay - y1) * scale, 1),
        right=round((ax - x0) * scale, 1), top=round((ay - y0) * scale, 1),
    )


schedule = registration['preview']['frameSchedule']
ground_y = registration['groundY']

for index, name in enumerate(ORDER):
    item = registration['sprites'][name]
    relative = f'frames/{name}.png'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == item['sha256'] == sums[relative], f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    scale = item['scale']
    bbox = item['bounds']
    assert alpha_bbox(original) == bbox, f'{name} silhouette drifted'
    # The approved registration pins the pelvis anchor for airborne cels and
    # the floor contact for the landing cel. The runtime anchor keeps the
    # pinned x and sits on the cel's own support line: the lowest visible
    # pixel for the airborne cels, the pinned floor contact for the landing.
    pelvis_x, pelvis_y = item['anchor']
    if name == 'landing':
        anchor = [pelvis_x, pelvis_y]
        anchor_source = 'pinned floor contact'
    else:
        anchor = [pelvis_x, bbox[3]]
        anchor_source = 'pinned pelvis x on the cel support line'
    target = runtime_dir / f'animator-air-wheel-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    frame = dict(width=width, height=height, anchorX=anchor[0], anchorY=anchor[1], scale=scale)
    crown = round((anchor[1] - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
    boxes = [measured_box(original, anchor, scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    sole = round((anchor[1] - bbox[3]) * scale, 3)
    if name == 'landing':
        # The pinned floor anchor sits on the deepest mitten contact, one
        # anti-aliased source pixel above the extreme silhouette pixel.
        assert -scale <= sole <= 0, f'{name} floor anchor drifted from the contact line'
    else:
        assert sole == 0, f'{name} support drifted from the registered floor'
    record = dict(
        key=SET, index=index, id=f'animator-air-wheel-{name}',
        source=f'handoff/animator/air-wheel-v1/{relative}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-air-wheel-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox,
        anchor_source=anchor_source,
        pinned_pelvis_anchor=item['anchor'], sole_above_anchor=sole,
        hurt=boxes,
    )
    if name == 'near-kick':
        record['hit'] = world_window_box(original, anchor, scale, NEAR_LEG_WINDOW)
    if name == 'far-kick':
        record['hit'] = world_window_box(original, anchor, scale, FAR_BOOT_WINDOW)
    if name == 'landing':
        # Where the mittens and boots meet the floor: per-limb lowest pixels.
        alpha = original.getchannel('A')
        limbs = {}
        for label, x0, x1 in [('frontMitten', 60, 190), ('rearMitten', 190, 320),
                              ('frontBoot', 400, 520), ('rearBoot', 520, 660)]:
            ys = [y for y in range(380, height) for x in range(x0, x1) if alpha.getpixel((x, y)) >= 128]
            limbs[label] = max(ys) + 1
        deepest = max(limbs.values())
        assert deepest == bbox[3], 'the deepest landing contact must be the support line'
        assert abs(anchor[1] - deepest) <= 1, 'the pinned floor anchor sits on the deepest contact'
        record['landing_floor_contacts'] = dict(
            limbs_px=limbs, deepest_px=deepest,
            boot_rest_world_px=round((anchor[1] - min(limbs['frontBoot'], limbs['rearBoot'])) * scale, 1),
        )
    records.append(record)

NEAR_HIT = records[1]['hit']
FAR_HIT = records[3]['hit']
# The strike zones must track the extended kicking leg, not the tucked or
# folded one: they stay forward of and above the other limb's silhouette.
assert NEAR_HIT['right'] > 200 and NEAR_HIT['bottom'] > 20, 'the first zone must follow the extended near leg'
assert FAR_HIT['bottom'] > 120 and FAR_HIT['top'] > 200, 'the second zone must follow the high far boot'

frames = [record['registration'] for record in records]
existing = manifest.get(SET)
if existing is not None:
    assert existing == frames, f'{SET} manifest entries drifted'
manifest[SET] = frames
manifest_text = json.dumps(manifest, indent=2)
manifest_text = re.sub(
    r'"visibleBounds": \[\s*([\d,\s]+?)\s*\]',
    lambda match: '"visibleBounds": [' + ', '.join(part.strip() for part in match.group(1).split(',')) + ']',
    manifest_text,
)
manifest_path.write_text(manifest_text + '\n')

boxes = {str(record['index']): record['hurt'] for record in records}
combat['geometry'][SET] = [boxes[str(index)] for index in range(len(ORDER))]

STRIKE_ONE = dict(damage=14, level='high', push=90, hitstun=0.45, stop=[0.06, 0.085])


def cel(phase, duration, pose, hurt, hit=None):
    return dict(phase=phase, duration=duration, pose=pose, hit=hit or [], hurt=hurt)


def move(damage, level, push, hitstun, stop, cels, strikes):
    return dict(damage=damage, level=level, push=push, hitstun=hitstun, stop=stop,
                reaction='heavy', lift=0, cels=cels, strikes=strikes)


# Provisional combat tuning for the art/pose slice, based on the Animator's
# registered family (#842, #849): the first strike rides the extended near leg
# at mid height, the second the higher far boot. Production grants, input and
# the CPU decision ship with #885, which owns the final tuning.
expected_moves = {
    SET: move(12, 'mid', 60, 0.4, [0.05, 0.075], [
        cel('windup', 0.07, 0, boxes['0']),
        cel('windup', 0.08, 0, boxes['0']),
        cel('active', 0.15, 1, boxes['1'], [NEAR_HIT]),
        cel('settle', 0.08, 2, boxes['2']),
        cel('active', 0.12, 3, boxes['3'], [FAR_HIT]),
        cel('recovery', 0.08, 4, boxes['4']),
        cel('recovery', 0.07, 0, boxes['0']),
        cel('recovery', 0.18, 5, boxes['5']),
    ], [{}, STRIKE_ONE]),
}
combat['moves'].update(expected_moves)

# The converted registration must reproduce the preview staging as one smooth
# leap: the root height above the floor at every staged entry, from takeoff to
# the four-point landing, never below the floor and back exactly onto it.
sole_offsets = {
    record['id'].removeprefix('animator-air-wheel-'):
        (record['bbox'][3] - record['pinned_pelvis_anchor'][1]) * record['registration']['scale']
    for record in records if record['id'] != 'animator-air-wheel-landing'
}
root_heights = []
for entry in schedule:
    pose = entry['pose']
    if entry['air']:
        height = (ground_y - entry['y']) - sole_offsets[pose]
    else:
        height = ground_y - entry['y']
    root_heights.append(round(height, 1))
flight = [height for entry, height in zip(schedule, root_heights) if entry['air']]
assert all(height > 0 for height in flight), f'the flight root dips below the floor: {flight}'
assert root_heights[0] == 0 and root_heights[-1] == 0, f'the staged ends are grounded: {root_heights}'
assert max(flight) > 200, f'the leap arc never rises: {flight}'
rise = [flight[i + 1] - flight[i] for i in range(3)]
assert all(delta > 0 for delta in rise), f'the takeoff does not rise smoothly: {flight}'
descent = [flight[i + 1] - flight[i] for i in range(5, len(flight) - 1)]
assert all(delta < 0 for delta in descent), f'the descent does not fall smoothly: {flight}'


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorStates": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorStates geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


def move_block(name, definition):
    lines = [f'    "{name}": {{']
    for stat in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'):
        lines.append(f'      "{stat}": {json.dumps(definition[stat], separators=(",", ":"))},')
    lines.append('      "cels": [')
    for index, cel_data in enumerate(definition['cels']):
        comma = ',' if index + 1 < len(definition['cels']) else ''
        lines.append(f'        {json.dumps(cel_data, separators=(",", ":"))}{comma}')
    lines.append('      ],')
    lines.append(f'      "strikes": {json.dumps(definition["strikes"], separators=(",", ":"))}')
    lines.append('    }')
    return '\n'.join(lines)


text = splice_geometry(combat_path.read_text(), SET, combat['geometry'][SET])
if SET not in json.loads(text)['moves']:
    suffix = '  }\n}\n'
    assert text.endswith(suffix), 'unexpected combat catalog ending'
    prefix = text[:-len(suffix)]
    trailing = ''
    while prefix.endswith('\n\n'):
        trailing += '\n'
        prefix = prefix[:-1]
    assert prefix.endswith('    }\n'), 'the final move boundary is missing'
    text = prefix[:-1] + ',\n' + move_block(SET, expected_moves[SET]) + '\n' + trailing + suffix
combat_path.write_text(text)
parsed = json.loads(combat_path.read_text())
assert parsed['moves'][SET] == expected_moves[SET], f'{SET} schedule drifted'
assert parsed['geometry'][SET] == combat['geometry'][SET], f'{SET} geometry drifted'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator Air Wheel: six pinned sources certified, lossless WebP pixel-exact,')
print('anchors converted to the shared root convention, per-cel envelopes and the two')
print('extended-boot strike zones measured; landing contacts inspected, leap arc verified')
