# PvP K.O. callout vertical centering — acceptance frames (#353)

#314 centered the versus callout horizontally; the shared `#ko-callout`
rule still anchored it at `top:40%`, so the message rendered above the
visible arena's vertical center — the reported 67px gap at 1280×670
(arena 335, callout 268). `before` frames show the defect on
`main@905df1b`, `after` frames show the versus `top:50%` override on
`fix@2d573c23`. Every frame is a full-viewport screenshot of a real
versus ending driven in the browser (fake clock advances the round, all
keystrokes are real keyboard events), with both measured centers per
frame in the neighboring `verification.json` files.

- The visible arena is the `.arena-shell` box; letterbox bars are part
  of the window, not the arena. The callout must center on it on both
  axes and clip inside it.
- Solo and practice keep the shared 40% row; the override is scoped to
  the versus host.

| Frame | Viewport | Locale | State |
| --- | --- | --- | --- |
| `timeup-1280x670-ru-appear/-fade` | 1280×670 | RU | round clock expired (ВРЕМЯ!), appear and mid-fade |
| `timeup-844x390-ru-reduced` | 844×390 | RU | time-up under `prefers-reduced-motion` |
| `timeup-1280x670-en-appear` | 1280×670 | EN | time-up (TIME!) |
| `ko-320x568-ru-windowed` | 320×568 | RU | real-input knockout in the portrait strip |
| `ko-1280x670-ru-windowed` | 1280×670 | RU | real-input knockout (P1 walks with D, jabs with J) |
| `ko-1280x670-ru-fullscreen` | 1280×670 | RU | the same knockout with the game root fullscreen |

Measured callout offsets from the arena center, px (deltaX / deltaY):

- Before: 0 / −67 at 1280×670 — the reported reproduction, −39 at
  844×390, −18 at 320×568; every captured state and message variant.
- After: 0 / 0 on every captured state, compact and portrait included;
  the message stays fully inside the visible arena on all four edges.

The automated acceptance lives in
`scene-lab/tests/versus-ko-callout.spec.ts`; frames are written by
`scene-lab/tests/versus-ko-callout-capture.spec.ts` (gated with
`CAPTURE_KO_CALLOUT=1`).
