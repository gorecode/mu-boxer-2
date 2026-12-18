"""Export the Slider's approved rock-horns jab media to the fight runtime.

The rock-jabs-v2 handoff at ac16df7b39528bf77dab000a3a58b3145bbf0412 pins the
two approved alternating jabs (far anatomical left, near anatomical right),
the deadpan double-horns finish, the Boxer-only comic recoil drawing and the
two one-shot audio cues cut from the approved soundtrack. Every Slider drawing
re-uses the base kit's own registration line — the stance-A anchor
(263.22, 903) at source scale 0.36 — so the clips compose with the staged
#944 kit at the handoff's pose-to-pose ratios and both planted supports,
which the handoff declares identical below source row 525 and this export
verifies pixel-exact against the kit's idle-a.

One-time world-scale calibration (#947): the concept drew the Boxer at a
curated 0.68 comparison scale, while the real registered Boxer draws at
1.19 (281x493, anchor 164,495). At the provisional 0.36 the supplied
fingertip contacts sit roughly 271 world units above the anchor — the real
Boxer's registered face zone is 500..555 — so one common factor of
CALIBRATION = 2.0 applies to the whole Slider kit: the base kit's manifest
scales, the base-kit ledger registrations and the measured envelopes all
double, and the jab cels measure at 0.72 effective. The calibrated fingertip
bands of both hit cels then land fully inside the Boxer's registered face
box, with a 0.9 reduction as the negative control. The Boxer's own scale and
every other fighter stay untouched.

The five approved cels become pixel-exact lossless WebP as slider-jab-0..4
(left-prep, left-hit, right-prep, right-hit, coda) and the comic recoil
joins as the independent slider-jab-boxer-react sprite registered on the
real Boxer's own frame, so the runtime consumer can draw it as a drop-in
Boxer drawing at the real target scale. The tap and coda WAVs copy byte-exact
into the shared audio path. Every record carries decoded RGBA/alpha hashes,
measured silhouette bands in both facings, the calibrated fingertip contact
zone of each hit cel, and the pinned two-hit preview schedule. Grants, input
and CPU selection stay out of this art slice (#948, #949).
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/fighters/slider/rock-jabs-v2'
base_kit_ledger_path = project / 'assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json'
base_kit_registration_path = project / 'handoff/fighters/slider/base-kit-v2/registration.json'
runtime_dir = project / 'scene-lab/public/art/fight'
audio_dir = project / 'scene-lab/public/audio/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'ac16df7b39528bf77dab000a3a58b3145bbf0412'
# One common world-scale factor (#947): provisional 0.36 puts the fingertip
# contacts near 271 world units; the real Boxer's registered face is 500..555.
CALIBRATION = 2.0
CALIBRATION_SHRINK_CONTROL = 0.9
# The real registered Boxer's face zone (geometry.face.standing) and his own
# frame registration, which the comic recoil sprite re-uses as a drop-in.
BOXER_FACE = {'left': 10, 'bottom': 500, 'right': 50, 'top': 555}
BOXER_FRAME = {'width': 281, 'height': 493, 'anchorX': 164, 'anchorY': 495, 'scale': 1.19}
# The calibrated standing envelope top of the kit and the shared band edges.
BASE_IDLE_TOP = 323.3
BAND_EDGES = [0, 140, 320, 480]
# The pose order of the shared five-cel set; left/right clip identities stay stable.
SET_ORDER = ['left-prep', 'left-hit', 'right-prep', 'right-hit', 'coda']
CLIP_POSES = {
    'sliderJabLeft': ['left-prep', 'left-hit'],
    'sliderJabRight': ['right-prep', 'right-hit'],
    'sliderJabCoda': ['coda'],
}
CLIP_LABELS = {
    'sliderJabLeft': 'the far anatomical left jab',
    'sliderJabRight': 'the near anatomical right jab',
    'sliderJabCoda': 'the deadpan double-horns finish',
}

sums = {}
for line in (handoff / 'checksums.sha256').read_text().splitlines():
    if line.strip():
        digest, path = line.split(maxsplit=1)
        sums[path.strip()] = digest
registration = json.loads((handoff / 'registration.json').read_text())
frames = registration['frames']
base_kit_registration = json.loads(base_kit_registration_path.read_text())
combat = json.loads(combat_path.read_text())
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
    """Measured whole-silhouette extents around the root, in both facings.

    The source draws right-facing, so the source-right side is the drawing's
    front: in the catalog's facing-right convention the front extends to +x and
    the mirror swaps front and back. Heights ride the shared support line.
    """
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
    relative = f'handoff/fighters/slider/rock-jabs-v2/poses/{name}.png'
    digest = sha256(source)
    assert digest == sums[f'poses/{name}.png'], f'{relative} is not the pinned cel'
    assert source.read_bytes()[:8] == bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), f'{relative} is hydrated'
    return source, Image.open(source).convert('RGBA'), digest


def contact_zone(item: dict, scale: float) -> dict:
    """The calibrated fingertip zone of one hit cel: forward extent and height band.

    The kit draws right-facing, so forward is (x - anchor) — the same local
    facing-right convention the geometry tables and the world mapping keep.
    """
    ax, ay = item['anchor']
    points = item['contactFingertips']
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return dict(
        left=round((min(xs) - ax) * scale, 1),
        right=round((max(xs) + 1 - ax) * scale, 1),
        bottom=round((ay - max(ys)) * scale, 1),
        top=round((ay - min(ys)) * scale, 1),
        sourcePoints=points,
    )


def pose_record(name: str, index: int) -> dict:
    item = frames[name]
    assert item['file'] == f'poses/{name}.png', f'{name}: the pinned frame file'
    ax, ay = item['anchor']
    # The clips ride the base kit's own registration line, scaled once.
    scale = round(item['scale'] * CALIBRATION, 6)
    assert (ax, ay) == tuple(base_kit_registration['frames']['idle-a']['anchor']), \
        f'{name}: the clips keep the base kit anchor'
    assert item['scale'] == base_kit_registration['frames']['idle-a']['scale'], \
        f'{name}: the clips keep the provisional source scale of the kit'
    source, original, digest = verify_source(name)
    width, height = original.size
    target = runtime_dir / f'slider-jab-{index}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    bbox = alpha_bbox(original)
    sole = round((ay - last_solid_row(original)) * scale, 3)
    assert sole == 0, f'{name}: the approved anchor keeps the feet on the ground line'
    crown = round((ay - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_EDGES if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    turn = registration['bodyTurnNotes']
    record = dict(
        key='sliderJabs', index=index, id=f'slider-jab-{name}', pose=name,
        source=f'handoff/fighters/slider/rock-jabs-v2/poses/{name}.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/slider-jab-{index}.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=ax, anchorY=ay, scale=scale),
        provisional_scale=item['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        measuredArm=item.get('measuredArm'),
        bodyTurn=turn['left'] if name.startswith('left') else (turn['right'] if name.startswith('right')
                                                               else 'The two-handed double-horns salute finishes the completed pair.'),
    )
    if 'contactFingertips' in item:
        record['contact'] = contact_zone(item, scale)
    return record


def react_record() -> dict:
    """The Boxer-only comic recoil, registered on the real Boxer's own frame."""
    source, original, digest = verify_source('boxer-react')
    width, height = original.size
    assert [width, height] == [BOXER_FRAME['width'], BOXER_FRAME['height']], \
        'the comic recoil shares the registered Boxer frame size'
    target = runtime_dir / 'slider-jab-boxer-react.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    bbox = alpha_bbox(original)
    sole = round((BOXER_FRAME['anchorY'] - last_solid_row(original)) * BOXER_FRAME['scale'], 3)
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    return dict(
        key='sliderJabReact', index=0, id='slider-jab-boxer-react', pose='boxer-react',
        source='handoff/fighters/slider/rock-jabs-v2/poses/boxer-react.png',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime='scene-lab/public/art/fight/slider-jab-boxer-react.webp',
        runtime_sha256=sha256(target),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(BOXER_FRAME), provisional_scale=registration['previewBoxer']['scale'],
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=sole,
        crown=round((BOXER_FRAME['anchorY'] - bbox[1]) * BOXER_FRAME['scale'], 1),
        role=registration['previewBoxer']['role'],
        nativeFacing='left',
        note='Registered on the real Boxer frame (anchor 164,495 and the 1.19 scale): the real target '
             'scale, so the runtime consumer draws the comic recoil as a drop-in Boxer drawing. The '
             'recoil cel itself draws left-facing — the Boxer kit mirrors with the model facing, so the '
             'consumer mirrors this cel the same way and the lean falls away from the attacker.',
    )


