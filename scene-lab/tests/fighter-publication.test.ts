import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIGHTERS, FighterDescriptorError, defineFighterRegistry,
  fighterIds, fighterPubliclyPickable, fighterRoster, hasNamedPolicy, ruleBearingFighterData,
  type FighterDescriptor, type FighterRegistry,
  type LiveStoryOpponentId, type LiveStoryOpponentIdsOf,
  type TemporaryStandInId, type TemporaryStandInIdsOf,
} from '../src/fight/fighters.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { stageById, stages, type AuthoredStoryEncounter } from '../src/game/route.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';

/**
 * The publication contract of the authored fighter registry (#876): every
 * production declaration states whether it is released, staged ahead of a
 * promotion issue or an intentional passive placeholder; the public pickers and
 * the rosters derive their eligibility from that state, the offline
 * promotion-issue check validates the number locally, and the static Story
 * authoring boundary rejects unknown, staged, passive and policy-less
 * opponents at compile time.
 */

/** A complete released idle-only declaration the registry accepts; `over` overrides single fields. */
const releasedFixture = (id: string, over: Partial<FighterDescriptor> = {}): FighterDescriptor => ({
  id,
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
  ...over,
});

/** A staged WIP of the same body: it names its promotion issue, a DEV-staging policy and the moves the policy can reach. */
const stagedFixture = (id: string, issue: number): FighterDescriptor =>
  releasedFixture(id, { publication: { state: 'staged', issue }, policy: 'officer', grants: ['walk', 'jab'] });

test('every authored production declaration states its publication and the pickers derive from it', () => {
  assert.deepEqual(FIGHTERS.descriptor('boxer').publication, { state: 'released' });
  assert.deepEqual(FIGHTERS.descriptor('worker').publication, { state: 'released' });
  assert.deepEqual(FIGHTERS.descriptor('officer').publication, { state: 'released' });
  assert.deepEqual(FIGHTERS.descriptor('animator').publication, { state: 'released' }, 'the released Animator (#858) keeps ordinary play');
  assert.deepEqual(FIGHTERS.descriptor('story-dummy').publication, { state: 'placeholder' }, 'the passive story dummy is the intentional placeholder');
  assert.deepEqual(FIGHTERS.descriptor('slider').publication, { state: 'released' }, 'the released Slider (#943) keeps ordinary play');
  assert.equal(fighterPubliclyPickable('slider'), true, 'the released Slider joins the public pickers (#943)');
  assert.deepEqual(FIGHTERS.descriptor('grandma').publication, { state: 'staged', issue: 1020 }, 'Grandma stays staged until the #1020 promotion');
  assert.equal(fighterPubliclyPickable('grandma'), false, 'a staged declaration stays out of the public pickers');
  assert.deepEqual(FIGHTERS.descriptor('angelika').publication, { state: 'released' }, 'the released Angelika (#1090) keeps ordinary play');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released Angelika joins the public pickers (#1090)');
  assert.deepEqual(FIGHTERS.descriptor('bandit').publication, { state: 'released' }, 'the released Bandit (#1042) keeps ordinary play');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released Bandit joins the public pickers (#1042)');
  assert.deepEqual([...fighterRoster()], ['boxer', 'worker', 'animator', 'slider', 'bandit', 'angelika'],
    'campaign rosters stay released-only: the Officer keeps his separate roster:false setting and the placeholder stays out');
  for (const id of ['boxer', 'worker', 'officer', 'animator', 'slider', 'bandit', 'angelika']) {
    assert.equal(fighterPubliclyPickable(id), true, `${id} stays publicly pickable`);
  }
  assert.equal(fighterPubliclyPickable('story-dummy'), false, 'the placeholder never reaches the public pickers');
  assert.deepEqual([...VERSUS_ROSTER], ['boxer', 'worker', 'officer', 'animator', 'slider', 'bandit', 'angelika'], 'the versus choices stay the released fighters');
  assert.deepEqual([...fighterIds()], ['boxer', 'worker', 'officer', 'story-dummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika'], 'DEV surfaces keep discovering every registered fighter');
});

test('a staged fighter registers with its promotion issue and named DEV policy but stays out of the public pickers', () => {
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    releasedFixture('scout-live', { roster: true }),
    stagedFixture('wip-scout', 858),
    releasedFixture('scout-dummy', { publication: { state: 'placeholder' }, picker: false }),
  ]);
  assert.deepEqual([...registry.ids], ['boxer', 'scout-live', 'wip-scout', 'scout-dummy'], 'DEV surfaces that enumerate the registry keep discovering the staged identity');
  assert.equal(registry.descriptor('wip-scout').policy, 'officer', 'the named policy stages for DEV before the release');
  assert.equal(hasNamedPolicy('wip-scout', registry), true);
  assert.deepEqual([...registry.roster], ['boxer', 'scout-live'], 'the staged and placeholder identities stay out of the player-facing rosters');
  assert.equal(fighterPubliclyPickable('wip-scout', registry), false, 'omission cannot expose a WIP fighter');
  assert.equal(fighterPubliclyPickable('scout-dummy', registry), false, 'a placeholder is never publicly pickable');
  // The staged seat still builds a working CPU session: the named DEV policy
  // resolves exactly like a released one (its own fixed-step evidence stays in
  // the production policy tests).
  const state = createFightState('street', false, { p1: 'boxer', p2: 'wip-scout', controllers: { p1: 'human', p2: 'ai' } }, registry);
  const session = new FightSession('street', false, state, undefined, undefined, registry);
  state.phase = 'fighting';
  state.countdown = 0;
  session.stepFrame({ held: { left: false, right: false, down: false, up: false, block: false }, events: [], jump: false, dodge: false });
  session.dispose();
});

