# Issue #481 evidence: the CPU Worker's medium-range space-gain dash

Recorded in installed Chrome (Playwright + `/usr/bin/google-chrome`), viewport
1366×768, RU locale, on the built preview of this branch. The drive script is
committed as `scene-lab/tests/capture-issue-481.mjs`; it steers the human
Boxer with real keyboard input (lead-kick baits, walk keys, punish jabs),
records the response it gave every dash, samples the page's own diagnostic
`data-*` attributes every rendered frame, and derives every dash record from
that frame log. The classification and validation live in
`scene-lab/tests/dash-evidence.ts`; `dash-evidence.test.ts` covers the
incomplete, punished-medium and catch-after-swap cases without a browser.

`evidence/capture-summary.json` holds the full record of both routes;
`evidence/story-frames.json` and `evidence/versus-frames.json` are the
per-frame samples (round clock, both seats' positions, actions, reactions, dash
phase and cooldown, brain intent/wait/response on the story route).

The drive's steering plan is pure and lives in `scene-lab/tests/dash-steer.ts`;
`dash-steer.test.ts` covers both walls without a browser (#524). A wall behind
the Boxer leaves the crossing's landing outside the arena, so the drive taps no
bait there and holds the key that walks the Boxer back inside the arena,
releasing the key that points into the wall; ordinary bait steering returns as
soon as the landing has room again.

## What counts as evidence

Each route must carry two separate examples. The summary says `complete` only
when both are present and exits nonzero otherwise.

* **Watched crossing:** a dash with `response: "watch"` (the drive left it
  completely alone), a start gap inside the 260–340 px medium band, a positive
  space gain, and a `finished` outcome that kept `sidesSwapped: true`. A dash
  with a punish input can never stand in for this example, whatever its gap or
  outcome. The gain verdict and the gap come from the frame log, not from the
  drive's tick. The band compares the distance measured from the dash-start
  frame coordinates (`rawGap`, strictly above 260 px and at most 340 px); the
  record's `gap` is that distance rounded for display (#525).
* **Interrupted attempt:** a different dash with `response: "punish"` whose
  outcome is `caught` with a real `workerReaction`. Its `catchTiming` records
  whether the observed catch happened `before-swap` or `after-swap`, and
  `sidesSwapped` keeps the actual side state instead of implying a side change.

The side change, the gap after the dash and the catch placement are read only
from an outcome frame that carries both finite fighter positions (`px` and
`wx`). An outcome frame without them supports neither example: the record keeps
the observed frame as `unclassified` with `sidesSwapped`, `catchTiming` and
`gapAfter` left `null`, the route reports `missing-end-position` with the dash
number and the unusable field, and the capture exits nonzero (#526).

Every dash record also lists the player actions the frames observed inside the
dash (`playerActions`), so the bait kick and the punish jab stay visible in the
record. The capture retries a route up to three times and keeps the first
attempt with both examples. Every attempt stays on disk as
`<route>-attemptN/<route>-frames.json`, its screenshots and its
`<route>-evidence.json`; a failed run therefore keeps the partial artifacts for
diagnosis. The summary's `attempts` block lists each attempt's status and
problem codes.

Every fighting frame carries the round's simulation clock in the Versus and
story hosts. The capture reports a named frame when a fighting frame has no
usable clock and rejects a clock that runs backwards inside a round; equal
neighbours are allowed while hitstop holds the model. The summary's `clock`
block lists each round segment with its finite start and end times, and the
`crossing` and `caught` records carry the finite `startTime` and `endTime` of
their dash-start and outcome frames. A clock problem makes the route
`incomplete` and the whole capture exit nonzero, while the frames and the
summary remain on disk.

## Story fight (root → new game → prologue → worker scene → the fight)

| # | clock (s) | gap at dash start | gain | response | outcome | catch |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.358–2.925 | **316 px** | yes | watched | **finished uncaught, sides swapped** (gap after 152) | — |
| 2 | 4.400–4.508 | 251 px | yes | punish jab | **caught** (light reaction, gap after 163) | before swap |

Dash #1 is the issue's watched medium-range side change: the Worker crossed
from 316 px — above the 260 px close threshold, inside the shared 340 px
reach, with a positive space gain — and landed uncaught on the far side. Dash
#2 is the interrupted attempt: the Boxer answered it with a fresh jab, which
landed a light reaction during the crossing. `sidesSwapped` is `false` and
`catchTiming` is `before-swap`, so the record states that the catch happened
before the pair changed sides.

Shots: `story-dash-1-start` (the pair at 316 px as the dash leaves),
`story-dash-1-landed` (the Worker on the far side), `story-dash-2-start` and
`story-dash-2-caught` (the jab visibly connecting before the crossing).

## Versus Against CPU (game.html → Versus → CPU → Boxer vs Worker)

| # | clock (s) | gap at dash start | gain | response | outcome | catch |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.475–3.025 | **316 px** | yes | watched | **finished uncaught, sides swapped** (gap after 152) | — |
| 2 | 4.725–4.833 | 253 px | yes | punish jab | **caught** (light reaction, gap after 165) | before swap |

Dash #1 is the watched medium-range crossing (316 px, positive gain, landed
uncaught). Dash #2 is the interrupted attempt: the Boxer's jab landed a light
reaction on the crossing Worker, and the end record keeps the actual side state
(`sidesSwapped: false`, `catchTiming: "before-swap"`). The selected attempt has
both outcomes, and its `crossing` and `caught` records carry the finite start
and end times above.

Shots: `versus-dash-1-start`, `versus-dash-1-landed`, `versus-dash-2-start`,
`versus-dash-2-caught` (the Boxer's jab visibly connecting with the crossing
Worker).

## What the drive rules out

* The watched crossing of each route was left completely alone — no jab, no
  interference — so a finished uncaught crossing is entirely the Worker's own
  decision and its own dash animation. The separate interrupted attempt is a
  different dash with a recorded punish response.
* The watched crossings sat in the shared reach and their `gainPositive` was
  computed from the dash-start frame; neither a close-band dash nor a
  gain-negative crossing can satisfy the watched example.
* The caught attempts took a real light reaction (`workerReaction` on the end
  record) and their side state is reported instead of assuming a catch without
  a swap. A catch after the swap keeps `catchTiming: "after-swap"` (covered by
  the unit tests; this run's catches both landed before the swap).

## Reproducing

```sh
cd scene-lab
npm run build
npx vite preview --host 127.0.0.1 --port 4312 --strictPort
node tests/capture-issue-481.mjs http://127.0.0.1:4312/ /tmp/opencode/issue-481/shots
```

The script prints every dash with its gap, gain verdict, response and outcome,
retries each route up to three times, and keeps the first attempt that shows
both examples (a watched gain-positive medium crossing landing uncaught plus a
separately punished attempt caught). If an example is still missing after the
retries it writes an `incomplete` summary, names the missing example and exits
nonzero; the attempt folders keep the frames and screenshots for diagnosis.
