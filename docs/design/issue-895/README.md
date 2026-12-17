# Animator off-screen claw jump — registered art and poses (#895)

The approved v3 handoff `handoff/animator/edge-return-v3` (revision
`107c0ce19298d29be34944f64faeca3b45511748`, all `SHA256SUMS` verified) is
registered as the five-cel `animatorEdgeReturn` set: the reused approved idle
and crouch, the calibrated edge takeoff, and the reused returning windup and
strike. Runtime trajectory, damage and commands stay with the companion task
#896; this page documents the art/pose evidence from this PR's head.

All captures below are the scoped staging fixture's 1600×900 Shopfront canvas
at normal scale, from this PR head, in the GIF-faithful staging (the Animator
faces its departure edge; the pinned preview projects x as `1600 - x`, so the
game staging mirrors the preview world around the arena centre). Each canvas
capture is compared through the pinned v3 landmarks — the nose to near-eye
span — against the idle reference inside the 6 % tolerance, never through the
full alpha-box height: the takeoff and returning cels change knees and ears
while the head keeps its stature.

## The required strip

`edge-return-canvas-strip.png` — standing start, the calibrated takeoff, the
vacant edge after the departure, the returning two-paw windup, the staged
contact, and the landing whiff at the floor line.

## Per-beat captures (facing left, GIF-faithful)

| File | Beat | Pinned preview staging |
| --- | --- | --- |
| `edge-return-standing-facing-left.png` | standing start | world (1265, 820), canonical idle |
| `edge-return-crouch-facing-left.png` | already-crouched start | world (1265, 820), the approved crouch |
| `edge-return-takeoff-facing-left.png` | calibrated edge takeoff | world (1322, 667), scale 0.49 |
| `edge-return-empty-edge-facing-left.png` | departure's final beat | world (1766, 399) — root beyond the world edge, GIF-faithful edge fully vacant |
| `edge-return-windup-facing-left.png` | returning windup, paws back | world (333, 541) — fully visible reentry |
| `edge-return-strike-facing-left.png` | staged contact | world (457, 633) — the preserved claw contact envelope shown |
| `edge-return-landing-whiff-facing-left.png` | landing whiff | world (498, 820) — the strike drawing on the floor line |
| `edge-return-landing-crouch-facing-left.png` | landing crouch | world (434, 820) |
| `edge-return-recovery-stance-facing-left.png` | staged recovery | world (434, 820), the reused idle |

## Mirrored facings

`edge-return-takeoff-facing-right.png`,
`edge-return-windup-facing-right.png`,
`edge-return-strike-facing-right.png` and
`edge-return-empty-edge-facing-right.png` mirror the same registered cels
around the arena centre. The mirrored departure edge shows the pinned preview's
own boundary crossing: the departure beat's measured extent is
`[1561.7, 1866]` against the 1600 world width, so the trailing ear crosses the
edge inside the mirrored staging while the GIF-faithful edge is fully vacant.
The windup and strike reentry beats stay fully visible in both facings, as the
pinned preview requires.

## Measurements the ledger certifies

`assets/prototypes/gameplay/animator-edge-return-v3/runtime-assets.json`
records, per cel: the pinned source and revision, SHA-256 of the source, the
runtime WebP and its decoded RGBA/alpha/opaque hashes, the registration frame,
the alpha bbox, `sole_above_anchor = 0`, the measured hurt bands, the
front/back pose bounds in both facings, and the head-landmark calibration.

- Landmark head size (world px): idle 37.622 (reference), crouch 37.560
  (0.16 %), exit 37.503 (0.32 %), windup 39.154 (4.07 %), strike 39.154
  (4.07 %) — all inside the pinned 6 % tolerance.
- The v2 scale regression control: the two airborne cels at v2's 0.420 scale
  put the head at 31.931 world px — a 15.1 % drift, far outside the tolerance,
  which is the failure the guard exists to raise.
- The returning windup and strike preserve #886's registration exactly:
  identical source bytes, anchors, scales, hurt bands, partial/full claw-tip
  measurements and the claw contact envelope `{left: 160, bottom: 117.9,
  right: 274.8, top: 241.1}`.
