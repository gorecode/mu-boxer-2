"""Exports the approved Angelika base kit v1 to the shared runtime art set (#1092).

Source of truth: handoff/fighters/angelika/base-v1 at revision b5316424
(certified by its SHA256SUMS and registration.json). The twelve exact RGBA
PNGs — idle-a, idle-b, walk-1..4, crouch, guard-high, guard-low, hurt, fall
and down — become lossless angelika-0..11.webp at the handoff's own scale and
anchors, with no crop or calibration change. The wider airborne fall and
grounded/KO canvases register their measured visible bounds so camera framing
and arena clamping keep the whole silhouette inside the field.

Each drawing's alpha>0 silhouette supplies its measured hurt-envelope bands on
the same calibration: standing poses split into four bands, the crouch, low
guard and airborne fall into two, and the grounded/KO drawing into one, with
the first band clamped to the ground line. Re-running is idempotent: every
assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/fighters/angelika/base-v1'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
ledger_path = root / 'runtime-assets.json'

SOURCE_REVISION = 'b531642424cea5fa4f60e34fbed7a558f76a58c6'
# Approved order of the base kit: pose index, registration frame and its band count.
EXPORTS = [
    ('idle-a', 0, 4),
    ('idle-b', 1, 4),
    ('walk-1', 2, 4),
    ('walk-2', 3, 4),
    ('walk-3', 4, 4),
    ('walk-4', 5, 4),
    ('crouch', 6, 2),
    ('guard-high', 7, 4),
    ('guard-low', 8, 2),
    ('hurt', 9, 4),
    ('fall', 10, 2),
    ('down', 11, 1),
]
# The two wide reaction canvases carry registered visible bounds.
VISIBLE_BOUNDS = {10, 11}


def alpha_points(im):
    alpha = im.getchannel('A').load()
    width, height = im.size
    return [(x, y) for y in range(height) for x in range(width) if alpha[x, y] > 0]


def measured_box(im, anchor, scale, lo, hi, ground=False):
    """Alpha extent of one world-height band; the drawing faces right."""
    ax, ay = anchor
    alpha = im.getchannel('A').load()
    width, height = im.size
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            for x in range(width):
                if alpha[x, y] > 0:
                    xs.append((x - ax) * scale)
                    xs.append((x + 1 - ax) * scale)
    assert xs, f'empty hurt band {lo}..{hi}'
    return dict(left=round(min(xs), 1), bottom=round(0.0 if ground else lo, 1),
                right=round(max(xs), 1), top=round(hi, 1))


sums = {}
for line_text in (source_dir / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, relative = line_text.split()
    sums[relative.removeprefix('./')] = digest
for relative, digest in sums.items():
    actual = hashlib.sha256((source_dir / relative).read_bytes()).hexdigest()
    assert actual == digest, f'{relative} does not match the pinned inventory'

registration = json.loads((source_dir / 'registration.json').read_text())
approved = registration['approved']['design-master']
assert approved['sha256'] == sums['poses/idle-a.png'], 'the approved master drifted'

manifest = json.loads(manifest_path.read_text())
records = []
for name, pose, bands in EXPORTS:
    entry = registration['frames'][name]
    relative = entry['file']
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, f'{name} is not the pinned source'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor = tuple(entry['anchor'])
    scale = entry['scale']
    target = runtime_dir / f'angelika-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert decoded.size == original.size

    points = alpha_points(decoded)
    min_x = min(x for x, _ in points)
    max_x = max(x for x, _ in points)
    min_y = min(y for _, y in points)
    max_y = max(y for _, y in points)
    bbox = [min_x, min_y, max_x + 1, max_y + 1]
    sole = anchor[1] - max_y
    top = (anchor[1] - min_y) * scale
    bottom = (anchor[1] - max_y) * scale
    height_world = top - bottom
    splits = [bottom + height_world * k / bands for k in range(bands + 1)]
    envelope = [measured_box(decoded, anchor, scale, lo, hi, ground=index == 0)
                for index, (lo, hi) in enumerate(zip(splits, splits[1:]))]

    frame = dict(width=width, height=height, anchorX=anchor[0], anchorY=anchor[1], scale=scale)
    manifest_frame = dict(frame)
    if pose in VISIBLE_BOUNDS:
        manifest_frame['visibleBounds'] = bbox
    manifest.setdefault('angelika', [])
    if len(manifest['angelika']) <= pose:
        assert len(manifest['angelika']) == pose
        manifest['angelika'].append(manifest_frame)
    else:
        assert manifest['angelika'][pose] == manifest_frame, f'manifest entry {pose} drifted'
    records.append(dict(
        key='angelika', index=pose, id=f'angelika-{name}',
        source=f'handoff/fighters/angelika/base-v1/{relative}',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/angelika-{pose}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        registration=frame, rgba_matches_source=True,
        bbox=bbox, sole_above_anchor=sole, envelope=envelope,
    ))

assert len(manifest['angelika']) == len(EXPORTS)
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
ledger_path.write_text(json.dumps(records, indent=2) + '\n')
print('Angelika base kit: twelve pinned sources certified, lossless WebP pixel-exact,')
print('manifest entries 0..11 registered and measured envelopes recorded.')
