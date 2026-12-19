"""Export the Slider's approved Normie Nightmare scream to the fight runtime.

The scream-v4 handoff (pinned at 37c68e75bd0c7dee70f014d26a67aa111ae99c0c,
brought into the tree byte for byte under handoff/fighters/slider/scream-v4)
pins the owner-selected standing variant A: the open-chest rock-horns inhale,
the forward scream with both arms thrown back, and the three sound-wave
crescents formed entirely from upside-down black-metal crosses. The runtime
cels re-use the staged kit's own registration line — the stance-A anchor
(263.22, 903) at source scale 0.36 — for the windup and the reused idle, while
the release cel keeps its own pinned source scale 0.2090909 and anchor; the one
common x2.0 world-scale calibration already applied to the whole kit (#947)
stays the only factor.

The approved drawings become pixel-exact lossless WebP as slider-scream-0..2
(windup, release, the byte-exact kit idle the recovery returns to) plus the
standalone slider-scream-cross VFX sprite. Every record carries decoded
RGBA/alpha hashes and measured silhouette bands in the calibrated kit scale.
The release cel carries the single strike zone one release resolves: from the
measured mouth forward to the wave's final visible reach, in the band the
crescents expand through. The wave layout constants the renderer consumes are
recorded beside the schedule. Grants, input, CPU selection and the release
runtime stay out of this art slice (#970 wires them).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/scream-v4'
base_kit_registration_path = project / 'handoff/fighters/slider/base-kit-v2/registration.json'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '37c68e75bd0c7dee70f014d26a67aa111ae99c0c'
# The staged kit's one common world-scale factor (#947); the scream keeps it,
# so no second calibration is introduced.
CALIBRATION = 2.0
# The pose order of the three-cel set: the inhale, the release and the reused
# kit idle the recovery returns to; the clip identity stays stable.
SET_ORDER = ['windup', 'a', 'idle']
CLIP_LABEL = 'the standing Normie Nightmare scream'
BAND_EDGES = [0, 140, 320, 480]
# The sole band the boot contact reads from, the kit's approved sole measure.
SOLE_BAND = (4.0, 26.0)
# Provisional combat tuning of the short-range control tool (#970), calibrated
# against the real registered Boxer: modest damage above both jabs and below
# the Encore, a standing guard holds it, a crouch ducks under the band, and the
# stagger lasts long enough for one nearby light follow-up while the next
# scream cannot land before the defender controls again.
ZONE_RIGHT = 470.0
ZONE_BOTTOM = 380.0
ZONE_TOP = 660.0
SCREAM_MOVE = dict(
    damage=12, level='mid', push=45, hitstun=0.7, stop=[0.05, 0.075],
    reaction='heavy', lift=0,
    cels=[
        dict(phase='windup', duration=0.5, pose=0, hit=[]),
        dict(phase='active', duration=0.12, pose=1),
        dict(phase='recovery', duration=0.36, pose=2, hit=[]),
    ],
)
# The wave layout the renderer consumes (scream-wave.ts mirrors these): one
# wave lives for this long after its release; three crescents grow from the
# mouth to the strike zone's final reach and fade as they spread.
WAVE_SECONDS = 1.05
WAVE_SPREAD_AT = 0.72
ARC_BIRTH_FRONTS = [188.0, 202.0, 216.0]
ARC_SPREAD_FRONTS = [282.0, 376.0, 470.0]
ARC_BIRTH_RADIUS = 26.0
ARC_SPREAD_RADIUS = 115.0
CROSSES_PER_ARC = 7
CROSS_SPAN_DEGREES = 128.0
CROSS_BASE_SIZE = 15.0
CROSS_BULGE_SIZE = 22.0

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
    relative = f'handoff/fighters/slider/scream-v4/poses/{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{relative} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{relative} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    source, original, digest = verify_source(name)
    width, height = original.size
    if name == 'a':
        # The release cel keeps its own pinned source scale and anchor; the kit
        # calibration stays the only world factor on top.
        scale = round(item['scale'] * CALIBRATION, 6)
    else:
        # The windup and the reused idle ride the kit's own registration line.
        scale = round(item['scale'] * CALIBRATION, 6)
        assert (ax, ay) == tuple(base_kit_registration['frames']['idle-a']['anchor']), \
            f'{name}: the cel keeps the base kit anchor'
        assert item['scale'] == base_kit_registration['frames']['idle-a']['scale'], \
            f'{name}: the cel keeps the provisional source scale of the kit'
    target = runtime_dir / f'slider-scream-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    # The windup and the reused idle ride the kit anchor on the ground line; the
    # release cel keeps its own pinned anchor with the registered heel contacts.
    if name != 'a':
        assert sole <= 1, f'{name}: the approved anchor keeps the feet on the ground line'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    return dict(
        key='sliderScream', index=index, id=f'slider-scream-{name}', pose=name,
        source=f'handoff/fighters/slider/scream-v4/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-scream-{index}.webp',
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


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]

# The reused idle is the base kit's own drawing and its own runtime encoding:
# identical pinned bytes, and the existing kit WebP decodes to the same pixels.
idle_digest = sha256(project / 'handoff/fighters/slider/base-kit-v2/poses/idle-a.png')
assert idle_digest == sha256(handoff / 'poses/idle.png'), 'the scream idle re-uses the kit idle bytes'
assert idle_digest == sums['poses/idle.png']
kit_idle = Image.open(runtime_dir / 'slider-0.webp').convert('RGBA')
scream_idle = Image.open(runtime_dir / 'slider-scream-2.webp').convert('RGBA')
assert kit_idle.tobytes() == scream_idle.tobytes(), 'the recovery cel is the kit idle encoding'
idle_record = records[2]
# The recovery pose re-uses the kit's registered standing envelope: the flat
# `slider` table is the idle pose's contract and stays the one source, so the
# ledger copies it verbatim instead of re-measuring the same drawing.
combat_source = json.loads(combat_path.read_text())
kit_idle_bands = combat_source['geometry']['slider']
idle_record['hurt'] = kit_idle_bands
idle_record['hurtSource'] = 'the flat slider standing envelope, reused verbatim'
idle_record['reusedFrom'] = dict(
    key='slider', index=0,
    source='handoff/fighters/slider/base-kit-v2/poses/idle-a.png', source_sha256=idle_digest,
    runtime='scene-lab/public/art/fight/slider-0.webp')
windup_record = records[0]
coda_digest = sha256(project / 'handoff/fighters/slider/rock-jabs-v2/poses/coda.png')
assert coda_digest == sums['poses/windup.png'], 'the scream windup is the approved jab coda drawing'
assert Image.open(runtime_dir / 'slider-jab-4.webp').convert('RGBA').tobytes() == \
    Image.open(runtime_dir / 'slider-scream-0.webp').convert('RGBA').tobytes(), \
    'the windup cel is the registered jab coda encoding'
windup_record['reusedFrom'] = dict(
    key='sliderJabs', index=4,
    source='handoff/fighters/slider/rock-jabs-v2/poses/coda.png', source_sha256=coda_digest,
    runtime='scene-lab/public/art/fight/slider-jab-4.webp')

# The release cel: the measured mouth, the sole strike zone and the planted boots.
release = records[1]
release_item = frames['a']
release_scale = release['registration']['scale']
ax, ay = release_item['anchor']
# The pinned README's emission point: the mouth on the source contact drawing.
MOUTH_SOURCE = (892, 249)
mouth = dict(
    ahead=round((MOUTH_SOURCE[0] - ax) * release_scale, 1),
    height=round((ay - MOUTH_SOURCE[1]) * release_scale, 1),
)
assert 160 <= mouth['ahead'] <= 200 and 500 <= mouth['height'] <= 580, \
    f'the mouth emits ahead of the root in the head band, got {mouth}'
contact_heels = registration['contactHeels']['a']
for heel in contact_heels:
    height = (ay - heel[1]) * release_scale
    assert height <= 34, f'the boots keep their ground positions, heel at {height}'
release['mouth'] = mouth
# The registered heel heights of the release, measured per boot sole against the
# pinned contactHeels: the planted rear support and the drive's raised front boot.
release_image = Image.open(handoff / 'poses/a.png').convert('RGBA')
release_alpha = release_image.getchannel('A')
boot_soles = []
for heel_x, heel_y in contact_heels:
    region = (max(0, heel_x - 220), min(release['bbox'][2], heel_x + 220))
    sole_row = max(y for y in range(release_image.height)
                   for x in range(region[0], region[1])
                   if release_alpha.getpixel((x, y)) >= 128)
    boot_soles.append(round((ay - sole_row) * release_scale, 1))
release['bootSoles'] = boot_soles
assert abs(boot_soles[0] - (ay - contact_heels[0][1]) * release_scale) < 12, \
    'the rear sole matches its registered heel contact'
assert boot_soles[1] > boot_soles[0], 'the drive raises the front boot off the line per the pinned registration'

zone = dict(
    left=mouth['ahead'],
    bottom=ZONE_BOTTOM,
    right=ZONE_RIGHT,
    top=ZONE_TOP,
)
assert abs(zone['left'] - mouth['ahead']) < 1e-9, 'the earliest valid contact sits at the visible wave start'
assert zone['right'] > 282.8, 'the wave reaches past the registered Encore palm front'
assert zone['bottom'] > 265, 'a crouching defender slips under the band'
assert zone['top'] > 555, 'the band covers the registered Boxer face'
release['contact'] = zone

# The standalone VFX sprite: the inverted cross is the only shape the three
# crescents are formed from; the anchor centers the visible drawing and the
# natural world scale puts the base cross near the measured mid sizes.
cross_source = handoff / 'effects/inverted-cross.png'
assert sha256(cross_source) == sums['effects/inverted-cross.png'], 'the cross sprite is the pinned shape'
cross = Image.open(cross_source).convert('RGBA')
cross_bbox = alpha_bbox(cross)
cross_center = ((cross_bbox[0] + cross_bbox[2]) / 2, (cross_bbox[1] + cross_bbox[3]) / 2)
CROSS_SCALE = 0.035
cross_target = runtime_dir / 'slider-scream-cross.webp'
cross.save(cross_target, lossless=True, exact=True, method=6)
cross_decoded = Image.open(cross_target).convert('RGBA')
assert cross_decoded.tobytes() == cross.tobytes(), 'the cross sprite is not pixel-exact'
cross_pixels = cross_decoded.tobytes()
cross_record = dict(
    key='sliderScreamCross', id='slider-scream-cross',
    source='handoff/fighters/slider/scream-v4/effects/inverted-cross.png',
    source_revision=SOURCE_REVISION, source_sha256=sha256(cross_source),
    runtime='scene-lab/public/art/fight/slider-scream-cross.webp',
    runtime_sha256=sha256(cross_target),
    decoded_rgba_sha256=hashlib.sha256(cross_pixels).hexdigest(),
    registration=dict(width=cross.size[0], height=cross.size[1],
                      anchorX=round(cross_center[0], 2), anchorY=round(cross_center[1], 2),
                      scale=CROSS_SCALE),
    rgba_matches_source=True, bbox=cross_bbox,
)
records.append(cross_record)

# The ledger's wave staging record: the layout constants the renderer consumes
# and the pinned preview evidence.
wave_staging = dict(
    key='waveStaging', id='slider-scream-wave',
    source='handoff/fighters/slider/scream-v4/registration.json',
    source_revision=SOURCE_REVISION,
    wave=dict(
        seconds=WAVE_SECONDS, spreadAt=WAVE_SPREAD_AT,
        mouth=mouth, arcs=3, crossesPerArc=CROSSES_PER_ARC,
        birthFronts=ARC_BIRTH_FRONTS, spreadFronts=ARC_SPREAD_FRONTS,
        birthRadius=ARC_BIRTH_RADIUS, spreadRadius=ARC_SPREAD_RADIUS,
        crossSpanDegrees=CROSS_SPAN_DEGREES,
        crossBaseSize=CROSS_BASE_SIZE, crossBulgeSize=CROSS_BULGE_SIZE,
        strikeZone=zone,
        mirroredFacings=True, crossesStayInverted=True,
    ),
    gif=dict(game_speed='handoff/fighters/slider/scream-v4/a-cross-particles.gif',
             slow='handoff/fighters/slider/scream-v4/a-cross-particles-slow.gif',
             release_still='handoff/fighters/slider/scream-v4/a-cross-particles.jpg',
             game_speed_sha256=sums['a-cross-particles.gif'],
             slow_sha256=sums['a-cross-particles-slow.gif'],
             release_still_sha256=sums['a-cross-particles.jpg']),
    clips=dict(sliderScream=dict(label=CLIP_LABEL, poses=SET_ORDER, set='sliderScream',
                                 indices=list(range(len(SET_ORDER))))),
    supports=dict(soleRowToleranceWorld=1, verified=True),
)
records.append(wave_staging)

# Splice the geometry table and the catalog move on their exact single lines.
combat_lines = combat_path.read_text().splitlines()
scream_bands = [record['hurt'] for record in records[:3]]
zone_line = {key: zone[key] for key in ('left', 'bottom', 'right', 'top')}
move = json.loads(json.dumps(SCREAM_MOVE))
move['cels'][1]['hurt'] = scream_bands[1]
move['cels'][0]['hurt'] = scream_bands[0]
move['cels'][2]['hurt'] = scream_bands[2]
move['cels'][1]['hit'] = [zone_line]

already = [index for index, line in enumerate(combat_lines) if '"sliderScream"' in line]
if already:
    assert len(already) == 2, 'the geometry table and the catalog move must be the only sliderScream lines'
    assert json.loads(combat_lines[already[0]].strip().rstrip(',').split(':', 1)[1]) == scream_bands, \
        'the spliced geometry table drifted from the ledger'
    assert json.loads(combat_lines[already[1]].strip().rstrip(',').split(':', 1)[1]) == move, \
        'the spliced catalog move drifted from the export'
else:
    geometry_prefix = '    "sliderScream": '
    face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
    combat_lines.insert(face_index, geometry_prefix + json.dumps(scream_bands, separators=(',', ':')) + ',')
    jab_left = next(index for index, line in enumerate(combat_lines) if line.startswith('    "sliderJabLeft"'))
    move_line = '    ' + json.dumps({'sliderScream': move}, separators=(',', ':'))[1:-1] + ','
    combat_lines.insert(jab_left, move_line)
    combat_path.write_text('\n'.join(combat_lines) + '\n')
    combat = json.loads(combat_path.read_text())
    assert combat['geometry']['sliderScream'] == scream_bands, 'sliderScream geometry drifted'
    assert combat['moves']['sliderScream'] == move, 'the sliderScream move drifted'

# The manifest gains the three new cels and the cross sprite; the staged
# sliderJabReact block closes the file, so the new sets splice before the close.
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged sliderJabReact block closes the manifest file'
scream_frames = [record['registration'] for record in records[:3]]
cross_frame = [cross_record['registration']]
if not any(line.startswith('  "sliderScream": [') for line in lines):
    body = '  "sliderScream": ' + json.dumps(scream_frames, indent=2).replace('\n', '\n  ')
    body += ',\n  "sliderScreamCross": ' + json.dumps(cross_frame, indent=2).replace('\n', '\n  ')
    lines[-2] = '  ],'
    lines[-1] = body
    lines.append('}')
    manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderScream'] == scream_frames, 'sliderScream manifest entries drifted'
assert manifest['sliderScreamCross'] == cross_frame, 'sliderScreamCross manifest entry drifted'
for frame in manifest['sliderScream'][:2]:
    assert frame['scale'] == round(frames[SET_ORDER[manifest['sliderScream'].index(frame)]]['scale'] * CALIBRATION, 6), \
        'the cels ride the kit calibration'

(root / 'runtime-assets.json').write_text(json.dumps(records + [wave_staging], indent=1) + '\n')
print('Slider Normie Nightmare: three approved cels certified (pixel-exact lossless WebP) at the staged kit calibration,')
print(f"mouth at {mouth['ahead']} ahead / {mouth['height']} high, sole strike zone {zone['left']}..{zone['right']} in the {ZONE_BOTTOM}..{ZONE_TOP} band,")
print('the reused idle measures the kit envelope, and the cross sprite and wave layout are recorded')
