# Animator off-screen claw jump — released for players and the CPU (#896)

The registered `animatorEdgeReturn` clip (#895) is released as a real attack:
the held Forward + Heavy chord (P1 `→ + K`, pad and touch equivalents) starts
the jump from the standing stance or the maintained Down crouch, the flight
follows the committed plan past the world edge, and the visible reentry lands
one two-paw strike behind the target's starting side. The named `animator` CPU
owns the installed `edgeReturn` route (priority 10.5): the cornered escape that
jumps past a standing target whenever the corridor checks out, paced by a
3.5 s reuse interval so an unchanged setup never repeats it every turn.

All captures below come from this PR's head through normal Chromium Canvas
input, in the shipped free-practice and public Story Shopfront routes.

## Provisional tuning (owner-tunable)

- Departure travel 501 arena px inside the authored exit window (0.23 s), the
  root clearing the world edge by the authored 166 px overshoot; the pinned
  exit beats drive the climb to 421 px elevation.
- Hidden segment 0.10 s past the edge, drifting to the 373 px reentry height;
  the wrap mirrors the exit-end root across the arena centre.
- Reentry runs to the committed landing, one authored offset (215 px) behind
  the target's starting side, over 0.38 s; the landing swing ends at the
  pinned recoil bounce (touchdown 0.85 s).
- The reentry window plus the landing swing share one claw contact envelope
  (the preserved `{160, 117.9, 274.8, 241.1}`), damage 20, mid, push 90,
  hitstun 0.45 s, hitstop [0.065, 0.09] s, reaction heavy — the same two-paw
  strike stat block the pounce commits. A spent strike never hits again at the
  landing.

## The required strip

| File | Beat |
| --- | --- |
| `practice-keyboard-takeoff-1366x768-ru.png` | the calibrated takeoff from the left launch band |
| `practice-keyboard-past-edge-1366x768-ru.png` | the root past the world edge |
| `practice-keyboard-vacant-edge-1366x768-ru.png` | the hidden segment: the camera stays on the dummy |
| `practice-keyboard-windup-1366x768-ru.png` | the returning windup on reentry |
| `practice-keyboard-crouch-takeoff-1366x768-ru.png` | the maintained-crouch start |
| `practice-touch-edge-return-360x800-ru.png` | the real-finger chord on touch |
| `story-cpu-takeoff-1366x768-ru.png` | the named Story CPU starts its cornered escape |
| `story-cpu-vacant-edge-1366x768-ru.png` | the departure's edge clip, the camera unswayed |
| `story-cpu-windup-844x390-ru.png` | the visible windup at the supported narrow size |
| `story-cpu-guard-contact-844x390-ru.png` | the reentry strike taken on the held guard |

The `*-canvas.png` twins are the decoded `#arena` canvas captures of the same
frames; the page screenshots include the HUD chrome.

## Fixed-step evidence

`scene-lab/tests/animator-edge-return-runtime.test.ts` covers both starts,
both seats and facings, the wall gating (refused corridors move nothing), the
moved and turned defender (a normal whiff, never a chase), the visible
counterplay window, hit, guard, the spent strike through the landing swing,
the true landing whiff, the interruption (including the off-world mirror
convention), pause/hitstop, the snapshot continuation from a mid-flight
moment, the camera convention, the recorder encoding and the guide row.
`tests/animator-policy.test.ts` witnesses the named CPU route in both seats
and facings. `RULES_IDENTITY` version 90.
