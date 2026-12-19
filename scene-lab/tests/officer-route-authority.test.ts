import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continuesRecipe, meleeRoute } from '../src/fight/commands.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import { specialReady } from '../src/fight/cooldowns.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import { FIGHTERS, defineFighterRegistry, fighterScoringGrants, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import type { Fight, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';
import {
  OFFICER_POLICY_PATHS, isAttackAbility, officerHumanBinding, policyRouteAudit, PRODUCTION_HUMAN_ONLY,
  type HumanOnlyException,
} from '../src/fight/officer-routes.ts';
import { policyPaths, policyAbilities, seatCanScore } from '../src/fight/cpu-policy.ts';
import { OFFICER_POLICY_ABILITIES } from '../src/fight/officer-brain.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import {
  createVersusMatch, reduceVersusMatch, resolveVersusMatchup,
  type VersusLineup, type VersusMatchEvent, type VersusMatchState,
} from '../src/game/versus-match.ts';
import type { ControllerKind } from '../src/fight/types.ts';

const OFFICER = FIGHTERS.descriptor('officer');
const COMMANDS = ['light', 'heavy', 'leadKick', 'rearKick'] as const;

/** Read the live action without the narrow control-flow view of one loop. */
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

/** A registered Officer variant: the production art and policy with only the listed grants. */
function officerVariant(id: string, grants: readonly VoluntaryAbility[]): FighterDescriptor {
  return {
    id, vitals: 'worker', control: 'worker', geometry: 'officer', art: OFFICER.art,
    commands: [...COMMANDS], grants, policy: 'officer', getup: 'natural', publication: { state: 'released' }, roster: false,
    name: { key: 'officer' }, portrait: 'art/fight/officer-0.webp',
  };
}

const SWEEP_ONLY = officerVariant('route-sweep-only', ['walk', 'crouch', 'officerSweep']);
const SWEEP_AND_GUN = officerVariant('route-sweep-gun', ['walk', 'crouch', 'officerSweep', 'shot', 'shotDown']);
const BATON_RETURN_ONLY = officerVariant('route-baton-return-only', ['walk', 'batonReturn']);
const CROUCH_PUNCH_ONLY = officerVariant('route-crouch-punch-only', ['walk', 'officerCrouchPunch']);
const JAB_WITHOUT_ROUTE: FighterDescriptor = {
  id: 'route-jab-human-only',
  vitals: 'player',
  control: 'worker',
  geometry: 'boxer',
  art: FIGHTERS.descriptor('boxer').art,
  commands: ['light'],
  grants: ['walk', 'jab'],
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'boxer' },
  portrait: 'art/fight/boxer-0.webp',
};

const SCORELESS: FighterDescriptor = {
  id: 'route-scoreless', vitals: 'worker', control: 'worker', geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [], grants: ['crouch'], getup: 'natural', publication: { state: 'released' }, roster: false,
  name: { key: 'officer' }, portrait: 'art/fight/officer-0.webp',
};

interface Staged {
  state: Fight;
  session: FightSession;
  fighter: Fighter;
  target: Fighter;
  seat: Seat;
  slot: 'player' | 'worker';
  targetSlot: 'player' | 'worker';
}

/** A fixed-step fight under the production policy in the requested seat, facing and difficulty. */
function stage(options: {
  fighter?: string;
  registry?: FighterRegistry;
  seat?: Seat;
  gap?: number;
  onLeft?: boolean;
  difficulty?: Difficulty;
  ammo?: number;
  dogReady?: boolean;
} = {}): Staged {
  const registry = options.registry ?? defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('officer')]);
  const fighter = options.fighter ?? 'officer';
  const seat = options.seat ?? 'p2';
  const match: MatchConfig = seat === 'p1'
    ? { p1: fighter, p2: 'boxer', controllers: { p1: 'ai', p2: 'ai' } }
    : { p1: 'boxer', p2: fighter, controllers: { p1: 'ai', p2: 'ai' } };
  const state = createFightState(options.difficulty ?? 'street', false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const slot = seatSlot[seat], targetSlot = seatSlot[opponentSeat(seat)];
  const me = state[slot], target = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  const gap = options.gap ?? 220;
  const half = gap / 2;
  me.x = onLeft ? 800 - half : 800 + half;
  target.x = onLeft ? 800 + half : 800 - half;
  me.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  state.shot.ammo[slot] = options.ammo ?? 0;
  if (!options.dogReady) state.cooldowns.dogSummon[slot] = Number.POSITIVE_INFINITY;
  const session = new FightSession(options.difficulty ?? 'street', false, state, undefined, undefined, registry);
  return { state, session, fighter: me, target, seat, slot, targetSlot };
}

