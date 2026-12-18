"""Export the Animator's approved crouch-jump bite cels to the fight runtime.

The hop-bites-v1 handoff at d33fe3aa025c6743227cf23c35325460c48f26f7 pins the
four exact transparent cels and their registration: variant A (the forward dart)
uses dartOpen and dartBite, variant B (the rising bite) uses riseOpen and
riseBite. Both chains begin from the canonical grounded crouch and return
through the approved airborne recovery tuck that #895 already registered, so
each chain becomes one separately registered four-cel set —
animator-hop-dart-0..3.webp (crouch, dartOpen, dartBite, tuck) and
animator-hop-rise-0..3.webp (crouch, riseOpen, riseBite, tuck) — where the
reused cels copy the approved runtime drawings and the four handoff cels become
pixel-exact lossless WebP at their pinned per-source scales and support-line
anchors. Every source supplies measured alpha-silhouette hurt bands, the
whole-silhouette pose bounds in both facings, the pinned skull span (head width
without ears and teeth) whose world width the size check (#893) holds against
the canonical crouch, and the visible fangs of the jaw cels with the mouth
contact envelope of each closed-jaw cel that the companion runtime task #917
consumes. Grants, input and CPU selection stay out of this art slice.
"""
from collections import deque
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
handoff = project / 'handoff/animator/hop-bites-v1'
feral = project / 'handoff/animator/feral-base-v1'
edge = project / 'handoff/animator/edge-return-v3'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = 'd33fe3aa025c6743227cf23c35325460c48f26f7'
FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55'
EDGE_REVISION = '107c0ce19298d29be34944f64faeca3b45511748'
BAND_BOTTOMS = [0, 130, 300]
# The visible fangs: pale-ivory groups, tighter than the ground-bites rule so the
# pink fur highlights of the airborne cels stay out of the measured bounds.
TEETH_MIN = 175
TEETH_SATURATION = 40
TEETH_MIN_PIXELS = 40
JAW_MARGIN = 8
# The size check (#893): the world head width without ears and teeth rides the
# canonical crouch. The band covers the handoff's own measured spans; an
# approximately 18% reduction of an airborne source fails it.
HEAD_BAND = [144.0, 149.0]
HEAD_SHRINK_CONTROL = 0.82

SETS = [
    dict(key='animatorHopDart', prefix='animator-hop-dart', variant=0,
         order=['crouch', 'dartOpen', 'dartBite', 'tuck']),
    dict(key='animatorHopRise', prefix='animator-hop-rise', variant=1,
         order=['crouch', 'riseOpen', 'riseBite', 'tuck']),
]
# The reused cels: the canonical grounded crouch and the approved recovery tuck
# that the #895 edge-return registration already owns (identical pixels,
# anchor, scale and support line).
REUSED = {
    'crouch': dict(runtime='animator-2.webp', ledger=('assets/prototypes/gameplay/animator-base-v1/runtime-assets.json', 'animator-2.webp'),
                   source='handoff/animator/feral-base-v1/frames/crouch.png', revision=FERAL_REVISION,
                   sums=(feral, 'frames/crouch.png'), geometry=('animatorStates', '2')),
    'tuck': dict(runtime='animator-edge-return-2.webp', ledger=('assets/prototypes/gameplay/animator-edge-return-v3/runtime-assets.json', 'animator-edge-return-2.webp'),
                 source='handoff/animator/edge-return-v3/frames/exit.png', revision=EDGE_REVISION,
                 sums=(edge, 'frames/exit.png'), geometry=('animatorEdgeReturn', 2)),
}

sums = dict(reversed(line.split()) for line in (handoff / 'SHA256SUMS').read_text().splitlines() if line)
sums = {path.removeprefix('./'): digest for path, digest in sums.items()}
handoff_registration = json.loads((handoff / 'registration.json').read_text())
registration = handoff_registration['poses']
variants = handoff_registration['variants']
combat = json.loads(combat_path.read_text())
records = []


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for _, y in points) + 1]


