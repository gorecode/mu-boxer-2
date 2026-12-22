# Grandma named CPU policy (#1026)

The staged Grandma now names the production `grandma` CPU policy for either
seat. `scene-lab/src/fight/grandma-brain.ts` drives the complete authored kit
through the shared commands, ability gate, pose geometry and measured contact
data:

- standing near/far palms through the shared Light hand alternation,
- the committed double palm, the standing low scuff and the mid boot,
- the crouching palm, low nudge, rising heavy and knockdown sweep through the
  held-crouch route,
- Ticket No. 111 as the ranged answer to a standing unguarded target past the
  quick standing reach,
- The Queue Starts Here as the short committed spacing barrier in its measured
  clearance band, answering a standing or crouching target beyond melee reach.

The seat walks into reach on foot, raises the standing guard for a readable
non-low strike or the crouching low guard for a low strike, and answers a
recovering mistake inside reach. A standing low scuff, crouching low nudge and
low sweep go under a held high guard; a crouching target opens the lower kit.
Each neutral opener is drawn by a per-round seeded weighted draw with a recency
penalty on the same kind. Heavy commitments, the knockdown sweep and both
specials charge reuse pauses; both specials share one special reuse pause so
they cannot cycle to lock an idle or guarding defender. Every finished action
charges a readable response window that difficulty tunes. The per-seat memory
(`Fight.grandma`) rides saved-practice moments and live replays, and the rules
identity advances to 140.

The staged identity stays out of the public pickers until #1020; the story
`queue` encounter keeps its story-dummy placeholder. The same registry policy
route drives the staged MFC Queue arena route, Versus against CPU and active
Free Practice whenever Grandma occupies the CPU seat.

## Corridors and pacing (1/120 s fixed steps)

| Measure | Warmup | Street |
| --- | --- | --- |
| Ordinary finished action | 500 ms | 283 ms |
| Burst or repeated guard yield | 800 ms | 450 ms |
| Heavy response window | 1500 ms | 1000 ms |
| Sweep response window | 2600 ms | 1800 ms |
| Shared special response window | 2400 ms | 1600 ms |

Safe contact reaches used by the policy (catalog reach plus declared advance
less 12 px slack): scuff 148, near palm 159, boot 166, far palm 170, double
palm 217; low rise 146, low sweep 169, low nudge 186, low palm 222. The queue
barrier claims 190–370 px (measured Boxer overlap 166–404); the ticket claims
180–1040 px of the 150 px launch plus 930 px flight, and passes over a
crouching target.

## Witnessed evidence

`tests/grandma-policy.test.ts` covers all eleven moves with seeded fixed-step
starts on both CPU seats and both facings, resolves each move's legal contact,
and records refusals for a missing crouch, sweep, queue or ticket grant, a
rooted out-of-range seat, a downed target and a live ticket flight. Sustained
Warmup and Street exchanges cover a stationary standing defender, a held
standing high guard (low scuff lands under it), a held crouching low guard
(blocked windups, guarded yield, heavy/sweep reuse windows), readable high and
low cue responses with recovery punishes, repeated mistakes, declared miss
response windows, a seeded live replay and saved-practice restores comparing
continued actions and contacts. Default training dummies stay passive while
the `cpu` recipe runs the named policy; the staged MFC Queue/Versus/Free
Practice registry routes all start the policy.

## Checks

- `npm run check` (typecheck, lint, 2776 unit tests, build) passed locally.
- `node --test tests/grandma-policy.test.ts` passed locally (13 tests).
- `npx playwright test tests/grandma-fighter.spec.ts tests/grandma-near-palm.spec.ts tests/grandma-double-palm.spec.ts --project=desktop` passed locally.
