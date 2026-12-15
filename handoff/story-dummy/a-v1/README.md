# Passive story dummy · approved burlap variant A

The owner selected the burlap dummy with stitched chest target and requested a dedicated drawing for taking a hit. It is the temporary campaign opponent in the remaining five story fights. It stands at rest with its hands down and reacts only to incoming hits and ordinary fight physics.

- [Rest pose](idle.png) and [body-hit reaction](hurt.png) are the exact selected transparent 1024 × 1536 sprites. Their face, mittens, seams, knee patches and boot placement match.
- [Comparison](poses.jpg), [normal preview](impact.gif) and [4× slow preview](impact-slow.gif) show the receiving pose with an existing Boxer strike. The GIF timing illustrates the art. Gameplay reaction and round timing come from the fight model.
- [Registration](registration.json) records boot measurements and the comparison placement. The reference visual scale is 0.4024556617 into a 1600 × 900 logical canvas. Source root anchors are approximately (473, 1490) for idle and (473.5, 1490) for hurt. Preserve the same floor line and both boot positions when cropping or exporting. Ground-level anchoring applies before the game's existing pushback, launch or fall transforms.
- A readable knockdown or KO uses the shared reaction/ending pose transforms with this art as the source. Keep standing and taking a hit as distinct drawn cels.
- [ImageGen prompt for the hit reaction](prompt.txt).
