# Fighter descriptor registry (#510)

One validated, immutable declaration drives identity, combat composition and
capability discovery for every fighter. A character built from existing
mechanics registers exactly once, in
[`scene-lab/src/fight/fighters.ts`](../scene-lab/src/fight/fighters.ts), and
every consumer derives its view from the same descriptor. The declarations are
data: they import only the combat catalog, the art counts and the shared CPU
policy key list, so the boundary between declarations and implementations stays
acyclic — abilities, brains, controllers and presentation read descriptors,
never the reverse.

## Registry entry points (`src/fight/fighters.ts`)

- `FIGHTERS` — the one built-in registry (`boxer`, `worker`, `officer`, `story-dummy`, `animator`, `slider`, `grandma`, `bandit`, `angelika`).
- `defineFighterRegistry(descriptors)` — validated, frozen registry for tests
  and tools; duplicate ids, missing data, invalid numbers and unknown
  references throw `FighterDescriptorError`; lookups of unknown ids throw
  `UnknownFighterError`.
- `registry.ids` / `registry.roster` / `registry.has(id)` /
  `registry.descriptor(id)` — enumeration, pickable roster and lookup.
- `fighterRoster(source?)` — roster ids in declaration order (the
  player-facing pickers).
- `fighterIds(source?)` — every registered id in declaration order (the
  practice seats stage all of them, #513).
- `fighterVitals(id, source?)` — catalog hp and walk speed of the declared
  vitals slot; `characterHp` / `characterWalkSpeed` are the same adapters.
- `fighterGetupPolicy(id, source?)` — the wake-up rule (`delay` reads the
  catalog hold-to-get-up policy, `natural` rises at once).
- `fighterScoringGrants(id, source?)` — the declared grants beyond movement and
  defense, including the dog call; `fighterCanScore` is its non-empty test.
- `fighterControlFamily(id, source?)` — which existing human control path the
  seat rides (`boxer` or `worker` recognizer and movement branch).
- `fighterGeometryFamily(id, source?)` — the hurt/face geometry family
  (`boxer`, `worker`, `officer` static envelope).
- `hasNamedPolicy(id, source?)` — whether a real, named CPU policy exists;
  backs `hasAiProfile`, which now only tells the practice UI when a seat's CPU
  runs the neutral default instead of its own brain.
- `ruleBearingFighterData(source?)` — the rule-bearing projection the rules
  identity digests (see below).

## Session resolution (`src/fight/session.ts`)

`createFightState(difficulty, training, match, fighters?)` and
`new FightSession(difficulty, training, state?, catalog?, match?, fighters?)`
resolve both seats by character identity through the registry (default
`FIGHTERS`). Construction validates both seat ids, picks the p2 CPU policy by
the descriptor (`policy` key → `createCpuPolicy`, absent → `NeutralCpuPolicy`)
and hands the registry to the whole component tree via
`CombatContext.fighters`. Fresh headless sessions therefore accept the
campaign Officer and any validated test-only descriptor in either seat and
either controller mode; an unregistered id is a named error, never a silent
fallback.

## Presentation resolvers (#511)

Every consumer resolves what a seat looks and sounds like through shared
modules, never through character ids or slot names:

- `fight/presentation.ts` — localized names (`fighterName`, the HUD prose
  `fighterDisplayName` and its genitive), the relative portrait URL, and
  `drawSpriteDraw`, the one Canvas op behind every sprite. `sprite.ts`
  (`SpriteDraw`, `spriteMatrix`) is the matching geometry a WebGL consumer
  drives; `guide-frame.ts` bounds and crop the same draw list.
- `fight/sprite.ts` / `fight/geometry.ts` derive the mirrored worker-family
  path and the pose resolver from the seated fighter's descriptor (the
  `worker` flag only picks the default character). An idle-fallback fighter
  (`art.reactions: 'idle'`) draws its declared sprite set through
  `idleFallbackPose`: the walk clip's cel while a cycle is live (approved
  per-character walk registrations where they exist, an even stride division
  otherwise), otherwise the declared idle cel of the fight clock.
- `fight/slot-draw.ts` keys the draw order, the telegraph cue, the AI flourish
  and the rising art on the seat's own occupant.
