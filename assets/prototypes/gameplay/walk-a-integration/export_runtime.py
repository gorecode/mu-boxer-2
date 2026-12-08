"""Exports the approved worker walk A «Ровный шаг» frames to the runtime WebP strip.

Source of truth: handoff/worker-graphics/walk-a/ at revision
60199247fa6e0e28a3dea9cb90997db0ff311f8b, certified by its SHA256SUMS. The six exact
PNGs become lossless worker-21..26.webp (canvas 760x650, anchor (390, 610), scale 1,
source faces left), the manifest gains the six entries, pose-bound hurt and face zones
are measured from the alpha silhouettes into combat-data.json, and runtime-assets.json
locks every hash. Re-running is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/worker-graphics/walk-a'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '60199247fa6e0e28a3dea9cb90997db0ff311f8b'
BASE = 21
ANCHOR = (390, 610)
CANVAS = (760, 650)
FRAME = dict(width=CANVAS[0], height=CANVAS[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=1)
# Approved registration table: the directed ground distance each pose covers.
PHASES = [(0, 54), (54, 130), (130, 188), (188, 254), (254, 333), (333, 376)]


def local_box(im, band, margin=3):
    """Alpha extent of one vertical band as a combat-local box (facing +1, up positive)."""
    ax, ay = ANCHOR
    px = im.getchannel('A').load()
    xs = []
    for h in range(*band):
        y = ay - h
        if y < 0:
            break
        row = [ax - x for x in range(CANVAS[0]) if px[x, y] >= 128]
        if row:
            xs += [min(row), max(row)]
    return dict(left=min(xs) - margin, bottom=band[0], right=max(xs) + margin, top=band[1])


# Measured alpha silhouettes: legs / torso / head+shoulders(+shovel) bands per frame,
# then the semantic face zone at the forward part of the head (face.worker.2 pattern).
HURT_BANDS = {1: (235, 405), 2: (231, 406), 3: (242, 403), 4: (242, 412), 5: (207, 408), 6: (260, 403)}
HEAD_TOP = {1: 559, 2: 554, 3: 554, 4: 560, 5: 559, 6: 555}


def measured_zones(im, index):
    legs_top, torso_top = HURT_BANDS[index]
    head_top = HEAD_TOP[index]
    hurt = [local_box(im, (0, legs_top)), local_box(im, (legs_top, torso_top)),
            local_box(im, (torso_top, head_top))]
    front = local_box(im, (max(0, head_top - 40), head_top), margin=0)['right']
    face = [dict(left=front - 12, bottom=head_top - 61, right=front + 28, top=head_top - 6)]
    return hurt, face


# Certified source hashes, cross-checked against SHA256SUMS before anything is written.
sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)

manifest = json.loads(manifest_path.read_text())
assert len(manifest['worker']) in (BASE, BASE + 6), 'unexpected worker strip length'
combat = json.loads(combat_path.read_text())
fresh_hurt = fresh_face = ''

records = []
for index in range(6):
    pose = BASE + index
    source = source_dir / f'pose-{index + 1}.png'
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[f'pose-{index + 1}.png'] == digest, source
    original = Image.open(source).convert('RGBA')
    assert original.size == CANVAS
    target = runtime_dir / f'worker-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Sole support: the lowest alpha of every frame sits within 5 px of the anchor,
    # so the walked figure keeps its arena floor between drawings.
    alpha = decoded.getchannel('A').load()
    lowest = max(y for y in range(CANVAS[1]) for x in range(CANVAS[0]) if alpha[x, y] >= 128)
    assert ANCHOR[1] - 5 <= lowest <= ANCHOR[1], f'pose {index + 1} sole at {ANCHOR[1] - lowest}px above the anchor'
    if len(manifest['worker']) <= pose:
        manifest['worker'].append(FRAME)
    else:
        assert manifest['worker'][pose] == FRAME, f'manifest entry {pose} drifted'
    hurt, face = measured_zones(decoded, index + 1)
    fresh = str(pose) not in combat['geometry']['worker']
    if fresh:
        combat['geometry']['worker'][str(pose)] = hurt
        combat['geometry']['face']['worker'][str(pose)] = face
    else:
        assert combat['geometry']['worker'][str(pose)] == hurt, f'hurt zone {pose} drifted'
        assert combat['geometry']['face']['worker'][str(pose)] == face, f'face zone {pose} drifted'
    records.append(dict(key='worker', index=pose, id=f'worker-walk-a-pose-{index + 1}',
                        source=f'handoff/worker-graphics/walk-a/pose-{index + 1}.png',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'public/art/fight/worker-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=FRAME, rgba_matches_source=True,
                        sole_above_anchor=ANCHOR[1] - lowest,
                        phase=PHASES[index]))
    fresh_hurt += ((',' if fresh_hurt else '') + f'"{pose}":' + json.dumps(hurt, separators=(',', ':'))) if fresh else ''
    fresh_face += ((',' if fresh_face else '') + f'"{pose}":' + json.dumps(face, separators=(',', ':'))) if fresh else ''

assert len(manifest['worker']) == BASE + 6
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')


def splice(text, anchor, additions):
    """Appends pose entries into a single-line pose map: right after its last entry's array close."""
    assert text.count(anchor) == 1, 'pose map anchor is not unique'
    head, tail = anchor[:anchor.index(']') + 1], anchor[anchor.index(']') + 1:]
    return text.replace(anchor, head + ',' + additions + tail)


text = combat_path.read_text()
if fresh_hurt:
    # The certified last boxes of the two worker pose maps (pose 20) anchor the splice.
    text = splice(text, '{"left":-94,"bottom":390,"right":140,"top":530}]},', fresh_hurt)
    text = splice(text, '{"left":4,"bottom":445,"right":70,"top":512}]},', fresh_face)
combat_path.write_text(text)

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('walk A: six sources certified, lossless WebP pixel-exact, soles within 5px of the anchor,')
print('hurt/face zones measured, manifest and runtime-assets.json updated')