/** Re-assert the staged target stance while the target is free and grounded. */
function hold(staged: Staged, stance: 'stand' | 'crouch' | 'guard'): void {
  const target = staged.target;
  const free = target.hp > 0 && target.reaction === null && target.stun <= 0 && target.y === 0;
  target.crouch = free && stance !== 'stand';
  target.blocking = free && stance === 'guard';
}

/** The first action the production policy starts, or null within the limit. */
function firstAction(staged: Staged, stance: 'stand' | 'crouch' | 'guard' = 'stand', limit = 400): string | null {
  for (let i = 0; i < limit; i++) {
    hold(staged, stance);
    staged.session.stepFrame(idleFightInput());
    if (staged.fighter.action) return staged.fighter.action.kind;
  }
  return null;
}

/** Run one action to its contact; true when it landed or was guarded. */
function contactKind(staged: Staged, stance: 'stand' | 'crouch' | 'guard' = 'stand', limit = 400): 'hit' | 'block' | null {
  const exec = staged.fighter.action?.exec;
  for (let i = 0; i < limit; i++) {
    hold(staged, stance);
    staged.session.stepFrame(idleFightInput());
    const result = staged.fighter.action?.result;
    if (result === 'hit' || result === 'block') return result;
    if (staged.fighter.action?.exec !== exec && result === undefined) return null;
  }
  return null;
}

test('the incomplete close Officer chooses a granted in-range sweep instead of stalling', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), SWEEP_ONLY]);
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const staged = stage({ fighter: SWEEP_ONLY.id, registry, seat, gap: 220, onLeft });
      const kind = firstAction(staged, 'crouch');
      assert.equal(kind, 'officerSweep',
        `${seat} ${onLeft ? 'left' : 'right'} facing: the complete sweep route wins over the unowned punch/kick bands`);
      assert.equal(staged.fighter.crouch, true, 'the policy traversed the explicit held-crouch transition first');
      assert.equal(staged.state.actionSeq, 1, 'exactly one execution id was issued');
      assert.equal(contactKind(staged, 'crouch'), 'hit', 'the granted sweep lands its contact');
      assert.equal(staged.target.hp, staged.target.maxHp - 18, 'the sweep deals its shipped damage');
      staged.session.dispose();
    }
  }
});

test('a ready owned special keeps priority over the new fallback', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), SWEEP_AND_GUN]);
  // The gun is owned and loaded: the descending aim answers the crouching target.
  const gun = stage({ fighter: SWEEP_AND_GUN.id, registry, seat: 'p2', gap: 220, ammo: 6 });
  assert.equal(firstAction(gun, 'crouch'), 'shotDown', 'the loaded gun keeps its priority over the crouching sweep');
  assert.equal(gun.fighter.action?.kind, 'shotDown');
  // The same magazine can be spent; the sweep route then owns the same moment.
  gun.session.dispose();
  const spent = stage({ fighter: SWEEP_AND_GUN.id, registry, seat: 'p2', gap: 220, ammo: 0 });
  assert.equal(firstAction(spent, 'crouch'), 'officerSweep', 'without the special the granted sweep answers');
  spent.session.dispose();
});

