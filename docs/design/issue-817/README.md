# Issue #817 — crouching uppercut recovery witness

The implemented clean-hit recovery tails extend the live action deadline for
`upper` (+0.12 s) and `batonUpper` (+0.36 s). Block, guard break and miss keep
the base clip timing, and startup, active windows, damage, push, lift and
hitstop are unchanged.

## Chrome witness

The Chrome witness in `scene-lab/tests/standing-uppercut.spec.ts` opens production Versus
(`game.html?renderScale=0.25&lang=ru`) with two keyboard seats, Boxer P1 and
Worker P2. Through ordinary keyboard input it walks Worker to the right wall
(`x = 1385`), positions Boxer at a 194.7 px gap (`player x = 1190.3`), lands the
first Down + Heavy uppercut (`240 -> 215` HP) and then holds P2 standing block
through the extended recovery. The next ordinary Down + Heavy uppercut meets
`workerReaction=guard` with `workerBlocking=true`, `playerAction=upper` and HP
still `215`.

- Viewport: 1366×768, locale `ru`, desktop Chrome via Playwright.
- Capture: [`after/uppercut-corner-guard-1366x768-ru.png`](after/uppercut-corner-guard-1366x768-ru.png)
- DOM/machine witness: [`after/uppercut-corner-guard-witness.json`](after/uppercut-corner-guard-witness.json)

Fixed-step coverage for both launchers, both seats and facings, both walls,
center, early and late active contacts, hit/block/guard-break/miss, buffered
repeat, pause/hitstop/interruption, snapshot round-trip, Replay continuation
and production Worker/Officer policy responses lives in
`scene-lab/tests/uppercut-recovery.test.ts`.
