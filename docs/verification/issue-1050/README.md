# Bandit named CPU policy (#1050)

The staged Bandit now names the production `bandit` CPU policy for either seat.
`scene-lab/src/fight/bandit-brain.ts` drives the registered grounded normal kit
through the shared commands, ability gate, pose geometry and reach data:

- the standing near/far straights through the shared Light hand alternation,
- the committed downward heavy, the short Lead Kick and the heavier Rear Kick,
- the crouching straight, rising heavy, low kick and sweep through the held-crouch route.

The policy walks into reach on foot, raises the standing guard for a readable
non-low strike or the crouching low guard for a low strike, and answers a
recovering mistake inside reach even while its neutral response window is
still running. Each neutral opener is drawn by a per-round seeded weighted draw
with a recency penalty on the same kind, so several seeds open across every
standing and crouching family. Heavy commitments and the low sweep charge their
own reuse pauses; every finished action charges a readable response window:
the neutral gap, the longer burst/guarded yield, or the heavy/sweep recovery.
The per-seat memory (`Fight.bandit`) rides training moments and live replays.

Public pickers, Story and Versus release remain staged for #1042; the manager's
office Story arena route, Versus against CPU and active Free Practice run the
same registry policy whenever the Bandit occupies the CPU seat. The rules
identity advances to 137.

## Fixed-step measurements (1/120 s steps)

| Difficulty | Ordinary finished action | Burst or repeated guard yield | Heavy response window | Sweep response window | Guarded low cue block |
| --- | --- | --- | --- | --- | --- |
| Warmup | 500 ms | 800 ms | 1500 ms | 2600 ms | 125 ms (low rising) / 75 ms (low shoe) |
| Street | 283 ms | 450 ms | 1000 ms | 1800 ms | 125 ms (low rising) / 75 ms (low shoe) |

Across the legal witness setups every one of the nine grounded normals starts
from the production policy in both CPU seats and both facings, reaches its
intended contact, and refuses an absent grant, out-of-reach target, downed
target or spent reuse pause. Reproducible seeded openings (`tests/bandit-policy.test.ts`)
cover all four standing families and all four crouching families. Sustained
Warmup and Street exchanges cover a stationary player, guarded high and low
cues with recovery punishes, repeated mistakes still drawing punishes, and
readable gaps after blocked or missed offense. Live replay and saved-practice
restoration continue the same seeded decisions.

## Checks

- `npm run check` (typecheck, lint, unit tests, build) passed locally.
- `node --test tests/bandit-policy.test.ts` passed locally.
- `npx playwright test tests/bandit-fighter.spec.ts --project=desktop` passed locally.
