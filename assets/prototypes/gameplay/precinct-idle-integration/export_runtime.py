"""Exports the approved campaign Officer idle C to the runtime two-cel strip.

Source of truth: handoff/precinct-graphics/idle-c at revision
d79212f9225d24ac123ffe9a4d286812ace8d9fa, certified by its SHA256SUMS. The two
exact RGBA PNGs (452x590, anchor (226, 570), source faces left) become lossless officer-0.webp and
officer-1.webp at the walk C preview scale 1.07, the same scale the approved walk
cycle uses so a walk/idle transition never jumps size. The runtime manifest
registers both cels; the measured idle hurt envelope lives in combat-data.json. Re-running is
idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/idle-c'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'd79212f9225d24ac123ffe9a4d286812ace8d9fa'
CANVAS = (452, 590)
ANCHOR = (226, 570)
SCALE = 1.07
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
SOURCES = ['frames/c-1.png', 'frames/c-3.png']
# Measured alpha envelopes of legs / torso / head across both cels, in the
# combat-local convention (forward positive, up positive, feet at 0).
HURT = [
    dict(left=-173.3, bottom=0, right=166.9, top=192.6),
    dict(left=-143.4, bottom=192.6, right=159.4, top=481.5),
    dict(left=-78.1, bottom=481.5, right=62.1, top=558.5),
]

sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert combat['geometry']['officer'] == HURT, 'the measured idle hurt envelope drifted'

records = []
for index, relative in enumerate(SOURCES):
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'officer-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # The approved sole support: the lowest alpha sits within 5 px of the anchor.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert ANCHOR[1] - 5 <= lowest <= ANCHOR[1], f'{relative} sole at {ANCHOR[1] - lowest}px above the anchor'
    if len(manifest['officer']) <= index:
        manifest['officer'].append(FRAME)
    else:
        assert manifest['officer'][index] == FRAME, f'manifest entry {index} drifted'
    records.append(dict(key='officer', index=index,
                        source=f'handoff/precinct-graphics/idle-c/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/officer-{index}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest))

assert manifest['officer'][:2] == [FRAME, FRAME], 'the two idle cels stay the first two Officer drawings'
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Officer idle C: two sources certified, lossless WebP pixel-exact, manifest and runtime-assets.json updated')
