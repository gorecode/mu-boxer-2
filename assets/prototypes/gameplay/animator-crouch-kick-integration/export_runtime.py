"""Exports the Animator's approved crouching two-foot kick to the runtime set (#842).

Source of truth: handoff/animator/crouch-kick-b-v2 at revision 63da090
(certified by its SHA256SUMS), the owner-selected earlier B preview with both
mitts planted behind the body and both boots driving forward together. The
four exact left-facing cels — lean, load, press, extend — become lossless
animator-15..18.webp with their individual registered anchors and scales on
the shared root and the normal floor. The GIF's standing entrance, tail and
hold times are presentation; the staged cel order plays the command.

Each cel gets its measured alpha-silhouette bands on the Animator's shared
world-height splits (0 / 130 / 300, closed at the cel's own crown). The
extend cel's drawn boots carry the one contact: the zone follows the measured
boot tip and covers the boot band, and it starts at the boots' base so the
torso and the planted mitts stay out of the strike. The outcome numbers copy
the existing grounded crouch kick the move shares as its tuning reference
(#680): one contact, `low` level, an ordinary light reaction, no launcher.
The root stays planted — the reach comes from the staged drawings, so no
advance is declared. Re-running is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json
import re

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/animator/crouch-kick-b-v2'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'
combat_path = project / 'scene-lab/src/fight/combat-data.json'

SOURCE_REVISION = '63da09036d42861544196ddaeac58fed46765425'
BASE = 15
# The approved action order of the four cels: pose index, file.
FRAMES = [
    ('kick-b-lean', 'kick-b-lean.png', BASE),
    ('kick-b-load', 'kick-b-load.png', BASE + 1),
    ('kick-b-press', 'kick-b-press.png', BASE + 2),
    ('kick-b-extend', 'kick-b-extend.png', BASE + 3),
]
# The Animator's shared world-height splits; the last band closes at the cel's own crown.
BAND_BOTTOMS = [0, 130, 300]
# The approved displayed cadence of the staged cels: lean, load, press build the
# push, the extend holds the two-boot contact, and the return replays press,
# load, lean back into the crouch.
DURATIONS = [0.12, 0.12, 0.10, 0.18, 0.09, 0.10, 0.13]
# The one two-boot contact: the zone follows the drawn boots of the extend cel.
# The measured tip is asserted below; `bottom`/`top` keep the measured boot band
# inside with a small margin, `left` starts at the boots' base so the torso and
# the planted mitts never strike.
BOOT_BASE_FWD = 450
KICK_HIT = dict(left=BOOT_BASE_FWD, bottom=100, right=615.7, top=290)
# The existing grounded crouch kick stays the provisional tuning reference.
KICK_STATS = dict(damage=13, level='low', push=35, hitstun=0.34,
                  stop=[0.045, 0.07], reaction='light', lift=0)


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


def alpha_bbox(im):
    alpha = im.getchannel('A')
    width, height = im.size
    points = [(x, y) for y in range(height) for x in range(width) if alpha.getpixel((x, y)) >= 128]
    return [min(x for x, y in points), min(y for x, y in points),
            max(x for x, y in points) + 1, max(y for x, y in points) + 1]


def boot_band(im, anchor, scale):
    """Forward extent and the full vertical band of the drawn boots (everything at or past the boots' base)."""
    ax, ay = anchor
    width, height = im.size
    px = im.getchannel('A').load()
    hlo, hhi, fmax = None, None, None
    for x in range(width):
        fwd = (ax - x) * scale
        if fwd < BOOT_BASE_FWD:
            continue
        rows = [y for y in range(height) if px[x, y] >= 128]
        if rows:
            fmax = fwd if fmax is None else max(fmax, fwd)
            low, high = (ay - max(rows)) * scale, (ay - min(rows)) * scale
            hlo = low if hlo is None else min(hlo, low)
            hhi = high if hhi is None else max(hhi, high)
    return (round(fmax, 1), round(hlo, 1), round(hhi, 1))


def sole_above_anchor(im, anchor):
    alpha = im.getchannel('A').load()
    width, height = im.size
    lowest = max(y for y in range(height) for x in range(width) if alpha[x, y] >= 128)
    return anchor[1] - lowest


sums = {}
for line_text in (source_dir / 'SHA256SUMS').read_text().splitlines():
    if not line_text.strip():
        continue
    digest, path = line_text.split()
    sums[path[2:] if path.startswith('./') else path] = digest
registration = json.loads((source_dir / 'registration.json').read_text())
assert registration['approvedVersion'] == 'animator-base-attacks-v2 / kick-b', 'the approved preview drifted'
assert registration['arena'] == 'shopfront' and registration['ground'] == 820, 'the stage drifted'
# The approved staged order and displayed cadence: lean, load, press, extend,
# then the same art back to the lean the crouch resumes.
staged = [frame for frame in registration['preview']['frames']][1:-1]
assert [frame['pose'] for frame in staged] == ['kick-b-lean', 'kick-b-load', 'kick-b-press', 'kick-b-extend',
                                               'kick-b-press', 'kick-b-load', 'kick-b-lean'], 'the staged order drifted'
assert [frame['ms'] for frame in staged] == [120, 120, 100, 180, 90, 100, 130], 'the approved cadence drifted'

manifest = json.loads(manifest_path.read_text())
combat = json.loads(combat_path.read_text())
assert len(manifest['animator']) in (BASE, BASE + len(FRAMES)), 'the Animator set must hold exactly the defense cels or the exported kick'

records = []
envelopes = {}
for name, filename, pose in FRAMES:
    relative = f'frames/{filename}'
    source = source_dir / relative
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert sums[relative] == digest, source
    item = registration['sprites'][name]
    assert item['sha256'] == digest, f'{name} is not the pinned cel'
    original = Image.open(source).convert('RGBA')
    assert list(original.size) == item['size'], f'{name} size drifted'
    assert alpha_bbox(original) == item['visualAlphaBounds'], f'{name} silhouette drifted'
    anchor = tuple(item['anchor'])
    scale = item['scale']
    target = runtime_dir / f'animator-{pose}.webp'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    # Floor registration: the approved bbox bottom rests on the anchor, so the
    # drawn contact sits on the shared ground line (the artist's own threshold
    # may keep a 1px scan difference).
    sole = anchor[1] - item["visualAlphaBounds"][3]
    assert sole == 0, f'{name} sole at {sole}px from the anchor'
    assert abs(sole_above_anchor(decoded, anchor)) <= 1, f'{name} pixel sole off the anchor'
    crown = round((anchor[1] - item['visualAlphaBounds'][1]) * scale, 1)
    splits = BAND_BOTTOMS + [crown]
    assert crown > splits[-2], f'{name} has no head band above {splits[-2]}'
    envelopes[pose] = [measured_box(decoded, anchor, scale, lo, hi) for lo, hi in zip(splits, splits[1:])]
    frame = dict(width=original.size[0], height=original.size[1], anchorX=anchor[0], anchorY=anchor[1], scale=scale)
    if len(manifest['animator']) <= pose:
        assert len(manifest['animator']) == pose
        manifest['animator'].append(frame)
    else:
        assert manifest['animator'][pose] == frame, f'manifest entry {pose} drifted'
    records.append(dict(key='animator', index=pose, id=f'animator-{name.replace("kick-b-", "")}',
                        source=f'handoff/animator/crouch-kick-b-v2/{relative}',
                        source_revision=SOURCE_REVISION, source_sha256=digest,
                        runtime=f'scene-lab/public/art/fight/animator-{pose}.webp',
                        runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                        registration=frame, rgba_matches_source=True,
                        bbox=item['visualAlphaBounds'], sole_above_anchor=sole, crown=crown))

# The contact cel's drawn boots carry the strike: the measured tip bounds the
# zone and the full boot band stays inside it.
forward, boot_bottom, boot_top = boot_band(Image.open(source_dir / 'frames/kick-b-extend.png').convert('RGBA'),
                                           tuple(registration['sprites']['kick-b-extend']['anchor']),
                                           registration['sprites']['kick-b-extend']['scale'])
assert abs(forward - KICK_HIT['right']) <= 0.1, f'the boot tip drifted to {forward:.1f}'
assert KICK_HIT['bottom'] <= boot_bottom and KICK_HIT['top'] >= boot_top, 'the zone must cover the boot band'

manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
combat['geometry']['animatorCrouchKick'] = {str(pose): boxes for pose, boxes in envelopes.items()}


def line(value):
    return json.dumps(value, separators=(',', ':'))


def splice(text, key, value, after, pattern=None):
    """Keeps the catalog's one-line geometry style instead of reformatting the file."""
    body = f'    "{key}": {line(value)},'
    pattern = pattern or re.compile(rf'^    "{key}": [^\n]*$', re.MULTILINE)
    if pattern.search(text):
        return pattern.sub(lambda _: body, text, count=1)
    anchor = re.search(rf'^    "{after}": [^\n]*$', text, re.MULTILINE)
    assert anchor, f'the {after} geometry line is missing'
    return text[:anchor.end()] + '\n' + body + text[anchor.end():]


def compact(value):
    """The catalog's compact cel style: one line per box and per phase array."""
    if isinstance(value, dict):
        return '{' + ','.join(f'{json.dumps(k)}:{compact(v)}' for k, v in value.items()) + '}'
    if isinstance(value, list):
        return '[' + ','.join(compact(entry) for entry in value) + ']'
    return json.dumps(value)


poses = [pose for _, _, pose in FRAMES]
cels = [
    dict(phase='windup', duration=DURATIONS[0], pose=poses[0], hit=[], hurt=envelopes[poses[0]]),
    dict(phase='windup', duration=DURATIONS[1], pose=poses[1], hit=[], hurt=envelopes[poses[1]]),
    dict(phase='windup', duration=DURATIONS[2], pose=poses[2], hit=[], hurt=envelopes[poses[2]]),
    dict(phase='active', duration=DURATIONS[3], pose=poses[3], hit=[KICK_HIT], hurt=envelopes[poses[3]]),
    dict(phase='recovery', duration=DURATIONS[4], pose=poses[2], hit=[], hurt=envelopes[poses[2]]),
    dict(phase='recovery', duration=DURATIONS[5], pose=poses[1], hit=[], hurt=envelopes[poses[1]]),
    dict(phase='recovery', duration=DURATIONS[6], pose=poses[0], hit=[], hurt=envelopes[poses[0]]),
]
text = combat_path.read_text()
# The geometry table and the move entry share the key, so both patterns carry a
# disambiguating shape: the table is the pose-keyed one-liner `{"15": ...}`, the
# move opens with its damage stat.
geometry_pattern = re.compile(r'^    "animatorCrouchKick": \{"15": [^\n]*$', re.MULTILINE)
move_pattern = re.compile(r'^    "animatorCrouchKick": \{\n      "damage":.*?\n      \]\n    \}\n', re.MULTILINE | re.DOTALL)
text = splice(text, 'animatorCrouchKick', {str(pose): boxes for pose, boxes in envelopes.items()}, 'animatorStates',
              geometry_pattern)
move = dict(KICK_STATS, cels=cels)
body = '    "animatorCrouchKick": {\n'
body += ''.join(f'      "{key}": {compact(move[key])},\n' for key in ('damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'))
body += '      "cels": [\n' + ',\n'.join(f'        {compact(cel)}' for cel in move['cels']) + '\n      ]\n'
body += '    }\n'
if move_pattern.search(text):
    text = move_pattern.sub(lambda _: body, text, count=1)
else:
    # The kick joins at the end of the moves map: the current last entry gains
    # its comma, the new entry closes the map without one.
    anchor = re.search(r'^    "officerLeadKick": \{.*?\n    \}(?=\n  \}\n\}\n?$)', text, re.MULTILINE | re.DOTALL)
    assert anchor, 'the last catalog move entry is missing'
    text = text[:anchor.end()] + ',\n' + body + text[anchor.end():]
combat_path.write_text(text)
combat = json.loads(combat_path.read_text())

# The shipped kick: three push cels, one two-boot contact and the staged art
# back into the crouch, with the shared grounded crouch kick's outcome.
assert combat['moves']['animatorCrouchKick']['cels'] == cels, 'the kick cel schedule drifted'
assert combat['moves']['animatorCrouchKick']['level'] == 'low' and combat['moves']['animatorCrouchKick']['reaction'] == 'light', \
    'the kick keeps the existing grounded crouch kick outcome'
assert combat['geometry']['animatorCrouchKick'] == {str(pose): boxes for pose, boxes in envelopes.items()}

(root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
print('Animator crouch kick: four sources certified, lossless WebP pixel-exact, shared root on the normal floor,')
print(f'boot tip {forward:.1f}px forward over {boot_bottom:.1f}..{boot_top:.1f}px band; envelopes '
      f'{[len(boxes) for boxes in envelopes.values()]} boxes.')
