# Fighter descriptor registry (#510)

One validated, immutable declaration drives identity, combat composition and
capability discovery for every fighter. A character built from existing
mechanics registers exactly once, in
[`scene-lab/src/fight/fighters.ts`](../scene-lab/src/fight/fighters.ts), and
every consumer derives its view from the same descriptor. The declarations are
data: they import only the combat catalog and the art counts, so the boundary
between declarations and implementations stays acyclic — abilities, brains,
controllers and presentation read descriptors, never the reverse.

## Registry entry points (`src/fight/fighters.ts`)

- `FIGHTERS` — the one built-in registry (`boxer`, `worker`, `officer`).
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

`CpuPolicy` is the narrow AI contract; `createCpuPolicy(key, context)` builds
the named brain (`worker`, `officer`) and throws `UnknownCpuPolicyError` for
an unknown key. `NeutralCpuPolicy` is the safe default for every descriptor
without its own policy: it starts nothing and reads its available set while
passive components keep processing damage, hitstop, displacement, HP and the
round result. A CPU seat therefore works for every registered fighter — the
practice and versus hosts never gate the CPU mode on a named policy (#512,
#513); the practice UI only notes when the neutral default answers.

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
families, base art set, answered commands, grants, named policy and wake-up
mode. Presentation-only data (roster flag, name key, portrait, clip timing)
stays out. A descriptor change that moves simulation behavior therefore
refuses old moment files like any other mechanics change; bump
`RULES_IDENTITY_VERSION` in the same change as any such edit.

## Input gating contract

Ordinary input — keyboard, pads and the touch panels (`fight/device-input.ts`,
`input/pair-input.ts`), including direct `attack` macro events — gates at
activation through `AbilityGate.request`, so unsupported input creates no
action id, stance, displacement, resource use or success feedback, and a stale
buffered request expires without activating. The legacy DTO channel
(`FightSession.step` / `sampleLegacy`) is the trusted diagnostic path: its
`attack` injections are fixture operations that bypass the gate on purpose.
Held down and guard transitions honor the declared capabilities, including in
reactions; the hold-to-get-up still reads the raw direction.