test('the offline promotion-issue check validates the number locally', () => {
  const malformed = (issue: unknown): FighterDescriptor => ({
    ...releasedFixture('wip'),
    publication: { state: 'staged', issue } as unknown as FighterDescriptor['publication'],
  });
  for (const issue of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '858', null]) {
    assert.throws(() => defineFighterRegistry([malformed(issue)]), FighterDescriptorError, `${String(issue)} is a malformed promotion issue`);
  }
  assert.doesNotThrow(() => defineFighterRegistry([stagedFixture('edge-low', 1)]), 'issue 1 is the accepted lower boundary');
  assert.doesNotThrow(() => defineFighterRegistry([stagedFixture('edge-high', Number.MAX_SAFE_INTEGER)]));
  assert.throws(() => defineFighterRegistry([stagedFixture('beyond', Number.MAX_SAFE_INTEGER + 1)]), FighterDescriptorError);
  for (const state of ['released', 'placeholder']) {
    assert.throws(() => defineFighterRegistry([{
      ...releasedFixture('provenance'),
      publication: { state, issue: 858 } as unknown as FighterDescriptor['publication'],
    }]), /publication\.issue/, 'only staged fighters carry a promotion issue');
  }
  assert.throws(() => defineFighterRegistry([{ ...releasedFixture('implicit'), publication: undefined } as unknown as FighterDescriptor]),
    FighterDescriptorError, 'omitting the state is an authoring error, never a silent default');
  assert.throws(() => defineFighterRegistry([{ ...releasedFixture('alien'), publication: { state: 'archived' } } as unknown as FighterDescriptor]),
    FighterDescriptorError, 'an unknown publication state is an authoring error');
});

test('a passive placeholder refuses a named policy', () => {
  const activeStandIn = releasedFixture('active-placeholder', {
    publication: { state: 'placeholder' },
    policy: 'officer',
  });
  assert.throws(() => defineFighterRegistry([activeStandIn]), /passive placeholder uses the neutral default/);
});

test('a declaration that is not released cannot opt itself into the public pickers or rosters', () => {
  assert.throws(() => defineFighterRegistry([{ ...stagedFixture('eager', 858), picker: true }]), FighterDescriptorError,
    'a staged fighter cannot declare picker: true');
  assert.throws(() => defineFighterRegistry([{ ...stagedFixture('eager', 858), roster: true }]), FighterDescriptorError,
    'a staged fighter cannot declare roster: true');
  assert.throws(() => defineFighterRegistry([{
    ...releasedFixture('eager-placeholder'),
    publication: { state: 'placeholder' },
    picker: true,
  }]), FighterDescriptorError, 'a placeholder cannot declare picker: true');
  const explicitOut = defineFighterRegistry([{ ...stagedFixture('quiet', 858), picker: false, roster: false }]);
  assert.equal(fighterPubliclyPickable('quiet', explicitOut), false, 'an explicit picker: false stays out as before');
});

