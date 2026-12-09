# Issue #481 evidence: the CPU Worker's medium-range space-gain dash

Recorded in installed Chrome (Playwright + `/usr/bin/google-chrome`), viewport
1366×768, RU locale, on the dev server of this branch. The drive script is
committed as `scene-lab/tests/capture-issue-481.mjs`; it steers the human
Boxer with real keyboard input (lead-kick baits, walk keys, punish jabs),
samples the page's own diagnostic `data-*` attributes every rendered frame,
and derives every dash record from that frame log.

`evidence/capture-summary.json` holds the full record of both routes;
`evidence/story-frames.json` and `evidence/versus-frames.json` are the
per-frame samples (model time, both seats' positions, actions, reactions, dash
phase and cooldown, brain intent/wait/response on the story route).

## Story fight (root → new game → prologue → worker scene → the fight)

| # | gap at dash start | gain | answered with | outcome |
| --- | --- | --- | --- | --- |
| 1 | **314 px** | yes | nothing (watched) | **finished uncaught, sides swapped** (gap after 152) |
| 2 | 255 px | yes | fresh jabs | finished uncaught, sides swapped |
| 3 | 256 px | no  | fresh jabs | finished uncaught, sides swapped |
| 4 | 254 px | yes | fresh jabs | **caught** (light reaction), no side swap |

Dash #1 is the issue's successful medium-range side change: the Worker crossed
from 314 px — above the 260 px close threshold, inside the shared 340 px
reach, with a positive space gain — and landed uncaught on the far side.
Dash #4 is a punishable attempt: the Boxer's jabs caught it during the
crossing, it swapped no sides and took real damage.

Shots: `dash-1-start` (the pair at 314 px as the dash leaves), `dash-1-landed`
(the Worker on the far side), `dash-4-start`, `dash-4-caught` (the punish
connecting, no swap).

## Versus Against CPU (game.html → Versus → CPU → Boxer vs Worker)

| # | gap at dash start | gain | answered with | outcome |
| --- | --- | --- | --- | --- |
| 1 | 251 px | no  | nothing (watched) | finished uncaught, sides swapped |
| 2 | 260 px | yes | fresh jabs | **caught** (light reaction), no side swap |
| 3 | 257 px | no  | fresh jabs | **caught** (light reaction), no side swap |
| 4 | **303 px** | yes | fresh jabs | **finished uncaught, sides swapped** (gap after 152) |

Dash #4 is the successful medium-range crossing (303 px, positive gain, it
crossed while the Boxer's punish jabs were already flying). Dashes #2–#3 are
the caught attempts.

Shots: `versus-dash-4-start`, `versus-dash-4-landed`, `versus-dash-2-start`,
`versus-dash-2-caught` (the Boxer's jab visibly connecting with the crossing
Worker).

## What the drive rules out

* The first medium crossing of each route was left completely alone — no jabs,
  no interference — so a finished uncaught crossing is entirely the Worker's
  own decision and its own dash animation.
* Every recorded gap sits in the shared reach and the deciding polls saw a
  positive gain (`gainPositive: true` in the summary records the positional
  verdict the brain itself computed).
* Caught attempts swap no sides and cost real HP (`workerReaction` on the end
  record), matching the vulnerability contract of #441/#447.

## Reproducing

```sh
cd scene-lab
npx vite --host 127.0.0.1 --port 4312   # serve this branch
node tests/capture-issue-481.mjs http://127.0.0.1:4312/mu-boxer/ /tmp/opencode/issue-481/shots
```

The script prints every dash with its gap, gain verdict and outcome, retries
each route up to three times, and keeps the attempt that shows both sides of
the evidence (a watched medium crossing landing uncaught plus a punished
attempt caught).
