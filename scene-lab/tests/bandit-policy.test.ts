import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, hasNamedPolicy, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { hasAiProfile } from '../src/fight/character.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import {
  BANDIT_POLICY_ABILITIES, BANDIT_POLICY_PATHS, banditPacing, banditReaches,
  type BanditAttack,
} from '../src/fight/bandit-brain.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState, opponentSeat, seatRuntime, seatSlot } from '../src/fight/state.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { moves } from '../src/fight/moves.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const CLOSE = 150;
const FAR = 520;
const ALL_NORMALS: readonly BanditAttack[] = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
];
const CROUCHED = ['banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep'];
const HEAVY = ['banditHeavyDrop', 'banditShoePress', 'banditLowRising'];

type Stance = 'stand' | 'crouch' | 'guard';

/** Read the live action without the narrow control-flow view of one loop. */
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  bandit: Fighter;
  target: Fighter;
  targetSlot: 'player' | 'worker';
}

function idle(held: Partial<FightInput['held']> = {}, events: FightInput['events'] = []): FightInput {
  return { held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false };
}

function stanceInput(stance: Stance): FightInput {
  return stance === 'crouch' ? idle({ down: true }) : stance === 'guard' ? idle({ block: true }) : idle();
}

test('Warm-up Bandit uses recovery gaps between repeated strikes to close in and answer', () => {
  for (const tactic of ['jab', 'low', 'kick']) {
    const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('warmup', false, undefined, undefined, match, undefined, { p1: 11, p2: 11 });
    try {
      session.start();
      const { player, worker: boss } = session.state;
      let blocked = false;
      for (let frame = 0; frame < 12 / dt && !boss.action && boss.hp > 0; frame++) {
        const close = boss.x - player.x < (tactic === 'kick' ? 365 : 300);
        const input = idle({ right: !close, down: close && tactic === 'low' });
        session.stepFrame(close && frame % 30 === 0 ? idle(input.held, [
          { type: 'directions', frame: input.held },
          { type: 'press', button: tactic === 'kick' ? 'rearKick' : 'light' },
        ]) : input);
        blocked ||= boss.reaction === 'guard';
      }
      assert.ok(blocked, `${tactic}: still respects an incoming strike`);
      assert.ok(boss.action && ALL_NORMALS.some(kind => kind === boss.action?.kind), `${tactic}: answers with a normal attack`);
    } finally {
      session.dispose();
    }
  }
});

/** A live fight under the production Bandit policy; the opposing Boxer is human and takes only the sampled input. */
function banditFight(seat: Seat, gap: number, options: {
  difficulty?: Difficulty;
  onLeft?: boolean;
  training?: boolean;
  registry?: FighterRegistry;
  id?: string;
} = {}): Fixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'bandit';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slot = seatSlot[seat], targetSlot = seatSlot[opponentSeat(seat)];
  const bandit = state[slot], target = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  bandit.x = 600; target.x = onLeft ? 600 + gap : 600 - gap;
  bandit.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, seat, bandit, target, targetSlot };
}

function stepFight(f: Fixture, sample: FightInput = idle(), pinGap?: number): readonly FightEvent[] {
  if (pinGap !== undefined && f.target.action === null && f.target.reaction === null && f.bandit.action === null) {
    f.target.x = f.bandit.x + f.bandit.facing * pinGap;
    f.target.facing = -f.bandit.facing as 1 | -1;
  }
  if (f.seat === 'p2') f.session.stepFrame(sample);
  else f.session.stepRound({ p1: idleFightInput(), p2: sample });
  return [...(f.state.events as FightEvent[])];
}

function seedBandit(f: Fixture, seed: number): void {
  const memory = f.state.bandit[f.seat];
  memory.seed = seed;
  memory.rngState = seed;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
}