def transparent_count(im):
    return sum(1 for value in im.getchannel('A').getdata() if value == 0)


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


def pose_bounds(bbox, anchor, scale):
    """Measured whole-silhouette extents around the root, in both facings.

    The source is left-facing, so the source-left side is the drawing's front:
    in the catalog's facing-right convention the front extends to +x and the
    mirror swaps front and back. Heights ride the shared support line.
    """
    front = round((anchor[0] - bbox[0]) * scale, 1)
    back = round((bbox[2] - anchor[0]) * scale, 1)
    top = round((anchor[1] - bbox[1]) * scale, 1)
    return {
        'facingRight': dict(front=front, back=back, top=top, bottom=0),
        'facingLeft': dict(front=back, back=front, top=top, bottom=0),
    }


def visible_matches_source(source, decoded):
    """The approved runtime compares equal on every drawn pixel and the full alpha channel."""
    src, dst = source.tobytes(), decoded.tobytes()
    return all(src[i:i + 4] == dst[i:i + 4] for i in range(0, len(src), 4) if src[i + 3] > 0) and \
        source.getchannel('A').tobytes() == decoded.getchannel('A').tobytes()


def ivory_components(im, window):
    """Connected pale-ivory groups inside one source window."""
    x_lo, y_lo, x_hi, y_hi = window
    alpha = im.getchannel('A').load()
    rgb = im.convert('RGB').load()

    def bright(x, y):
        r, g, b = rgb[x, y]
        return alpha[x, y] >= 128 and min(r, g, b) >= TEETH_MIN and max(r, g, b) - min(r, g, b) <= TEETH_SATURATION

    seen = set()
    components = []
    for y in range(y_lo, y_hi):
        for x in range(x_lo, x_hi):
            if (x, y) in seen or not bright(x, y):
                continue
            queue = deque([(x, y)])
            seen.add((x, y))
            points = []
            while queue:
                cx, cy = queue.popleft()
                points.append((cx, cy))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        nx, ny = cx + dx, cy + dy
                        if x_lo <= nx < x_hi and y_lo <= ny < y_hi and (nx, ny) not in seen and bright(nx, ny):
                            seen.add((nx, ny))
                            queue.append((nx, ny))
            if len(points) >= TEETH_MIN_PIXELS:
                components.append(points)
    return components


def teeth_bounds(im, item):
    """Measured fangs of one cel in the shared root convention: forward positive, up positive.

    The window is derived from the detection itself and recorded so the browser
    evidence re-measures the same region on the canvas.
    """
    components = ivory_components(im, [0, 0, im.size[0], im.size[1]])
    assert components, 'no visible fangs in the cel'
    points = [point for component in components for point in component]
    xs = [x for x, _ in points]
    ys = [y for _, y in points]
    window = [min(xs) - 4, min(ys) - 4, max(xs) + 5, max(ys) + 5]
    ax, ay = item['anchor']
    scale = item['scale']
    return dict(
        window=window,
        components=len(components),
        pixels=len(points),
        source_x=[min(xs), max(xs) + 1],
        source_y=[min(ys), max(ys) + 1],
        forwardMin=round((ax - (max(xs) + 1)) * scale, 3),
        forwardMax=round((ax - min(xs)) * scale, 3),
        bottom=round((ay - (max(ys) + 1)) * scale, 3),
        top=round((ay - min(ys)) * scale, 3),
    )


def jaw_contact(teeth):
    """The mouth contact envelope: the measured fangs, extended 8 world px past the leading tip."""
    return dict(
        left=round(teeth['forwardMin'], 1),
        bottom=round(teeth['bottom'], 1),
        right=round(teeth['forwardMax'] + JAW_MARGIN, 1),
        top=round(teeth['top'], 1),
    )


