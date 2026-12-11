"""Exports the approved campaign Officer reaction poses to the runtime cels.

Source of truth: handoff/precinct-graphics/base-states at revision
6aab536fc014e29ba35792f5223b508910988889, certified by its SHA256SUMS. The
owner kept hit B and the fall/ground A pair with the final palette. The three
exact RGBA PNGs (hurt on the shared 452x590 canvas, falling and down on the
wider 640x590 canvases that carry the body going down and back, shared anchor
(226, 570), source faces left) become lossless officer-14..16.webp: hurt,
falling, down. They share the idle anchor and the approved Officer scale
1.07, and the falling and grounded canvases keep their full width around the
same anchor, so the drawn fall-back stays inside the drawing. Re-running is
idempotent: every assertion must hold again. The crouch and guard cels of the
same handoff stay owned by export_runtime.py (#599).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/base-states'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'

SOURCE_REVISION = '6aab536fc014e29ba35792f5223b508910988889'
ANCHOR = (226, 570)
SCALE = 1.07
STAND_CANVAS = (452, 590)
FALL_CANVAS = (640, 590)
BASE = 14
# Approved order of the handoff: hit B, then the fall/ground A pair.
EXPORTS = [
    ('hurt', 14, STAND_CANVAS),
    ('falling', 15, FALL_CANVAS),
    ('down', 16, FALL_CANVAS),
]


def measured_bbox(im):
    """Alpha extent at the registration's 128 threshold, compared against registration.json."""
    box = im.getchannel('A').point(lambda p: 255 if p >= 128 else 0).getbbox()
    return [box[0], box[1], box[2], box[3]]


sums = dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)
registration = json.loads((source_dir / 'registration.json').read_text())
assert tuple(registration['anchor']) == ANCHOR, 'registration drifted'
assert registration['scale'] == SCALE and registration['facing'] == 'left', 'registration drifted'
for name, _, canvas in EXPORTS:
    entry = registration['frames'][name]
    assert entry['width'] == canvas[0] and entry['height'] == canvas[1], 'registration drifted'
    digest = hashlib.sha256((source_dir / entry['file']).read_bytes()).hexdigest()
    assert sums[entry['file']] == digest, entry['file']

manifest = json.loads(manifest_path.read_text())
assert len(manifest['officer']) >= BASE, 'the officer set must already carry the base states before this export'
existing = json.loads(json.dumps(manifest['officer']))

records = []
for name, pose, canvas in EXPORTS:
    entry = registration['frames'][name]
    source = source_dir / entry['file']
    original = Image.open(source).convert('RGBA')
    assert original.size == canvas
    frame = dict(width=canvas[0], height=canvas[1], anchorX=ANCHOR[0], anchorY=ANCHOR[1], scale=SCALE)
    target = runtime_dir / f'officer-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # The registration pins the silhouette: the measured alpha extent of every
    # reaction cel matches the declared bbox, so the feet and the grounded
    # body stay on the shared anchor at their approved reach.
    assert measured_bbox(decoded) == entry['bbox'], f'{name} bbox drifted'
    if len(manifest['officer']) <= pose:
        manifest['officer'].append(frame)
    else:
        assert manifest['officer'][pose] == frame, f'manifest entry {pose} drifted'
    records.append(dict(key='officer', index=pose, id=f'officer-{name}',
                        source=f'handoff/precinct-graphics/base-states/{entry["file"]}',
                        source_revision=SOURCE_REVISION, source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                        runtime=f'public/art/fight/officer-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=dict(frame), rgba_matches_source=True,
                        bbox=entry['bbox'], approvedVariant=entry['approvedVariant']))

assert len(manifest['officer']) == BASE + len(EXPORTS)
# The idle, walk C, shot B and base state registrations stay untouched.
assert manifest['officer'][:BASE] == existing[:BASE]
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')

# The reaction records join the export ledger: this script's entries are
# refreshed in place and the other exports are preserved.
ledger_path = root / 'runtime-assets.json'
try:
    ledger = json.loads(ledger_path.read_text())
except FileNotFoundError:
    ledger = []
owned = {pose for _, pose, _ in EXPORTS}
records.extend(record for record in ledger if record.get('index') not in owned)
records.sort(key=lambda record: record['index'])
ledger_path.write_text(json.dumps(records, indent=1) + '\n')
print('Officer reactions: three sources certified, lossless WebP pixel-exact,')
print(f'bboxes match the registration, manifest entries {BASE}..{BASE + len(EXPORTS) - 1} appended')
