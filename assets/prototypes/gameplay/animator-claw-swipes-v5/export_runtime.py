"""Export the Animator's approved standing claw swipes to the fight runtime.

The four left-facing RGBA sources are pinned at aa9c7916c922b1e982af2b4c76bcc20087772ede
and certified by the handoff SHA256SUMS. They become lossless animator-15..18.webp
at the exact per-cel origins and scales. Each source also supplies four measured
alpha-silhouette hurt bands. The combat clips use the existing strut-load and
idle for recovery, stay planted, and resolve one claw contact per action.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/animator/claw-swipes-a-v5'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'aa9c7916c922b1e982af2b4c76bcc20087772ede'
BASE = 15
ORDER = ['claw-a-windup', 'claw-a-left', 'claw-a-turn', 'claw-a-right']
BAND_BOTTOMS = [0, 130, 300, 450]
LEFT_HIT = dict(left=120, bottom=400, right=312, top=480)
RIGHT_HIT = dict(left=170, bottom=390, right=289, top=456)

sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['animator']) >= BASE, 'the Animator defense milestone is missing'
records = []


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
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
    return dict(left=round(min(xs), 1), bottom=lo, right=round(max(xs), 1), top=round(hi, 1))


def leading_claw(im, anchor, scale):
    """Forward extent and vertical span of the 45-source-pixel leading claw edge."""
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    min_x = alpha_bbox(im)[0]
    rows = [y for y in range(height) for x in range(min_x, min(width, min_x + 45)) if alpha.getpixel((x, y)) >= 128]
    forward = (ax - min_x) * scale
    return forward, (ay - max(rows)) * scale, (ay - min(rows)) * scale


for index, name in enumerate(ORDER):
    pose = BASE + index
    item = registration['sprites'][name]
    relative = item['source']
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == item['sha256'] == sums[relative], f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == item['size']
    bbox = item['visualAlphaBounds']
    assert alpha_bbox(original) == bbox, f'{name} silhouette drifted'
    target = runtime_dir / f'animator-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    frame = dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale)
    if len(manifest['animator']) <= pose:
        assert len(manifest['animator']) == pose
        manifest['animator'].append(frame)
    else:
        assert manifest['animator'][pose] == frame, f'manifest entry {pose} drifted'
    crown = round((anchor_y - bbox[1]) * scale, 1)
    splits = BAND_BOTTOMS + [crown]
    assert crown > splits[-2], f'{name} has no head band'
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    combat['geometry']['animatorStates'][str(pose)] = boxes
    sole = round((anchor_y - bbox[3]) * scale, 3)
    assert sole == 0, f'{name} support drifted from the registered floor'
    records.append(dict(
        key='animator', index=pose, id=f'animator-{name}',
        source=f'handoff/animator/claw-swipes-a-v5/{relative}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-{pose}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox, sole_above_anchor=sole,
        hurt=boxes,
    ))

for name, hit, expected in [('claw-a-left', LEFT_HIT, (304.5, 402.81, 477.63)),
                            ('claw-a-right', RIGHT_HIT, (281.112, 391.352, 454.051))]:
    item = registration['sprites'][name]
    actual = leading_claw(Image.open(source_dir / item['source']).convert('RGBA'), item['anchor'], item['scale'])
    assert all(abs(a - b) <= 0.01 for a, b in zip(actual, expected)), f'{name} claw registration drifted: {actual}'
    forward, bottom, top = actual
    assert 7 <= hit['right'] - forward <= 9, f'{name} active zone must follow the claw'
    assert hit['bottom'] <= bottom and hit['top'] >= top, f'{name} active zone must cover the claw'

assert len(manifest['animator']) == BASE + len(ORDER), 'unexpected Animator frames after the claw swipes'
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

idle = combat['geometry']['animator']
strut_load = combat['geometry']['animatorWalk'][4]
boxes = {int(pose): value for pose, value in combat['geometry']['animatorStates'].items()}


def cel(phase, duration, pose, hurt, hit=None):
    return dict(phase=phase, duration=duration, pose=pose, hit=hit or [], hurt=hurt)


def move(damage, push, cels):
    return dict(damage=damage, level='mid', push=push, hitstun=0.32, stop=[0.04, 0.065], reaction='light', lift=0, cels=cels)


expected_moves = {
    'animatorLightLeft': move(9, 18, [
        cel('windup', 0.08, 15, boxes[15]),
        cel('active', 0.1, 16, boxes[16], [LEFT_HIT]),
        cel('recovery', 0.06, 9, strut_load),
        cel('recovery', 0.1, 0, idle),
    ]),
    'animatorLightRight': move(10, 22, [
        cel('windup', 0.1, 17, boxes[17]),
        cel('active', 0.12, 18, boxes[18], [RIGHT_HIT]),
        cel('recovery', 0.06, 17, boxes[17]),
        cel('recovery', 0.06, 9, strut_load),
        cel('recovery', 0.1, 0, idle),
    ]),
}
combat['moves'].update(expected_moves)


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    assert pattern.search(text), f'the {key} geometry line is missing'
    return pattern.sub(lambda _: body, text, count=1)


def move_block(name, definition):
    lines = [f'    "{name}": {{']
    for stat in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'):
        lines.append(f'      "{stat}": {json.dumps(definition[stat], separators=(",", ":"))},')
    lines.append('      "cels": [')
    for index, cel_data in enumerate(definition['cels']):
        comma = ',' if index + 1 < len(definition['cels']) else ''
        lines.append(f'        {json.dumps(cel_data, separators=(",", ":"))}{comma}')
    lines.extend(['      ]', '    }'])
    return '\n'.join(lines)


text = splice_geometry(combat_path.read_text(), 'animatorStates', combat['geometry']['animatorStates'])
if not all(name in json.loads(combat_path.read_text())['moves'] for name in expected_moves):
    suffix = '  }\n}\n'
    assert text.endswith(suffix), 'unexpected combat catalog ending'
    prefix = text[:-len(suffix)]
    assert prefix.endswith('    }\n'), 'the final move boundary is missing'
    text = prefix[:-1] + ',\n' + ',\n'.join(move_block(name, definition) for name, definition in expected_moves.items()) + '\n' + suffix
combat_path.write_text(text)
for name, definition in expected_moves.items():
    assert json.loads(combat_path.read_text())['moves'][name] == definition, f'{name} schedule drifted'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator claw swipes: four pinned sources certified, lossless WebP pixel-exact,')
print('per-cel origins/scales and measured hurt envelopes exported; two planted one-contact clips verified')
