# Angelika — Starlight Entrance («Звёздный выход»)

Angelika takes hold of both lapels, pulls the robe open, and reveals an opaque field of orbiting stars. A single forward flash dazzles a nearby opponent who is open at contact. On a successful guard the flash breaks against the forearms. The hit preview shows Boxer shielding his eyes, with fading stars around his head until the effect clears.

## Preview

- [Hit](gifs/starlight-hit.gif) · [Block](gifs/starlight-block.gif) · [Hit at quarter speed](gifs/starlight-hit-slow.gif) · [Block at quarter speed](gifs/starlight-block-slow.gif).
- [Mirrored hit](gifs/starlight-hit-left.gif) · [Mirrored block](gifs/starlight-block-left.gif).
- [Detail sheet](audit/detail.jpg) · [Character keys without effects](audit/clean-poses.jpg) · [Decoded hit timeline](audit/starlight-hit-decoded.jpg) · [Decoded block timeline](audit/starlight-block-decoded.jpg).

## Proposed gameplay

The preview stages a grounded, interruptible windup and a single short-range forward flash. Read guard and hit eligibility at contact. A successful guard avoids the blind altogether. A target outside the reach or behind the flash stays unaffected. Start tuning with roughly **0.9 seconds** of blind and zero direct damage. Preserve basic controls and a readable status cue in shared-screen play. The preview settles the animation and hit/block distinction. The exact gameplay penalty and frame data remain tuning decisions.

## Source and verification

- The [registered Angelika keys](registration.json) include the pinned original idle, a lapel grip key, an open key, the lining mask and the flash origin. The [Boxer reaction key](boxer-registration.json) is a preview pose for the visual beat. Established Boxer idle and guard come from the game sprite registry.
- The [timeline](timeline.json) describes the visual timing and direction. Keep the opaque lining visible on every open frame, including frames where the stars are dim. Animate the stars as a separate effect layer and clip the inner stars to the lining. Draw the outward flash and the blindness indicator at their own anchors.
- [Frame preflight](preflight.txt) · [GIF decode audit](decode.txt) · [Visual review](review.md). The stage and character registration were matched to game baseline `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`.
