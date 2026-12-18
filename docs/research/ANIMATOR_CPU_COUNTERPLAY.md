# Animator pressure and counterplay (#881)

## Reproduction and root cause

The public Pages build at [`570fe5d`](https://github.com/gorecode/mu-boxer-2/commit/570fe5dd2acde088b4a41fe0db332c137bc4dac1)
entered the normal menu, loaded a saved Animator chapter and played the
cutscene into the real Shopfront fight on Street. The idle Boxer's first four
CPU attack starts were `animatorHighKick`, at gaps of about 454–456 world units.
Each contact removed 18 HP. Starting a crouch with the keyboard about 150 ms
after the visible first kick started avoided its contact and preserved all 200 HP.
The fixed-step baseline also observed time with control between normal hits,
including about 317 ms at a wall. The defect is repetitive pressure with an
unchanged spacing objective. The tested normal-hit sequence still had counterplay.

The long kick start window ended at 456.2. The walk fallback also considered
456.2 close enough against a standing target. The kick's pushback reopened
distance, so walking returned to that same destination and repeated the same
move after recovery. The existing timer began on the attack start. On Street it
could expire during the clip, leaving no extra decision window at the first
legal frame afterward. A first-start reachability witness could prove every
move worked and still miss this loop.

The Officer provides a comparison. Against the idle Boxer in the same model
runner on Street it opened with two shots and then used a baton lunge and a
baton strike before firing again. A repeated action by itself is insufficient
evidence of a broken exchange. The existing
[forced-reaction contract](https://github.com/gorecode/mu-boxer-2/issues/818)
continues to govern hit sequences and control release.

## Decision

Give each Animator melee route an explicit role in the exchange. A successful
opening commits the CPU to walking into credible close reach before another
opening against a standing target. An accepted close strike or stance answer
ends that commitment. Defense stays live throughout it. The CPU still takes a
legal opening when the fighter only owns the opening and lacks a usable close
route or walk grant. The stance answer can repeat while the player keeps giving
it the same vulnerability.

In the close band the CPU walks into range of the next hand in the existing
alternation. This also addresses a second loop seen when prototyping the
approach alone: sustained guard pushback could leave the shorter hand out of
range and make the longer one start 16 times in a row. A close action leaves
at least 200 ms of recovery breathing room after its clip. The existing
difficulty timer can still keep the attacker waiting longer. Memory belongs
to the current CPU seat and round; an accepted action advances it through the
same ability gate that validates human requests.

The design uses an exploitable windup and a change of position to give the
player usable responses. Riot's design discussion ties tactical counterplay
to readable, actionable responses. Bill Merrill describes ways to move beyond
static priority where context changes the value of a decision. Valve's pacing
talk is a separate example of preserving the end of an engagement before the
next pressure cycle. Here, a small exchange memory handles the measured problem
in the existing policy. [Riot on tactical counterplay](https://www.leagueoflegends.com/en-us/news/dev/quick-gameplay-thoughts-may-14/) · [Bill Merrill on contextual selection](https://www.gameaipro.com/GameAIPro/GameAIPro_Chapter10_Building_Utility_Decisions_into_Your_Existing_Behavior_Tree.pdf) · [Mike Booth on pacing](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf#page=81)

## Comparison

Trials used the same starting positions and input traces for 2,160 fixed
steps at 120 Hz, or until the fight ended. The timer-only trial increased the
minimum time between high-kick starts to 1.65 combat seconds. Each table cell
reports the longest run of one move and the shortest measured control interval
from a clean high-kick hit to the next impact in these idle-player scenarios.

| Scenario | Baseline | Timer only | Close the range |
| --- | ---: | ---: | ---: |
| Story spawn, Street | 12 / 317 ms | 10 / 1,208 ms | 1 / 500 ms |
| Story spawn, Warmup | 14 / 758 ms | 10 / 1,208 ms | 1 / 517 ms |
| Right wall, Street | 12 / 317 ms | 11 / 1,208 ms | 1 / 483 ms |
| Left wall, Warmup, CPU P1 | 15 / 758 ms | 11 / 1,208 ms | 1 / 500 ms |

The timer-only trial parked the CPU for up to about 892 ms between attacks on
Street and preserved the one-move loop. Closing the range gave the player a
readable approach and made the next attacks alternate by hand. Both difficulty
levels still land attacks. Street applies closer pressure. Warmup leaves more
time between close strikes. A standing guard blocks the initial kick and can
break if held throughout the exchange. Holding crouch can still draw repeated
low kicks. Releasing it while staying in the same fight changes the route.

The candidate was also played in Chrome through the normal saved chapter and
Shopfront entry, with the published assets. A delayed keyboard crouch avoided
the opening hit; the next five starts were alternating swipes. On Warmup an
idle Boxer lost by KO, Retry restored the same fight, and the existing real-key
acceptance script won the rematch.

## Regression contract

Run `node --test tests/animator-counterplay.test.ts` from `scene-lab/`.
The development checks use the production policy, identify actual executions
and preserve position, stun and resources between starts. In the unchanged
standing scenarios they require an opening followed by an active close
exchange, alternating hands, and at least 400 ms after a clean opening hit
and 150 ms after a clean close hit before the next contact. Other cases check
real guarding, a delayed crouch, a stance change and the playable fallback
when a close route is unavailable. The same suite against the historical
policy fails six cases because the next exchange starts another high kick.

## Integration with the released kit

The comparison above predates the additional attacks. On main `b3b8383`,
the Story spawn begins with the brick and can advance with the claw pounce.
The brick keeps this setup role. A high kick, pounce or Air Wheel starts a
close exchange with swipes and the standing bite. The swipes still alternate
after pushback or an intervening bite. The 250 ms
minimum after an opener finishes covers travelling moves that land in swipe
range. A close swipe or standing bite has a 200 ms minimum before another offense. The
observed player-control floors remain 400 ms after an opening impact and
150 ms after a close hit in the fixed-step scenarios above. These checks cover
both difficulties, the walls, guarded openings, and a delayed crouch.

The per-seat exchange and its wait restore with the pounce, brick and bite
guards in Practice. The codec defaults absent fields to a neutral exchange
with no pending wait. The rules identity advances to 91 because an older
replay would now choose different attacks. The independent difficulty and
defensive-perception tuning is tracked in [#899](https://github.com/gorecode/mu-boxer-2/issues/899)
and [#902](https://github.com/gorecode/mu-boxer-2/issues/902).

## Adaptive outcome feedback (#932)

The seeded weighted selector of [#931](https://github.com/gorecode/mu-boxer-2/issues/931)
now reweights the same draw from a round-local history of resolved attempts:
comparable guards lower a family's weight after three samples on Warmup and
two on Street, contactless whiffs lower it mildly, repeated clean hits raise
it modestly, and a sustained guarded crouch answers with a bounded approach
into the low bite's band. The tuning thresholds live beside the #902 profile
in `combat-data.json` (`difficulties.<d>.animator.offense.feedback`); the
behavior contract is the #932 section of `docs/COMBAT_CONTRACTS.md` and the
fixed-step evidence is `tests/animator-counterplay.test.ts`. The rules
identity advances to 97.
