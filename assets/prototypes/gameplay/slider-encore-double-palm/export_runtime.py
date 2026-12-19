"""Export the Slider's approved standing double-palm Encore to the fight runtime.

The encore-double-palm handoff at d57ca5965e9e31cb68f32980420004f8aa4fcd63 pins
the owner-selected two-handed «На бис» heavy punch: the listening windup, the
short committed step and the one simultaneous double-palm contact. All five
runtime cels re-use the staged kit's own registration line — the stance-A anchor
(263.22, 903) at source scale 0.36 — so the clip composes with the #944 base kit
and the #947 jabs at the handoff's pose-to-pose ratios, and the one common x2.0
world-scale calibration already applied to the whole kit (#947) stays the only
factor: the encore cels measure at 0.72 effective with no second calibration.

The five approved cels become pixel-exact lossless WebP as slider-encore-0..4
(listen2, double-drive, double-hit, double-release, double-recover). Every
record carries decoded RGBA/alpha hashes, measured silhouette bands in both
facings, the calibrated one-palm-merged contact zone of the sole hit cel, and
the measured drawn step the runtime root travel must match. Grants, input and
CPU selection stay out of this art slice (#962 wires them).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/encore-double-palm'
base_kit_registration_path = project / 'handoff/fighters/slider/base-kit-v2/registration.json'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'd57ca5965e9e31cb68f32980420004f8aa4fcd63'
# The staged kit's one common world-scale factor (#947); the encore keeps it,
# so no second calibration is introduced and the cels measure at 0.72.
CALIBRATION = 2.0
# The real registered Boxer's face zone and standing torso band heights, which
# the double-palm band must read against.
BOXER_FACE = {'left': 10, 'bottom': 500, 'right': 50, 'top': 555}
# The pose order of the five-cel set; the clip identity stays stable.
SET_ORDER = ['listen2', 'double-drive', 'double-hit', 'double-release', 'double-recover']
CLIP_LABEL = 'the standing double-palm heavy punch'
BAND_EDGES = [0, 140, 320, 480]
# The sole band the drawn step reads from: the lead boot's own contact rows.
SOLE_BAND = (4.0, 26.0)

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_kit_registration = json.loads(base_kit_registration_path.read_text())
records = []


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def alpha_bbox(im: Image.Image) -> list:
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 1]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for _, y in points) + 1]


def transparent_count(im: Image.Image) -> int:
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


def last_solid_row(im: Image.Image) -> int:
    """The lowest row with a solid pixel: the approved sole measure of the base kit."""
    alpha = im.getchannel('A')
    width, height = im.size
    return max(y for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128)


def measured_box(im: Image.Image, anchor, scale, lo, hi):
    """Alpha extent of one world-height band, in the local facing-right convention.

    The Slider kit draws right-facing, so the source-right side is the drawing's
    front: forward is (x - anchor), up is positive — the same local convention
    the staged #944 tables and the world facing map keep.
    """
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    xs = []
    for y in range(height):
        h = (ay - y) * scale
        if lo <= h < hi:
            row = [(x - ax) * scale for x in range(width) if alpha.getpixel((x, y)) >= 1]
            if row:
                xs += [min(row), max(row) + scale]
    assert xs, f'empty hurt band {lo}..{hi}'
    return dict(left=round(min(xs), 1), bottom=round(lo, 1), right=round(max(xs), 1), top=round(hi, 1))


def pose_bounds(bbox, anchor, scale):
    """Measured whole-silhouette extents around the root, in both facings."""
    front = round((bbox[2] - anchor[0]) * scale, 1)
    back = round((anchor[0] - bbox[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def visible_matches_source(source: Image.Image, decoded: Image.Image) -> bool:
    """The approved runtime compares equal on every drawn pixel and the full alpha channel."""
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


def verify_source(name: str):
    """The pinned cel is hydrated, hash-exact against the handoff inventory, and opened."""
    source = handoff / 'poses' / f'{name}.png'
    relative = f'handoff/fighters/slider/encore-double-palm/poses/{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{relative} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{relative} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def contact_zone(item: dict, scale: float) -> dict:
    """The calibrated one-palm-merged contact zone of the sole hit cel.

    Both visible palms share one blow, so the zone merges the handoff's two
    hand contact points — high and low — into the single vertical strip the
    shared contact resolution reads once: one execution, one guard outcome,
    one damage event, one hitstop and one opponent reaction.
    """
    ax, ay = item['anchor']
    points = [item['handContactPoints']['high'], item['handContactPoints']['low']]
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round((ay - max(ys)) * scale, 1),
        top=round((ay - min(ys)) * scale, 1),
        sourcePoints=points,
    )


def sole_band_front(im: Image.Image, anchor, scale, band=SOLE_BAND) -> float:
    """The forward-most solid pixel of the lead boot inside the sole band, in world px."""
    ax, ay = anchor
    width, height = im.size
    alpha = im.getchannel('A')
    best = None
    for y in range(height):
        h = (ay - y) * scale
        if band[0] <= h <= band[1]:
            row = [x for x in range(width) if alpha.getpixel((x, y)) >= 1]
            if row:
                value = (max(row) - ax) * scale
                best = value if best is None else max(best, value)
    assert best is not None, 'empty sole band'
    return round(best, 1)


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    # The clip rides the base kit's own registration line, scaled once by the
    # kit's existing calibration; the handoff pins both on every frame.
    scale = round(item['scale'] * CALIBRATION, 6)
    assert (ax, ay) == tuple(base_kit_registration['frames']['idle-a']['anchor']), \
        f'{name}: the clip keeps the base kit anchor'
    assert item['scale'] == base_kit_registration['frames']['idle-a']['scale'], \
        f'{name}: the clip keeps the provisional source scale of the kit'
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'slider-encore-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert sole <= 1, f'{name}: the approved anchor keeps the feet on the ground line'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderEncore', index=index, id=f'slider-encore-{name}', pose=name,
        source=f'handoff/fighters/slider/encore-double-palm/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-encore-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
    )
    if 'handContactPoints' in item:
        record['contact'] = contact_zone(item, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The sole hit cel carries the one merged palm contact; every other cel is
# preparation, release or recovery and stays inactive.
hit_records = [record for record in records if 'contact' in record]
assert len(hit_records) == 1, 'the sole contact pose carries the merged palm zone'
hit = hit_records[0]
assert hit['pose'] == 'double-hit', 'double-hit is the sole contact pose'

# The double-palm band reads against the real registered Boxer: the top of the
# band reaches the registered face heights while the low palm covers the chest,
# and the calibrated forward extent passes the approved jab reach.
assert BOXER_FACE['bottom'] <= hit['contact']['top'], \
    f"the palm band top {hit['contact']['top']} must reach the Boxer face band {BOXER_FACE['bottom']}..{BOXER_FACE['top']}"
assert hit['contact']['bottom'] < BOXER_FACE['bottom'], 'the low palm keeps the chest band below the face'
assert hit['contact']['right'] > 240, 'the double palm reaches forward of the root'

# The drawn step the runtime root travel must match: the lead boot's sole-band
# front advances from the listening stance to the committed contact pose.
listen_front = sole_band_front(Image.open(handoff / 'poses/listen2.png').convert('RGBA'),
                               frames['listen2']['anchor'], CALIBRATION * frames['listen2']['scale'])
hit_front = sole_band_front(Image.open(handoff / 'poses/double-hit.png').convert('RGBA'),
                            frames['double-hit']['anchor'], CALIBRATION * frames['double-hit']['scale'])
drawn_step = round(hit_front - listen_front, 1)
assert 45 <= drawn_step <= 60, f'the drawn step {drawn_step} must stay a short committed advance'

# The planted rear support: the rear boot's back edge at the sole band stays
# within the pivot tolerance across the whole clip, so the drawn step pivots
# around the rear foot instead of sliding it. The lead boot's trailing heel may
# cross behind the anchor in the deep lunge, so the back edge is the witness.
rear_edges = []
for name in SET_ORDER:
    im = Image.open(handoff / 'poses' / f'{name}.png').convert('RGBA')
    item = frames[name]
    ax, ay = item['anchor']
    scale = item['scale'] * CALIBRATION
    alpha = im.getchannel('A')
    width, height = im.size
    best = None
    for y in range(height):
        h = (ay - y) * scale
        if SOLE_BAND[0] <= h <= SOLE_BAND[1]:
            row = [x for x in range(width) if alpha.getpixel((x, y)) >= 1 and (x - ax) * scale < -60]
            if row:
                value = (min(row) - ax) * scale
                best = value if best is None else min(best, value)
    assert best is not None, f'{name}: empty rear sole band'
    rear_edges.append(round(best, 1))
assert max(rear_edges) - min(rear_edges) <= 20, \
    f'the rear boot stays the planted pivot across the clip, spread {max(rear_edges) - min(rear_edges)}'

# The re-used idle-a is the base kit's own drawing: identical pinned bytes.
idle_digest = sha256(project / 'handoff/fighters/slider/base-kit-v2/poses/idle-a.png')
assert idle_digest == sha256(handoff / 'poses/idle-a.png'), 'the encore idle-a re-uses the kit idle-a bytes'
assert idle_digest == sums['poses/idle-a.png']

# Splice the geometry table and the catalog move on their exact single lines.
combat_lines = combat_path.read_text().splitlines()
encore_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the heavy punch (#962), calibrated in the real
# fight: damage, push, hitstun, hitstop and the reaction sit above both jabs,
# and the advance carries the measured drawn step through the drive and holds
# it through the recovery.
ENCORE_MOVE = dict(
    damage=16, level='mid', push=45, hitstun=0.42, stop=[0.06, 0.09], reaction='heavy', lift=0,
    advance=[0, round(drawn_step / 2, 1), drawn_step, drawn_step, drawn_step],
    cels=[
        dict(phase='windup', duration=0.24, pose=0, hit=[], hurt=encore_bands[0]),
        dict(phase='windup', duration=0.11, pose=1, hit=[], hurt=encore_bands[1]),
        # The catalog strike zone is the plain box; the source points stay in the ledger.
        dict(phase='active', duration=0.07, pose=2,
             hit=[{key: hit['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=encore_bands[2]),
        dict(phase='recovery', duration=0.09, pose=3, hit=[], hurt=encore_bands[3]),
        dict(phase='recovery', duration=0.42, pose=4, hit=[], hurt=encore_bands[4]),
    ],
)
move_line = '    ' + json.dumps({'sliderEncore': ENCORE_MOVE}, separators=(',', ':'))[1:-1] + ','

already = [index for index, line in enumerate(combat_lines) if '"sliderEncore"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderEncore lines'
    assert json.loads(combat_lines[already[0]].strip().rstrip(',').split(':', 1)[1]) == encore_bands, \
        'the spliced geometry table drifted from the ledger'
    spliced = json.loads(combat_lines[already[1]].strip().rstrip(',').split(':', 1)[1])
    assert spliced == ENCORE_MOVE, 'the spliced catalog move drifted from the export'
else:
    geometry_prefix = '    "sliderEncore": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(encore_bands, separators=(',', ':')) + ',')
    # The move joins the catalog before the first jab line, so the trailing
    # comma of the existing last entry stays untouched.
    jab_left = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderJabLeft"'))
    combat_lines.insert(jab_left, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderEncore'] == encore_bands, 'sliderEncore geometry drifted'
    assert combat['moves']['sliderEncore'] == ENCORE_MOVE, 'the sliderEncore move drifted'

# The manifest gains the five new frames; the staged sliderJabReact block
# closes the file, so the new set splices before the file close.
encore_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged sliderJabReact block closes the manifest file'
if not any(line.startswith('  "sliderEncore": [') for line in lines):
    body = '  "sliderEncore": ' + json.dumps(encore_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderEncore'] == encore_frames, 'sliderEncore manifest entries drifted'
for frame in manifest['sliderEncore']:
    assert frame['scale'] == round(0.36 * CALIBRATION, 6), 'the encore rides the kit calibration'

# The ledger: the five certified cels plus the pinned preview staging record.
timeline = registration['previewTimeline']
staging = dict(
    key='previewStaging', id='slider-encore-preview', source='handoff/fighters/slider/encore-double-palm/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, provisional_scale=frames['listen2']['scale'],
                     approved=hit['contact'],
                     drawnStep=dict(listenSoleFront=listen_front, hitSoleFront=hit_front, step=drawn_step,
                                    advance=ENCORE_MOVE['advance']),
                     rearSoleFrontSpread=round(max(rear_edges) - min(rear_edges), 1),
                     boxerFace=BOXER_FACE),
    gif=dict(game_speed='handoff/fighters/slider/encore-double-palm/encore-double-palette.gif',
             slow='handoff/fighters/slider/encore-double-palm/encore-double-slow.gif',
             frame_review='handoff/fighters/slider/encore-double-palm/frame-review.jpg',
             appearance_review='handoff/fighters/slider/encore-double-palm/appearance-review.jpg',
             appearance_check='handoff/fighters/slider/encore-double-palm/appearance-check.json',
             game_speed_sha256=sums['encore-double-palette.gif'], slow_sha256=sums['encore-double-slow.gif']),
    clips=dict(sliderEncore=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderEncore',
                                 indices=list(range(len(SET_ORDER))))),
    schedule=[dict(pose=entry['pose'], ms=entry['durationMs'], label=entry['label'],
                   defender=entry['defender'], impact=entry['pose'] == 'double-hit' and entry['durationMs'] == 70,
                   index=None if entry['pose'] == 'idle-a' else SET_ORDER.index(entry['pose']))
              for entry in timeline],
    supports=dict(soleRowToleranceWorld=1, rearPivotToleranceWorld=20, verified=True),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider Encore: five approved cels certified (pixel-exact lossless WebP) at the staged kit calibration,')
print(f'sole lines on the shared ground anchor, drawn step {drawn_step} world px measured for the runtime advance,')
print('the merged palm contact calibrated on the sole hit cel, and the preview schedule exported')