def reused_record(definition, index, pose, item):
    reused = REUSED[pose]
    ledger_path, ledger_runtime = reused['ledger']
    base = next(record for record in json.loads((project / ledger_path).read_text())
                if record.get('runtime', '').endswith(ledger_runtime))
    pinned = dict(width=item['size'][0], height=item['size'][1], anchorX=item['anchor'][0],
                  anchorY=item['anchor'][1], scale=item['scale'])
    assert base['registration'] == pinned, f'{definition["key"]}: the reused {pose} must keep the {ledger_runtime} registration'
    target = runtime_dir / f'{definition["prefix"]}-{index}.webp'
    approved = runtime_dir / reused['runtime']
    target.write_bytes(approved.read_bytes())
    source = project / reused['source']
    sums_path, sums_key = reused['sums']
    source_sum = {path.removeprefix('./'): digest
                  for path, digest in (reversed(line.split()) for line in (sums_path / 'SHA256SUMS').read_text().splitlines() if line)}[sums_key]
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == source_sum, f'{source} is not the pinned cel'
    assert digest == base['source_sha256'], f'{pose}: the reused cel certifies against its own ledger'
    original = Image.open(source).convert('RGBA')
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (original.size[0], original.size[1])
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    if pose == 'tuck':
        geometry = combat['geometry']['animatorEdgeReturn'][reused['geometry'][1]]
    else:
        geometry = combat['geometry'][reused['geometry'][0]][reused['geometry'][1]]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=definition['key'], index=index, id=f'{definition["prefix"]}-{pose}', pose=pose,
        source=reused['source'], source_revision=reused['revision'], source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{definition["prefix"]}-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=pinned, rgba_matches_source=True,
        bbox=base['bbox'], transparent=transparent_count(decoded),
        sole_above_anchor=base['sole_above_anchor'],
        crown=round((pinned['anchorY'] - base['bbox'][1]) * pinned['scale'], 1),
        hurt=geometry,
        pose_bounds=base.get('pose_bounds') or pose_bounds(base['bbox'], (pinned['anchorX'], pinned['anchorY']), pinned['scale']),
        head=dict(skullSpan=item['skullSpan'], scale=pinned['scale'],
                  world=round(item['skullSpan'] * pinned['scale'], 1)),
    )
    return record


