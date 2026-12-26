# Angelika — Last Dance («Последний танец»)

Angelika sends her whip out low and catches the opponent’s leading ankle. The ring tightens and follows the ankle during the backward tug. She releases the lash before the opponent lands on their original side. The landing runs through a distinct stumble, seated impact and grounded hold. A successful low block disperses the tip before the loop forms.

## Proportion correction

This version replaces the v1 cast and pull for issue #1188. The cast is a new lower key with corrected hair and robe width. The pull uses the already approved whip load cel with its exact PNG and native registration, with the hand following the movement in the preview. Neither the camera nor the underlying fighter scale changes. Compare the stage matched [before and after sheet](audit/size-comparison.jpg) and [width checks](audit/widths.txt).

## Preview and source

- [Clean hit](gifs/ankle-hook-hit.gif) · [Hit at quarter speed](gifs/ankle-hook-hit-slow.gif) · [Mirrored hit](gifs/ankle-hook-hit-left.gif) · [Low block](gifs/ankle-hook-block.gif) · [Block at quarter speed](gifs/ankle-hook-block-slow.gif).
- [Detail sheet](audit/ankle-hook-detail.jpg) · [Decoded hit timeline](audit/ankle-hook-hit-decoded.jpg) · [Decoded block timeline](audit/ankle-hook-block-decoded.jpg).
- [Angelika keys and grip anchors](registration.json) · [Preview Boxer reaction and ankle anchors](boxer-registration.json) · [Path, wrap and phase data](timeline.json) · [Frame preflight](preflight.txt) · [GIF verification](verification.txt).

The preview shares the normal whip’s fixed lash length. `timeline.json` contains preview-camera sample positions and per-frame milliseconds, with the closed ring stored separately from the free line so the ring follows the ankle instead of the hand. Mirror both paths and their anchors together. In game, use each roster fighter’s contact geometry, pose registrations and standard knockdown/get-up. The new Boxer cels stage the loss of balance and landing; they do not prescribe universal opponent sprites.

## Proposed gameplay

Standing **Down → Back + Heavy Hand** consumes the complete direction history before the simple **Back + Heavy Hand** binding. The initial catch is a ground-level, blockable contact while the opponent has valid footing. On success, the local ankle attachment lasts only through the committed tug, then it releases into a regular same-side knockdown. Tune the displacement and recovery alongside the existing sweep. A legal low guard, jump out of reach, wall boundary or interruption must leave a finite, deterministic outcome.

Art baseline `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`. Common whip path and rendering integration is tracked in [#1185](https://github.com/gorecode/mu-boxer-2/issues/1185).
