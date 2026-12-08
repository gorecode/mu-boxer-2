# The pause move reference names the side-change dash (#449)

December 8, 2026. Before/after visual acceptance for the Versus pause guide
and the Free Practice move list. «Before» is the exact pre-fix revision `9f19cac`
(fresh main `cc115fa` plus the claim commit); «after» is the fix branch
`feature/work-449-glm-flash-c472c2ef` (the exact head of the PR). Captured with
the installed Chrome through Playwright, real keyboard events for the versus
rounds (the versus drive runs on the fake clock like the other real-input
versus drives), Russian and English, 1366×768, scroll positions chosen so the
defense rows are visible. The executor opened and reviewed the shots; this is
browser emulation, not a check on a physical phone or gamepad. The capture
reproduces via `scene-lab/tests/capture-issue-449.mjs` (serve `npm run build` +
`npm run preview`).

## Pairs

| Screen | RU | EN |
| --- | --- | --- |
| Versus pause guide, P1 Boxer | [before](before/versus-guide-p1-ru-1366x768.png) · [after](after/versus-guide-p1-ru-1366x768.png) | [before](before/versus-guide-p1-en-1366x768.png) · [after](after/versus-guide-p1-en-1366x768.png) |
| Versus pause guide, P2 Worker | [before](before/versus-guide-p2-ru-1366x768.png) · [after](after/versus-guide-p2-ru-1366x768.png) | [before](before/versus-guide-p2-en-1366x768.png) · [after](after/versus-guide-p2-en-1366x768.png) |
| Free Practice move list (controlled Boxer) | [before](before/free-guide-ru-1366x768.png) · [after](after/free-guide-ru-1366x768.png) | [before](before/free-guide-en-1366x768.png) · [after](after/free-guide-en-1366x768.png) |

## What changed visually

Before, every catalog entry without an attack move printed the touch block
label: in the Boxer list the four series rows, the block row and the dash row
all read «БЛОК» / «BLOCK» (the dash command `→ + U` next to a second БЛОК row
was the reported bug), and in the Worker list both `БЛОК` rows (`Num 5` block
and `← + Num .` dash) were identical. After, the composition cards print the
shared catalog's localized names — the story guide's wording: «Рывок со сменой
сторон» / «Side-change dash» for the dash, «Блок» / «Block» for the block, and
the series cards carry their own names. Row geometry, commands and device
labels (keyboard letters, numpad keycaps) are unchanged.

The behavioral acceptance lives in `scene-lab/tests/versus-guide-dash.spec.ts`:
distinct dash and block labels for both seats and both locales, a real dash
that swaps the sides and mirrors the guide command (`→ + U` becomes `← + U`),
and the Free Practice list following the swap and the controlled-fighter
switch. The unit contract of `versusEntryName` lives in
`scene-lab/tests/versus-shell.test.ts`.
