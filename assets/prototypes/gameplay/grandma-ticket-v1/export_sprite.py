"""Derive Grandma's approved Ticket No. 111 projectile sprite.

The approved ticket design lives in the committed story art
`assets/prototypes/queue-ticket-v1.png` — the paper card marked 111 the whole
game already shows in the queue scene. This script crops that card (a
perspective-straightened inset of the drawn card with its own ragged edges),
masks the held thumb sliver along the card's left edge and the background
corners with a rounded frame, and exports the lossless fight sprite the
projectile draws: `scene-lab/public/art/fight/vfx/ticket.webp`. No new artwork
is invented — the sprite is the approved ticket at game scale.
"""
from pathlib import Path
from PIL import Image, ImageDraw
import hashlib
import json

root = Path(__file__).resolve().parent
project = root.parents[3]
source = project / 'assets/prototypes/queue-ticket-v1.png'
target = project / 'scene-lab/public/art/fight/vfx/ticket.webp'

SOURCE_REVISION = 'd106981722f5f7f091f4700fbe1e29d6380d5f68'

original = Image.open(source).convert('RGB')
digest = __import__('hashlib').sha256(source.read_bytes()).hexdigest()
# PIL QUAD takes NW, SW, SE, NE corners of the drawn card in the illustration.
quad = (660, 196, 700, 686, 1132, 652, 1080, 162)
W, H = 460, 500
card = original.transform((W, H), Image.QUAD, quad, Image.BICUBIC)
card = card.crop((36, 8, 446, 460))
mask = Image.new('L', card.size, 0)
frame = ImageDraw.Draw(mask)
frame.rounded_rectangle([0, 0, card.width - 1, card.height - 1], radius=30, fill=255)
frame.rectangle([0, 112, 54, 368], fill=0)
out = card.convert('RGBA')
out.putalpha(mask)
target.parent.mkdir(parents=True, exist_ok=True)
out.save(target, lossless=True, exact=True, method=6)
decoded = Image.open(target).convert('RGBA')
assert decoded.size == out.size and out.tobytes() == decoded.tobytes()

width, height = out.size
record = dict(
    key='ticketProjectile', index=0, id='ticket-projectile',
    source='assets/prototypes/queue-ticket-v1.png',
    source_revision=SOURCE_REVISION, source_sha256=digest,
    derivation='perspective-straightened inset crop of the approved ticket card, '
               'rounded frame alpha, held-thumb sliver cleared',
    runtime='scene-lab/public/art/fight/vfx/ticket.webp',
    runtime_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
    registration=dict(width=width, height=height, anchorX=width // 2, anchorY=height // 2, scale=0.2),
    rgba_matches_source=True,
)
(root / 'sprite-ledger.json').write_text(json.dumps([record], indent=1) + '\n')
print(f"Ticket sprite: {width}x{height} exported from the approved story card")