- `fight/shell.ts` names the HUD seats and the arena canvas from the registry
  (`applyHudFighters`, `applyArenaCanvasName` — one localized matchup template
  plus the per-character genitive table, so a new descriptor needs no pair
  keys), and derives the touch panel from the control family
  (`fighterTouchInputs`); an idle-only fighter answers the shared core alone.
- `fight/app.ts` stages the whole pair through one lineup: the `lineup`
  option, `setLineup` and the shared reset boundary launch any registered pair
  (the stand's `fight.html` selector drives it), rewrite the seat labels, and
  turn on the seat plates for a mirror. The result copy and the countdown
  callout interpolate the seated names.
- `fight/training.ts` / `training-controls.ts` stage a cel-editor move on the
  seat whose occupant declares it (`fighterMoveSeat`); a move nobody owns is
  the named unavailable state, never a fighter frozen into foreign art.

An additional descriptor with valid owned assets therefore needs no name,
render or load branch: the loader already loads every registered set, and
every label, pose, crop and control above resolves through the descriptor.

## Capability resolver (`src/fight/abilities.ts`)
`AbilityGate(catalog?, fighters?)` keeps the grant/live eligibility split:
`granted(id)` filters the declared grants by real art (`descriptor.poseLimit`),
`declares(id, ability)` answers the declaration alone, `eligible(state, seat,
ability)` is the live state check, and `available` / `allows` / `request`
revalidate at the very moment of activation. The human contract derives from
the same declaration via `humanProfile(id)` (`fight/character.ts`): answered
buttons, defense, jump and dodge, walk speed, control family. An idle-only
fighter is a complete contract with empty commands and grants.

## Policy resolver (`src/fight/cpu-policy.ts`)

`CpuPolicy` is the narrow AI contract; `createCpuPolicy(key, context, seat)`
builds the named brain (`worker`, `officer`, `animator`, `slider`, `bandit`, `grandma`, `angelika`) for one seat and throws
`UnknownCpuPolicyError` for every key the table does not declare, including
inherited names like `constructor` or `__proto__` (the table is an own-key
`Map`). Each table entry declares the seats its brain drives: `officer` reads
its own seat's body, magazine, cadence and walk grant and serves either seat,
while `worker` owns the single AI brain block of the fight state and the p2
hit-memory hooks, so it stays a p2 policy — asking it for another seat throws
`UnsupportedCpuSeatError` instead of steering the wrong body. Each entry also
declares the request paths its brain can take (`policyPaths`), and
`policyAbilities` flattens them. A path is reachable only while the fighter
owns every grant on it, so a linked follow-up needs its landed starter and a
crouching clip its held-crouch entry; `seatCanScore(id, seat, controller,
source?)` reads only complete paths against the fighter's scoring grants for the
versus tie rule (#626, #709). The Officer's paths are compiled from his installed
route set (`fight/officer-routes.ts`): the same executable candidates the brain
filters by static prerequisites and live state before its priority choice, so
selection and draw reachability cannot drift (#720). The declared keys
live in `src/fight/cpu-policy-keys.ts`, the one list the registry validates a
descriptor's `policy` against and the table is typed by. `NeutralCpuPolicy` is
the safe default for every descriptor without its own policy: it starts nothing
and reads its available set while passive components keep processing damage,
hitstop, displacement, HP and the round result. A CPU seat therefore works for
every registered fighter — the practice and versus hosts never gate the CPU
mode on a named policy (#512, #513); the practice UI only notes when the
neutral default answers.

The route audit (`policyRouteAudit`) names every scoring grant of a
policy-bearing fighter that has no installed route or whose whole prerequisite
chain is not owned; an intentional human-only action is recorded as an explicit
`{ fighter, action, mode }` exception. A new attack or combo therefore needs a
route and a fixed-step production-policy witness: the fixture stages only legal
preconditions and observes the real brain start the action and reach its contact
or intended outcome. A hand-staged action does not satisfy that witness.

## Practice seats and dummy recipes (#513)

- `fighterIds(source?)` — every registered id in declaration order; the
  practice seats (`PRACTICE_IDS`, `fight/character.ts`) stage each of them as
  trainee or dummy, the campaign Officer included. The player-facing pickers
  keep using `fighterRoster`.
- `fight/dummy-recipe.ts` owns the training dummy semantics: `idle`, `guard`,
  `after-hit` and `cpu` are recipes with declared requirements
  (`dummyRecipeRequirements` / `missingDummyRecipeAbilities` /
  `dummyRecipeSupported`), and `applyTrainingDummyRecipe` verifies them at
  execution — the session applies it for every AI dummy seat outside CPU mode
  (`FightSession` never steps a character brain there), so dummy behavior
  stays separate from combat AI and an unsupported choice resolves to the
  shared idle fallback.
- Exercises (`fight/lessons.ts`) declare their actor prerequisites
  (`trainee` abilities, `traineeScoring`, the scripted threat's kind) and
  stage the practice page's chosen pair through `prepareLesson(id, actors)`;
  `lessonMissingCapabilities` / `lessonEligible` decide which exercises the
  picker offers, and an ineligible staging is a named error.

## Clip and art resolvers

- `fighterIdleClip(id)` / `fighterIdlePose(id, time)` — the idle clip of the
  base set and its fight-clock phase; `officerIdleIndex` is the same resolver
  for the Officer.
- `fighterWalkClip(id)` — the approved walk clip (poses over one stride in
  pixels) or `null`; `walkStride` / `workerWalkStride` derive from it. This is
  the documented hook for the Officer walk C (#504): its signed cycle,
  availability and scale land as descriptor data without touching mechanics.
- `spriteSets` (`fight/sprite-sets.ts`) still owns the registered drawing
  counts; a descriptor's `art.spriteSet` and clip poses validate against them.
- Portraits are descriptor data (`descriptor.portrait`); the versus select
  screen maps them through its public asset base. Names resolve through the
  i18n key suffix (`descriptor.name.key` → `hud:names.<key>`).

## Rules identity

`currentRulesIdentity()` (`fight/rules-identity.ts`) digests the combat
catalog plus `ruleBearingFighterData()` — vitals slot, control and geometry
families, base art set, walk clip (sprite set, drawing indices, stride),
answered commands, grants, named policy and wake-up mode. The walk clip is
rule-bearing because its stride bounds the seat's walk phase and the drawing
that phase resolves carries its own contact geometry (#533).
Presentation-only data (roster flag, name key, portrait, idle clip) stays
out. A descriptor change that moves simulation behavior therefore refuses old
moment files like any other mechanics change; bump `RULES_IDENTITY_VERSION` in
the same change as any such edit.

## Input gating contract

Ordinary input — keyboard, pads and the touch panels (`fight/device-input.ts`,
`input/pair-input.ts`), including direct `attack` macro events — gates at
activation through `AbilityGate.request`, so unsupported input creates no
action id, stance, displacement, resource use or success feedback, and a stale
buffered request expires without activating. An ordinary `press` is answered
only for a button the seated fighter lists in `commands`: an undeclared button
is refused before it is recognized or buffered, so it leaves the action sequence
and the pending input untouched (#529). The Officer chord of #521 is the one
mapping answered without a declared button. The legacy DTO channel
(`FightSession.step` / `sampleLegacy`) is the trusted diagnostic path: its
button flags follow the same declaration, while its `attack` injections,
`attackPressed` and direct move flags are fixture operations that bypass the
gate on purpose. Held down and guard transitions honor the declared capabilities,
including in reactions; the hold-to-get-up still reads the raw direction.

## Adding a fighter: the one-entry onboarding flow (#517)

Start with the [fighter creation rules](FIGHTER_CREATION.md) for the minimum
sprite set and in-fight acceptance checks.

A new character built from existing mechanics registers exactly once, in the
descriptor list of `FIGHTERS` (`fight/fighters.ts`). Nothing else changes:
every mode and DEV tool derives its view of the fighter from that one
declaration through the resolvers above. The proof that this stays true is
automated (see the next section): a test-only fourth fighter registers through
the same `defineFighterRegistry` path and must appear, with its own art and
behavior, on every surface.

**Mandatory base data** — every field the validator demands; missing or invalid
data is a named `FighterDescriptorError`, never a fallback:

- `id` — the stable registry identity every seat, codec and tool resolves by.
- `vitals` — the combat-catalog fighter slot (`player` or `worker`) supplying
  hp and walk speed; the registry adds no numbers of its own.
- `control` — the existing human control path the seat rides (`boxer` or
  `worker` recognizer and movement branch).
- `geometry` — the hurt/face geometry family in `combatData.geometry`.
- `art.spriteSet` — the base sprite set that owns pose indices and pose hurt
  geometry; the drawing counts come from `sprite-sets.ts`.
- `art.idle` — the idle clip: base-set drawing indices over one cycle of
  durations in ms. A single-pose clip is a static stance; a longer one breathes.
- `art.reactions` — `'poses'` plays the ordinary pose selection under hits and
  the ending; `'idle'` (the idle-fallback contract) keeps the declared idle
  cels under every reaction and the ending, and answers the shared touch core
  alone.
- `commands` — the buttons the human command path answers; `[]` is a complete
  idle-only fighter, and a button outside the list is refused before recognition.
- `grants` — the owned voluntary abilities; `[]` keeps every request safely
  idle and names no attack kinds in the codecs.
- `getup` — `'delay'` reads the catalog hold-to-get-up policy, `'natural'`
  rises at once.
- `publication` — the explicit publication state of the declaration (#876):
  `{ state: 'released' }` promotes the fighter into ordinary public play;
  `{ state: 'staged', issue }` stages it ahead of an intended release and names
  the promotion issue that tracks that release (the number is checked offline:
  a positive safe integer); `{ state: 'placeholder' }` marks an
  intentional stand-in that uses the neutral CPU policy. The public versus select, free-practice
  and campaign pickers derive their eligibility from this state through
  `fighterPubliclyPickable` and the registry's roster, so an omitted flag can
  never expose a staged fighter, while every DEV surface that enumerates the
  registry keeps discovering it through its id.
- `picker` — optional; whether the released fighter stays in the public versus
  select and free-practice pickers. Absent keeps it offered; a declaration that
  is not released cannot opt itself in (#876). An identity a dedicated host
  supplies explicitly (the campaign story dummy, #791) declares
  `false` and stays out of the public pickers while every DEV surface that
  enumerates the registry keeps discovering it.
- `roster` — whether the released fighter joins the player-facing campaign
  rosters. Versus and Free Practice use `publication` and `picker`.
- `name.key` — the suffix of the `hud:names.` i18n key (plus the
  `game:versus.characters.*` and `charactersGenitive.*` rows for the prose
  labels).
- `portrait` — the public art path under `art/`, resolved through the host's
  asset base.

**Optional capabilities** — declared, not coded:

- `art.walk` — the approved walk clip (directed stride in px; `set` names a
  different sprite category). Absent `walk` plus a `'walk'` grant means the
  fighter moves at catalog speed with the control family's shipped default
  stride bookkeeping and no owned cycle; a declared clip plays its own cels,
  forward and rewound on retreat. Re-declaring an existing clip (poses and
  stride of another fighter) is data and needs no engine change.
- `policy` — the named CPU brain (`createCpuPolicy`), validated against the
  shared key list at registration; absent means the generic neutral policy, so a
  CPU seat works for every registered fighter without a brain of its own. A
  staged fighter may name its policy before release: DEV surfaces stage the
  named brain while the public pickers stay closed (#876).
- Additional grants beyond movement and defense make the fighter able to score
  (`fighterCanScore`), which the lesson requirements read. The versus draw rule
  reads `seatCanScore` per seat under its controller (#537): a human seat answers
  its scoring grants, while a CPU seat scores only through a complete request
  path its own named policy can take for that seat with those grants owned
  (#626); a lone follow-up or crouching clip is not such a path until its
  starter or stance grant is owned too (#709). The neutral default requests
  nothing.

**Legal fallback states** — what an incomplete-looking declaration still
guarantees: an idle-only fighter is selectable and stageable everywhere, plays
a full round to the time-out draw, starts nothing under the neutral policy,
and reports its declared idle cel through the hosts' diagnostic datasets; a
dummy recipe the seat cannot hold resolves to the shared idle fallback; a
lesson whose prerequisites the pair lacks is not offered, and staging it
anyway is a named error.

**Media validation** — the validator checks declared indices against the
registered drawing counts (`sprite-sets.ts`) at registration: an idle or walk
cel past the set's count, a duration that is not a positive finite ms value,
or a repeated idle index is an authoring error before any consumer runs. A
granted attack whose baseline cels reach past the fighter's drawings is the
same named error, naming the fighter, the move and the unavailable drawing,
while the gate keeps its own art check for an edited session catalog. The
asset loader still loads every registered set; a descriptor with valid owned
assets needs no load branch anywhere.

**Adding a specialized AI** — implement the brain behind a new `policy` key in
`cpu-policy.ts` (`createCpuPolicy` builds it for a declared seat; an unknown key
and a seat the entry does not declare are named errors), add the key to
`cpu-policy-keys.ts` (the table is typed by that list) and name the key on the
descriptor. Until then the neutral default answers the CPU seat safely.

**Adding a move** — the move lives in the combat catalog (`combat-data.json`
and the move catalog); the fighter gains it by listing the ability in `grants`.
Ownership (`fighterMoveSeat`), the ability gate, the codecs' attack-kind
validation and the viewer's scene list all follow the declaration.

### Move controller evidence

Reachability is the individual move contract. A CPU change that affects
approach or pressure also needs a sustained fixed-step case under its named
policy. Track committed executions and player control over several exchanges,
including an unchanged target, a real defense, and a punishable repeated
mistake. For the Animator, classify the route as a ranged setup, opening,
close attack, or stance answer and extend `scene-lab/tests/animator-counterplay.test.ts`.
See the [pressure comparison](research/ANIMATOR_CPU_COUNTERPLAY.md).

Every attack task states which controllers and game contexts the move is meant
to serve: human input, a named CPU policy (and its declared seats), the neutral
default or a training dummy; story campaign, versus, practice or viewer/preview.
A human-input or animation-viewer test proves only that human/preview slice. If
the task is a human/preview slice of a move intended for a campaign opponent,
name the companion CPU task or record the owner's explicit decision that the CPU
will not use the move. A CPU-facing move needs at least one reproducible
fixed-step case, using the existing `FightSession`/`PvPRound` entries and test
fixtures, that enters with its named production policy and observes the policy
choose and start the action under legal conditions — not a direct `attack`
injection, a staged action or a preview scene. Check the policy's documented
reachable abilities (`policyAbilities`, `OFFICER_POLICY_ABILITIES`,
`WORKER_POLICY_ABILITIES`) against those cases for the actions the change
touches. Keep the layers distinct: a grant says what the fighter may own, live
eligibility says what the state allows now, and a policy-selected action says
what that brain actually requests; `seatCanScore` and a policy declaration are
not observed-start proof. Do not require the CPU to use every grant and do not
add a parallel move catalog: the move still lives in the combat catalog, and the
intent belongs to the task. A policy-bearing fighter's newly published attack or
combo also needs an installed route and a fixed-step production-policy witness
bound to that fighter, policy and action (`policyRouteAudit` and
`tests/officer-route-authority.test.ts`, #720); an action intended for the human
only is recorded as an explicit fighter/action/mode exception.

**Worked case 1 — human-only move.**

- Intent: the Boxer's attack kit belongs to the human controller. The story
  campaign player is the Boxer; a CPU Boxer seat has no named policy and uses the
  neutral default, which starts nothing.
- Evidence: fixed-step human light input starts the jab; the guide/viewer scene
  shows the move. No policy-start case is required.
- Result: pass. The task records "CPU: not intended; no named policy in these
  contexts". A future CPU Boxer jab is a new task with the CPU-facing acceptance
  below.

**Worked case 2 — campaign-opponent move.**

- Intent: the Officer's `baton` is a story/versus move for the CPU opponent
  under the named `officer` policy.
- Human coverage at [`0763e30`](https://github.com/gorecode/mu-boxer-2/commit/0763e305cf0fc09f4320fa9d24be81a3cc12e003):
  green (#654/#655 and #674/#675/#677–#681); the baton grant was live and human
  input routed through `AbilityGate`.
- Required CPU evidence: a fixed-step `FightSession` with
  `controllers: {p1: 'human', p2: 'ai'}`, the named policy and a standing target
  in legal range; observe the policy choose and start `baton`.
- Result: pass in `tests/officer-policy-melee.test.ts` (#695).
  `OFFICER_POLICY_ABILITIES` now declares the standing kit
  (`lightLeft`, `lightRight`, `baton`, `batonReturn`, `batonUpperStand`,
  `officerLeadKick`, `officerRearKick`) and the brain requests it through the
  same gate. Fixed-step cases enter both seats and both facings with the named
  policy and observe the chosen start: `baton` at 360 px, `batonUpperStand` at
  220, `officerLeadKick` at 250, alternating lights at 280, `officerRearKick` at
  460, plus the landed `light-double` and `baton-return` links. A block or whiff
  starts no link, and `JABBER` (granted `jab`, same policy) still starts no
  action because the policy declares no jab path. Grants, live eligibility and
  policy-selected starts stay distinct.
- Result for the crouching kit: pass in `tests/officer-policy-crouch.test.ts`
  (#696). The same named policy enters the held crouch through the gate on its
  own step and observes starts in both seats and facings: the low guard takes
  `batonUpper`, the unguarded crouch takes `officerCrouchPunch` at 220,
  `officerCrouchKick` at 280 and `officerSweep` at 340. The fixed-step cases also
  observe the contact outcomes (both short lows leave the target standing, the
  sweep knocks down, the launcher lifts and finishes upright), whiff, pause,
  hitstop, recovery, missing grants, airborne states and the unchanged dog/shot
  priority. `OFFICER_POLICY_ABILITIES` declares exactly the requested paths.

- Result for the closing baton lunge: pass in `tests/officer-baton-lunge.test.ts`
  (#734). `OFFICER_POLICY_ABILITIES` declares `batonLunge` as its own neutral
  path, and the brain chooses it after both specials are unavailable at the mid
  band beyond the rear kick (authored zone plus the declared 246 px slide). The
  fixed-step case enters with `createPvPRound({ p1: 'boxer', p2: 'officer',
  p2Controller: 'ai' })` — the supported CPU Versus route — and observes the
  policy itself start the lunge at 620 px with an empty magazine and a spent dog
  timer; the same case resolves its one 22-damage contact. The close bands still
  answer first inside their reach, and beyond the lunge reach the unchanged walk
  still owns the step. Human coverage for the same move is the four-step
  `→ → + K` chord in both seats and facings, with the plain single, the landed
  `baton-return` recipe, both launchers, the dog chord and both firearm chords
  kept by their own cases.

**Adding a story chapter** — a stage is plain authored data in
`game/route.ts`: an entry with `encounter: { kind: 'fight', opponent, character }`
references a registered id and resolves through the same host construction as
the shipped Officer chapter, with no engine change. At the authored boundary
(#876) a live encounter's `character` must be a released declaration with a
named `CpuPolicyKey` (the derived `LiveStoryOpponentId` union), and a passive
placeholder stages only as an explicit `{ ..., character, temporary: true }`
stand-in; anything else fails `npm run typecheck`. The chapter order, scenes
and opponents stay author decisions.

## Where the mode contract is tested (#517)

`tests/fighter-proof.test.ts` (unit, runs in `npm test`) registers a test-only
fourth fighter through `defineFighterRegistry` — the same path as the shipping
three — and drives every surface through its real entry point with that
registry: session construction in both seats and both controller modes, a full
CPU round, a two-human round, the versus match reducer and the select state
machine, practice staging with lesson refusals, the lab scenario script and
the get-up arena, the moment/replay/dummy codecs in both directions (a
fixture file is accepted under its own registry and refused by the built-in
one, by name), the viewer catalog, direct-link parsing and scene resolution,
and the story route data. The walk case extends the same id through data only
and plays the owned clip forward and in reverse inside a real session.

`tests/fighter-proof.spec.ts` (browser, runs in `npm run test:browser`) mounts
the real stand app, the real practice harness, the real viewer modules and the
real lighting lab factory on fixture pages under `tests/fixtures/`, with the
same registry, and proves discovery and selected identity on the actual
Canvas: the fixture's own slot art, its HUD name, its declared idle cel, a
live walk cel from the owned clip, the registry-derived seat pickers, and the
lit lineup. The shots land in `docs/design/issue-517/`.

A surface that reintroduces a filtered roster — a hand-written pair list, a
selector keyed on Boxer/Worker, art resolved from the slot name, a codec that
only accepts the built-in ids — fails these tests, because the fixture is a
fourth identity the built-in registry does not declare. The remaining default
`FIGHTERS` reads in production are the hosts' own content choices (the game
flow, the production pages' option lists), not per-mode membership curation.
