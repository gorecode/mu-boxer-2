# Angelika standing Heavy shoulder bump «Мы закрыты!» (#1095)

Integration evidence for the staged Angelika's plain standing Heavy route. The
approved package is `handoff/fighters/angelika/normals-v1`, pinned at
`296c881d02e91ff0226b3594fd10f9af1b8e09d4`:

- normal GIF `gifs/shoulder-bump.gif`, 4× GIF `gifs/shoulder-bump-slow.gif`,
  frame review `audit/shoulder-bump.jpg`, and the exact source sheet
  `source/shoulder-contact.png`;
- registration `registration.json`: the opening `idle-a` reuses the #1092 base
  `angelika-0.webp` byte-exact (`0.206`, anchor `361, 1535`); `heavy-load`
  (`521×1011`, anchor `253.338, 998`, scale `0.313`) and `shoulder-bump`
  (`916×1705`, anchor `418.913, 1692`, scale `0.183`, marked contact
  `[886, 415]`) keep the handoff anchors and scales verbatim;
- runtime export script
  `assets/prototypes/gameplay/angelika-shoulder-bump-v1/export_runtime.py` and
  hash ledger `assets/prototypes/gameplay/angelika-shoulder-bump-v1/runtime-assets.json`;
- lossless runtime cels
  `scene-lab/public/art/fight/angelika-shoulder-bump-0..2.webp` (byte-identical
  idle-a reuse, heavy-load and shoulder-bump), registered in
  `scene-lab/public/art/fight/manifest.json`.

The ledger records source and exported hashes, decoded RGBA/alpha/opaque
digests, and four measured standing envelopes per cel. Both attack anchors keep
the slippers on the registered floor line (`sole_above_anchor 0.0` / `0.183`
world px), their crowns stay below the base standing crown (`308.3` / `307.4`
vs `313.7`), and the contact drawing drives the front shoulder past the loaded
preparation (`front 88.8` vs `79.7`).

## Runtime timing, collision, advance and input

- Clip `angelikaShoulderBump` (three cels, registered set of three):
  - windup `heavy-load` (pose 1) `0.14 s`, inactive;
  - active `shoulder-bump` (pose 2) `0.10 s`, active window `0.14..0.24 s`;
  - settle holds pose 2 for `0.10 s`, inactive recoil;
  - recovery replays `heavy-load` (pose 1) `0.14 s`, then the reused base
    `idle-a` (pose 0) `0.10 s`; total recovery `0.34 s`, full clip `0.58 s`.
  The pinned preview rhythm is prepare 140 ms → contact 100 ms → return 140 ms;
  the recoil hold follows the shared heavy normal convention and gives the
  Heavy its longer tell and punishable exit (`0.14 s` startup, `0.34 s`
  post-contact tail, `0.58 s` total vs the standing light nudge's `0.07 s`,
  `0.19 s`, `0.33 s`).
- Tuning: damage `14`, level `mid`, push `36`, hitstun `0.42`, stop
  `[0.055, 0.085]`, reaction `heavy`, lift `0`, no `slide` — the shared heavy
  mid row. The contact zone is single (one active cel, one hit, one block or one
  whiff) and the reaction stays grounded.
- Marked contact maps to world `(85.5, 233.7)` at the pinned anchor and scale.
  The measured front-shoulder box is `left 50.5, bottom 208.7, right 87.9,
  top 258.7`: the alpha silhouette within ±25 world px of the contact height,
  taking the forward 35 world px of that band. It covers the marked contact
  marker and the visible front shoulder; the preparation, recoil and return
  carry no active box. Catalog reach is `87.9 + 65 = 152.9`.
- Advance: the pinned preview contact frame carries `previewOffsetX: 8` at
  `worldToPreviewPx: 0.72`, so the committed runtime lunge is
  `8 / 0.72 = 11.111` world px. The cumulative `advance`
  `[0, 11.111, 11.111, 11.111, 11.111]` starts on the active contact cel
  (after the stationary heavy-load tell) and holds the step through recovery;
  the shared `advanceWorkerTravel` clamps every step to the 140 px body
  separation and the arena wall, so contact starts within legal body separation
  and the attacker never walks through the target.
- Input: plain neutral grounded Heavy routes through the shared standing melee
  route (`stance: standing, entry: standalone, transition: hold`) on remappable
  keyboard, API-emulated pad and DEV touch. Holding Down/guard/Up/Left/Right,
  being crouched or airborne, and a missing grant refuse the press before the
  buffer; releasing Down restores the plain press. Heavy never moves the
  standing Light hand selector and never touches the generic heavy hand, while
  Held Down + Light still starts the staged crouching palm shove. One grant
  `angelikaShoulderBump` and one declared command button `heavy`; no recipe,
  series, extra state or CPU policy. The named CPU proof stays #1091 and the
  public release stays #1090. `RULES_IDENTITY_VERSION` is `146` in the merged