test('the publication state stays out of the rules identity, so older lineups, moments and replays keep validating', () => {
  const data = ruleBearingFighterData();
  assert.equal('publication' in (data.boxer as Record<string, unknown>), false, 'the projection keeps its rule-bearing slice');
  const republished: FighterRegistry = defineFighterRegistry(FIGHTERS.ids.map(id => {
    const descriptor = FIGHTERS.descriptor(id);
    return { ...descriptor, roster: false, publication: { state: 'staged', issue: 1 } };
  }));
  assert.deepEqual(ruleBearingFighterData(republished), ruleBearingFighterData(FIGHTERS),
    'a publication-only change digests the same rules: persisted ids validate against the same registry identity');
});

test('the authored Story route stages released policy-bearing fighters and explicit temporary stand-ins', () => {
  const encounters = stages.flatMap(stage => stage.encounter?.kind === 'fight' ? [stage.encounter] : []);
  assert.equal(encounters.length, 7, 'the shipped route keeps its seven fights');
  for (const encounter of encounters) {
    if (encounter.temporary === true) {
      assert.equal(encounter.temporary, true, 'the stand-in flag stays explicit');
      assert.equal(encounter.character, 'story-dummy', 'the temporary stand-in stays the placeholder');
      assert.equal(FIGHTERS.descriptor(encounter.character).publication.state, 'placeholder');
      assert.equal(hasNamedPolicy('story-dummy'), false, 'the placeholder answers the neutral default and starts nothing');
    } else {
      assert.equal(FIGHTERS.descriptor(encounter.character).publication.state, 'released', `${encounter.character} is released`);
      assert.equal(hasNamedPolicy(encounter.character), true, `${encounter.character} runs its own brain, not the neutral default`);
    }
  }
  assert.deepEqual(encounters.filter(encounter => encounter.temporary !== true).map(encounter => encounter.character).sort(),
    ['angelika', 'animator', 'bandit', 'officer', 'slider', 'worker'], 'every live encounter names a released, policy-bearing fighter');
  assert.equal(encounters.filter(encounter => encounter.temporary === true).length, 1);
  assert.equal(stageById('prologue').encounter, null, 'a pure scene keeps no encounter');
});

// ---------------------------------------------------------------------------
// Static authoring contract fixtures (#876): compiled by `npm run typecheck`.
// The negatives must fail compilation — `@ts-expect-error` turns an unused
// directive into an error, so a hole in the contract fails `npm run typecheck`.
// ---------------------------------------------------------------------------

/** A complete released declaration fixture; the negatives below derive from it. */
const RELEASED_DECLARATION = {
  id: 'fixture-live',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
} as const satisfies FighterDescriptor;

/** A staged WIP carries its promotion issue and may name a DEV policy before release (#876). */
const STAGED_DECLARATION = {
  ...RELEASED_DECLARATION,
  id: 'fixture-wip',
  publication: { state: 'staged', issue: 858 },
} as const satisfies FighterDescriptor;

/** The intentional passive placeholder opts itself out of the public pickers explicitly. */
const PLACEHOLDER_DECLARATION = {
  ...RELEASED_DECLARATION,
  id: 'fixture-stand-in',
  policy: undefined,
  publication: { state: 'placeholder' },
  picker: false,
  roster: false,
} as const satisfies FighterDescriptor;

const ACTIVE_PLACEHOLDER_DECLARATION = { ...PLACEHOLDER_DECLARATION, id: 'active-placeholder', policy: 'officer' } as const;
type FixtureDeclarations = typeof RELEASED_DECLARATION | typeof STAGED_DECLARATION |
  typeof PLACEHOLDER_DECLARATION | typeof ACTIVE_PLACEHOLDER_DECLARATION;
/** The fixture's live Story opponents: released declarations with a named policy. */
type FixtureLiveId = LiveStoryOpponentIdsOf<FixtureDeclarations>;
/** The fixture's explicit temporary stand-ins. */
type FixtureStandInId = TemporaryStandInIdsOf<FixtureDeclarations>;