def audio_record(name: str, cue: str) -> dict:
    """One one-shot cue byte-exact into the shared audio path."""
    source = handoff / 'audio' / f'{name}.wav'
    digest = sha256(source)
    assert digest == sums[f'audio/{name}.wav'], f'{source} is not the pinned cue'
    audio_dir.mkdir(parents=True, exist_ok=True)
    target = audio_dir / f'slider-jab-{cue}.wav'
    target.write_bytes(source.read_bytes())
    assert sha256(target) == digest, f'{target} must copy byte-exact'
    assert target.read_bytes()[:4] == b'RIFF', f'{target} is not a WAV file'
    return dict(
        key='sliderJabAudio', id=f'slider-jab-{cue}', cue=cue,
        source=f'handoff/fighters/slider/rock-jabs-v2/audio/{name}.wav',
        source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/audio/fight/slider-jab-{cue}.wav',
        runtime_sha256=sha256(target),
        role=registration['previewAudio']['impact' if cue == 'tap' else 'coda'],
    )


records += [pose_record(name, index) for index, name in enumerate(SET_ORDER)]
records.append(react_record())
audio = [audio_record('tap', 'tap'), audio_record('coda', 'coda')]

# The handoff declares both planted supports identical below source row 525;
# every approved cel must prove it against the kit's idle-a before composing.
kit_idle = Image.open(project / 'handoff/fighters/slider/base-kit-v2/poses/idle-a.png').convert('RGBA')
shared_width = kit_idle.size[0]
kit_alpha = kit_idle.getchannel('A')
for record in [entry for entry in records if entry['key'] == 'sliderJabs']:
    cel = Image.open(project / record['source']).convert('RGBA')
    alpha = cel.getchannel('A')
    for y in range(525, kit_idle.size[1]):
        for x in range(shared_width):
            assert kit_alpha.getpixel((x, y)) == alpha.getpixel((x, y)), \
                f'{record["id"]}: the planted supports must stay identical below source row 525 (row {y}, col {x})'

