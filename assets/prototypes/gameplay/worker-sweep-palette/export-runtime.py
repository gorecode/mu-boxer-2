from pathlib import Path
import hashlib
import json

from PIL import Image

ROOT = Path(__file__).resolve().parent
PROJECT = ROOT.parents[3]
ART = PROJECT / 'scene-lab/public/art/fight'

REGISTRATION = {'width': 647, 'height': 314, 'anchorX': 405, 'anchorY': 314, 'scale': 1.1}
APPROVED_SOURCE_SHA256 = '5f688d5eab4a2a1cd05292c7e65bc35cd193dae788c32aa027a3e096f9376685'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def opaque_bounds(image):
    return image.getchannel('A').point(lambda a: 255 if a >= 128 else 0).getbbox()


def shovel_tip(image):
    """Leftmost opaque pixel of the frame in arena units; the blade tip direction."""
    alpha = image.getchannel('A')
    for x in range(image.size[0]):
        rows = [y for y in range(image.size[1]) if alpha.getpixel((x, y)) >= 128]
        if rows:
            anchor_x, anchor_y, scale = REGISTRATION['anchorX'], REGISTRATION['anchorY'], REGISTRATION['scale']
            return {'image_x': x, 'arena_x': round((anchor_x - x) * scale, 2),
                    'arena_y': [round((anchor_y - rows[-1]) * scale, 2), round((anchor_y - rows[0]) * scale, 2)]}
    return None


def main():
    source = ROOT / 'frames/contact.png'
    output = ART / 'worker-9.webp'
    assert sha(source) == APPROVED_SOURCE_SHA256
    image = Image.open(source).convert('RGBA')
    assert image.size == (REGISTRATION['width'], REGISTRATION['height'])
    previous_bounds = opaque_bounds(Image.open(output).convert('RGBA'))
    image.save(output, lossless=True, exact=True)
    exported = Image.open(output).convert('RGBA')
    assert exported.tobytes() == image.tobytes()
    bounds = opaque_bounds(exported)
    assert bounds[:1] == previous_bounds[:1] and bounds[2:] == previous_bounds[2:]
    assert abs(bounds[1] - previous_bounds[1]) <= 2
    manifest = json.loads((ART / 'manifest.json').read_text())
    assert manifest['worker'][9] == REGISTRATION
    unchanged = {p.name: sha(p) for p in sorted(ART.glob('worker-*.webp')) if p.name != output.name}
    assert len(unchanged) == 15
    report = {
        'source': str(source.relative_to(PROJECT)),
        'source_sha256': sha(source),
        'approved_variant': 'A',
        'source_url': 'https://raw.githubusercontent.com/gorecode/mu-boxer-2/f52df802537573630fbdfa2d166e85a1bed10a0e/handoff/worker-graphics/sweep/contact.png',
        'runtime': str(output.relative_to(PROJECT)),
        'runtime_sha256': sha(output),
        'rgba_matches_source': True,
        'registration': REGISTRATION,
        'opaque_bounds': bounds,
        'previous_opaque_bounds': previous_bounds,
        'shovel_tip_arena': shovel_tip(exported),
        'unchanged_worker_sha256': unchanged,
    }
    (ROOT / 'runtime-assets.json').write_text(json.dumps(report, indent=2) + '\n')
    print('Approved sweep contact RGBA exported to worker-9.webp; registration unchanged; 15 other worker drawings unchanged')


if __name__ == '__main__':
    main()
