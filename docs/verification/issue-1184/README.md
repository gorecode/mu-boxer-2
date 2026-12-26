# Angelika · Starlight Entrance (#1184) — implementation evidence

Head: see the pull request. All commands run from `scene-lab/` in the task worktree.

## What ships

- The pinned `handoff/fighters/angelika/starlight-v1` package at
  `a8b4f9e6680da272a611823c3bdde7d7aa90c23f` (previewed against `9aacf212`) is added to the repository.
- `assets/prototypes/gameplay/angelika-starlight-v1/export_runtime.py` certifies the two approved
  drawings against `SHA256SUMS`, exports them losslessly to
  `scene-lab/public/art/fight/angelika-starlight-{0,1}.webp` at the handoff anchors and scales,
  registers the manifest entries and writes the `angelikaStarlight` clip and geometry into
  `combat-data.json`. The third slot is the exact reuse of the approved base `idle-a` through
  `reusedFrames`.
- The runtime applies the #1171 segment calibration to the pose art and to the matching hurt/hit
  geometry; the star layer, the flash origin and the lining polygon use the same calibration.

## Move contract

`angelikaStarlight` is a standing grounded special on relative **Back → Forward + Rear Kick** through
the shared directional-history grammar, so keyboard, gamepad and touch read the same windows.
After merging `origin/main` (`#1179` Take It from the Top), Starlight moved off Back → Forward + Heavy
because `#1179` (`angelikaStartAgain`) now owns that chord on the released `angelika` descriptor:
Back → Forward + Rear Kick is disjoint from Start Again's Back → Forward + Heavy, the neutral
standing Heavy route (`angelikaOverheadCrack`, #1185), plain neutral Rear Kick
(`angelikaRehearsalKick`), held-Down Rear Kick (`angelikaCrouchSweep`) and all sibling special
inputs (`#1178` Forward → Forward + Light, `#1180` Back → Forward + Lead Kick, `#1186`
Back + Heavy / `angelikaLashBackhand`).

Back → Forward + Rear Kick stays unchanged and disjoint after merging `#1185` (Overhead Crack,
neutral standing Heavy) and `#1186` (Lash Backhand, Back + Heavy).

| Cel | Phase | Pose | Duration (s) |
| --- | --- | --- | --- |
| 0 | `windup` | `ready` (lapel grip) | 0.14 |
| 1 | `windup` | `ready` | 0.13 |
| 2 | `settle` | `open` (robe opens) | 0.07 |
| 3 | `settle` | `open` (stars spin up) | 0.07 |
| 4 | `active` | `open` (released flash) | 0.12 |
| 5 | `settle` | `open` (contact beat) | 0.10 |
| 6 | `settle` | `open` (flash fades) | 0.08 |
| 7 | `settle` | `open` (robe still open) | 0.08 |
| 8 | `settle` | `ready` (closing grip) | 0.08 |
| 9 | `recovery` | reused `idle-a` | 0.10 |

`damage: 0`, `level: 'mid'`, `push: 0`, `hitstun: 0`, `stop: [0.03, 0.05]`, `reaction: 'light'`,
`lift: 0`. One front-only flash volume lives on the active cel; the contact resolves once per
started action.

- An open target in front and inside the volume receives `blind = 0.9 s` and no damage, hitstun,
  push, guard damage or reaction; its manual movement, attack and guard stay.
- A legal standing or crouching guard at the same contact takes only the visual block response at
  the actual guard contact point; the blind timer never starts.
- A rival behind the flash, outside the volume or invulnerable is not touched; an interruption
  before the release cancels the flash and spends no cooldown.
- Blindness suspends automatic opponent tracking and, for a CPU seat, every new opponent-reactive
  attack start; movement, guard and a running action stay. It rides the unfrozen simulation clock
  (pause and hitstop hold it) and clears at a round transition.
- The reuse cooldown (`cooldowns.starlight`, 1.8 s) commits at the released flash, so repeated
  applications never stack and always leave a usable defensive turn.

## Checks

`npm run check` in `scene-lab/` is green after adopting `d4820616` and merging `origin/main`
(`50bf179c`, Lash Backhand #1186 on top of Back to Your Mark #1178, Take It from the Top #1179 and
Overhead Crack #1185): typecheck (`tsc` and `fighter-handoffs.ts`), lint, all **3357** unit tests
and build. `RULES_IDENTITY_VERSION` is `174` (main's `173` for Lash Backhand combined with
Starlight Entrance). The terminal CI failure on `14d70179` (`check (1)` unit test expecting
`angelikaShoulderBump` for neutral Heavy after #1185 took neutral Heavy) is fixed: neutral Heavy
now asserts `angelikaOverheadCrack`.

New coverage: `scene-lab/tests/angelika-starlight.test.ts` (art certification and registration,
the pinned beats and the front-only volume, the Rear Kick chord, its refusals and disjointness
from sibling specials and Angelika normals in both facings, clean application with preserved
input, both legal guards, out-of-range/rear/invulnerable misses, interrupted startup, one
release, hitstop, expiry with restored tracking, round transition, repeated applications, the
blinded CPU seat and the saved-moment round trip before impact and while blinded), plus the
named-policy witnesses for all five Angelika specials in `scene-lab/tests/angelika-policy.test.ts`.

Browser coverage updated for the combined Angelika kit: the Animation Viewer selector list in
`tests/angelika-fighter.spec.ts` and `tests/angelika-rehearsal-kick.spec.ts` and the unit viewer
expectations include all 14 released Angelika attacks (9 normals + `angelikaBackToMark` +
`angelikaStartAgain` + `angelikaStarlight` + `angelikaOverheadCrack` + `angelikaLashBackhand`).

Browser coverage on the merged tree: Playwright on dedicated ports (`PREVIEW_PORT=4617`,
`DEV_PORT=4618`) over `tests/angelika-fighter.spec.ts`, `tests/angelika-rehearsal-kick.spec.ts`,
`tests/angelika-overhead-crack.spec.ts` and `tests/angelika-lash-backhand.spec.ts` in the desktop
and mobile projects — **31 passed, 31 skipped (cross-project), 0 failed**, covering real keyboard,
pad and touch input, Versus CPU, active Free Practice CPU and Story `service` `dressing-room` routes.

## Not covered here

- No real-combat-camera evidence is attached to this head: the camera comparison, the Story
  `service` / `dressing-room` route, both Versus CPU seats and the active Free Practice CPU still
  need a visual pass with real input on the supported bindings.
- The independent visual review of the in-game result is organised separately; this change ships
  the runtime art, geometry, effects and mechanics.
