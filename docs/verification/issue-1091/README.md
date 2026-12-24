# Angelika named CPU policy (#1091)

The staged Angelika now names the production `angelika` CPU policy for either
seat. `scene-lab/src/fight/angelika-brain.ts` drives the registered grounded kit
through the shared command routes, ability gate, pose geometry and measured
reach data:

- the near and far shoos through the shared Light hand alternation,
- the standing shoulder bump, low toe nudge and committed rehearsal kick,
- the crouching palm shove, rising elbow, low slipper nudge and knockdown sweep.

The policy walks in on foot at the shared walk speed to the closest genuine
contact measure of its granted kit, then chooses among the legal moves by a
per-round seeded weighted draw. The short shoos carry the ordinary pressure; a
repeated-kind penalty, a three-shoo break and a fourth-move kick boost keep the
pokes from becoming continuous pressure, while the committed shoulder bump,
elbow, rehearsal kick and sweep charge their own reuse pauses. Every finished
action pays the readable response window: the neutral gap, the longer
burst/guarded/shoo yield, or the heavy/sweep recovery. A recovering mistake opens
the policy's answer inside the recovery. Against a held high guard the standing
low toe nudge and the crouching low kit alternate; against a crouching target
or crouched guard the crouching kit owns the answer.

Defense observes public cues through a difficulty-tuned reaction delay (Warmup
50 ms, Street 30 ms) and deliberately skips every 4th/5th decided cue, so it is
not frame-perfect. The per-seat memory (`Fight.angelika`) carries the action
pauses, burst/guard/shoo state, live execution, seeded draw, pending cue episode
and skip count through copies, saved moments and live replays. The rules
identity advances to 151.

Public pickers remain closed and the public `service` Story chapter keeps its
`story-dummy` placeholder in the dressing room until #1090; the named policy is
wired through the shared descriptor registry so the upgraded service encounter
uses the same brain on release.

## Fixed-step measurements (1/120 s steps)

| Preset | Neutral gap | Burst / guard / shoo yield | Heavy window | Sweep window | Cue reaction delay | Cue skip cadence |
| --- | --- | --- | --- | --- | --- | --- |
| Warmup | 550 ms | 900 ms | 1500 ms | 2400 ms | 50 ms | every 4th decided cue |
| Street | 320 ms | 550 ms | 1000 ms | 1800 ms | 30 ms | every 5th decided cue |

Observed high-cue guard responses: Warmup 58 ms, Street 33–42 ms, all inside the
Boxer lead-kick active window and strictly after the configured reaction delay.

Across `tests/angelika-policy.test.ts`:

- all nine grounded normals start from their legal witness setup on both CPU
  seats and both facings, start from the valid stance and land their intended
  contact;
- the witnesses and policy paths are derived from the registry grants and the
  shared melee routes, never a parallel attack list;
- missing crouch/sweep/walk grants, a downed target, high-guard mids and an
  out-of-reach rooted seat refuse the inaccessible moves;
- seeded close openings span all four standing families and all four crouching
  families;
- round-start carried scenarios in Warmup and Street walk in from spawn, run
  multiple exchanges against a standing player and a held crouching guard,
  record start times and outcomes, keep the response intervals, break long shoo
  chains, cover high/low cue answers, punish a repeated mistake on every attempt
  and walk back in after a retreat;
- live replay, saved-practice restore and pending cue restore continue the same
  policy decisions and contacts.

## Host verification

- DEV stand binding: `tests/angelika-fighter.spec.ts` stages Angelika in the
  lineup picker, observes the named policy start an action while walking in, and
  confirms it scores on the idle Boxer.
- Story chapter smoke: `tests/angelika-policy.spec.ts` mounts the production
  `FightScreen` with the shipped `service` stage upgraded to the registered
  `angelika` encounter; the real dressing-room arena loads and the named CPU
  walks into range, starts its kit and damages the idle Boxer.
- The shipped `service` route placeholder assertion remains in
  `tests/angelika-fighter.test.ts` and `tests/angelika-policy.test.ts`.

## Checks

- `cd scene-lab && npm run check` — typecheck, lint, unit tests and build passed.
- `PREVIEW_PORT=5331 DEV_PORT=5332 npx playwright test tests/angelika-policy.spec.ts tests/angelika-fighter.spec.ts --project=desktop --workers=1` — 11 passed.
