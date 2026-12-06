# PvP K.O. callout centering — acceptance frames (#314)

The versus host left the shared `#ko-callout` rule without a centering
transform, so the message rendered at ~97.5% of the arena width and was
half cut off on the right. `before` frames show the defect, `after`
frames show the fix commit. Every frame is a full-viewport screenshot of
a real versus ending driven in the browser (fake clock advances the
round, all keystrokes are real keyboard events), with the measured
centers recorded in the neighboring `verification.json` files.

- Before: `main@56a182d8` plus the #314 diagnostic `data-ending`
  attribute (no CSS change); after: `fix@a3731a24`.
- The visible arena is the `.arena-shell` box; letterbox bars are part
  of the window, not the arena. The callout must center and clip inside
  it.

| Frame | Viewport | Locale | State |
| --- | --- | --- | --- |
| `timeup-1280x670-ru-appear/-fade` | 1280×670 | RU | round clock expired (ВРЕМЯ!), appear and mid-fade |
| `timeup-844x390-ru-reduced` | 844×390 | RU | time-up under `prefers-reduced-motion` |
| `timeup-1280x670-en-appear` | 1280×670 | EN | time-up (TIME!) |
| `ko-1280x670-ru-windowed` | 1280×670 | RU | real-input knockout (P1 walks with D, jabs with J) |
| `ko-1280x670-ru-fullscreen` | 1280×670 | RU | the same knockout with the game root fullscreen |

Measured centers (arena center → callout center, px):

- Before 1280×670: 640 → 1205.8 (delta +565.8, outside the arena, all
  endings, locales, viewports and message variants) — the reported
  reproduction.
- After: 640 → 640 (delta 0) on every captured state, compact included;
  the message stays fully inside the visible arena.

The automated acceptance lives in
`scene-lab/tests/versus-ko-callout.spec.ts`; frames are written by
`scene-lab/tests/versus-ko-callout-capture.spec.ts` (gated with
`CAPTURE_KO_CALLOUT=1`).
