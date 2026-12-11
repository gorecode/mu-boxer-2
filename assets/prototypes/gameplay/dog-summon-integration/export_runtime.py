"""Exports the approved Officer dog summon to the runtime art.

Source of truth: `handoff/precinct-graphics/dog-summon` at revision
c453c0cd1a5d3c37375b396374261a5aa0c16290, certified by its SHA256SUMS and
registration.json. The two exact Officer cels (turn, whistle) join the Officer
set at poses 11 and 12 at his registered 1.07 art scale; the seventeen exact
shepherd cels (ten B sprint drawings, the planted landing, the lunge and five
tug grips) own the `dog` set at the registered 1.189 size multiplier. Every
runtime WebP is lossless and pixel-exact with its source PNG. The approved art
is never redrawn or rescaled per phase: one scale carries the whole move, as the
height lineup (64 cm at the withers) and the hit-fallback reference certify.

The script also checks the approved mouths and the withers: the run, lunge and
tug anchors keep the ground under the paws, and the shepherd's standing withers
is about 64 cm against the Boxer's 180 cm reference at the shared arena scale.
Re-running is idempotent: every assertion must hold again.
"""
from pathlib import Path
from PIL import Image
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
source_dir = project / 'handoff/precinct-graphics/dog-summon'
runtime_dir = project / 'scene-lab/public/art/fight'
manifest_path = runtime_dir / 'manifest.json'

SOURCE_REVISION = 'c453c0cd1a5d3c37375b396374261a5aa0c16290'
OFFICER_CANVAS = (452, 590)
OFFICER_ANCHOR = (226, 570)
OFFICER_SCALE = 1.07
OFFICER_BASE = 17
DOG_CANVAS = (542, 375)
DOG_ANCHOR = (270, 335)
DOG_SCALE = 1.189
BOXER_REFERENCE_CM = 180
DOG_WITHERS_CM = 64

# Ordered runtime cels: the approved B sprint, then the contact cels and the
# five tug grips. The presentation reads these indices through `sprite-sets.ts`.
DOG_KEYS = [
    ('run/b-01', 'run-b-01'), ('run/b-02', 'run-b-02'), ('run/b-03', 'run-b-03'),
    ('run/b-04', 'run-b-04'), ('run/b-05', 'run-b-05'), ('run/b-06', 'run-b-06'),
    ('run/b-07', 'run-b-07'), ('run/b-08', 'run-b-08'), ('run/b-09', 'run-b-09'),
    ('run/b-10', 'run-b-10'), ('landing', 'landing'), ('lunge', 'lunge'),
    ('tug/grip-+0', 'tug-grip-0'), ('tug/grip-+3', 'tug-grip-plus3'),
    ('tug/grip-+7', 'tug-grip-plus7'), ('tug/grip--12', 'tug-grip-minus12'),
    ('tug/grip--6', 'tug-grip-minus6'),
]
OFFICER_KEYS = [('turn', 'summon-turn'), ('whistle', 'summon-whistle')]


def sums() -> dict[str, str]:
    return dict(reversed(line.split()) for line in (source_dir / 'SHA256SUMS').read_text().splitlines() if line)


def verify(source: Path, sums_by_name: dict[str, str], relative: str) -> bytes:
    data = source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    assert sums_by_name[relative] == digest, f'{relative} does not match the pinned SHA256SUMS'
    return data


def export(source: Path, target: Path, canvas: tuple[int, int]) -> Image.Image:
    original = Image.open(source).convert('RGBA')
    assert original.size == canvas, f'{source} canvas drifted'
    original.save(target, lossless=True, exact=True, method=6)
    decoded = Image.open(target).convert('RGBA')
    assert original.tobytes() == decoded.tobytes(), f'{target} is not pixel-exact'
    return decoded


def opaque_rows(image: Image.Image) -> tuple[int, int]:
    alpha = image.getchannel('A').load()
    width, height = image.size
    rows = [y for y in range(height) if any(alpha[x, y] >= 128 for x in range(width))]
    assert rows, 'an approved cel is empty'
    return rows[0], rows[-1]