# The calibrated contacts: both fingertip bands land fully inside the real
# Boxer's registered face zone heights; the 0.9 reduction is the negative
# control. The zone's forward extent is the Slider's own local reach; the face
# box's forward extent belongs to the Boxer's root, so only the height band
# must contain the touch.
def face_containment(contact):
    return BOXER_FACE['bottom'] <= contact['bottom'] and contact['top'] <= BOXER_FACE['top']


hit_records = [record for record in records if 'contact' in record]
assert len(hit_records) == 2, 'both approved hit cels carry their fingertip contact'
for record in hit_records:
    assert face_containment(record['contact']), \
        f'{record["id"]}: the calibrated fingertip band {record["contact"]["bottom"]}..{record["contact"]["top"]} ' \
        f'must sit inside the registered Boxer face {BOXER_FACE["bottom"]}..{BOXER_FACE["top"]}'
    shrunk = {key: value * CALIBRATION_SHRINK_CONTROL for key, value in record['contact'].items()
              if key in ('left', 'right', 'bottom', 'top')}
    assert not face_containment(shrunk), 'the 0.9 reduction must fail the face containment'
left_hit = next(record for record in hit_records if record['pose'] == 'left-hit')
right_hit = next(record for record in hit_records if record['pose'] == 'right-hit')
assert left_hit['contact']['bottom'] != right_hit['contact']['bottom'], \
    'the two contacts ride distinct fingertip bands of the approved drawings'
assert left_hit['crown'] != right_hit['crown'] or \
    left_hit['pose_bounds']['facingRight']['front'] != right_hit['pose_bounds']['facingRight']['front'], \
    'the shoulder turns stay distinguishable between the two jabs'