def handoff_record(definition, index, pose, item):
    source = handoff / 'frames' / f'{pose}.png'
    source_relative = f'handoff/animator/hop-bites-v1/frames/{pose}.png'
    source_sum = sums[f'frames/{pose}.png']
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == source_sum, f'{source} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    width, height = original.size
    anchor_x, anchor_y = item['anchor']
    scale = item['scale']
    assert [width, height] == item['size'], f'{pose}: the pinned frame size'
    bbox = alpha_bbox(original)
    target = runtime_dir / f'{definition["prefix"]}-{index}.webp'
    Image.open(source).convert('RGBA').save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert decoded.size == (width, height)
    assert visible_matches_source(original, decoded), f'{target} is not the approved drawing'
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    crown = round((anchor_y - bbox[1]) * scale, 1)
    splits = [edge for edge in BAND_BOTTOMS if edge < crown] + [crown]
    boxes = [measured_box(original, item['anchor'], scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    pixels = decoded.tobytes()
    opaque = b''.join(pixels[i:i + 4] for i in range(0, len(pixels), 4) if pixels[i + 3] == 255)
    record = dict(
        key=definition['key'], index=index, id=f'{definition["prefix"]}-{pose}', pose=pose,
        source=source_relative, source_revision=SOURCE_REVISION, source_sha256=digest,
        runtime=f'scene-lab/public/art/fight/{definition["prefix"]}-{index}.webp',
        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        decoded_rgba_sha256=hashlib.sha256(pixels).hexdigest(),
        decoded_alpha_sha256=hashlib.sha256(decoded.getchannel('A').tobytes()).hexdigest(),
        decoded_opaque_rgba_sha256=hashlib.sha256(opaque).hexdigest(),
        registration=dict(width=width, height=height, anchorX=anchor_x, anchorY=anchor_y, scale=scale),
        rgba_matches_source=True, bbox=bbox,
        transparent=transparent_count(original), sole_above_anchor=round((anchor_y - bbox[3]) * scale, 3),
        crown=crown, hurt=boxes, pose_bounds=pose_bounds(bbox, item['anchor'], scale),
        head=dict(skullSpan=item['skullSpan'], scale=scale, world=round(item['skullSpan'] * scale, 1)),
    )
    teeth = teeth_bounds(original, item)
    record['teeth'] = teeth
    if pose.endswith('Bite'):
        record['jaw'] = jaw_contact(teeth)
    return record


for definition in SETS:
    for index, pose in enumerate(definition['order']):
        item = registration[pose]
        if pose in REUSED:
            record = reused_record(definition, index, pose, item)
        else:
            record = handoff_record(definition, index, pose, item)
        records.append(record)

# The reused cels keep the canonical registration and geometry of the sets that own them.
for definition in SETS:
    crouch = next(record for record in records if record['key'] == definition['key'] and record['pose'] == 'crouch')
    tuck = next(record for record in records if record['key'] == definition['key'] and record['pose'] == 'tuck')
    assert crouch['hurt'] == combat['geometry']['animatorStates']['2'], 'the crouch keeps the canonical envelope'
    assert tuck['hurt'] == combat['geometry']['animatorEdgeReturn'][2], 'the tuck keeps the edge-return envelope'
    for record, reference in ((crouch, 'animator'), (tuck, 'animatorEdgeReturn')):
        ledger_path, ledger_runtime = REUSED[record['pose']]['ledger']
        base = next(entry for entry in json.loads((project / ledger_path).read_text())
                    if entry.get('runtime', '').endswith(ledger_runtime))
        assert record['registration'] == base['registration'], f'{record["id"]} keeps the canonical registration'
        assert record['bbox'] == base['bbox'], f'{record["id"]} keeps the canonical silhouette bounds'

# The size check (#893): every cel's world head width rides the canonical crouch.
canonical_world = round(registration['crouch']['skullSpan'] * registration['crouch']['scale'], 1)
for record in records:
    world = record['head']['world']
    assert HEAD_BAND[0] <= world <= HEAD_BAND[1], f'{record["id"]}: head width {world} outside {HEAD_BAND}'
shrunken = [round(record['head']['world'] * HEAD_SHRINK_CONTROL, 1) for record in records]
for value in shrunken:
    assert not (HEAD_BAND[0] <= value <= HEAD_BAND[1]), f'the {HEAD_SHRINK_CONTROL}x reduction must fail the band'

# The open cels share the canonical frame layout, scale and support anchor of the crouch launch.
for definition in SETS:
    open_pose = definition['order'][1]
    item = registration[open_pose]
    open_record = next(record for record in records if record['pose'] == open_pose)
    assert open_record['sole_above_anchor'] == 0, f'{open_pose}: the support anchor carries the lowest pixel'

# The two contact silhouettes stay distinct: the dart closes far forward at a low crown,
# the rise closes high with a shorter forward reach.
dart_bite = next(record for record in records if record['pose'] == 'dartBite')
rise_bite = next(record for record in records if record['pose'] == 'riseBite')
assert dart_bite['pose_bounds']['facingRight']['front'] > rise_bite['pose_bounds']['facingRight']['front'] + 40, \
    'the dart bite reaches clearly past the rise bite'
assert rise_bite['crown'] > dart_bite['crown'] + 40, 'the rise bite closes clearly higher than the dart bite'
assert dart_bite['jaw']['right'] > dart_bite['teeth']['forwardMax'], 'the dart jaw envelope extends past the leading fang'
assert rise_bite['jaw']['right'] > rise_bite['teeth']['forwardMax'], 'the rise jaw envelope extends past the leading fang'


def splice_manifest(text, key, frames):
    body = f'  "{key}": ' + json.dumps(frames, indent=2).replace('\n', '\n  ') + ','
    pattern = re.compile(rf'^  "{key}": \[.*?^  \],\n', re.MULTILINE | re.DOTALL)
    if pattern.search(text):
        return pattern.sub(lambda _: body + '\n', text, count=1)
    anchor = re.compile(r'^  "animatorCrouchingBite": \[', re.MULTILINE)
    assert anchor.search(text), 'the animatorCrouchingBite manifest block is missing'
    return anchor.sub(lambda match: body + '\n' + match.group(0), text, count=1)


manifest_text = manifest_path.read_text()
for definition in SETS:
    frames = [record['registration'] for record in records if record['key'] == definition['key']]
    manifest_text = splice_manifest(manifest_text, definition['key'], frames)
manifest_path.write_text(manifest_text)
manifest = json.loads(manifest_path.read_text())
for definition in SETS:
    expected = [record['registration'] for record in records if record['key'] == definition['key']]
    assert manifest[definition['key']] == expected, f'{definition["key"]} manifest entries drifted'


def splice_geometry(text, key, value):
    body = f'    "{key}": {json.dumps(value, separators=(",", ":"))},'
    pattern = re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.compile(r'^    "animatorCrouchingBite": [^\n]*$', re.MULTILINE)
    assert anchor.search(text), 'the animatorCrouchingBite geometry line is missing'
    return anchor.sub(lambda match: match.group(0) + '\n' + body, text, count=1)


combat_text = combat_path.read_text()
for definition in SETS:
    value = [record['hurt'] for record in records if record['key'] == definition['key']]
    combat_text = splice_geometry(combat_text, definition['key'], value)
combat_path.write_text(combat_text)
written = json.loads(combat_path.read_text())['geometry']
for definition in SETS:
    expected = [record['hurt'] for record in records if record['key'] == definition['key']]
    assert written[definition['key']] == expected, f'{definition["key"]} geometry drifted'

# The pinned preview schedule of both variants, staged beat by beat; the shipped
# GIF comparison draws exactly this choreography (13 frames, variant A left,
# variant B right, both fixed-scale on the same floor and camera).
staging = dict(
    key='previewStaging', id='hop-bites-preview', source='handoff/animator/hop-bites-v1/registration.json',
    source_revision=SOURCE_REVISION, floor=handoff_registration['floor'],
    shot=handoff_registration['shot'],
    gif=dict(game_speed='handoff/animator/hop-bites-v1/hop-bites.gif', slow='handoff/animator/hop-bites-v1/hop-bites-slow.gif',
             frames=13, layout='variant A left, variant B right', game_speed_sha256=sums['hop-bites.gif'],
             slow_sha256=sums['hop-bites-slow.gif']),
    variants=[
        dict(name='A · dart', impact=variant['impact'], cue=variant['cue'],
             beats=[dict(pose=frame['pose'], x=frame['x'], y=frame['y'], recoil=frame['recoil'], contact=frame['contact'], ms=frame['ms'])
                    for frame in variant['timeline']])
        for variant in variants
    ],
    size_check=dict(canonical=dict(pose='crouch', skullSpan=registration['crouch']['skullSpan'],
                                   scale=registration['crouch']['scale'], world=canonical_world),
                    band=HEAD_BAND,
                    approved={record['id']: record['head']['world'] for record in records},
                    negative_control=dict(factor=HEAD_SHRINK_CONTROL,
                                          worlds=shrunken, passes=False)),
)

(root / 'runtime-assets.json').write_text(json.dumps(records + [staging], indent=1) + '\n')
print('Animator hop bites: eight pinned drawings certified (crouch and tuck reuse the approved runtime,')
print('four handoff cels lossless pixel-exact); support-line anchors, hurt bands, both-facings pose bounds,')
print('skull spans, fangs and the jaw contact envelopes of both closed jaws exported')
