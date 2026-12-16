"""Export the Animator's approved grounded high two-foot kick to the fight runtime.

The five left-facing RGBA sources are pinned at fb23e2b3881a7f6debb778387a016bb9728b2eae
and certified by the handoff SHA256SUMS. They become lossless
animator-high-kick-0..4.webp at the exact per-cel origins and scales. Each
source also supplies measured alpha-silhouette hurt bands; the extend cel's
upper silhouette above 400 world px supplies the one high boot strike zone.
The combat clip stages lean -> load -> press -> rise -> extend and recovers
through rise -> press -> load -> lean, planted on the floor.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/animator/high-kick-b-v8'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'fb23e2b3881a7f6debb778387a016bb9728b2eae'
SET = 'animatorHighKick'
ORDER = ['kick-b-lean', 'kick-b-load', 'kick-b-press', 'kick-b-rise', 'kick-b-extend']
BAND_BOTTOMS = [0, 130, 300, 450]
HIGH_BOOT_BOTTOM = 400
HIT = dict(left=259.6, bottom=400, right=456.2, top=506.5)

sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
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


for index, name in enumerate(ORDER):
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
    target = runtime_dir / f'animator-high-kick-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    frame = dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale)
    crown = round((anchor_y - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    sole = round((anchor_y - bbox[3]) * scale, 3)
    assert sole == 0, f'{name} support drifted from the registered floor'
    record = dict(
        key=SET, index=index, id=f'animator-high-kick-{name.removeprefix("kick-b-")}',
        source=f'handoff/animator/high-kick-b-v8/{relative}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-high-kick-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox, sole_above_anchor=sole,
        hurt=boxes,
    )
    if name == 'kick-b-extend':
        boot_bottom = measured_box(original, item['anchor'], scale, HIGH_BOOT_BOTTOM, 450)
        boot_top = measured_box(original, item['anchor'], scale, 450, crown)
        measured_hit = dict(
            left=min(boot_bottom['left'], boot_top['left']), bottom=HIGH_BOOT_BOTTOM,
            right=max(boot_bottom['right'], boot_top['right']), top=crown,
        )
        assert measured_hit == HIT, f'the measured high boot zone drifted: {measured_hit}'
        record['hit'] = measured_hit
    records.append(record)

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


def cel(phase, duration, pose, hurt, hit=None):
    return dict(phase=phase, duration=duration, pose=pose, hit=hit or [], hurt=hurt)


def move(damage, push, stop, cels):
    return dict(damage=damage, level='high', push=push, hitstun=0.42, stop=stop,
                reaction='heavy', lift=0, cels=cels)


expected_moves = {
    'animatorHighKick': move(18, 75, [0.06, 0.085], [
        cel('windup', 0.09, 0, boxes['0']),
        cel('windup', 0.09, 1, boxes['1']),
        cel('windup', 0.08, 2, boxes['2']),
        cel('windup', 0.08, 3, boxes['3']),
        cel('active', 0.12, 4, boxes['4'], [HIT]),
        cel('recovery', 0.07, 3, boxes['3']),
        cel('recovery', 0.07, 2, boxes['2']),
        cel('recovery', 0.07, 1, boxes['1']),
        cel('recovery', 0.09, 0, boxes['0']),
    ]),
}
combat['moves'].update(expected_moves)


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
    lines.extend(['      ]', '    }'])
    return '\n'.join(lines)


text = splice_geometry(combat_path.read_text(), SET, combat['geometry'][SET])
if 'animatorHighKick' not in json.loads(text)['moves']:
    suffix = '  }\n}\n'
    assert text.endswith(suffix), 'unexpected combat catalog ending'
    prefix = text[:-len(suffix)]
    trailing = ''
    while prefix.endswith('\n\n'):
        trailing += '\n'
        prefix = prefix[:-1]
    assert prefix.endswith('    }\n'), 'the final move boundary is missing'
    text = prefix[:-1] + ',\n' + move_block('animatorHighKick', expected_moves['animatorHighKick']) + '\n' + trailing + suffix
combat_path.write_text(text)
assert json.loads(combat_path.read_text())['moves']['animatorHighKick'] == expected_moves['animatorHighKick'], 'animatorHighKick schedule drifted'

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator high two-foot kick: five pinned sources certified, lossless WebP pixel-exact,')
print('per-cel origins/scales and measured hurt envelopes exported; high boot zone verified')
