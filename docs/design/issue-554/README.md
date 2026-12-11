# Issue #554 — advertised whiff previews must really miss

The Spin and Dirt Flick previews offered «Промах» while their staged pair was
still inside reach: at revision `8965be6` stepping those exact scenes lowered
the target's HP from 200 to 186 and 196 (issue #554). This evidence captures
the fixed behaviour from the build of `473d153`.

## What the fix stages

Every attack whiff now places the actor on the near arena wall and the target
on the far one (`arena.minX` 215 / `arena.maxX` 1385 in `combat-data.json`),
the widest legal pair of the preview. A ranged scene is sized from that full
arena span, so the clod's complete lifetime fits inside the preview. Hit and
block keep their old contact-distance staging.

## Readout contract

The viewer now exposes the displayed pair on the canvas for diagnosis:
`data-target-hp`, `data-target-max-hp` and `data-target-guard`. The table below
is the capture log of `tests/capture-issue-554.mjs` (RU locale, real Chrome,
`npm run build` output, viewport sizes as named). The target is the Boxer,
max HP 200 and guard 100 before every scene.

| Scene | Viewport | Moment | Time | Step | Phase | Target HP | Target guard |
| --- | --- | --- | --- | --- | --- | --- | --- |
| spin:whiff | 1366x768 | contact | 0.9 s | 108/350 | Контакт · движение корня | 200 | 100 |
| spin:whiff | 1366x768 | second-window | 1.5 s | 180/350 | Контакт · движение корня | 200 | 100 |
| spin:whiff | 1366x768 | end | 2.9 s | 348/350 | Стойка | 200 | 100 |
| dirtFlick:whiff | 1366x768 | in-flight | 0.8 s | 96/271 | Стойка | 200 | 100 |
| dirtFlick:whiff | 1366x768 | landed | 1.5 s | 180/271 | Стойка | 200 | 100 |
| dirtFlick:whiff | 1366x768 | end | 2.2 s | 264/271 | Стойка | 200 | 100 |
| spin:whiff | 390x844 | contact | 0.9 s | 108/350 | Контакт · движение корня | 200 | 100 |
| spin:whiff | 390x844 | second-window | 1.5 s | 180/350 | Контакт · движение корня | 200 | 100 |
| spin:whiff | 390x844 | end | 2.9 s | 348/350 | Стойка | 200 | 100 |
| dirtFlick:whiff | 390x844 | in-flight | 0.8 s | 96/271 | Стойка | 200 | 100 |
| dirtFlick:whiff | 390x844 | landed | 1.5 s | 180/271 | Стойка | 200 | 100 |
| dirtFlick:whiff | 390x844 | end | 2.2 s | 264/271 | Стойка | 200 | 100 |
| spin:whiff via selector | 1366x768 | contact | 0.9 s | 108/350 | Контакт · движение корня | 200 | 100 |

## What the shots show

- `spin-whiff-contact-*` / `spin-whiff-second-window-*` — the Worker's spin is
  in its contact windows and has travelled toward the target, but the Boxer
  stands at the far wall untouched; the status line reports the root movement.
- `spin-whiff-end-*` — the spin returned to stance with the target still at
  200 HP and full guard; no reaction or block happened.
- `dirtFlick-whiff-in-flight-*` — the clod is airborne between the two bodies,
  short of the target at the far wall.
- `dirtFlick-whiff-landed-*` / `-end-*` — the clod has landed and expired on
  the ground; the target took no damage or guard.
- `spin-whiff-selector-1366x768.jpg` — the same result reached through the real
  viewport controls (character → scene → outcome selector), not only a deep
  link.

All captures use the **ВЕСЬ КАДР** (1×) zoom so both bodies and the miss
trajectory are in the frame. At the default 1.5× room the camera follows the
actor and the far target stands outside the crop — the same pre-existing rule
as the other outcome previews, not a result of this staging.

## Reproduction

```bash
cd scene-lab
npm run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --strictPort --base=/mu-boxer/ --port 4560
node tests/capture-issue-554.mjs http://127.0.0.1:4560/mu-boxer/ docs/design/issue-554/shots
```

The script rewrites `readouts.json` next to the shots. Model coverage lives in
`scene-lab/tests/animation-viewer.test.ts` (every offered whiff over its whole
scene, plus hit/block outcomes) and the selector route in
`scene-lab/tests/animation-viewer.spec.ts`.