test('the lone follow-up and the crouching move without its stance are excluded from the route set', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), BATON_RETURN_ONLY, CROUCH_PUNCH_ONLY]);
  const findings = policyRouteAudit(registry, [], policyPaths);
  const batonFinding = findings.find(finding => finding.fighter === BATON_RETURN_ONLY.id && finding.action === 'batonReturn');
  assert.deepEqual(batonFinding, {
    fighter: BATON_RETURN_ONLY.id, action: 'batonReturn', mode: 'ai',
    reason: 'incomplete-route', missing: ['baton'],
  }, 'the return names its missing landed starter');
  const crouchFinding = findings.find(finding => finding.fighter === CROUCH_PUNCH_ONLY.id && finding.action === 'officerCrouchPunch');
  assert.deepEqual(crouchFinding, {
    fighter: CROUCH_PUNCH_ONLY.id, action: 'officerCrouchPunch', mode: 'ai',
    reason: 'incomplete-route', missing: ['crouch'],
  }, 'the crouching punch names its missing stance entry');
  assert.equal(seatCanScore(BATON_RETURN_ONLY.id, 'p2', 'ai', registry), false);
  assert.equal(seatCanScore(CROUCH_PUNCH_ONLY.id, 'p2', 'ai', registry), false);

  // The named policy starts neither lone action during a legal fixed-step exchange.
  const batonStage = stage({ fighter: BATON_RETURN_ONLY.id, registry, seat: 'p2', gap: 360 });
  for (let i = 0; i < 240; i++) { hold(batonStage, 'stand'); batonStage.session.stepFrame(idleFightInput()); }
  assert.equal(batonStage.fighter.action, null, 'the return without its starter never starts');
  batonStage.session.dispose();
  const punch = stage({ fighter: CROUCH_PUNCH_ONLY.id, registry, seat: 'p1', gap: 220 });
  for (let i = 0; i < 240; i++) { hold(punch, 'crouch'); punch.session.stepFrame(idleFightInput()); }
  assert.equal(punch.fighter.action, null, 'the crouching punch without the crouch never starts');
  assert.equal(punch.fighter.crouch, false, 'the policy never enters a stance it cannot use');
  punch.session.dispose();
});

test('the new-route validation accepts the registered complete repertoire and names an unregistered attack', () => {
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [],
    'every scoring grant of every registered policy has a complete route or an explicit human-only record');
  assert.equal(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths).some(finding => finding.fighter === 'slider' && finding.action === 'sliderKneeSlide'), false,
    'Underfoot is an installed named-policy route');
  assert.equal(policyRouteAudit(FIGHTERS, [], policyPaths).some(finding => finding.fighter === 'slider'
    && (finding.action === 'sliderScream' || finding.action === 'sliderKneeSlide')), false,
    'the scream and Underfoot are installed named-policy routes');
  assert.equal(policyRouteAudit(FIGHTERS, [], policyPaths).some(finding => finding.fighter === 'slider'
    && finding.action === 'sliderHairWhirl'), false,
    'Hair Whirl is an installed named-policy route');
  assert.equal(policyRouteAudit(FIGHTERS, [], policyPaths).some(finding => finding.fighter === 'slider'
    && finding.action === 'sliderDoublePlunge'), false,
    'Double Plunge is an installed named-policy route');
  assert.equal(policyRouteAudit(FIGHTERS, [], policyPaths).some(finding => finding.fighter === 'slider'
    && finding.action === 'sliderManeWindmill'), false,
    'Mane Windmill is an installed named-policy route');
  assert.equal(PRODUCTION_HUMAN_ONLY.some(entry => entry.fighter === 'slider' && entry.action === 'sliderDoublePlunge' && entry.mode === 'ai'), false,
    'the named policy owns Double Plunge, so the human-only exception is gone');
  assert.equal(PRODUCTION_HUMAN_ONLY.some(entry => entry.fighter === 'slider' && entry.action === 'sliderManeWindmill' && entry.mode === 'ai'), false,
    'the named policy owns Mane Windmill, so the human-only exception is gone');
  const incomplete = defineFighterRegistry([FIGHTERS.descriptor('boxer'), JAB_WITHOUT_ROUTE]);
  assert.deepEqual(policyRouteAudit(incomplete, [], policyPaths), [{
    fighter: JAB_WITHOUT_ROUTE.id, action: 'jab', mode: 'ai', reason: 'missing-route', missing: ['jab'],
  }], 'an attack with no installed route is a named finding');

  // A human-only design exception is explicit about the fighter, the action and the mode.
  const exceptions: readonly HumanOnlyException[] = [{ fighter: JAB_WITHOUT_ROUTE.id, action: 'jab', mode: 'ai' }];
  assert.deepEqual(policyRouteAudit(incomplete, exceptions, policyPaths), [], 'the explicit human-only exception closes the finding');
  const wrongFighter = [{ fighter: 'officer', action: 'jab', mode: 'ai' }] as const;
  assert.equal(policyRouteAudit(incomplete, wrongFighter, policyPaths).length, 1, 'an exception never covers another fighter');
  const wrongMode = [{ fighter: JAB_WITHOUT_ROUTE.id, action: 'jab', mode: 'human' }] as const;
  assert.equal(policyRouteAudit(incomplete, wrongMode, policyPaths).length, 1, 'an exception never covers another mode');
});

