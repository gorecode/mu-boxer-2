# Issue #643 — a visible muzzle flash for both Officer shots in every fight host

Canvas frames captured from the real hosts at the implementation commit
`af16ba6` (branch `feature/agent-issue-643`, desktop Chrome, 1366×768 viewport,
full 1600×900 Canvas raster, RU locale, combat camera off, fighting phase).
Each frame is the release frame: the warm star with the bright core sits at the
registered muzzle of the clip that fired, is mirrored with the shooter's
facing, and the descending aim is angled down its own 0.85 line. The ordinary
hit, guarded and miss feedback still arrives on the shared contact events.

- `practice-straight-hit-release-canvas.png` — the human Officer (p1, facing
  right) fires the straight aim into the standing Boxer; the bright core is at
  the registered muzzle (ahead 188.32, height 461.17).
- `practice-straight-miss-release-canvas.png` — the same Officer backs out of
  his own 600 px band and fires the straight aim; the target is out of reach,
  the flash is unchanged and the cartridge is still spent.
- `practice-down-release-canvas.png` — the descending aim (ahead 170.13,
  height 317.79) flashes along the downward 0.85 line.
- `practice-left-straight-guard-release-canvas.png` — the campaign CPU Officer
  (p2, facing left) fires into a held facing guard; the mirrored straight flash
  is the same warm core and the covered shot deals no HP damage.
- `practice-left-down-release-canvas.png` — the same CPU Officer answers a
  crouch with the mirrored descending flash, angled down with its aim.
- `versus-straight-release-canvas.png` — the Versus host draws the same flash
  through the common fight presentation, next to the ordinary `−50` hit
  feedback (before #643 Versus fed those events only to audio).
- `viewer-straight-release-canvas.png` and
  `viewer-down-release-canvas.png` — the animation viewer's approved Officer
  scenes at 1:1: the straight star and the descending star at the scene's own
  registered muzzle.
- `viewer-straight-reduced-motion-release-canvas.png` — the same viewer release
  with `prefers-reduced-motion: reduce`: the same warm core and star at 0.55 of
  the size, still readable, with no camera shake.

The Story host is checked by the automated release-frame assertion in
`tests/officer-encounter.spec.ts` (the campaign CPU fires into the held guard
and the release frame must carry the warm core at the left-facing muzzle).

## Reproduce

```sh
cd scene-lab
npm run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 \
  --strictPort --base=/mu-boxer/ --port 4297
node tests/capture-issue-643.mjs http://127.0.0.1:4297/mu-boxer \
  ../docs/design/issue-643/shots
```

The full automated scenario is `npx playwright test tests/officer-muzzle-flash.spec.ts`
(plus the Story assertion in `tests/officer-encounter.spec.ts`).
