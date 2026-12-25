# Issue #1169 — cold-start time to the first Story fight

Measured on the same host, the same assets, the same 1366×768 viewport and the
same throttled profile (10 Mbit/s down, 5 Mbit/s up, 50 ms added latency), with
a fresh browser per run so every run starts with an empty cache. Audio requests
are excluded from the transferred bytes.

| | before | after |
| --- | --- | --- |
| commit | `80c74c1d88bbfa88686a228a37f6eaea3a8b7fae` (branch point) | this branch, merged with `8bbe847a` |
| click → first readable scene | 7053 ms | 923 ms |
| click → Worker arena ready | 18871 ms | 10838 ms |
| transferred bytes | 21 682 812 | 11 726 445 |

Medians of three cold runs each:

- click → Worker ready: **−42.6 %**
- click → first readable scene: **−86.9 %**
- transferred bytes: **−45.9 %**

Per-run detail of the after build (ms from the New Game click):
`902 / 2194 / 3045 / 10838`, `924 / 2213 / 3066 / 10853`, `923 / 2209 / 3044 / 10830`
(intro ready, prologue ready, Worker cutscene ready, Worker fight ready).

Unthrottled on this host the whole route is already about 2.8 s, and the
change leaves it there (2798 ms → 2688 ms, same bytes): the skip gestures
dominate, not the transfer.

## Commands

```sh
cd scene-lab
npm run build
node scripts/perf/startup.mjs --dist dist --runs 3 --profile throttled --json /tmp/after.json
```

The same script measured the baseline build of `origin/main` from a separate
`dist` copy. `scripts/perf/startup.mjs` is a local comparison tool; it is not
part of `npm run check` and sets no CI timing threshold.

## Route and input

The measurement drives the real page: a real click on `#new-game`, then a real
held Space that skips each scene as soon as it reports ready, and it stops when
the Worker arena reports ready.

## The cold 3 Mbit/s case

The same script with `--profile slow --route play` (3 Mbit/s down, 4 Mbit/s up,
50 ms; no input at all, so every scene plays to its end) reports a presentation
error when a screen enters the error state:

```sh
node scripts/perf/startup.mjs --dist dist --runs 1 --profile slow --route play
```

| | before (`80c74c1d`) | after |
| --- | --- | --- |
| intro | illustration-load error 20.0 s after it started | ready 2.98 s after the click, plays to its end |
| presentation errors on the route | 1 | **0** |
| Worker arena | never reached | ready 141.7 s after the click |

The route ends at the first fight with all of its art loaded.

## Behaviour checks on the after build

- **Normal uninterrupted intro** (no skipping, full 64 s): the picture was
  never unpainted (0 ms of blank frames), the run moved to the prologue once
  and the prologue reported ready.
- **Immediate hold-to-skip route**: the measurement above; every scene reached
  the next screen once, and the first fight loaded all of its art.
- **A required asset fails**: blocking the opening illustration put the
  recovery actions on screen in 83 ms; Retry started a new launch (new token)
  that reached ready.
- **An abandoned load cannot take over a later attempt**: covered by
  `tests/player-frame-first-art.test.ts` and
  `tests/game-cutscene-frame-first-art.spec.ts`.

## Change

A story cutscene used to download every illustration of its scene before it
reported ready, so a player who skips as soon as possible still paid for the
whole scene first. The game shell now starts on the art of the frame it opens
on, requests the rest behind the playback, and holds the picture on its current
frame until the next one can be painted. The stand keeps the whole-scene
contract.

The 20 s art limit now covers what a screen must show before it can start, and
the fight load bounds a stall instead of the whole batch, so a slow first batch
cannot fail a scene the player is watching. A missing asset still reaches
recovery with the same retry behaviour.

A frame-first screen whose art for a later frame is still downloading keeps the
story clock and paints the last frame it can, so no cue, transition or scene end
waits for art and no empty picture appears.