/** One fixed-step production-policy witness case bound to a fighter, policy and action. */
interface WitnessCase {
  readonly gap: number;
  readonly stance: 'stand' | 'crouch' | 'guard';
  readonly ammo?: number;
  readonly dogReady?: boolean;
  readonly followUpOf?: string;
  readonly outcome: 'hit' | 'block' | 'contact';
  readonly limit?: number;
}

const WITNESS_CASES: Readonly<Record<string, WitnessCase>> = {
  batonUpperStand: { gap: 220, stance: 'stand', outcome: 'hit' },
  officerLeadKick: { gap: 250, stance: 'stand', outcome: 'hit' },
  lightLeft: { gap: 280, stance: 'stand', outcome: 'hit' },
  lightRight: { gap: 280, stance: 'stand', followUpOf: 'lightLeft', outcome: 'hit' },
  baton: { gap: 360, stance: 'stand', outcome: 'hit' },
  batonReturn: { gap: 360, stance: 'stand', followUpOf: 'baton', outcome: 'hit' },
  officerRearKick: { gap: 460, stance: 'stand', outcome: 'hit' },
  batonLunge: { gap: 620, stance: 'stand', outcome: 'hit' },
  officerCrouchPunch: { gap: 220, stance: 'crouch', outcome: 'hit' },
  officerCrouchKick: { gap: 280, stance: 'crouch', outcome: 'hit' },
  officerSweep: { gap: 340, stance: 'crouch', outcome: 'hit' },
  batonUpper: { gap: 220, stance: 'guard', outcome: 'hit' },
  shot: { gap: 700, stance: 'stand', ammo: 6, outcome: 'contact' },
  shotDown: { gap: 400, stance: 'crouch', ammo: 6, outcome: 'contact' },
  folder: { gap: 720, stance: 'stand', ammo: 0, outcome: 'contact' },
  dogSummon: { gap: 400, stance: 'stand', ammo: 0, dogReady: true, outcome: 'contact', limit: 900 },
};

interface WitnessResult {
  readonly started: string | null;
  readonly outcome: 'hit' | 'block' | 'contact' | null;
}

/**
 * The one driver of the #720 CPU witness: it stages only legal preconditions,
 * enters a fresh fixed-step fight under the actual production policy and
 * observes that policy start the named action and reach its contact or
 * intended outcome. It refuses a state that already owns an action, so a
 * hand-staged start can never satisfy the witness.
 */
function runWitness(ability: VoluntaryAbility, seat: Seat, onLeft: boolean, difficulty: Difficulty = 'street', prepared?: Staged): WitnessResult {
  const scenario = WITNESS_CASES[ability];
  assert.ok(scenario, `the registered repertoire needs a witness scenario for ${ability}`);
  const registry = FIGHTERS;
  assert.equal(registry.descriptor('officer').policy, 'officer', 'the witness is bound to the named policy');
  const staged = prepared ?? stage({
    fighter: 'officer', registry, seat, gap: scenario.gap, onLeft, difficulty,
    ammo: scenario.ammo ?? 0, dogReady: scenario.dogReady,
  });
  if (prepared) assert.equal(prepared.seat, seat, 'a prepared witness keeps its bound seat');
  if (actionOf(staged.fighter) !== null || staged.state.actionSeq !== 0) {
    throw new Error(`hand-staged start cannot satisfy the production-policy witness for ${ability}`);
  }
  let started: string | null = null;
  let starterLanded = scenario.followUpOf === undefined;
  let outcome: WitnessResult['outcome'] = null;
  const limit = scenario.limit ?? 600;
  for (let i = 0; i < limit; i++) {
    hold(staged, scenario.stance);
    staged.session.stepFrame(idleFightInput());
    const events = staged.state.events as readonly { type: string; attack?: string; shot?: { phase: string }; folder?: { phase: string }; dog?: { phase: string } }[];
    if (!starterLanded) {
      if (events.some(event => event.type === 'hit' && event.attack === scenario.followUpOf)) starterLanded = true;
      continue;
    }
    if (started === null) {
      if (ability === 'dogSummon' && staged.state.dogSummon.active[staged.slot] !== null) started = 'dogSummon';
      else {
        const action = actionOf(staged.fighter);
        if (action && !(scenario.followUpOf && action.kind === scenario.followUpOf)) started = action.kind;
      }
    }
    if (started !== null && started !== ability) break;
    if (started === null) continue;
    if (scenario.outcome === 'contact') {
      if (ability === 'shot' || ability === 'shotDown') {
        if (events.some(event => event.type === 'shot' && event.shot?.phase === 'contact')) { outcome = 'contact'; break; }
      } else if (ability === 'folder') {
        if (events.some(event => event.type === 'folder' && event.folder?.phase === 'contact')) { outcome = 'contact'; break; }
      } else if (ability === 'dogSummon') {
        if (events.some(event => event.type === 'dog' && event.dog?.phase === 'contact')) { outcome = 'contact'; break; }
      }
    } else {
      const result = actionOf(staged.fighter)?.result;
      if (result === 'hit' || result === 'block') { outcome = result; break; }
    }
  }
  staged.session.dispose();
  return { started, outcome };
}