// Positive derivations: the union splits by publication state and policy.
const fixtureLive: readonly FixtureLiveId[] = ['fixture-live'];
const fixtureStandIns: readonly FixtureStandInId[] = ['fixture-stand-in'];
const productionLive: readonly LiveStoryOpponentId[] = ['worker', 'officer', 'animator', 'slider', 'angelika', 'bandit'];
const productionStandIns: readonly TemporaryStandInId[] = ['story-dummy'];
void [fixtureLive, fixtureStandIns, productionLive, productionStandIns];

// Positive: a live named CPU opponent and the explicit temporary dummy.
const liveAnimator: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Аниматор', character: 'animator', arena: 'shopfront' };
const temporaryDummy: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Бабка', character: 'story-dummy', arena: 'mfc-queue', temporary: true };
const liveSlider: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Неформал', character: 'slider', arena: 'underpass' };
const liveAngelika: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Анжелика', character: 'angelika', arena: 'dressing-room' };
const liveBandit: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' };
const fixtureTemporary: AuthoredStoryEncounter<FixtureLiveId, FixtureStandInId> =
  { kind: 'fight', opponent: 'Манекен', character: 'fixture-stand-in', arena: 'underpass', temporary: true };
const fixtureLiveOpponent: AuthoredStoryEncounter<FixtureLiveId, FixtureStandInId> =
  { kind: 'fight', opponent: 'Разведчик', character: 'fixture-live', arena: 'courtyard' };
void [liveAnimator, liveSlider, liveAngelika, liveBandit, temporaryDummy, fixtureTemporary, fixtureLiveOpponent];

// @ts-expect-error an intended WIP without its promotion issue must not compile (#876)
const stagedWithoutIssue = { ...RELEASED_DECLARATION, id: 'fixture-wip-no-issue', publication: { state: 'staged' } } as const satisfies FighterDescriptor;
// @ts-expect-error a malformed promotion issue reference must not compile (#876)
const stagedWithStringIssue = { ...RELEASED_DECLARATION, id: 'fixture-wip-string', publication: { state: 'staged', issue: '858' } } as const satisfies FighterDescriptor;
// @ts-expect-error an unknown policy key must not compile (#876)
const unknownPolicy = { ...RELEASED_DECLARATION, id: 'fixture-unknown-policy', policy: 'no-such-brain' } as const satisfies FighterDescriptor;
void [stagedWithoutIssue, stagedWithStringIssue, unknownPolicy];

// @ts-expect-error a live Story route cannot point at an unknown fighter (#876)
const unknownOpponent: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Призрак', character: 'ghost', arena: 'courtyard' };
// @ts-expect-error a live Story route cannot point at a released fighter without a named CPU policy (#876)
const policyLessOpponent: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Боксёр', character: 'boxer', arena: 'courtyard' };
// @ts-expect-error a live Story route cannot point at the passive placeholder without the temporary flag (#876)
const passiveOpponent: AuthoredStoryEncounter = { kind: 'fight', opponent: 'Манекен', character: 'story-dummy', arena: 'underpass' };
// @ts-expect-error a Story route cannot point at a staged fighter, stand-in contract included (#876)
const stagedOpponent: AuthoredStoryEncounter<FixtureLiveId, FixtureStandInId> = { ...fixtureLiveOpponent, character: STAGED_DECLARATION.id };
const liveWithTemporaryFlag = { ...liveAnimator, temporary: true } as const;
// @ts-expect-error temporary stays invalid for a live opponent even through a named object
const liveAsStandIn: AuthoredStoryEncounter = liveWithTemporaryFlag;
// @ts-expect-error a placeholder with an active policy cannot be a temporary stand-in
const activeStandIn: AuthoredStoryEncounter<FixtureLiveId, FixtureStandInId> = { ...fixtureTemporary, character: ACTIVE_PLACEHOLDER_DECLARATION.id };
// @ts-expect-error the policy-less Boxer is not a live Story opponent id (#876)
const boxerNotLive: LiveStoryOpponentId = 'boxer';
void [unknownOpponent, policyLessOpponent, passiveOpponent, stagedOpponent, liveAsStandIn, activeStandIn, boxerNotLive];
