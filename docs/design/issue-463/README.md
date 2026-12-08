# Issue #463 — the versus touch guide names buttons the player cannot find

At 844×390 the pause → move guide printed the generic touch labels
(HIT/STRONG, FRONT LEG/REAR LEG) while the arena panel of the touch seat
shows the fighter-specific button names (STRIKE/HEAVY, and SWEEP/OVERHEAD
for the Worker's legs). The guide kept the generic labels in both locales
and for both fighters.

## Fix

`versusRecipeLabels` builds its touch button names from the same
fighter-specific `hud:touch.*` keys the panel paints (`TOUCH_BUTTON_KEYS`
in `fight/shell.ts`), in the active locale; the two leg names drop the
panel's keycap suffix (` · N`). Keyboard and pad labels keep reading the
seat profiles, and the recipe arrows keep following facing.

## Captures

Full-viewport 844×390 screenshots, `deviceScaleFactor: 1`, touch context,
`renderScale=0.25`, sound off, hitboxes off. `before` is revision
`19a3ed3` (the claim commit on main `c7759e0`), `after` is the fix commit
`c016e7b`. For every fighter (worker, boxer) and locale (ru, en):
`panel-*` is the fighting state with the touch panel visible, `guide-top-*`
is the pause guide at the list top, `guide-end-*` is the same list scrolled
to the end. Captured by `scene-lab/tests/capture-issue-463.mjs`.

| State | Panel reads | Guide read before | Guide reads after |
| --- | --- | --- | --- |
| worker ru | ПОДСЕЧКА · N, СВЕРХУ · M, УДАР, СИЛЬНЫЙ | ПЕРЕДНЯЯ НОГА, ЗАДНЯЯ НОГА | ПОДСЕЧКА, СВЕРХУ |
| worker en | SWEEP · N, OVERHEAD · M, STRIKE, HEAVY | FRONT LEG, REAR LEG, HIT, STRONG | SWEEP, OVERHEAD, STRIKE, HEAVY |
| boxer ru | ПЕРЕДНЯЯ НОГА · N, ЗАДНЯЯ НОГА · M, УДАР, СИЛЬНЫЙ | unchanged (labels already matched) | ПЕРЕДНЯЯ НОГА, ЗАДНЯЯ НОГА, УДАР, СИЛЬНЫЙ |
| boxer en | FRONT LEG · N, REAR LEG · M, STRIKE, HEAVY | HIT, STRONG | STRIKE, HEAVY, FRONT LEG, REAR LEG |

Keyboard and mapped-pad commands are untouched: `versus-guide-dash.spec.ts`
and `versus-menu.spec.ts` keep the seat keycap/pad labels, and the dash row
still mirrors its arrow after a side change.