catalog with the far backhand, toe nudge and crouching palm shove.

## Visual capture and tracking

Runtime captures came from the local preview at the real DEV fight stand and
Animation Viewer routes with the Playwright clock and real keyboard, pad and
touch input. Composition reference:
`handoff/fighters/angelika/normals-v1/audit/shoulder-bump.jpg`; the pinned
sheet, runtime captures and measured shoulder box are compared in
`comparison-against-pinned-references.png`.

| File | Surface / state |
| --- | --- |
| `comparison-against-pinned-references.png` | Pinned normals-v1 audit sheet beside the runtime windup, active contact and recovery captures |
| `angelika-shoulder-bump-windup-p1-1366x768-ru.png` | P1 right-facing Angelika, heavy-load preparation (pose 1, inactive; directional tell and tuck) |
| `angelika-shoulder-bump-contact-p1-1366x768-ru.png` | Active contact (pose 2): the front shoulder lands one mid hit for −14 |
| `angelika-shoulder-bump-recovery-p1-1366x768-ru.png` | Recovery begins on the heavy-load return cel (pose 1) while the dummy recoils |
| `angelika-shoulder-bump-aftermath-p1-1366x768-ru.png` | Usable recovery after the clip; idle stance regained |
| `angelika-shoulder-bump-guard-p1-1366x768-ru.png` | Training guard holds the single mid contact without health damage |
| `angelika-shoulder-bump-whiff-p1-1366x768-ru.png` | Contact cel fired from beyond reach: clean whiff |
| `angelika-shoulder-bump-whiff-arena-p1-1366x768-ru.png` | Whiff aftermath: no health change and the seat returns to idle |
| `angelika-shoulder-bump-idle-p2-mirrored-1366x768-ru.png` | P2 Angelika mirrored to face left in the second seat |
| `angelika-shoulder-bump-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=angelika&id=angelikaShoulderBump&out=hit` scrubbed to the front-shoulder contact cel |
| `angelika-shoulder-bump-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` at the same contact cel |
| `angelika-shoulder-bump-viewer-hit-side-m1-1366x768-ru.png` | Viewer `out=hit&side=-1` mirrored facing at contact |
| `angelika-shoulder-bump-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` mirrored facing at contact |
| `angelika-shoulder-bump-touch-p1-360x800-ru.png` | Mobile touch panel: the reachable Heavy tap starts the clip and lands one −14 contact |
| `angelika-shoulder-bump-contact-{320x568,390x844,844x390,768x1024,1366x768,1920x1080}-ru.png` | Required viewports with the active contact framed and the HUD/controls reachable |
| `angelika-shoulder-bump-contact-1366x768-en.png` | English HUD naming `WE ARE CLOSED` at active contact |

## Checks performed

- `cd scene-lab && npm run typecheck` (types plus the fighter-handoff check),
  `npm run lint`, full `npm test`, and `npm run build`.
- `tests/angelika-shoulder-bump.test.ts` — catalog/route/tuning, pinned hashes
  and lossless WebP certification, measured envelopes and front-shoulder zone,
  preview lunge advance, both seats/facings, active/inactive and
  input-release boundaries, body-separation/wall caps, guard heights, whiff,
  refusal boundaries, partial grant, Light-selector preservation, fresh-round
  retry and registered clip bindings.
- Playwright `tests/angelika-shoulder-bump.spec.ts` across desktop and mobile
  projects (keyboard, remapped Heavy, API-emulated pad, touch, guard, whiff,
  Retry, stand guide, both viewer facings, viewports and EN HUD).

## Review notes

- The runtime windup, contact and recovery captures replay the pinned
  `idle-a → heavy-load → shoulder-bump → shoulder-bump → heavy-load → idle-a`
  sequence at the game camera. The weight shifts into the front shoulder while
  the arms stay tucked and both slippers stay on the registered floor line,
  without any FX.
- Both facings were reviewed: P1 plays the canonical right-facing kit
  unmirrored, P2 mirrors the registered envelopes, and the Animation Viewer
  `side=-1` captures mirror the contact/whiff drawings.
- The single active mid window resolves one contact only; the standing guard
  and the crouching guard both hold it, the whiff and block preserve the full
  recovery without a side swap, and the hidden hitzone-free preparation,
  recoil and return keep the directional tell readable and punishable.
- The public versus/practice pickers, Story `service` placeholder and named
  CPU policy remain unchanged for #1090/#1091.