assert left_hit['bodyTurn'] != right_hit['bodyTurn'], 'the two jabs carry their own turn notes'
preps = [record for record in records if record['pose'].endswith('prep')]
assert preps[0]['pose_bounds']['facingRight']['front'] != preps[1]['pose_bounds']['facingRight']['front'], \
    'the two preps draw distinct preparations'
coda = next(record for record in records if record['pose'] == 'coda')
assert coda['crown'] > 500, 'the double-horns finish raises both hands above the head line'

# The clips measure at the calibrated kit scale: one common factor over the
# base kit and both jabs keeps the approved pose-to-pose ratios.
base_top = round(BASE_IDLE_TOP * CALIBRATION, 1)
for record in [entry for entry in records if entry['key'] == 'sliderJabs']:
    assert abs(record['crown'] - base_top) < 12, \
        f'{record["id"]}: the clip silhouettes ride the calibrated kit height {base_top}'

# The re-used idle-a is the base kit's own drawing: identical pinned bytes.
idle_digest = sha256(project / 'handoff/fighters/slider/base-kit-v2/poses/idle-a.png')
assert idle_digest == sha256(handoff / 'poses/idle-a.png'), 'the jab idle-a re-uses the kit idle-a bytes'
assert idle_digest == sums['poses/idle-a.png']


def rescale_boxes(value, factor):
    """Doubles every measured box of a table: lists recurse, boxes scale."""
    if isinstance(value, list):
        return [rescale_boxes(entry, factor) for entry in value]
    return dict(left=round(value['left'] * factor, 1), bottom=round(value['bottom'] * factor, 1),
                right=round(value['right'] * factor, 1), top=round(value['top'] * factor, 1))


# The one-time calibration applies to the staged base kit: manifest scales and
# the measured envelopes double; the runtime WebP bytes stay exactly as merged.
base_ledger = json.loads(base_kit_ledger_path.read_text())
for record in base_ledger:
    if record.get('key') == 'slider':
        record['registration']['scale'] = round(record['registration']['scale'] * CALIBRATION, 6)
        record['calibrated_scale'] = True

manifest = json.loads(manifest_path.read_text())
for frame in manifest['slider']:
    frame['scale'] = round(frame['scale'] * CALIBRATION, 6)

# Splice the calibrated geometry tables on their exact single lines, then add
# the new measured clip table before the face zones.
combat_lines = combat_path.read_text().splitlines()
for key in ('slider', 'sliderWalk', 'sliderStates'):
    raw = combat['geometry'][key]
    if isinstance(raw, list):
        value = rescale_boxes(raw, CALIBRATION)
    else:
        value = {pose: rescale_boxes(boxes, CALIBRATION) for pose, boxes in raw.items()}
    prefix = f'    "{key}": '
    matches = [index for index, line in enumerate(combat_lines) if line.startswith(prefix)]
    assert len(matches) == 1, f'the {key} geometry table must appear on one line'
    assert combat_lines[matches[0]].rstrip().endswith(','), f'the {key} table line keeps its trailing comma'
    combat_lines[matches[0]] = prefix + json.dumps(value, separators=(',', ':')) + ','
    combat['geometry'][key] = value

jab_bands = [record['hurt'] for record in records if record['key'] == 'sliderJabs']
assert '"sliderJabs"' not in ' '.join(combat_lines), 'the sliderJabs geometry table must be new'
face_index = next(index for index, line in enumerate(combat_lines) if line.strip().startswith('"face": {'))
combat_lines.insert(face_index, f'    "sliderJabs": {json.dumps(jab_bands, separators=(",", ":"))},')
combat_path.write_text('\n'.join(combat_lines) + '\n')
combat = json.loads(combat_path.read_text())
assert combat['geometry']['sliderJabs'] == jab_bands, 'sliderJabs geometry drifted'
assert combat['geometry']['slider'][-1]['top'] == round(BASE_IDLE_TOP * CALIBRATION, 1), 'the idle envelope doubles'
for index, frame in enumerate(manifest['slider']):
    assert abs(frame['scale'] - base_ledger[index]['registration']['scale']) < 1e-9, \
        'the calibrated manifest and base-kit ledger must agree per cel'


