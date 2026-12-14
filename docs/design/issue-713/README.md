# #713 — readable Warmup shepherd call

The story CPU's shepherd call keeps the committed whistle and the registered
turn/whistle/run art. Warmup now holds the visible turn cue longer and slows the
dog's entry-to-contact run; Street keeps the original schedule and every human
call keeps the original schedule on both difficulties.

## Chosen timing

| Phase | Street / human call | Warmup story CPU |
| --- | --- | --- |
| Visible turn cue (`call` → `whistle`) | 100 ms | **600 ms** |
| Committed whistle | 160 ms | 160 ms (unchanged) |
| Whistle → entry | 160 ms | 160 ms (unchanged) |
| Entry → first possible contact | 1.25 s | **2.0 s** (`runSpeed` 600 px/s instead of 960) |
| Call → first possible contact | 1.508 s | **2.758 s** |

The shorter comparison runs used the same isolated fixed-step setup (Boxer at
x=430, CPU Officer at x=1170, empty magazine, neutral input, 120 Hz):

| Candidate | Cue | First possible contact |
| --- | --- | --- |
| Street (unchanged) | 100 ms | 1.508 s |
| turn 500 ms, run 720 px/s | 500 ms | 2.325 s |
| turn 1000 ms, run 960 px/s | 1000 ms | 2.408 s |
| **turn 600 ms, run 600 px/s (chosen)** | **600 ms** | **2.758 s** |
| turn 600 ms, run 480 px/s | 600 ms | 3.258 s |

The chosen pair gives a full 2 s dog run after a 0.6 s cue: the cue stays
readable with sound off without making the dog look like it is sliding.

## Story capture

`ledger.json` records the real story run at 1366×768. The first call is guarded
by pressing block during the visible cue; the second (repeat) call is the
ordinary missed response.

| Run | Cue captured | Dog contact | HP |
| --- | --- | --- | --- |
| Warmup, sound off | `call@0.325` | `snap@0.840:guard` at 2.79 s | 200 / 200 |
| Street, sound on | `call@0.083` | `snap@0.840:guard` at 1.53 s | 200 / 200 |
| Warmup, repeat miss | — | `hold@0.840:bite` at 11.88 s | 200 → 120 |
| Street, repeat miss | — | `hold@0.840:bite` at 10.13 s | 200 → 120 |

The Warmup run spent zero whistle oscillators with `soundEnabled: false`; the
Street run spent two (the committed short whistle). The miss runs also include
the Officer's gun pressure, so their HP loss is larger than the isolated dog
bite; the dog outcome is the `hold@…:bite` row in `ledger.json`.

### Stills

- `warmup-cue-sound-off.png` — the longer visible turn cue, sound off.
- `warmup-guard-contact-sound-off.png` — held guard meets the dog, HP untouched.
- `warmup-miss-bite-sound-off.png` — ordinary missed response on the repeat call.
- `street-cue.png` — the original short cue.
- `street-guard-contact.png` — held guard meets the dog.
- `street-miss-bite.png` — ordinary missed response on the repeat call.

Reproduce with a built preview:

```sh
cd scene-lab
npm run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4713 --base=/mu-boxer/
node tests/capture-issue-713.mjs http://127.0.0.1:4713/mu-boxer
```

## Contracts checked

- `tests/dog-warmup-call.test.ts` runs the same fixed-step scenario on both
  difficulties and records cue, whistle, entry and first possible contact.
- Street keeps its exact 12/31/181 step marks; Warmup records 71/91/331.
- Bite and guard outcomes, the whistle-armed cooldown, one live dog per seat,
  interruption before the whistle, pause/hitstop, mid-call restore, a legal
  repeat call and a fresh round.
- A human caller on Warmup keeps the base Street timeline; the Warmup override
  is not accepted on Street and cannot change the committed whistle field.
