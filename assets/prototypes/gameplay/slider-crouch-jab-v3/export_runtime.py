"""Export the Slider's approved crouching rock-horns jab to the fight runtime.

The crouch-jab-v3 handoff at 23f746c594a06325edcec5c1be5f2e387334f0dc pins the
owner-selected one grounded light punch from the crouch: the held crouch, the
short preparation, the straight rock-horns contact of the anatomical right arm
and the recovery back into the crouch. All four drawings ride the kit's own
crouch registration line — the anchor (467.26, 1410) at source scale 0.17, the
same line the #944 base kit's crouch cel keeps — so the clip composes with the
staged kit and both standing attacks at the handoff's pose-to-pose ratios, and
the one common x2.0 world-scale calibration already applied to the whole kit
(#947) stays the only factor: the cels measure at 0.34 effective with no second
calibration. The pinned crouch cel is byte-identical to the base kit's own
crouch drawing, so the runtime set re-uses the certified kit encoding instead
of a second copy.

The three approved cels become pixel-exact lossless WebP as
slider-crouch-jab-1..3 (prep, hit, recover) and the reused crouch joins as
slider-crouch-jab-0 with the kit's own bytes. Every record carries decoded
RGBA/alpha hashes, measured silhouette bands in both facings and the calibrated
merged horn-tip contact zone of the sole hit cel: the declared contact point is
the upper horn tip, and the zone merges the visible upper and lower horn tips
of the same striking hand into one strip the shared contact resolution reads
once — one execution, one guard outcome, one damage event, one hitstop and one
opponent reaction. Grants, input and CPU selection stay out of this art slice
(#964 wires the Down + Light route; CPU selection is #965).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import shutil

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/crouch-jab-v3'
base_kit_ledger_path = project / 'assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json'
kit_runtime = project / 'scene-lab/public/art/fight/slider-5.webp'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '23f746c594a06325edcec5c1be5f2e387334f0dc'
# One common world-scale factor (#947); the crouch-jab cels keep the kit's own
# provisional 0.17 crouch line, so they measure at 0.34 with no second factor.
CALIBRATION = 2.0
# The pose order of the four-cel set: the reused kit crouch, then the approved
# prep, hit and recover. The runtime move plays prep -> hit -> recover from the
# held crouch; the crouch cel joins the set so the registered sequence and the
# viewer carry the whole declared chain.
SET_ORDER = ['crouch', 'prep', 'hit', 'recover']
REUSED = 'crouch'
CLIP_LABEL = 'the crouching rock-horns jab'
BAND_EDGES = [0, 140, 320, 480]
# The declared contact point of the sole hit cel, in pose pixels: the upper
# horn tip. The two horn bands separate around the wrist gap the drawing keeps
# between the raised index and the lowered pinky.
CONTACT = (1280, 350)
HORN_WINDOW = 35
UPPER_BAND = (CONTACT[1] - 50, CONTACT[1] + 45)
LOWER_BAND = (CONTACT[1] + 85, CONTACT[1] + 130)
# The planted-support tolerance of the kit: the sole line sits on the anchor row.
SOLE_TOLERANCE_WORLD = 1.0

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip().lstrip('./')] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_kit_records = json.loads(base_kit_ledger_path.read_text())
kit_crouch = next(record for record in base_kit_records
                  if record.get('runtime') == 'scene-lab/public/art/fight/slider-5.webp')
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
    relative = f'handoff/fighters/slider/crouch-jab-v3/poses/{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{relative} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{relative} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def horn_zone(im: Image.Image, scale: float) -> dict:
    """The calibrated merged horn-tip contact zone of the sole hit cel.

    The declared contact point is the upper horn tip of the rock-horns hand.
    The zone merges the visible upper and lower horn tips of the same striking
    hand into one strip: the pixels forward of the declared point minus the
    horn window, inside the two horn bands the wrist gap separates, take one
    union box — one execution, one guard outcome, one damage event.
    """
    ax, ay = frames['hit']['anchor']
    alpha = im.getchannel('A')
    width, height = im.size
    window_left = CONTACT[0] - HORN_WINDOW
    points = [(x, y) for y in range(*UPPER_BAND) for x in range(window_left, width)
              if alpha.getpixel((x, y)) >= 128]
    points += [(x, y) for y in range(*LOWER_BAND) for x in range(window_left, width)
               if alpha.getpixel((x, y)) >= 128]
    assert points, 'the declared horn bands carry no visible fingers'
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round((ay - (max(ys) + 1)) * scale, 1),
        top=round((ay - min(ys)) * scale, 1),
        sourcePoints=[CONTACT],
        upperHorn=[min(x for x, y in points if y < LOWER_BAND[0]),
                   min(y for x, y in points if y < LOWER_BAND[0]),
                   max(x for x, y in points if y < LOWER_BAND[0]),
                   max(y for x, y in points if y < LOWER_BAND[0])],
        lowerHorn=[min(x for x, y in points if y >= LOWER_BAND[0]),
                   min(y for x, y in points if y >= LOWER_BAND[0]),
                   max(x for x, y in points if y >= LOWER_BAND[0]),
                   max(y for x, y in points if y >= LOWER_BAND[0])],
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    # The clip rides the kit's crouch registration line, scaled once by the
    # kit's existing calibration; the handoff pins both on every frame.
    scale = round(item['scale'] * CALIBRATION, 6)
    assert (ax, ay) == tuple(frames[REUSED]['anchor']), f'{name}: the clip keeps the crouch anchor'
    assert item['scale'] == frames[REUSED]['scale'], f'{name}: the clip keeps the provisional crouch scale'
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'slider-crouch-jab-{index}.webp'
    if name == REUSED:
        # The pinned crouch is byte-identical to the certified kit cel: the
        # runtime re-uses the kit encoding instead of a second lossless copy.
        assert digest == kit_crouch['source_sha256'], 'the reused crouch is the kit crouch bytes'
        assert sha256(kit_runtime) == kit_crouch['runtime_sha256'], 'the kit crouch cel is the certified encoding'
        shutil.copyfile(kit_runtime, target)
    else:
        original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    if name != REUSED:
        assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
        assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert sole <= SOLE_TOLERANCE_WORLD, f'{name}: the approved anchor keeps the feet on the ground line'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key='sliderCrouchJab', index=index, id=f'slider-crouch-jab-{name}', pose=name,
        source=f'handoff/fighters/slider/crouch-jab-v3/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-crouch-jab-{index}.webp',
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
    if name == REUSED:
        record['reused_from'] = dict(runtime=kit_crouch['runtime'], ledger='assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json',
                                     id=kit_crouch['id'], source_revision=kit_crouch['source_revision'])
    if name == 'hit':
        record['contact'] = horn_zone(original, scale)
    return record


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The sole hit cel carries the one merged horn zone; every other cel is the
# reused crouch, the preparation or the recovery and stays inactive.
hit_records = [record for record in records if record['pose'] == 'hit']
assert len(hit_records) == 1, 'the sole contact pose carries the merged horn zone'
hit = hit_records[0]

# The horn band reads against the real registered Boxer: the visible horn tips
# land on the standing torso band the two face jabs sit above, and the forward
# extent passes the approved reach the handoff pins.
assert 320 < hit['contact']['bottom'] < hit['contact']['top'] < 480, \
    f"the horn band {hit['contact']['bottom']}..{hit['contact']['top']} must ride the standing torso band"
assert hit['contact']['right'] > 240, 'the rock horns reach forward of the root'
assert hit['contact']['right'] > 276, 'the declared contact front rides the calibrated reach'

# The planted rear support across the whole clip: the rear boot's back edge at
# the sole band stays within the pivot tolerance, so the jab stays grounded
# with no forward displacement.
SOLE_BAND = (4.0, 26.0)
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
front_edges = []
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
            row = [x for x in range(width) if alpha.getpixel((x, y)) >= 1 and (x - ax) * scale > 60]
            if row:
                value = (max(row) - ax) * scale
                best = value if best is None else max(best, value)
    assert best is not None, f'{name}: empty front sole band'
    front_edges.append(round(best, 1))

# Splice the geometry table and the catalog move on their exact single lines.
combat_lines = combat_path.read_text().splitlines()
jab_bands = [record['hurt'] for record in records]
# Provisional combat tuning of the crouching light (#964): the same light class
# as the standing jabs with the GIF-aligned runtimes, damage at the right jab
# and no forward displacement. The guard level follows the contact geometry the
# approved art pins: the horn band rides the standing torso band, so the shared
# mid rule applies — a standing guard holds it and a crouched target below the
# horn line ducks under it — the same contract the approved Encore keeps; the
# sibling crouching lights use the low rule because their arts strike below the
# guard line, which this drawing does not.
CROUCH_JAB_MOVE = dict(
    damage=10, level='mid', push=22, hitstun=0.34, stop=[0.04, 0.065], reaction='light', lift=0,
    cels=[
        dict(phase='windup', duration=0.07, pose=1, hit=[], hurt=jab_bands[1]),
        dict(phase='active', duration=0.06, pose=2,
             hit=[{key: hit['contact'][key] for key in ('left', 'bottom', 'right', 'top')}],
             hurt=jab_bands[2]),
        dict(phase='recovery', duration=0.09, pose=3, hit=[], hurt=jab_bands[3]),
    ],
)
move_line = '    ' + json.dumps({'sliderCrouchJab': CROUCH_JAB_MOVE}, separators=(',', ':'))[1:-1] + ','

already = [index for index, line in enumerate(combat_lines) if '"sliderCrouchJab"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderCrouchJab lines'
    assert json.loads(combat_lines[already[0]].strip().rstrip(',').split(':', 1)[1]) == jab_bands, \
        'the spliced geometry table drifted from the ledger'
    spliced = json.loads(combat_lines[already[1]].strip().rstrip(',').split(':', 1)[1])
    assert spliced == CROUCH_JAB_MOVE, 'the spliced catalog move drifted from the export'
else:
    geometry_prefix = '    "sliderCrouchJab": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(jab_bands, separators=(',', ':')) + ',')
    # The move joins the catalog before the first standing jab line, so the
    # trailing comma of the existing last entry stays untouched.
    jab_left = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderJabLeft"'))
    combat_lines.insert(jab_left, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderCrouchJab'] == jab_bands, 'sliderCrouchJab geometry drifted'
    assert combat['moves']['sliderCrouchJab'] == CROUCH_JAB_MOVE, 'the sliderCrouchJab move drifted'

# The manifest gains the four new frames; the staged sliderEncore block closes
# the file, so the new set splices before the file close.
jab_frames = [record['registration'] for record in records]
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged sliderEncore block closes the manifest file'
if not any(line.startswith('  "sliderCrouchJab": [') for line in lines):
    body = '  "sliderCrouchJab": ' + json.dumps(jab_frames, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderCrouchJab'] == jab_frames, 'sliderCrouchJab manifest entries drifted'
for frame in manifest['sliderCrouchJab']:
    assert frame['scale'] == round(0.17 * CALIBRATION, 6), 'the clip rides the kit crouch calibration'
assert manifest['sliderCrouchJab'][0] == kit_crouch['registration'], 'the reused cel keeps the kit crouch registration'

# The ledger: the four certified cels plus the pinned preview staging record.
timeline = registration['previewTimeline']
staging = dict(
    key='previewStaging', id='slider-crouch-jab-preview', source='handoff/fighters/slider/crouch-jab-v3/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION, provisional_scale=frames[REUSED]['scale'],
                     approved=hit['contact'], declaredContact=CONTACT,
                     hornRule=dict(window=HORN_WINDOW, upperBand=list(UPPER_BAND), lowerBand=list(LOWER_BAND)),
                     rearSoleFrontSpread=round(max(rear_edges) - min(rear_edges), 1),
                     frontSoleFrontSpread=round(max(front_edges) - min(front_edges), 1)),
    gif=dict(game_speed='handoff/fighters/slider/crouch-jab-v3/crouch-jab.gif',
             slow='handoff/fighters/slider/crouch-jab-v3/crouch-jab-slow.gif',
             frame_review='handoff/fighters/slider/crouch-jab-v3/contact-sheet.jpg',
             reach_review='handoff/fighters/slider/crouch-jab-v3/reach-comparison.jpg',
             game_speed_sha256=sums['crouch-jab.gif'], slow_sha256=sums['crouch-jab-slow.gif']),
    clips=dict(sliderCrouchJab=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderCrouchJab',
                                    indices=list(range(len(SET_ORDER))))),
    schedule=[dict(pose=entry['pose'], ms=entry['durationMs'],
                   index=None if entry['pose'] == 'crouch' and entry['durationMs'] == timeline[0]['durationMs']
                   else SET_ORDER.index(entry['pose']))
              for entry in timeline],
    supports=dict(soleRowToleranceWorld=1, rearPivotToleranceWorld=20, verified=True),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Slider crouch jab: three approved cels certified (pixel-exact lossless WebP) at the kit crouch calibration,')
print('the reused crouch carries the certified kit encoding, the sole lines sit on the shared ground anchor,')
print(f"the merged horn-tip contact calibrated on the sole hit cel ({hit['contact']['left']}..{hit['contact']['right']}, "
      f"{hit['contact']['bottom']}..{hit['contact']['top']}), and the preview schedule exported")
