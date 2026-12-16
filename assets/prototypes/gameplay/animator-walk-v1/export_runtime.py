"""Export the Animator's approved seven-cel upright walk to the runtime set.

The source of truth is handoff/animator/movement-defense-v1 at revision
48b5c2502bd0b4f1deb0cfe54413aa48febd302b, certified by SHA256SUMS. The exact
left-facing RGBA PNGs become lossless animator-5..11.webp with their individual
anchors and scales. The mockup's anchor displacement supplies the 570 px stride
and asymmetric phase bands; its clock and movement speed are not runtime tuning.
Each cel gets four measured alpha-silhouette hurt bands on the same world-height
splits as the Animator idle. Re-running is idempotent.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/animator/movement-defense-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '48b5c2502bd0b4f1deb0cfe54413aa48febd302b'
BASE = 5
ORDER = ['strut-0', 'strut-1', 'strut-pass-a', 'strut-2', 'strut-load', 'strut-3', 'strut-pass-b']
BAND_BOTTOMS = [0, 130, 300, 450]

sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert registration['runtimeWalkOrder'] == ORDER, 'walk order drifted'
preview = registration['shots']['strut']['frames']
assert [frame['pose'] for frame in preview[1:-1]] == ORDER, 'preview order drifted'
first_x = preview[1]['x']
edges = [0] + [first_x - frame['x'] for frame in preview[2:]]
assert edges == [0, 77, 195, 280, 357, 437, 539, 570], 'phase registration drifted'
phases = list(zip(edges, edges[1:]))
stride = edges[-1]

manifest = json.loads(manifest_path.read_text())
assert len(manifest['animator']) >= BASE, 'the Animator base milestone is missing'
records = []
walk_boxes = []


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
    assert alpha_bbox(original) == item['visualAlphaBounds'], f'{name} silhouette drifted'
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
    bbox = item['visualAlphaBounds']
    crown = round((anchor_y - bbox[1]) * scale, 1)
    splits = BAND_BOTTOMS + [crown]
    assert crown > splits[-2], f'{name} has no head band'
    walk_boxes.append([measured_box(original, item['anchor'], scale, lo, hi)
                       for lo, hi in zip(splits, splits[1:])])
    records.append(dict(
        key='animator', index=pose, id=f'animator-{name}',
        source=f'handoff/animator/movement-defense-v1/{relative}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/animator-{pose}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        registration=frame, rgba_matches_source=True, bbox=bbox,
        sole_above_anchor=anchor_y - bbox[3], phase=list(phases[index]),
    ))

assert len(manifest['animator']) == BASE + len(ORDER), 'unexpected Animator frames after the walk'
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')


def splice(text, key, value):
    """Keep the catalog's one-line geometry style instead of reformatting the file."""
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(r'^    "animatorStates": [^\n]*,$', text, re.MULTILINE)
    assert anchor, 'the Animator state geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


combat_path.write_text(splice(combat_path.read_text(), 'animatorWalk', walk_boxes))
(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print(f'Animator walk: seven sources certified, lossless WebP pixel-exact, {stride}px stride,')
print('individual anchors/scales, asymmetric phases and measured per-cel hurt boxes exported')