test('every registered Officer scoring grant has a fixed-step production-policy witness', () => {
  const expected = fighterScoringGrants('officer', FIGHTERS).filter(ability => isAttackAbility(ability) || ability === 'dogSummon');
  assert.deepEqual(Object.keys(WITNESS_CASES).sort(), [...expected].sort(),
    'expected keys are generated from the registered fighting repertoire: a new granted attack or combo needs its own witness');
  for (const ability of expected) {
    const scenario = WITNESS_CASES[ability as string]!;
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const result = runWitness(ability, seat, onLeft);
        assert.equal(result.started, ability, `${ability} is started by the production policy in ${seat} ${onLeft ? 'left' : 'right'}`);
        assert.equal(result.outcome, scenario.outcome === 'contact' ? 'contact' : scenario.outcome,
          `${ability} reaches its ${scenario.outcome} in ${seat} ${onLeft ? 'left' : 'right'}`);
      }
    }
  }
});

test('a hand-staged action cannot satisfy the production-policy witness', () => {
  const staged = stage({ fighter: 'officer', gap: 220, seat: 'p2' });
  // Stage exactly the action the witness looks for, without the policy choosing it.
  staged.fighter.action = { kind: 'lightLeft', time: 0, connected: false };
  assert.throws(() => runWitness('lightLeft', 'p2', true, 'street', staged), /hand-staged start cannot satisfy/);
  staged.session.dispose();
});

test('the stock standing, crouching and ranged decisions are unchanged on both difficulties', () => {
  const standing: ReadonlyArray<readonly [number, string]> = [
    [220, 'batonUpperStand'], [250, 'officerLeadKick'], [280, 'lightLeft'],
    [360, 'baton'], [460, 'officerRearKick'],
  ];
  const crouching: ReadonlyArray<readonly [number, string]> = [
    [220, 'officerCrouchPunch'], [280, 'officerCrouchKick'], [340, 'officerSweep'],
  ];
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const label = `${difficulty} ${seat} ${onLeft ? 'left' : 'right'}`;
        for (const [gap, kind] of standing) {
          const staged = stage({ difficulty, seat, gap, onLeft });
          assert.equal(firstAction(staged, 'stand'), kind, `${label}: standing ${gap} keeps ${kind}`);
          staged.session.dispose();
        }
        for (const [gap, kind] of crouching) {
          const staged = stage({ difficulty, seat, gap, onLeft });
          assert.equal(firstAction(staged, 'crouch'), kind, `${label}: crouching ${gap} keeps ${kind}`);
          staged.session.dispose();
        }
        const gun = stage({ difficulty, seat, gap: 700, onLeft, ammo: 6 });
        assert.equal(firstAction(gun, 'stand'), 'shot', `${label}: the ranged decision keeps the horizontal shot`);
        gun.session.dispose();
        const down = stage({ difficulty, seat, gap: 400, onLeft, ammo: 6 });
        assert.equal(firstAction(down, 'crouch'), 'shotDown', `${label}: the ranged decision keeps the descending aim`);
        down.session.dispose();
      }
    }
  }
});