# The manifest gains the two new categories before validation; the staged
# slider block closes the file, so the new sets splice after its close and the
# calibrated base-kit scales double on their own lines.
import re

jab_frames = [record['registration'] for record in records if record['key'] == 'sliderJabs']
react_frames = [record['registration'] for record in records if record['key'] == 'sliderJabReact']
lines = manifest_path.read_text().splitlines()
assert lines[-1] == '}' and lines[-2] == '  ]', 'the staged slider block closes the manifest file'
start = next(index for index, line in enumerate(lines) if line.startswith('  "slider": ['))
assert start < len(lines) - 2, 'the slider block precedes the file close'
scaled = 0
for index in range(start, len(lines) - 2):
    match = re.match(r'^(\s*"scale": )([0-9.]+)(,?)$', lines[index])
    if match:
        lines[index] = f'{match.group(1)}{round(float(match.group(2)) * CALIBRATION, 6)}{match.group(3)}'
        scaled += 1
assert scaled == len(manifest['slider']), 'every staged slider cel scale doubles'
lines[-2] = '  ],'


def manifest_block(key, frames_json, comma):
    body = f'  "{key}": ' + json.dumps(frames_json, indent=2).replace('\n', '\n  ')
    return body + (',' if comma else '')


lines[-1:-1] = [manifest_block('sliderJabs', jab_frames, True), manifest_block('sliderJabReact', react_frames, False)]
manifest_path.write_text('\n'.join(lines) + '\n')
manifest = json.loads(manifest_path.read_text())
assert manifest['sliderJabs'] == jab_frames, 'sliderJabs manifest entries drifted'
assert manifest['sliderJabReact'] == react_frames, 'sliderJabReact manifest entries drifted'
base_kit_ledger_path.write_text(json.dumps(base_ledger, indent=2) + '\n')

# The pinned two-hit preview schedule, carried through the conversion; the
# shipped GIF comparison choreographs exactly this.
timeline = registration['previewTimeline']
staging = dict(
    key='previewStaging', id='slider-jabs-preview', source='handoff/fighters/slider/rock-jabs-v2/registration.json',
    source_revision=SOURCE_REVISION,
    calibration=dict(factor=CALIBRATION,
                     provisional_contact_top=round(max(record['contact']['top'] for record in hit_records) / CALIBRATION, 1),
                     face=BOXER_FACE, boxer_frame=BOXER_FRAME,
                     approved={record['id']: record['contact'] for record in hit_records},
                     negative_control=dict(factor=CALIBRATION_SHRINK_CONTROL, passes=False)),
    gif=dict(game_speed='handoff/fighters/slider/rock-jabs-v2/jabs.gif', slow='handoff/fighters/slider/rock-jabs-v2/jabs-slow.gif',
             video='handoff/fighters/slider/rock-jabs-v2/jabs-sound.mp4',
             game_speed_sha256=sums['jabs.gif'], slow_sha256=sums['jabs-slow.gif'],
             video_sha256=sums['jabs-sound.mp4']),
    audio={record['cue']: record['runtime'] for record in audio},
    clips={kind: dict(label=CLIP_LABELS[kind], poses=poses, set='sliderJabs',
                      indices=[SET_ORDER.index(pose) for pose in poses])
           for kind, poses in CLIP_POSES.items()},
    schedule=[dict(pose=entry['pose'], ms=entry['durationMs'], label=entry['label'],
                   defender=entry['defender'], impact=entry['impact'],
                   index=None if entry['pose'] == 'idle-a' else SET_ORDER.index(entry['pose']))
              for entry in timeline],
    supports=dict(bothFeetIdenticalBelowSourceY=registration['bothFeetIdenticalBelowSourceY'], verified=True),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + audio + [staging], indent=1) + '\n')
print('Slider rock jabs: five approved cels and the comic recoil certified (pixel-exact lossless WebP),')
print(f'both planted supports verified identical below source row 525, one common x{CALIBRATION:g} world-scale')
print('calibration applied to the base kit and both jabs, fingertip bands inside the registered Boxer face,')
print('tap and coda cues copied byte-exact into the shared audio path, preview schedule exported')
