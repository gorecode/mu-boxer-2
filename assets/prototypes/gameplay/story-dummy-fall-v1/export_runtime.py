"""Exports the Story dummy's approved fall and grounded cels to the runtime set (#860).

Source of truth: handoff/story-dummy/fall-v1 at revision 42fc2203
(certified by its SHA256SUMS): the owner-approved backward collapse and settled
back-down drawings for the passive burlap mannequin, left-facing at the same
0.4024556616643929 art scale as the rest and taking-hit cels. The two exact
cels become lossless story-dummy-2.webp and story-dummy-3.webp with their
registered anchors, measured visible bounds and floor contact; the existing
rest and taking-hit manifest entries stay untouched. Re-running is idempotent:
every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/story-dummy/fall-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'

SOURCE_REVISION = '42fc2203fe50a5779253a532e13c0b3cf16f2f51'
BASE = 2
FRAMES = [
    ('story-dummy-falling', 'falling.png', 'falling', 2),
    ('story-dummy-grounded', 'grounded.png', 'grounded', 3),
]


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    assert points, 'empty alpha'
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


sums = {}
for line_text in (source_dir / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, path = line_text.split()
    sums[path[2:] if path.startswith('./') else path] = digest

registration = json.loads((source_dir / 'registration.json').read_text())
assert registration['sourceFacing'] == 'left', 'the source facing drifted'
assert registration['coordinateConvention'].startswith('Top-left source pixels'), 'the coordinate convention drifted'
manifest = json.loads(manifest_path.read_text())
existing = manifest.get('storyDummy')
assert isinstance(existing, list) and len(existing) in (2, 4), 'the storyDummy manifest must hold rest, hit and the two reaction cels'
rest, hit = existing[:2]
assert rest == {'width': 1024, 'height': 1536, 'anchorX': 473, 'anchorY': 1490, 'scale': 0.4024556616643929}, 'the rest cel drifted'
assert hit == {'width': 1024, 'height': 1536, 'anchorX': 473.5, 'anchorY': 1490, 'scale': 0.4024556616643929}, 'the hit cel drifted'

records = []
frames = [rest, hit]
for record_id, filename, pose_name, index in FRAMES:
    source = source_dir / filename
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[filename] == digest, source
    pose = registration['poses'][pose_name]
    original = Image.open(source).convert('RGBA')
    assert list(original.size) == pose['size'], f'{filename} size drifted'
    bbox = alpha_bbox(original)
    assert bbox == pose['bounds'], f'{filename} silhouette drifted: {bbox} vs {pose["bounds"]}'
    anchor = pose['anchor']
    scale = pose['scale']
    assert scale == rest['scale'], f'{filename} scale drifted'
    assert anchor[1] - bbox[3] == 0, f'{filename} support is off its anchor'
    target = runtime_dir / f'story-dummy-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert target.read_bytes()[12:16] == b'VP8L', f'{target} must stay lossless WebP'
    frame = {
        'width': original.size[0],
        'height': original.size[1],
        'anchorX': anchor[0],
        'anchorY': anchor[1],
        'scale': scale,
        'visibleBounds': bbox,
    }
    frames.append(frame)
    records.append({
        'key': 'storyDummy',
        'index': index,
        'id': record_id,
        'source': f'handoff/story-dummy/fall-v1/{filename}',
        'source_revision': SOURCE_REVISION,
        'source_sha256': digest,
        'runtime': f'scene-lab/public/art/fight/story-dummy-{index}.webp',
        'runtime_sha256': hashlib.sha256(target.read_bytes()).hexdigest(),
        'registration': {key: frame[key] for key in ('width', 'height', 'anchorX', 'anchorY', 'scale')},
        'rgba_matches_source': True,
        'bbox': bbox,
        'sole_above_anchor': 0.0,
    })

if len(existing) == 4:
    assert existing == frames, 'storyDummy manifest entries drifted'
manifest['storyDummy'] = frames
manifest_text = json.dumps(manifest, indent=2)
manifest_text = re.sub(
    r'"visibleBounds": \[\s*([\d,\s]+?)\s*\]',
    lambda match: '"visibleBounds": [' + ', '.join(part.strip() for part in match.group(1).split(',')) + ']',
    manifest_text,
)
manifest_path.write_text(manifest_text + '\n')

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=2) + '\n')
print('Story dummy fall v1: two pinned sources certified, lossless WebP pixel-exact,')
print('registered anchors, visible bounds and floor contact exported.')