test('the migrated human repertoire uses the declared buttons, stances, chords and recipes', () => {
  const scoring = fighterScoringGrants('officer', FIGHTERS);
  for (const ability of scoring) {
    const binding = officerHumanBinding(ability);
    assert.ok(binding, `${ability} has an actual ordinary human binding`);
    assert.ok(OFFICER.commands.includes(binding.button), `${ability} uses a declared button ${binding.button}`);
    if (isAttackAbility(ability)) {
      const route = meleeRoute(ability);
      if (route) assert.equal(binding.stance ?? 'standing', route.stance, `${ability} binding keeps its route stance`);
      if (route?.entry === 'link') {
        assert.ok(binding.link, `${ability} names its landed starter`);
        assert.ok(continuesRecipe([binding.link], ability), `${ability} continues the catalog recipe from ${binding.link}`);
      }
    }
  }
  assert.deepEqual(policyAbilities('officer', 'p1'), OFFICER_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('officer', 'p2'), OFFICER_POLICY_ABILITIES);
  assert.equal(OFFICER_POLICY_PATHS.length, new Set(OFFICER_POLICY_PATHS.map(path => path.join('>'))).size,
    'the installed route set compiles one path per unique prerequisite chain');
});

interface Host {
  state: VersusMatchState;
  round: PvPRound | null;
  launchId: number | null;
  apply(event: VersusMatchEvent): void;
}

/** The minimum a versus host does: resolve once, own the reducer, build every launched round. */
function hostMatch(config: { lineup: VersusLineup; p2Controller?: ControllerKind }, fighters: FighterRegistry): Host {
  let matchup = resolveVersusMatchup({ lineup: config.lineup, p2Controller: config.p2Controller, fighters });
  let match = createVersusMatch(matchup);
  let round: PvPRound | null = null;
  let launchId: number | null = null;
  const apply = (event: VersusMatchEvent): void => {
    const step = reduceVersusMatch(match, event, matchup);
    match = step.state;
    if (step.intent?.type === 'launch') {
      matchup = step.intent.matchup;
      round?.dispose();
      round = createPvPRound({ p1: matchup.lineup.p1, p2: matchup.lineup.p2, p2Controller: matchup.p2Controller }, matchup.fighters);
      round.start();
      launchId = step.intent.launchId;
    }
  };
  return { get state() { return match; }, get round() { return round; }, get launchId() { return launchId; }, apply };
}

function skipCountdown(round: PvPRound): void {
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 300 && s.phase === 'countdown'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
}

test('a lineup whose only follow-up lacks its starter reaches the 0–0 draw board', () => {
  const registry = defineFighterRegistry([SCORELESS, BATON_RETURN_ONLY]);
  const host = hostMatch({ lineup: { p1: SCORELESS.id, p2: BATON_RETURN_ONLY.id }, p2Controller: 'ai' }, registry);
  host.apply({ type: 'start' });
  const round = host.round!;
  skipCountdown(round);
  const s = round.state as unknown as Fight;
  s.player.x = 800; s.worker.x = 1160; s.player.facing = 1; s.worker.facing = -1;
  const kinds = new Set<string>();
  for (let i = 0; i < 13000 && s.ending === null; i++) {
    round.stepCpuRound(idleFightInput());
    if (s.worker.action) kinds.add(s.worker.action.kind);
  }
  assert.deepEqual([...kinds], [], 'the lone follow-up starts no action');
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  assert.equal(s.player.hp, s.player.maxHp);
  assert.equal(s.worker.hp, s.worker.maxHp);
  host.apply({ type: 'presented', launchId: host.launchId!, stage: 'fade', outcome: round.outcome()! });
  assert.equal(host.state.phase, 'result', 'the scoreless tie ends the match');
  assert.deepEqual(host.state.score, { p1: 0, p2: 0 });
  assert.equal(host.launchId, 1, 'no second round launches');
  round.dispose();
});

test('the policy paths and the draw reachability read the same installed route set', () => {
  const derived = OFFICER_POLICY_PATHS;
  assert.deepEqual(policyPaths('officer', 'p1'), derived);
  assert.deepEqual(policyPaths('officer', 'p2'), derived);
  assert.deepEqual(OFFICER_POLICY_ABILITIES, [...new Set(derived.flat())]);
  assert.equal(seatCanScore('officer', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true);
  // A currently cooling special stays an owned route: structural scoreability
  // reads grants, not the live cooldown or magazine.
  const staged = stage({ fighter: 'officer', gap: 220, seat: 'p2', ammo: 0 });
  staged.state.cooldowns.shot.worker = Number.POSITIVE_INFINITY;
  staged.state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  assert.equal(specialReady(staged.state, 'p2', 'shot'), false);
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true, 'a cooling special remains a complete owned route');
  staged.session.dispose();
});