function withoutGrants(id: string, dropped: readonly VoluntaryAbility[]): FighterRegistry {
  const base = FIGHTERS.descriptor('bandit');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !dropped.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

interface Witness {
  readonly kind: BanditAttack;
  readonly stance: Stance;
  readonly gap: number;
  readonly crouched: boolean;
  readonly seed?: number;
  readonly hand?: 'jab' | 'cross';
  readonly heavyPause?: number;
  readonly sweepPause?: number;
}

/**
 * One legal setup per grounded normal: the reach band and visible opponent stance
 * that make the production policy choose that exact attack. Heavy or sweep reuse
 * pauses and a spent hand selector are legal decision memory, like a mid-round
 * state; no action is hand-staged.
 */
const WITNESSES: readonly Witness[] = [
  { kind: 'banditNearStraight', stance: 'stand', gap: CLOSE, crouched: false, seed: 0 },
  { kind: 'banditFarStraight', stance: 'stand', gap: 220, crouched: false, seed: 0, hand: 'cross' },
  { kind: 'banditHeavyDrop', stance: 'stand', gap: 210, crouched: false, seed: 4 },
  { kind: 'banditShoeNudge', stance: 'stand', gap: 170, crouched: false, seed: 2, heavyPause: 99 },
  { kind: 'banditShoePress', stance: 'stand', gap: 185, crouched: false, seed: 2 },
  { kind: 'banditLowStraight', stance: 'crouch', gap: 235, crouched: true, seed: 2 },
  { kind: 'banditLowRising', stance: 'crouch', gap: CLOSE, crouched: true, seed: 0 },
  { kind: 'banditLowShoe', stance: 'guard', gap: 170, crouched: true, seed: 0, sweepPause: 99 },
  { kind: 'banditLowSweep', stance: 'guard', gap: 210, crouched: true, seed: 2 },
];

function stageWitness(f: Fixture, witness: Witness): FightInput {
  if (witness.seed !== undefined) seedBandit(f, witness.seed);
  if (witness.hand) seatRuntime(f.state, f.seat).lightHand = witness.hand;
  const memory = f.state.bandit[f.seat];
  if (witness.heavyPause !== undefined) memory.heavyPause = witness.heavyPause;
  if (witness.sweepPause !== undefined) memory.sweepPause = witness.sweepPause;
  // The human target's held input applies on its own action phase; stage the same
  // legal grounded stance at the start so both CPU seats observe it on their first step.
  if (witness.stance === 'crouch') f.target.crouch = true;
  if (witness.stance === 'guard') f.target.blocking = true;
  return stanceInput(witness.stance);
}

test('the named Bandit policy declares both seats and the complete grounded normal kit', () => {
  assert.deepEqual([...fighterAttackGrants('bandit')], [...ALL_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.equal(FIGHTERS.descriptor('bandit').policy, 'bandit');
  assert.equal(hasNamedPolicy('bandit'), true);
  assert.equal(hasAiProfile('bandit'), true, 'the released Bandit names its own CPU brain');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released Bandit joins the public pickers (#1042)');
  assert.deepEqual(FIGHTERS.descriptor('bandit').publication, { state: 'released' });

  assert.deepEqual(policyPaths('bandit', 'p1'), BANDIT_POLICY_PATHS);
  assert.deepEqual(policyPaths('bandit', 'p2'), BANDIT_POLICY_PATHS);
  assert.deepEqual(policyAbilities('bandit', 'p1'), BANDIT_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('bandit', 'p2'), BANDIT_POLICY_ABILITIES);
  for (const kind of ALL_NORMALS) assert.ok(BANDIT_POLICY_ABILITIES.includes(kind), `${kind} is reachable by the policy`);
  for (const kind of CROUCHED) assert.deepEqual(BANDIT_POLICY_PATHS.find(path => path.at(-1) === kind), ['crouch', kind],
    `${kind} declares its held-crouch prerequisite`);
  assert.equal(seatCanScore('bandit', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('bandit', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [],
    'every scoring grant of every named policy has a complete installed route');

  assert.ok(banditPacing('warmup').neutralGap > banditPacing('street').neutralGap, 'Warmup leaves the longer readable response window');
  assert.ok(banditPacing('warmup').burstYield > banditPacing('street').burstYield);
  assert.ok(banditPacing('warmup').sweepYield > banditPacing('street').sweepYield);
  const reach = banditReaches({ moves } as unknown as Parameters<typeof banditReaches>[0]);
  assert.ok(reach.nearStraight < reach.shoeNudge && reach.shoeNudge < reach.shoePress && reach.shoePress < reach.heavyDrop,
    'the standing kit fills ordered reach bands from the close straight to the planted heavy');
  assert.ok(reach.lowRising < reach.lowShoe && reach.lowShoe < reach.lowSweep && reach.lowSweep < reach.lowStraight,
    'the crouching kit fills ordered reach bands from the short rising heavy to the long straight');
  assert.ok(reach.heavyDrop <= reach.farStraight && reach.lowSweep < reach.lowStraight, 'the slowest lift stays inside the long straight reach');
});

test('the production policy starts each grounded normal from a legal setup on both seats and facings', () => {
  for (const witness of WITNESSES) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = banditFight(seat, witness.gap, { onLeft });
        const sample = stageWitness(f, witness);
        assert.equal(f.bandit.action, null, 'the witness enters idle before the policy starts');
        assert.equal(f.state.actionSeq, 0, 'no action is staged before the policy step');
        for (let i = 0; i < 90 && actionOf(f.bandit) === null; i++) stepFight(f, sample);
        const started = actionOf(f.bandit);
        assert.ok(started, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the named policy starts the move`);
        assert.equal(started.kind, witness.kind, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the intended normal starts`);
        assert.equal(started.exec, 1, `${witness.kind} ${seat}: one authorized execution id`);
        assert.equal(started.time, 0, `${witness.kind} ${seat}: the clip starts on its first step`);
        assert.equal(f.bandit.crouch, witness.crouched, `${witness.kind} ${seat}: the move starts from its valid stance`);
        // Run the started clip to its single contact without staging another action.
        let hit: FightEvent | undefined;
        for (let i = 0; i < 120 && !hit; i++) {
          stepFight(f, sample);
          hit = f.state.events.find(event => event.type === 'hit' && event.attack === witness.kind) as FightEvent | undefined;
        }
        assert.ok(hit, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the started move reaches its legal contact`);
        assert.equal(hit!.target, f.targetSlot, `${witness.kind} ${seat}: the contact lands on the opposing seat`);
        f.session.dispose();
      }
    }
  }
});

test('an unavailable grant or contact opportunity refuses the inaccessible normal without inventing a start', () => {
  // Missing crouch grant: the crouching target never opens a crouch or a crouching move,
  // while the granted standing kit still answers.
  const noCrouch = withoutGrants('bandit-no-crouch', ['crouch']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = banditFight(seat, CLOSE, { registry: noCrouch, id: noCrouch.descriptor('bandit-no-crouch').id });
    const started = new Set<string>();
    for (let i = 0; i < 900; i++) {
      keepAlive(f);
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.bandit.crouch, false, `${seat}: no crouch without the grant`);
      if (f.bandit.action) started.add(f.bandit.action.kind);
    }
    assert.equal([...started].some(kind => (CROUCHED as readonly string[]).includes(kind)), false, `${seat}: no crouching move starts without crouch`);
    assert.equal([...started].some(kind => !(CROUCHED as readonly string[]).includes(kind)), true, `${seat}: the standing kit still answers`);
    f.session.dispose();
  }

  // Missing sweep grant against a standing high guard: the policy never starts the
  // sweep; it closes into the short low kick's reach and starts the granted low kick.
  const noSweep = withoutGrants('bandit-no-sweep', ['banditLowSweep']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = banditFight(seat, 210, { registry: noSweep, id: 'bandit-no-sweep' });
    const started = new Set<string>();
    for (let i = 0; i < 480; i++) {
      keepAlive(f);
      stepFight(f, idle({ block: true }));
      if (f.bandit.action) started.add(f.bandit.action.kind);
    }
    assert.equal(started.has('banditLowSweep'), false, `${seat}: a missing sweep grant never invents the sweep`);
    assert.equal(started.has('banditLowShoe'), true, `${seat}: the granted low kick answers once the gap closes`);
    f.session.dispose();
  }

  // Missing the only in-reach attack and the walk grant: the seat stays idle instead
  // of starting out-of-range or ungranted attacks.
  const noHeavyNoWalk = withoutGrants('bandit-no-heavy-walk', ['banditHeavyDrop', 'walk']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = banditFight(seat, 250, { registry: noHeavyNoWalk, id: 'bandit-no-heavy-walk' });
    const startX = f.bandit.x;
    for (let i = 0; i < 420; i++) {
      stepFight(f);
      assert.equal(f.bandit.action, null, `${seat}: no out-of-reach or ungranted normal starts`);
      assert.equal(f.bandit.x, startX, `${seat}: no movement without the walk grant`);
    }
    f.session.dispose();
  }

  // An unavailable (downed) target is not attacked even at point-blank reach.
  for (const seat of ['p1', 'p2'] as const) {
    const f = banditFight(seat, CLOSE);
    for (let i = 0; i < 240; i++) {
      f.target.reaction = 'down'; f.target.stun = 5; f.target.y = 0;
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.bandit.action, null, `${seat}: a downed target is not attacked`);
      assert.equal(f.bandit.crouch, false, `${seat}: the unavailable-target wait releases the crouch`);
    }
    f.session.dispose();
  }
});

test('the production policy walks in from outside every reach and never starts before genuine contact range', () => {
  // Isolate the melee walk-in contract from Ground Wave (#1126) and Sky Belly (#1127) specials.
  const meleeOnly = withoutGrants('bandit-melee-walk', ['banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditSideThrow']);
  const reach = banditReaches({ moves } as unknown as Parameters<typeof banditReaches>[0]);
  const standingMaximum = Math.max(reach.farStraight, reach.heavyDrop, reach.shoePress, reach.shoeNudge, reach.nearStraight);
  for (const seat of ['p1', 'p2'] as const) {
    const f = banditFight(seat, FAR, { registry: meleeOnly, id: 'bandit-melee-walk' });
    const startX = f.bandit.x;
    let firstAttackGap: number | null = null;
    for (let i = 0; i < 900 && firstAttackGap === null; i++) {
      stepFight(f);
      if (f.bandit.action) firstAttackGap = Math.abs(f.target.x - f.bandit.x);
    }
    assert.ok(firstAttackGap !== null, `${seat}: the policy closes the staged distance and opens an exchange`);
    assert.ok(Math.abs(f.bandit.x - startX) > 100, `${seat}: the CPU walked in on foot`);
    assert.ok(firstAttackGap! <= standingMaximum + 1e-6, `${seat}: the first attack starts inside the standing reach (${firstAttackGap})`);
    f.session.dispose();

    // Without the walk grant the seat cannot close an out-of-reach distance and starts nothing.
    const fixed = withoutGrants('bandit-rooted', ['walk', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditSideThrow']);
    const rooted = banditFight(seat, FAR, { registry: fixed, id: 'bandit-rooted' });
    const x = rooted.bandit.x;
    for (let i = 0; i < 420; i++) {
      stepFight(rooted);
      assert.equal(rooted.bandit.action, null, `${seat}: a rooted out-of-reach seat starts nothing`);
      assert.equal(rooted.bandit.x, x);
    }
    rooted.session.dispose();
  }
});

interface CueResult {
  guard: 'high' | 'low' | null;
  blocked: boolean;
  punishKind: string | null;
  punishDuringRecovery: boolean;
  punishHit: boolean;
  remainingPause: number;
}

function freeFighters(f: Fixture, gap: number): void {
  f.bandit.x = 600; f.target.x = f.bandit.x + f.bandit.facing * gap;
  f.target.facing = -f.bandit.facing as 1 | -1;
  for (const fighter of [f.bandit, f.target]) {
    Object.assign(fighter, { action: null, reaction: null, stun: 0, y: 0, vy: 0, knockback: 0, velocity: 0, walk: null, blocking: false, crouch: false, hurt: 0, invulnerable: 0 });
  }
}

function runCue(f: Fixture, cue: 'high' | 'low'): CueResult {
  freeFighters(f, CLOSE);
  const memory = f.state.bandit[f.seat];
  memory.attackPause = 0.6;
  const result: CueResult = { guard: null, blocked: false, punishKind: null, punishDuringRecovery: false, punishHit: false, remainingPause: 0 };
  const cueButton = cue === 'high' ? 'leadKick' as const : 'light' as const;
  const cueMove = cue === 'high' ? 'leadKick' : 'low';
  let lastExec = 0;
  for (let tick = 0; tick < 240; tick++) {
    const held = cue === 'low' && tick < 6 ? { down: true } : {};
    const sample = idle(held, tick === 0 ? [{ type: 'press', button: cueButton }] : []);
    const events = stepFight(f, sample);
    if (f.bandit.blocking) result.guard = f.bandit.crouch ? 'low' : 'high';
    if (events.some(event => event.type === 'block' && event.attack === cueMove)) result.blocked = true;
    if (f.bandit.action && f.bandit.action.exec !== lastExec) {
      lastExec = f.bandit.action.exec ?? 0;
      const targetAction = f.target.action;
      if (targetAction) {
        const move = moves[targetAction.kind];
        result.punishDuringRecovery = targetAction.time > move.windup + move.active + 1e-9;
        result.remainingPause = memory.attackPause;
      }
      result.punishKind = f.bandit.action.kind;
    }
    if (events.some(event => event.type === 'hit' && event.attack?.startsWith('bandit'))) result.punishHit = true;
    if (result.blocked && result.punishHit) break;
  }
  return result;
}

function waitSettled(f: Fixture, gap: number): void {
  for (let i = 0; i < 420; i++) {
    const memory = f.state.bandit[f.seat];
    memory.attackPause = 0.6;
    keepAlive(f);
    f.bandit.hp = f.bandit.maxHp;
    const free = f.bandit.action === null && f.target.action === null && f.target.reaction === null && f.bandit.reaction === null
      && f.target.stun <= 0 && f.bandit.stun <= 0;
    if (free) { freeFighters(f, gap); return; }
    stepFight(f, idle(), gap);
  }
  assert.fail('the exchange never settled');
}

test('the production policy answers readable high and low cues and punishes a repeated mistake on both seats', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = banditFight(seat, CLOSE, { difficulty, onLeft });
        const high = runCue(f, 'high');
        assert.equal(high.guard, 'high', `${difficulty} ${seat} ${onLeft}: the standing guard answers the readable high cue`);
        assert.equal(high.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer lead kick is blocked`);
        assert.equal(f.bandit.hp, f.bandit.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded cue costs no health`);
        assert.ok(high.punishKind, `${difficulty} ${seat} ${onLeft}: the recovering mistake is answered`);
        assert.equal(high.punishDuringRecovery, true, `${difficulty} ${seat} ${onLeft}: the answer starts inside the recovery`);
        assert.equal(high.punishHit, true, `${difficulty} ${seat} ${onLeft}: the punish lands on the Boxer`);
        assert.ok(high.remainingPause > 0, `${difficulty} ${seat} ${onLeft}: the punish bypasses the neutral response wait`);

        waitSettled(f, CLOSE);
        const low = runCue(f, 'low');
        assert.equal(low.guard, 'low', `${difficulty} ${seat} ${onLeft}: the crouching low guard answers the readable low cue`);
        assert.equal(low.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer low strike is blocked`);
        assert.equal(f.bandit.hp, f.bandit.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded low costs no health`);
        assert.ok(low.punishKind && low.punishHit, `${difficulty} ${seat} ${onLeft}: the recovering low mistake is punished`);
        f.session.dispose();
      }
    }
  }

  // A repeated mistake is still punished on every attempt after the first exchange.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = banditFight(seat, CLOSE, { difficulty });
      let blocked = 0, punished = 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) waitSettled(f, CLOSE);
        const cue = runCue(f, 'high');
        if (cue.blocked) blocked += 1;
        if (cue.punishHit) punished += 1;
      }
      assert.equal(blocked, 3, `${difficulty} ${seat}: every repeated readable lead kick is blocked`);
      assert.ok(punished >= 2, `${difficulty} ${seat}: repeated mistakes keep drawing a punish (${punished}/3)`);
      f.session.dispose();
    }
  }
});

function firstOpenings(setup: (f: Fixture) => FightInput, seeds: readonly number[]): Set<string> {
  const kinds = new Set<string>();
  for (const seed of seeds) {
    const f = banditFight('p2', CLOSE);
    seedBandit(f, seed);
    const sample = setup(f);
    for (let i = 0; i < 60 && f.bandit.action === null; i++) stepFight(f, sample);
    assert.ok(f.bandit.action, `seed ${seed} opens an exchange`);
    kinds.add(f.bandit.action!.kind);
    f.session.dispose();
  }
  return kinds;
}

test('several seeded rounds vary their opener across the standing and crouching kits', () => {
  const seeds = [0, 1, 2, 3, 4, 5, 6, 7];
  const standing = firstOpenings(() => idle(), seeds);
  assert.deepEqual([...standing].sort(), ['banditHeavyDrop', 'banditNearStraight', 'banditShoeNudge', 'banditShoePress'].sort(),
    'the close standing field opens with every opening family across seeds; the far straight follows the near hand on the next Light');
  const crouching = firstOpenings(f => { f.target.crouch = true; return idle({ down: true }); }, seeds);
  assert.deepEqual([...crouching].sort(), ['banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditLowStraight'].sort(),
    'the crouching answer opens with every crouching normal across seeds');
});

test('sustained Warmup and Street encounters walk in, score, and leave readable response windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      // A stationary player: the CPU walks into the exchange, scores repeatedly
      // and keeps a readable idle interval after every finished action.
      const idleTarget = banditFight(seat, FAR, { difficulty });
      const startX = idleTarget.bandit.x;
      const starts: string[] = [];
      const gaps: number[] = [];
      let lastExec: number | undefined, idleSeconds = 0, seenAction = false, scored = false;
      for (let tick = 0; tick < 120 * 10 && starts.length < 6; tick++) {
        keepAlive(idleTarget);
        const events = stepFight(idleTarget);
        scored ||= events.some(event => event.type === 'hit' && event.attack?.startsWith('bandit'));
        if (idleTarget.bandit.action) {
          if (idleTarget.bandit.action.exec !== lastExec) {
            lastExec = idleTarget.bandit.action.exec;
            starts.push(idleTarget.bandit.action.kind);
            if (seenAction) gaps.push(idleSeconds);
            idleSeconds = 0;
          }
          seenAction = true;
        } else if (seenAction) idleSeconds += dt;
      }
      assert.ok(Math.abs(idleTarget.bandit.x - startX) > 80, `${difficulty} ${seat}: the CPU walks in toward the stationary player`);
      assert.equal(scored, true, `${difficulty} ${seat}: the stationary player is scored against`);
      assert.ok(starts.length >= 3, `${difficulty} ${seat}: several exchanges run (${starts.length})`);
      assert.ok(new Set(starts).size >= 2, `${difficulty} ${seat}: the exchange varies its actions (${[...new Set(starts)].join(', ')})`);
      for (const gap of gaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: each finished action leaves its response window (${gap.toFixed(3)}s)`);
      idleTarget.session.dispose();

      // Repeatedly guarded offense: a held crouching guard turns the whole
      // crouching kit into blocks; the guarded streak draws the longer yield
      // while the observed windup stays readable.
      const guarded = banditFight(seat, CLOSE, { difficulty });
      const guardStarts: { kind: string; at: number }[] = [];
      const guardGaps: number[] = [];
      const windups: number[] = [];
      let blocks = 0, guardLastExec: number | undefined, guardIdle = 0, guardSeen = false;
      let currentStart = -1, currentKind: string | null = null, contactSeen = false;
      for (let tick = 0; tick < 120 * 16 && guardStarts.length < 7; tick++) {
        keepAlive(guarded);
        const events = stepFight(guarded, idle({ down: true, block: true }));
        const block = events.find(event => event.type === 'block' && event.attack?.startsWith('bandit'));
        if (block) {
          blocks += 1;
          if (!contactSeen && currentKind && currentStart >= 0 && (ALL_NORMALS as readonly string[]).includes(currentKind)) {
            const elapsed = (tick - currentStart) * dt;
            const move = moves[currentKind as BanditAttack];
            windups.push(elapsed);
            assert.ok(elapsed >= move.windup - 1e-9 && elapsed <= move.windup + move.active + dt + 1e-9,
              `${difficulty} ${seat}: the ${currentKind} block lands inside its active window (${elapsed.toFixed(3)}s)`);
            contactSeen = true;
          }
        }
        if (guarded.bandit.action) {
          if (guarded.bandit.action.exec !== guardLastExec) {
            guardLastExec = guarded.bandit.action.exec;
            guardStarts.push({ kind: guarded.bandit.action.kind, at: tick });
            if (guardSeen) guardGaps.push(guardIdle);
            guardIdle = 0; guardSeen = true;
            currentStart = tick; currentKind = guarded.bandit.action.kind; contactSeen = false;
          }
        } else if (guardSeen) guardIdle += dt;
      }
      assert.ok(windups.length >= 2, `${difficulty} ${seat}: the observed contacts keep their readable windups`);
      assert.ok(blocks >= 2, `${difficulty} ${seat}: the held low guard blocks the repeated offense (${blocks})`);
      assert.ok(guardStarts.length >= 4, `${difficulty} ${seat}: several guarded starts run`);
      for (const gap of guardGaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: a blocked offense leaves its window (${gap.toFixed(3)}s)`);
      assert.ok(guardGaps.some(gap => gap >= pacing.burstYield - 0.02), `${difficulty} ${seat}: the repeatedly guarded exchange yields longer (${Math.max(...guardGaps).toFixed(3)}s)`);
      const sweeps = guardStarts.filter(entry => entry.kind === 'banditLowSweep');
      for (let i = 1; i < sweeps.length; i++) {
        assert.ok(sweeps[i]!.at - sweeps[i - 1]!.at >= pacing.sweepYield * 120 - 2,
          `${difficulty} ${seat}: the sweep stays inside its reuse window`);
      }
      const heavies = guardStarts.filter(entry => HEAVY.includes(entry.kind));
      for (let i = 1; i < heavies.length; i++) {
        assert.ok(heavies[i]!.at - heavies[i - 1]!.at >= pacing.heavyYield * 120 - 2,
          `${difficulty} ${seat}: heavy pressure stays inside its reuse window`);
      }
      guarded.session.dispose();
    }
  }
});

test('a missed offense leaves its declared response window and scores nothing', () => {
  const cases = [
    { difficulty: 'warmup' as const, kind: 'banditNearStraight' as const, expected: banditPacing('warmup').neutralGap },
    { difficulty: 'street' as const, kind: 'banditNearStraight' as const, expected: banditPacing('street').neutralGap },
    { difficulty: 'street' as const, kind: 'banditHeavyDrop' as const, expected: banditPacing('street').heavyYield, seed: 4 },
    { difficulty: 'street' as const, kind: 'banditLowSweep' as const, expected: banditPacing('street').sweepYield, crouch: true, seed: 1 },
  ];
  for (const item of cases) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = banditFight(seat, CLOSE, { difficulty: item.difficulty });
      if (item.seed !== undefined) seedBandit(f, item.seed);
      if (item.crouch) f.target.crouch = true;
      const sample = item.crouch ? idle({ down: true }) : idle();
      for (let i = 0; i < 30 && f.bandit.action === null; i++) stepFight(f, sample);
      assert.equal(f.bandit.action?.kind, item.kind, `${item.difficulty} ${seat}: the staged miss opens with ${item.kind}`);
      const hp0 = f.target.hp;
      // The target steps out of reach before the active window: the committed clip whiffs.
      f.target.x = f.bandit.x + f.bandit.facing * 420;
      f.target.facing = -f.bandit.facing as 1 | -1;
      f.target.crouch = false;
      let missed = false, endedTick: number | null = null, nextKind: string | null = null, nextTick: number | null = null;
      for (let tick = 0; tick < 600; tick++) {
        keepAlive(f);
        const events = stepFight(f, idle());
        if (events.some(event => event.type === 'miss')) missed = true;
        if (endedTick === null && f.bandit.action === null) endedTick = tick;
        else if (endedTick !== null && f.bandit.action) {
          nextKind = f.bandit.action.kind; nextTick = tick; break;
        }
      }
      assert.equal(missed, true, `${item.difficulty} ${seat}: the ${item.kind} resolves as a clean miss`);
      assert.equal(f.target.hp, hp0, `${item.difficulty} ${seat}: the whiff scores nothing`);
      assert.ok(endedTick !== null && nextKind !== null && nextTick !== null, `${item.difficulty} ${seat}: a fresh exchange follows the miss`);
      const idleAfter = (nextTick! - endedTick!) * dt;
      assert.ok(idleAfter >= item.expected - 0.02, `${item.difficulty} ${seat}: the next ${nextKind} waits ${idleAfter.toFixed(3)}s for the ${item.expected}s window`);
      f.session.dispose();
    }
  }
});

test('a live Boxer-versus-Bandit replay reproduces the seeded policy decisions', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
  for (const seed of [7, 41]) {
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: seed });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'bandit-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    for (let i = 0; i < 1200; i++) {
      const input = idleFightInput();
      session.stepFrame(input);
      recorder.record(session.state, input);
    }
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'bandit-replay' });
    assert.deepEqual(replay.config.seeds, { p1: 7, p2: seed });
    assert.ok(replay.commands.some(command => command.actor === 'worker' && (ALL_NORMALS as readonly string[]).includes(command.kind)),
      `seed ${seed}: the recorded Bandit CPU starts its grounded kit`);
    const check = checkFightReplay(replay, { build: 'bandit-replay' });
    assert.equal(check.ok, true, `seed ${seed}: the live replay reproduces the seeded policy decisions (${check.mismatches.join('; ')})`);
    assert.deepEqual(check.mismatches, []);
    session.dispose();
  }
});

test('Warmup and Street saved-practice restores continue the same Bandit decisions', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = banditFight('p2', FAR, { difficulty, training: true });
    seedBandit(f, 7);
    for (let i = 0; i < 300; i++) { keepAlive(f); stepFight(f); }
    const memory = f.state.bandit.p2;
    assert.ok(memory.rngState !== 7 || memory.burstUsed > 0 || memory.liveExec > 0 || f.bandit.x !== 600 || f.bandit.action !== null,
      `${difficulty}: the policy has already stored its decision state`);
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    assert.deepEqual(snapshot.state.bandit, f.state.bandit, `${difficulty}: the file carries the live Bandit memory`);
    const restored = restoreTrainingSnapshot(snapshot);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const live: string[] = [], replay: string[] = [];
    for (let i = 0; i < 480; i++) {
      keepAlive(f); f.target.hp = f.target.maxHp;
      f.bandit.hp = f.bandit.maxHp;
      restored.player.hp = restored.player.maxHp; restored.worker.hp = restored.worker.maxHp;
      stepFight(f);
      restoredSession.stepFrame(idleFightInput());
      const liveMemory = f.state.bandit.p2, restoredMemory = restored.bandit.p2;
      live.push(`${f.bandit.action?.kind ?? ''}:${f.bandit.action?.exec ?? ''}:${f.bandit.x.toFixed(3)}:${liveMemory.attackPause.toFixed(4)}:${liveMemory.heavyPause.toFixed(4)}:${liveMemory.sweepPause.toFixed(4)}:${liveMemory.rngState}`);
      replay.push(`${restored.worker.action?.kind ?? ''}:${restored.worker.action?.exec ?? ''}:${restored.worker.x.toFixed(3)}:${restoredMemory.attackPause.toFixed(4)}:${restoredMemory.heavyPause.toFixed(4)}:${restoredMemory.sweepPause.toFixed(4)}:${restoredMemory.rngState}`);
    }
    assert.deepEqual(replay, live, `${difficulty}: restore continues the same policy decisions`);
    f.session.dispose();
    restoredSession.dispose();
  }
});

test('default Bandit training dummies stay passive while the cpu recipe runs the policy', () => {
  for (const dummy of ['idle', 'guard', 'after-hit'] as const) {
    const fight = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, dummy);
    const session = sessionOf(fight);
    const startX = fight.worker.x;
    for (let i = 0; i < 240; i++) session.stepFrame(idleFightInput());
    assert.equal(fight.worker.action, null, `${dummy}: the default Bandit dummy starts no action`);
    assert.equal(fight.worker.x, startX, `${dummy}: the default Bandit dummy stays on its mark`);
    session.dispose();
  }
  const cpu = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
  const cpuSession = sessionOf(cpu);
  for (let i = 0; i < 600 && cpu.worker.action === null; i++) cpuSession.stepFrame(idleFightInput());
  assert.ok(cpu.worker.action && (ALL_NORMALS as readonly string[]).includes(cpu.worker.action.kind), 'the cpu dummy runs the named Bandit policy');
  cpuSession.dispose();
});

test('the manager office Story route, Versus CPU and active Free Practice run the named policy', () => {
  // The released Story encounter stages the real Bandit in the manager's office.
  const story = stageById('bandit');
  assert.equal(story.encounter?.kind, 'fight');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' },
    'the manager office Story chapter stages the released Bandit (#1042)');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');
  const storyState = createFightState('street', false, { p1: 'boxer', p2: story.encounter!.character, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.player.x = 430; storyState.player.facing = 1; storyState.worker.x = 430 + CLOSE; storyState.worker.facing = -1;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  let storyStart: string | null = null;
  for (let i = 0; i < 120 && storyStart === null; i++) {
    storySession.stepFrame(idleFightInput());
    storyStart = storyState.worker.action?.kind ?? null;
  }
  assert.ok(storyStart && (ALL_NORMALS as readonly string[]).includes(storyStart), `the manager office Story registry route runs the named Bandit policy (${storyStart})`);
  storySession.dispose();

  // Versus against CPU: seat p2 behind the shared round contract.
  const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 300 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(versus.phase, 'fighting');
  versus.player.x = 430; versus.player.facing = 1; versus.worker.x = 430 + CLOSE; versus.worker.facing = -1;
  let versusStart: string | null = null;
  for (let i = 0; i < 120 && versusStart === null; i++) {
    round.stepCpuRound(idleFightInput());
    versusStart = versus.worker.action?.kind ?? null;
  }
  assert.ok(versusStart && (ALL_NORMALS as readonly string[]).includes(versusStart), `Versus CPU runs the named Bandit policy (${versusStart})`);
  assert.equal(versus.match.p2, 'bandit');
  round.dispose();

  // Active Free Practice CPU dummy: the released Bandit answers through the same policy.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 600 + CLOSE; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  let practiceStart: string | null = null;
  for (let i = 0; i < 120 && practiceStart === null; i++) {
    practiceSession.stepFrame(idleFightInput());
    practiceStart = practice.worker.action?.kind ?? null;
  }
  assert.ok(practiceStart && (ALL_NORMALS as readonly string[]).includes(practiceStart), `active Free Practice CPU runs the named Bandit policy (${practiceStart})`);
  practiceSession.dispose();
});

test('Street Bandit shows the duck before contact and leaves a blocked counter open for a delayed low punch', () => {
  for (const reply of [null, 30, 36, 54]) {
    const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('street', false, undefined, undefined, match, undefined, { p1: 13, p2: 13 });
    try {
      session.start();
      const { player, worker, bandit } = session.state;
      let firstBlock = false, cue = -1, contact = -1, hp = 0, answered = false;
      for (let tick = 0; tick < 650; tick++) {
        const d = worker.x - player.x;
        const defend = reply !== null && cue >= 0 && tick - cue >= 31;
        const block = defend && (contact < 0 || tick - contact < reply);
        const input = idle({ left: d <= -300, right: d >= 300, down: defend, block });
        const press = defend ? contact >= 0 && tick - contact === reply : Math.abs(d) < 300 && tick % 60 === 0;
        session.stepFrame(press ? idle(input.held, [
          { type: 'directions', frame: input.held }, { type: 'press', button: 'light' },
        ]) : input);
        firstBlock ||= worker.reaction === 'guard' && player.action?.kind === 'jab';
        if (cue < 0 && worker.crouch && !worker.action && !worker.blocking && player.action?.kind === 'cross') {
          assert.ok(firstBlock && worker.guard < 100);
          assert.ok(player.action.time > 0 && player.action.time < moves.cross.windup);
          cue = tick;
          hp = player.hp;
        }
        if (cue < 0) continue;
        if (contact < 0 && worker.action?.kind === 'banditLowStraight' && player.reaction) {
          contact = tick;
          assert.ok((contact - cue) * dt >= 0.4);
          assert.equal(player.hp, reply === null ? hp - 9 : hp);
          assert.equal(player.reaction === 'guard', reply !== null);
        }
        if (contact < 0) continue;
        answered ||= player.action?.kind === 'low';
        if (tick - contact >= 84) break;
      }
      assert.ok(contact > cue && cue >= 0, 'visible crouch followed by a real strike');
      assert.equal(answered, reply !== null, 'one low punch started after releasing block');
      assert.equal(worker.hp, worker.maxHp - (reply === 30 || reply === 36 ? 11 : 0));
      assert.equal(bandit.p2.duckResponse, 0, 'the opening ends even if unused');
    } finally {
      session.dispose();
    }
  }
});

test('the duck needs Street, a depleted guard, a visible straight in reach and both grants', () => {
  for (const condition of ['warmup', 'full', 'far', 'low', 'crouch', 'banditLowStraight', 'retreat', 'interrupt'] as const) {
    const missing = condition === 'crouch' || condition === 'banditLowStraight';
    const f = banditFight('p2', condition === 'far' ? 350 : 269, {
      difficulty: condition === 'warmup' ? 'warmup' : 'street',
      registry: missing ? withoutGrants('limited', [condition]) : FIGHTERS, id: missing ? 'limited' : 'bandit',
    });
    try {
      const memory = f.state.bandit.p2;
      if (condition !== 'full') f.bandit.guard = 70;
      memory.attackPause = 0.6;
      for (let tick = 0; tick < 12; tick++) {
        stepFight(f, idle({ down: condition === 'low' }, tick === 0 ? [{ type: 'press', button: 'light' }] : []));
        if (tick === 0) assert.equal(memory.duckCounter, 0, 'no instant read on the input step');
      }
      if (condition === 'retreat' || condition === 'interrupt') {
        assert.ok(f.bandit.crouch && memory.duckCounter > 0.4, 'preserves a longer recovery pause');
        if (condition === 'interrupt') {
          f.bandit.reaction = 'light';
          f.bandit.stun = 0.1;
          stepFight(f);
        } else {
          f.target.x += 250;
          for (let tick = 0; tick < 80 && memory.duckCounter > 0; tick++) stepFight(f);
        }
        assert.notEqual(f.bandit.action?.kind, 'banditLowStraight');
      }
      assert.equal(memory.duckCounter, 0, condition);
      assert.equal(memory.duckResponse, 0, condition);
    } finally {
      f.session.dispose();
    }
  }
});

test('saved practice preserves the cue and its blocked recovery and defaults absent fields to idle', () => {
  const f = banditFight('p2', 269, { training: true });
  const memory = f.state.bandit.p2;
  f.bandit.guard = 70;
  memory.attackPause = 0.5;
  try {
    for (let i = 0; i < 12; i++) stepFight(f, idle({}, i === 0 ? [{ type: 'press', button: 'light' }] : []));
    assert.ok(memory.duckCounter > 0);
    const text = serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false });
    const parse = (data: string) => parseTrainingSnapshot(data, { fighters: FIGHTERS });
    const raw = JSON.parse(text) as { state: { bandit: Record<Seat, Record<string, unknown>> } };
    for (const seat of ['p1', 'p2'] as const) {
      delete raw.state.bandit[seat].duckCounter;
      delete raw.state.bandit[seat].duckResponse;
    }
    const legacy = restoreTrainingSnapshot(parse(JSON.stringify(raw)));
    for (const m of Object.values(legacy.bandit)) assert.deepEqual([m.duckCounter, m.duckResponse], [0, 0]);
    for (const key of ['duckCounter', 'duckResponse']) {
      for (const value of [-1, 11, null, '0.1']) {
        raw.state.bandit.p2[key] = value;
        assert.throws(() => parse(JSON.stringify(raw)), new RegExp(key));
      }
      delete raw.state.bandit.p2[key];
    }
    const restored = restoreTrainingSnapshot(parse(text));
    assert.equal(JSON.stringify(restored.bandit), JSON.stringify(f.state.bandit));
    const replay = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
    try {
      let sawOpening = false;
      for (let i = 0; i < 140; i++) {
        const sample = idle({ down: true, block: true });
        stepFight(f, sample);
        replay.stepFrame(sample);
        assert.deepEqual(restored.bandit.p2, memory);
        if (!f.bandit.action && memory.lastResult === 'block' && memory.duckResponse > 0 && !sawOpening) {
          const mid = serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false });
          assert.deepEqual(restoreTrainingSnapshot(parse(mid)).bandit.p2, memory);
          sawOpening = true;
        }
      }
      assert.ok(sawOpening);
      assert.equal(memory.duckResponse, 0);
    } finally {
      replay.dispose();
    }
  } finally {
    f.session.dispose();
  }
});