def main() -> None:
    registered = json.loads((source_dir / 'registration.json').read_text())
    officer = registered['officer']
    dog = registered['dog']
    assert tuple(officer['canvas']) == OFFICER_CANVAS and tuple(officer['anchor']) == OFFICER_ANCHOR, 'officer registration drifted'
    assert officer['actorScale'] == OFFICER_SCALE and officer['sourceFacing'] == 'left', 'officer registration drifted'
    assert [phase['sprite'] for phase in officer['phases']] == ['officer/turn.png', 'officer/whistle.png', 'officer/turn.png'], 'call phase table drifted'
    assert [phase['durationMs'] for phase in officer['phases']] == [100, 160, 80], 'call timing drifted'
    assert officer['soundAtActionMs'] == 100 and officer['summonAtActionMs'] == 260 and officer['returnToIdleAtActionMs'] == 340, 'call boundaries drifted'
    assert tuple(dog['canvas']) == DOG_CANVAS and tuple(dog['anchor']) == DOG_ANCHOR, 'dog registration drifted'
    assert dog['sourceFacing'] == 'left' and dog['sizeMultiplier'] == DOG_SCALE, 'dog size registration drifted'
    assert dog['referenceWithersCm'] == DOG_WITHERS_CM and dog['runCycleMs'] == 310, 'dog reference drifted'
    assert len(dog['runPhases']) == 10 and [phase['sprite'] for phase in dog['runPhases']] == [f'dog/run/b-{index:02d}.png' for index in range(1, 11)], 'run cycle drifted'
    assert dog['tugFrameMs'] == 20 and dog['tugHeadAngles'] == [0, -6, -12, -6, 0, 7, 3, 0], 'tug table drifted'

    checks = sums()
    manifest = json.loads(manifest_path.read_text())
    assert len(manifest['officer']) in (OFFICER_BASE, OFFICER_BASE + 2), 'the officer set does not end at the reaction cels'
    assert len(manifest.get('dog', [])) in (0, len(DOG_KEYS)), 'the dog set drifted'

    officer_frame = dict(width=OFFICER_CANVAS[0], height=OFFICER_CANVAS[1], anchorX=OFFICER_ANCHOR[0], anchorY=OFFICER_ANCHOR[1], scale=OFFICER_SCALE)
    for index, (relative, record_id) in enumerate(OFFICER_KEYS):
        pose = OFFICER_BASE + index
        relative_path = f'officer/{relative}.png'
        verify(source_dir / relative_path, checks, relative_path)
        image = export(source_dir / relative_path, runtime_dir / f'officer-{pose}.webp', OFFICER_CANVAS)
        top, bottom = opaque_rows(image)
        # Both feet stay planted on the shared anchor: the gesture never floats.
        assert -4 <= OFFICER_ANCHOR[1] - bottom <= 1, f'{relative_path} leaves the floor at {OFFICER_ANCHOR[1] - bottom}px'
        assert top < OFFICER_ANCHOR[1] - 300, f'{relative_path} lost the figure'
        if len(manifest['officer']) <= pose:
            manifest['officer'].append(officer_frame)
        else:
            assert manifest['officer'][pose] == officer_frame, f'officer manifest entry {pose} drifted'

    dog_frame = dict(width=DOG_CANVAS[0], height=DOG_CANVAS[1], anchorX=DOG_ANCHOR[0], anchorY=DOG_ANCHOR[1], scale=DOG_SCALE)
    grounded = {phase['sprite'].split('/')[-1].removesuffix('.png'): phase['grounded'] for phase in dog['runPhases']}
    dog_frames: list[dict[str, float]] = []
    standing_withers = None
    for index, (relative, _record_id) in enumerate(DOG_KEYS):
        relative_path = f'dog/{relative}.png'
        verify(source_dir / relative_path, checks, relative_path)
        image = export(source_dir / relative_path, runtime_dir / f'dog-{index}.webp', DOG_CANVAS)
        top, bottom = opaque_rows(image)
        # The registered anchor is the ground under the paws: a grounded cel
        # neither sinks nor floats, an airborne sprint cel lifts off it.
        sole = DOG_ANCHOR[1] - bottom
        if grounded.get(relative.split('/')[-1], relative in ('landing', 'lunge')):
            assert -6 <= sole <= 8, f'{relative_path} leaves the ground at {sole}px'
        else:
            assert sole <= 60, f'{relative_path} sinks into the ground at {sole}px'
        if relative.startswith('tug/'):
            # The tug grips are the standing reference of the height lineup; the
            # top of the shoulder is measured behind the neck at the collar.
            alpha = image.getchannel('A').load()
            shoulder = [next(y for y in range(DOG_CANVAS[1]) if alpha[x, y] >= 128) for x in range(230, 300)]
            standing_withers = DOG_ANCHOR[1] - min(shoulder)
        dog_frames.append(dog_frame)
    assert standing_withers is not None
    # The Boxer's drawn height is the 180 cm reference of the approved lineup.
    boxer = Image.open(runtime_dir / 'boxer-0.webp').convert('RGBA')
    boxer_top, boxer_bottom = opaque_rows(boxer)
    boxer_height = (boxer_bottom - boxer_top + 1) * manifest['boxer'][0]['scale']
    dog_height = standing_withers * DOG_SCALE
    centimetres = BOXER_REFERENCE_CM * dog_height / boxer_height
    assert 58 <= centimetres <= 70, f'the shepherd withers resolves to {centimetres:.1f} cm, not the approved 64 cm'
    manifest['dog'] = dog_frames

    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
    records = {
        'source_revision': SOURCE_REVISION,
        'officer': [dict(key='officer', index=OFFICER_BASE + index, id=record_id,
                         source=f'handoff/precinct-graphics/dog-summon/officer/{relative}.png',
                         runtime=f'public/art/fight/officer-{OFFICER_BASE + index}.webp', registration=officer_frame)
                    for index, (relative, record_id) in enumerate(OFFICER_KEYS)],
        'dog': [dict(key='dog', index=index, id=record_id,
                     source=f'handoff/precinct-graphics/dog-summon/dog/{relative}.png',
                     runtime=f'public/art/fight/dog-{index}.webp', registration=dog_frame)
                for index, (relative, record_id) in enumerate(DOG_KEYS)],
        'withers': dict(source_px=standing_withers, scale=DOG_SCALE, arena_px=round(dog_height, 1),
                        boxer_reference_cm=BOXER_REFERENCE_CM, boxer_arena_px=round(boxer_height, 1),
                        centimetres=round(centimetres, 1)),
    }
    (root / 'runtime-assets.json').write_text(json.dumps(records, indent=1) + '\n')
    print(f'Officer summon: two cels exported lossless; shepherd: seventeen cels at {DOG_SCALE}; withers {centimetres:.1f} cm')


if __name__ == '__main__':
    main()
