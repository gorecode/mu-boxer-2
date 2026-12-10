# Issue #481 evidence: the CPU Worker's medium-range space-gain dash

Recorded in installed Chrome (Playwright + `/usr/bin/google-chrome`), viewport
1366×768, RU locale, on the built preview of this branch. The drive script is
committed as `scene-lab/tests/capture-issue-481.mjs`; it steers the human
Boxer with real keyboard input (lead-kick baits, walk keys, punish jabs),
samples the page's own diagnostic `data-*` attributes every rendered frame,
and derives every dash record from that frame log.

`evidence/capture-summary.json` holds the full record of both routes;
`evidence/story-frames.json` and `evidence/versus-frames.json` are the
per-frame samples (round clock, both seats' positions, actions, reactions, dash
phase and cooldown, brain intent/wait/response on the story route).

Every fighting frame carries the round's simulation clock in the Versus and
story hosts. The capture fails with a named frame when a fighting frame has no
usable clock, and it rejects a clock that runs backwards inside a round; equal
neighbours are allowed while hitstop holds the model. The summary's `clock`
block lists each round segment with its finite start and end times, and the
`crossing` and `caught` records carry the finite `startTime` and `endTime` of
their dash-start and outcome frames.

## Story fight (root → new game → prologue → worker scene → the fight)

| # | clock (s) | gap at dash start | gain | answered with | outcome |
| --- | --- | --- | --- | --- | --- |
| 1 | 2.358–2.925 | **313 px** | yes | nothing (watched) | **finished uncaught, sides swapped** (gap after 152) |
| 2 | 4.400–4.933 | 257 px | yes | fresh jabs | finished uncaught, sides swapped |
| 3 | 7.717–8.250 | 254 px | no  | fresh jabs | finished uncaught, sides swapped |
| 4 | 15.192–15.708 | 250 px | no  | fresh jabs | finished uncaught, sides swapped |
| 5 | 21.600–22.117 | 253 px | no  | fresh jabs | finished uncaught, sides swapped |

Dash #1 is the issue's successful medium-range side change: the Worker crossed
from 313 px — above the 260 px close threshold, inside the shared 340 px
reach, with a positive space gain — and landed uncaught on the far side.
This run produced no caught Story attempt: dashes #2–#5 were punished but all
crossed uncaught. The selected attempt therefore has `caught: null`, the
incomplete evidence tracked by #488.

Shots: `story-dash-1-start` (the pair at 313 px as the dash leaves),
`story-dash-1-landed` (the Worker on the far side), `story-dash-2-start` and
`story-dash-2-landed`.

## Versus Against CPU (game.html → Versus → CPU → Boxer vs Worker)

| # | clock (s) | gap at dash start | gain | answered with | outcome |
| --- | --- | --- | --- | --- | --- |
| 1 | 2.475–3.025 | **310 px** | yes | nothing (watched) | **finished uncaught, sides swapped** (gap after 152) |
| 2 | 4.725–5.050 | 258 px | no  | fresh jabs | **caught** (light reaction), sides swapped |

Dash #1 is the watched medium-range crossing (310 px, positive gain, landed
uncaught). Dash #2 is the caught attempt: the Boxer's jabs landed a light
reaction on the crossing Worker, and the end record keeps `sidesSwapped: true`
rather than claiming the catch happened without a side change. The selected
attempt has both outcomes, and its `crossing` and `caught` records carry the
finite start and end times above.

Shots: `versus-dash-1-start`, `versus-dash-1-landed`, `versus-dash-2-start`,
`versus-dash-2-caught` (the Boxer's jab visibly connecting with the crossing
Worker).

## What the drive rules out

* The first medium crossing of each route was left completely alone — no jabs,
  no interference — so a finished uncaught crossing is entirely the Worker's
  own decision and its own dash animation.
* The watched crossings sat in the shared reach and their deciding polls saw a
  positive gain (`gainPositive` in the summary records the positional verdict
  the brain itself computed for every dash, including the gain-negative ones).
* The caught Versus attempt took a real light reaction (`workerReaction` on the
  end record), and the end record reports the actual side state instead of
  assuming a catch without a swap.

## Reproducing

```sh
cd scene-lab
npm run build
npx vite preview --host 127.0.0.1 --port 4312 --strictPort
node tests/capture-issue-481.mjs http://127.0.0.1:4312/ /tmp/opencode/issue-481/shots
```

The script prints every dash with its gap, gain verdict and outcome, retries
each route up to three times, and keeps the attempt that shows both sides of
the evidence (a watched medium crossing landing uncaught plus a punished
attempt caught).
