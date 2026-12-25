# Issue #1169 — cold-start time to the first Story fight

Measured on the same host, the same assets, the same 1366×768 viewport and the
same throttled profile (10 Mbit/s down, 5 Mbit/s up, 50 ms added latency), with
a fresh browser per run so every run starts with an empty cache. Audio requests
are excluded from the transferred bytes.

| | before | after |
| --- | --- | --- |
| commit | `80c74c1d88bbfa88686a228a37f6eaea3a8b7fae` (`origin/main`) | `363ae91f` |
| click → first readable scene | 7053 ms | 926 ms |
| click → Worker arena ready | 18871 ms | 10856 ms |
| transferred bytes | 21 682 812 | 11 704 584 |

Medians of three cold runs each:

- click → Worker ready: **−42.5 %**
- click → first readable scene: **−86.9 %**
- transferred bytes: **−46.0 %**

Per-run detail of the after build (ms from the New Game click):
`920 / 2214 / 3064 / 10848`, `934 / 2217 / 3067 / 10856`, `926 / 2223 / 3048 / 10867`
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
