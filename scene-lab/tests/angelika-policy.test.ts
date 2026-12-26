import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, hasNamedPolicy, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { hasAiProfile } from '../src/fight/character.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import {
  ANGELIKA_ATTACKS, ANGELIKA_CROUCH_ATTACKS, ANGELIKA_POLICY_ABILITIES, ANGELIKA_POLICY_PATHS,
  ANGELIKA_SHOO_ATTACKS, ANGELIKA_STANDING_ATTACKS, angelikaPacing, angelikaReach, angelikaReaches,
  type AngelikaAttack,
} from '../src/fight/angelika-brain.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState, opponentSeat, seatRuntime, seatSlot } from '../src/fight/state.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { moves } from '../src/fight/moves.ts';
import { stageById } from '../src/game/route.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const CLOSE = 150;
const CROUCH_CLOSE = 141;
const MARK_CLOSE = 210;
const FAR = 520;
/** Beyond the Overhead Crack's measured reach (#1185), so no granted normal can connect. */
const BEYOND = 700;

/** The complete policy kit derived from the shared registry, never a second hand-written attack list. */
const CATALOG = fighterAttackGrants('angelika') as readonly AngelikaAttack[];
const NORMALS = (CATALOG as readonly string[]).filter(kind => kind !== 'angelikaHotSet') as readonly AngelikaAttack[];

type Stance = 'stand' | 'crouch' | 'guard';

/** Read the live action without the narrow control-flow view of one loop. */
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  angelika: Fighter;
  target: Fighter;
  targetSlot: 'player' | 'worker';
}

function idle(held: Partial<FightInput['held']> = {}, events: FightInput['events'] = []): FightInput {
  return { held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false };
}

function stanceInput(stance: Stance): FightInput {
  return stance === 'crouch' ? idle({ down: true }) : stance === 'guard' ? idle({ block: true }) : idle();
}

/** A live fight under the production Angelika policy; the opposing Boxer is human and takes only the staged sample. */
function angelikaFight(seat: Seat, gap: number, options: {
  difficulty?: Difficulty;
  onLeft?: boolean;
  /** Model root X of the Angelika seat; the pair must stay inside the arena for both facings. */
  angelikaX?: number;
  training?: boolean;
  registry?: FighterRegistry;
  id?: string;
} = {}): Fixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'angelika';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slot = seatSlot[seat], targetSlot = seatSlot[opponentSeat(seat)];
  const angelika = state[slot], target = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  const rootX = options.angelikaX ?? 600;
  angelika.x = rootX; target.x = onLeft ? rootX + gap : rootX - gap;
  angelika.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, seat, angelika, target, targetSlot };
}

function stepFight(f: Fixture, sample: FightInput = idle(), pinGap?: number): readonly FightEvent[] {
  if (pinGap !== undefined && f.target.action === null && f.target.reaction === null && f.angelika.action === null) {
    f.target.x = f.angelika.x + f.angelika.facing * pinGap;
    f.target.facing = -f.angelika.facing as 1 | -1;
  }
  if (f.seat === 'p2') f.session.stepFrame(sample);
  else f.session.stepRound({ p1: idleFightInput(), p2: sample });
  return [...(f.state.events as FightEvent[])];
}

function seedAngelika(f: Fixture, seed: number): void {
  const memory = f.state.angelika[f.seat];
  memory.seed = seed;
  memory.rngState = seed;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
  f.angelika.hp = f.angelika.maxHp;
}

function withoutGrants(id: string, dropped: readonly VoluntaryAbility[]): FighterRegistry {
  const base = FIGHTERS.descriptor('angelika');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !dropped.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

interface Witness {
  readonly stance: Stance;
  readonly gap: number;
  readonly crouched: boolean;
  readonly seed: number;
  readonly hand?: 'jab' | 'cross';
  readonly recovering?: boolean;
  /** Steps the policy may spend observing its public cue before it starts; the default covers every ordinary normal. */
  readonly wait?: number;
  readonly approach?: boolean;
  /** Model root X that keeps both facings inside the arena at this gap. */
  readonly rootX?: number;
}

/**
 * One legal authored setup per grounded normal of the registry-derived kit:
 * the reach band and visible opponent stance that make the production policy
 * choose that exact attack. Seeds and the held Light hand are legal decision
 * memory; no action is hand-staged.
 */
const WITNESSES: Readonly<Record<AngelikaAttack, Witness>> = {
  angelikaNearPalm: { stance: 'stand', gap: CLOSE, crouched: false, seed: 0 },
  angelikaFarBackhand: { stance: 'stand', gap: CLOSE, crouched: false, seed: 0, hand: 'cross' },
  angelikaToeNudge: { stance: 'stand', gap: CLOSE, crouched: false, seed: 1 },
  angelikaShoulderBump: { stance: 'stand', gap: CLOSE, crouched: false, seed: 2 },
  // 330 px sits beyond the shorter standing hands' policy reach and inside the Rehearsal Kick's legal contact reach.
  angelikaRehearsalKick: { stance: 'stand', gap: 330, crouched: false, seed: 0, recovering: true },
  angelikaCrouchShoo: { stance: 'crouch', gap: CROUCH_CLOSE, crouched: true, seed: 0 },
  angelikaCrouchElbow: { stance: 'crouch', gap: CROUCH_CLOSE, crouched: true, seed: 6 },
  angelikaCrouchSlipNudge: { stance: 'crouch', gap: CROUCH_CLOSE, crouched: true, seed: 1 },
  angelikaCrouchSweep: { stance: 'crouch', gap: CROUCH_CLOSE, crouched: true, seed: 4 },
  // Back to Your Mark needs a sustained held guard at catchable distance inside its catch zone.
  angelikaBackToMark: { stance: 'guard', gap: MARK_CLOSE, crouched: false, seed: 0, wait: 240 },
  // Observed repeated rush pattern in the [215, 340] start band (staged as legal decision memory, never an action).
  angelikaStartAgain: { stance: 'stand', gap: 280, crouched: false, seed: 0, approach: true },
  // A visible upper-line opening at 500 px: a recovering standing target beyond every shorter
  // standing hand and inside the authored tip band.
  angelikaOverheadCrack: { stance: 'stand', gap: 500, crouched: false, seed: 0, recovering: true, rootX: 800 },
  angelikaLashBackhand: { stance: 'stand', gap: 375, crouched: false, seed: 0, recovering: true, rootX: 900 },
  // The outer band past the near palm, where only the long kick and the flash reach; a recovering target keeps her from walking in first.
  angelikaStarlight: { stance: 'stand', gap: 330, crouched: false, seed: 4, recovering: true },
  // A calm crouching, unguarded rival inside the ankle corridor; Angelika casts from her standing route.
  angelikaLastDance: { stance: 'crouch', gap: 365, crouched: false, seed: 0, rootX: 800 },
};

function stageWitness(f: Fixture, witness: Witness): FightInput {
  seedAngelika(f, witness.seed);
  if (witness.hand) seatRuntime(f.state, f.seat).lightHand = witness.hand;
  // The human target's held input applies on its own action phase; stage the same
  // legal grounded stance at the start so both CPU seats observe it on their first step.
  if (witness.stance === 'crouch') f.target.crouch = true;
  if (witness.stance === 'guard') f.target.blocking = true;
  if (witness.recovering) {
    const m = moves.leadKick;
    f.target.action = { kind: 'leadKick', time: m.windup + m.active + 0.05, connected: false, exec: 0, chain: 0 };
  }
  if (witness.approach) {
    const memory = f.state.angelika[f.seat];
    memory.rushCount = 3;
    memory.rushWindow = 4;
    memory.approachTime = 0.5;
  }
  return stanceInput(witness.stance);
}

/** One complete round from the real countdown with the shared per-round seed applied at the boundary. */
function roundFixture(seat: Seat, difficulty: Difficulty, seed: number): Fixture {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match, FIGHTERS);
  const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
  session.start();
  const slot = seatSlot[seat], targetSlot = seatSlot[opponentSeat(seat)];
  const fixture: Fixture = { state, session, seat, angelika: state[slot], target: state[targetSlot], targetSlot };
  for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) stepFight(fixture, idleFightInput());
  assert.equal(state.phase, 'fighting', 'the round starts from the countdown');
  return fixture;
}

test('the named Angelika policy declares both seats and the complete grounded kit from the shared catalog', () => {
  assert.deepEqual([...NORMALS].sort(), [...ANGELIKA_ATTACKS].sort(), 'the policy normal list matches the declared grounded normals');
  assert.ok((CATALOG as readonly string[]).includes('angelikaHotSet'), 'the granted Hot Set special joins the catalog');
  assert.deepEqual([...FIGHTERS.descriptor('angelika').grants].sort(), [...policyAbilities('angelika', 'p1')].sort(),
    'every declared grant is reachable through a completed policy path on seat p1');
  assert.deepEqual(policyAbilities('angelika', 'p1'), policyAbilities('angelika', 'p2'));
  assert.equal(FIGHTERS.descriptor('angelika').policy, 'angelika');
  assert.equal(hasNamedPolicy('angelika'), true);
  assert.equal(hasAiProfile('angelika'), true, 'the staged Angelika names her own CPU brain');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  assert.deepEqual(FIGHTERS.descriptor('angelika').publication, { state: 'released' });

  assert.deepEqual(policyPaths('angelika', 'p1'), ANGELIKA_POLICY_PATHS);
  assert.deepEqual(policyPaths('angelika', 'p2'), ANGELIKA_POLICY_PATHS);
  assert.deepEqual(policyAbilities('angelika', 'p1'), ANGELIKA_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('angelika', 'p2'), ANGELIKA_POLICY_ABILITIES);
  assert.ok(ANGELIKA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'angelikaHotSet'), 'the policy declares its Hot Set route');
  for (const kind of NORMALS) {
    const route = meleeRoute(kind);
    assert.ok(route, `${kind} has a registered human command route`);
    const path = policyPaths('angelika', 'p1').find(entry => entry.at(-1) === kind);
    assert.deepEqual(path, route.stance === 'crouched' ? ['crouch', kind] : [kind],
      `${kind} declares the same stance prerequisite as its shared command route`);
  }
  for (const kind of ANGELIKA_CROUCH_ATTACKS) assert.ok(ANGELIKA_POLICY_PATHS.some(path => path[0] === 'crouch' && path[1] === kind));
  for (const kind of ANGELIKA_STANDING_ATTACKS) assert.ok(ANGELIKA_POLICY_PATHS.some(path => path.length === 1 && path[0] === kind));
  assert.equal(seatCanScore('angelika', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('angelika', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [],
    'every scoring grant of every named policy has a complete installed route');

  assert.equal(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths).length, 0);
  assert.ok(angelikaPacing('warmup').neutralGap > angelikaPacing('street').neutralGap, 'Warmup leaves the longer readable response window');
  assert.ok(angelikaPacing('warmup').burstYield > angelikaPacing('street').burstYield);
  assert.ok(angelikaPacing('warmup').heavyYield > angelikaPacing('street').heavyYield);
  assert.ok(angelikaPacing('warmup').sweepYield > angelikaPacing('street').sweepYield);
  assert.ok(angelikaPacing('warmup').lastDanceRead > angelikaPacing('street').lastDanceRead, 'Warmup observes a longer ankle read before Last Dance');
  assert.ok(angelikaPacing('warmup').lastDancePause > angelikaPacing('street').lastDancePause, 'Warmup leaves longer intervals between Last Dance offers');
  assert.ok(angelikaPacing('warmup').reactionDelay > angelikaPacing('street').reactionDelay, 'Warmup reacts later than Street');
  assert.ok(angelikaPacing('warmup').reactionDelay > 0 && angelikaPacing('street').reactionDelay > 0, 'no frame-perfect reaction');
  assert.ok(angelikaPacing('warmup').responseSkipEvery >= 2 && angelikaPacing('street').responseSkipEvery >= 2,
    'deliberate skip cadence leaves occasional missed reads');
  const reach = angelikaReaches({ moves } as unknown as Parameters<typeof angelikaReaches>[0]);
  assert.ok(reach.shoulderBump < reach.toeNudge && reach.toeNudge < reach.nearPalm && reach.nearPalm < reach.farBackhand && reach.farBackhand < reach.rehearsalKick,
    'the standing kit fills ordered reach bands from the shoulder bump to the rehearsal kick');
  assert.ok(reach.crouchSweep < reach.crouchSlipNudge && reach.crouchSlipNudge < reach.crouchElbow && reach.crouchElbow < reach.crouchShoo,
    'the crouching kit fills ordered reach bands from the sweep to the palm shove');
  assert.ok(reach.crouchSweep >= 140, 'the sweep reaches the shared body separation');
  assert.deepEqual(
    { id: stageById('service').encounter?.character, arena: stageById('service').encounter?.arena, temporary: stageById('service').encounter?.temporary },
    { id: 'angelika', arena: 'dressing-room', temporary: undefined },
    'the public service route stages the released Angelika in the dressing room (#1090)',
  );
  assert.equal(ARENAS.resolveFor('story', 'dressing-room').id, 'dressing-room');
});

test('the production policy starts each grounded normal from a legal setup on both seats and facings', () => {
  assert.deepEqual(Object.keys(WITNESSES).sort(), [...NORMALS].sort(), 'the witnesses cover exactly the declared grounded normals');
  const reachContext = { moves } as unknown as Parameters<typeof angelikaReach>[0];
  for (const kind of NORMALS) {
    const witness = WITNESSES[kind];
    assert.ok(witness.gap <= angelikaReach(reachContext, kind), `${kind} witness sits inside its measured contact reach`);
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = angelikaFight(seat, witness.gap, { onLeft, angelikaX: witness.rootX });
        const sample = stageWitness(f, witness);
        assert.equal(f.angelika.action, null, 'the witness enters idle before the policy starts');
        assert.equal(f.state.actionSeq, 0, 'no action is staged before the policy step');
        for (let i = 0; i < (witness.wait ?? 90) && actionOf(f.angelika) === null; i++) stepFight(f, sample);
        const started = actionOf(f.angelika);
        assert.ok(started, `${kind} ${seat} ${onLeft ? 'left' : 'right'}: the named policy starts the move`);
        assert.equal(started.kind, kind, `${kind} ${seat} ${onLeft ? 'left' : 'right'}: the intended normal starts`);
        assert.equal(started.exec, 1, `${kind} ${seat}: one authorized execution id`);
        assert.equal(started.time, 0, `${kind} ${seat}: the clip starts on its first step`);
        assert.equal(f.angelika.crouch, witness.crouched, `${kind} ${seat}: the move starts from its valid stance`);
        // Run the started clip to its single contact without staging another action.
        // Starlight Entrance resolves as a status, not as a strike event: its open
        // target is blinded and takes no damage.
        const status = kind === 'angelikaStarlight';
        let hit: FightEvent | undefined;
        for (let i = 0; i < 120 && !hit && !(status && f.target.blind > 0); i++) {
          stepFight(f, sample);
          hit = f.state.events.find(event => event.type === 'hit' && event.attack === kind) as FightEvent | undefined;
        }
        if (status) {
          assert.ok(f.target.blind > 0, `${kind} ${seat} ${onLeft ? 'left' : 'right'}: the released flash blinds its open target`);
          assert.equal(f.target.hp, f.target.maxHp, `${kind} ${seat}: the contact applies zero direct damage`);
        } else {
          assert.ok(hit, `${kind} ${seat} ${onLeft ? 'left' : 'right'}: the started move reaches its legal contact`);
          assert.equal(hit!.target, f.targetSlot, `${kind} ${seat}: the contact lands on the opposing seat`);
        }
        f.session.dispose();
      }
    }
  }
});

test('an unavailable grant or contact opportunity refuses the inaccessible normal without inventing a start', () => {
  // Missing crouch grant: the crouching target never opens a crouch or a crouching move,
  // while the granted standing kit still answers.
  const noCrouch = withoutGrants('angelika-no-crouch', ['crouch']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, CLOSE, { registry: noCrouch, id: 'angelika-no-crouch' });
    const started = new Set<string>();
    for (let i = 0; i < 900; i++) {
      keepAlive(f);
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.angelika.crouch, false, `${seat}: no crouch without the grant`);
      if (f.angelika.action) started.add(f.angelika.action.kind);
    }
    assert.equal([...started].some(kind => (ANGELIKA_CROUCH_ATTACKS as readonly string[]).includes(kind)), false,
      `${seat}: no crouching move starts without crouch`);
    assert.equal([...started].some(kind => (ANGELIKA_STANDING_ATTACKS as readonly string[]).includes(kind)), true,
      `${seat}: the standing kit still answers`);
    f.session.dispose();
  }

  // Missing sweep grant against a crouching target: the policy never invents the sweep
  // while the rest of the crouching kit still answers.
  const noSweep = withoutGrants('angelika-no-sweep', ['angelikaCrouchSweep', 'angelikaStarlight']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, CROUCH_CLOSE, { registry: noSweep, id: 'angelika-no-sweep' });
    const started = new Set<string>();
    for (let i = 0; i < 900; i++) {
      keepAlive(f);
      stepFight(f, idle({ down: true }), CROUCH_CLOSE);
      if (f.angelika.action) started.add(f.angelika.action.kind);
    }
    assert.equal(started.has('angelikaCrouchSweep'), false, `${seat}: a missing sweep grant never invents the sweep`);
    assert.ok([...started].some(kind => (ANGELIKA_CROUCH_ATTACKS as readonly string[]).includes(kind) && kind !== 'angelikaCrouchSweep'),
      `${seat}: the remaining crouching kit answers`);
    f.session.dispose();
  }

  // Missing the walk grant at a distance beyond every reach: the seat stays idle
  // instead of starting out-of-reach attacks or sliding into position.
  const rooted = withoutGrants('angelika-rooted', ['walk']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, BEYOND, { registry: rooted, id: 'angelika-rooted' });
    const startX = f.angelika.x;
    for (let i = 0; i < 420; i++) {
      stepFight(f);
      assert.equal(f.angelika.action, null, `${seat}: no out-of-reach normal starts without the walk grant`);
      assert.equal(f.angelika.x, startX, `${seat}: no movement without the walk grant`);
    }
    f.session.dispose();
  }

  // An unavailable (downed) target is not attacked even at point-blank reach.
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, CLOSE);
    for (let i = 0; i < 240; i++) {
      f.target.reaction = 'down'; f.target.stun = 5; f.target.y = 0;
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.angelika.action, null, `${seat}: a downed target is not attacked`);
      assert.equal(f.angelika.crouch, false, `${seat}: the unavailable-target wait releases the crouch`);
    }
    f.session.dispose();
  }

  // A held standing high guard only receives the granted low routes, never a blocked mid.
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, CLOSE);
    const started = new Set<string>();
    for (let tick = 0; tick < 120 * 9; tick++) {
      keepAlive(f);
      // Keep the human guard standing and active: a landed low would otherwise
      // drop the guard into hurtstun and change the visible target state.
      Object.assign(f.target, { action: null, reaction: null, stun: 0, hurt: 0, y: 0, vy: 0, crouch: false, blocking: true });
      stepFight(f, idle({ block: true }), CLOSE);
      if (f.angelika.action) started.add(f.angelika.action.kind);
    }
    // Back to Your Mark (#1178) is the documented command catch that takes a
    // held guard; every other answer under a high guard stays a granted low.
    const lows = [...started].filter(kind => kind !== 'angelikaBackToMark');
    assert.ok(lows.length >= 2, `${seat}: the high guard draws more than one low answer (${[...started].join(', ')})`);
    for (const kind of lows) assert.equal(moves[kind as AngelikaAttack].level, 'low', `${seat}: ${kind} is a low answer under the high guard`);
    assert.ok(started.has('angelikaToeNudge'), `${seat}: the standing low toe nudge answers the high guard`);
    assert.ok(started.has('angelikaCrouchSlipNudge') || started.has('angelikaCrouchSweep'), `${seat}: the crouching low kit takes the guarded answer`);
    f.session.dispose();
  }
});

test('the production policy walks in from outside every reach and never starts before genuine contact range', () => {
  const reachContext = { moves } as unknown as Parameters<typeof angelikaReach>[0];
  for (const seat of ['p1', 'p2'] as const) {
    const f = roundFixture(seat, 'street', 3);
    const spawnGap = Math.abs(f.target.x - f.angelika.x);
    let firstKind: AngelikaAttack | null = null, firstGap = 0;
    for (let i = 0; i < 1200 && firstKind === null; i++) {
      stepFight(f);
      if (f.angelika.action) {
        firstKind = f.angelika.action.kind as AngelikaAttack;
        firstGap = Math.abs(f.target.x - f.angelika.x);
      }
    }
    assert.ok(firstKind, `${seat}: the policy closes the staged distance and opens an exchange`);
    assert.ok(spawnGap - firstGap > 100, `${seat}: the CPU walked in on foot (${spawnGap} -> ${firstGap})`);
    assert.ok(firstGap <= angelikaReach(reachContext, firstKind!) + 1e-6,
      `${seat}: the first attack starts inside its measured reach (${firstGap} <= ${angelikaReach(reachContext, firstKind!)})`);
    f.session.dispose();

    // Without the walk grant the seat cannot close an out-of-reach distance and starts nothing.
    const fixed = withoutGrants('angelika-rooted', ['walk']);
    const rooted = angelikaFight(seat, BEYOND, { registry: fixed, id: 'angelika-rooted' });
    const x = rooted.angelika.x;
    for (let i = 0; i < 420; i++) {
      stepFight(rooted);
      assert.equal(rooted.angelika.action, null, `${seat}: a rooted out-of-reach seat starts nothing`);
      assert.equal(rooted.angelika.x, x);
    }
    rooted.session.dispose();
  }
});

interface CueResult {
  guard: 'high' | 'low' | null;
  blocked: boolean;
  responseTick: number | null;
  punishKind: string | null;
  punishDuringRecovery: boolean;
  punishHit: boolean;
  remainingPause: number;
}

function freeFighters(f: Fixture, gap: number): void {
  f.angelika.x = 600; f.target.x = f.angelika.x + f.angelika.facing * gap;
  f.target.facing = -f.angelika.facing as 1 | -1;
  f.angelika.hp = f.angelika.maxHp; f.target.hp = f.target.maxHp;
  for (const fighter of [f.angelika, f.target]) {
    Object.assign(fighter, { action: null, reaction: null, stun: 0, y: 0, vy: 0, knockback: 0, velocity: 0, walk: null, blocking: false, crouch: false, hurt: 0, invulnerable: 0 });
  }
}

function runCue(f: Fixture, cue: 'high' | 'low'): CueResult {
  freeFighters(f, CLOSE);
  const memory = f.state.angelika[f.seat];
  memory.attackPause = 0.6;
  const result: CueResult = { guard: null, blocked: false, responseTick: null, punishKind: null, punishDuringRecovery: false, punishHit: false, remainingPause: 0 };
  const cueButton = cue === 'high' ? 'leadKick' as const : 'light' as const;
  const cueMove = cue === 'high' ? 'leadKick' : 'low';
  let lastExec = 0;
  for (let tick = 0; tick < 240; tick++) {
    const held = cue === 'low' && tick < 6 ? { down: true } : {};
    const sample = idle(held, tick === 0 ? [{ type: 'press', button: cueButton }] : []);
    const events = stepFight(f, sample);
    if (f.angelika.blocking) {
      if (result.responseTick === null) result.responseTick = tick;
      result.guard = f.angelika.crouch ? 'low' : 'high';
    }
    if (events.some(event => event.type === 'block' && event.attack === cueMove)) result.blocked = true;
    if (f.angelika.action && f.angelika.action.exec !== lastExec) {
      lastExec = f.angelika.action.exec ?? 0;
      const targetAction = f.target.action;
      if (targetAction) {
        const move = moves[targetAction.kind];
        result.punishDuringRecovery = targetAction.time > move.windup + move.active + 1e-9;
        result.remainingPause = memory.attackPause;
      }
      result.punishKind = f.angelika.action.kind;
    }
    if (events.some(event => event.type === 'hit' && event.attack?.startsWith('angelika'))) result.punishHit = true;
    if (result.blocked && result.punishHit) break;
  }
  return result;
}

function waitSettled(f: Fixture, gap: number): void {
  for (let i = 0; i < 420; i++) {
    const memory = f.state.angelika[f.seat];
    memory.attackPause = 0.6;
    keepAlive(f);
    const free = f.angelika.action === null && f.target.action === null && f.target.reaction === null && f.angelika.reaction === null
      && f.target.stun <= 0 && f.angelika.stun <= 0;
    if (free) { freeFighters(f, gap); return; }
    stepFight(f, idle(), gap);
  }
  assert.fail('the exchange never settled');
}

test('the production policy answers readable high and low cues and punishes a repeated mistake on both seats', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = angelikaPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = angelikaFight(seat, CLOSE, { difficulty, onLeft });
        const high = runCue(f, 'high');
        assert.equal(high.guard, 'high', `${difficulty} ${seat} ${onLeft}: the standing guard answers the readable high cue`);
        assert.equal(high.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer lead kick is blocked`);
        assert.ok(high.responseTick !== null && high.responseTick > 0, `${difficulty} ${seat} ${onLeft}: the guard is not frame-perfect`);
        assert.ok((high.responseTick! + 1) * dt >= pacing.reactionDelay - 1e-9,
          `${difficulty} ${seat} ${onLeft}: the guard waits for the configured reaction delay (${((high.responseTick! + 1) * dt).toFixed(3)}s)`);
        assert.equal(f.angelika.hp, f.angelika.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded cue costs no health`);
        assert.ok(high.punishKind, `${difficulty} ${seat} ${onLeft}: the recovering mistake is answered`);
        assert.equal(high.punishDuringRecovery, true, `${difficulty} ${seat} ${onLeft}: the answer starts inside the recovery`);
        assert.equal(high.punishHit, true, `${difficulty} ${seat} ${onLeft}: the punish lands on the Boxer`);
        assert.ok(high.remainingPause > 0, `${difficulty} ${seat} ${onLeft}: the punish bypasses the neutral response wait`);

        waitSettled(f, CLOSE);
        const low = runCue(f, 'low');
        assert.equal(low.guard, 'low', `${difficulty} ${seat} ${onLeft}: the crouching low guard answers the readable low cue`);
        assert.equal(low.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer low strike is blocked`);
        assert.equal(f.angelika.hp, f.angelika.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded low costs no health`);
        assert.ok(low.punishKind && low.punishHit, `${difficulty} ${seat} ${onLeft}: the recovering low mistake is punished`);
        f.session.dispose();
      }
    }
  }

  // A repeated mistake is still punished on every attempt after the first exchange.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = angelikaFight(seat, CLOSE, { difficulty });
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
    const f = angelikaFight('p2', CLOSE);
    seedAngelika(f, seed);
    const sample = setup(f);
    for (let i = 0; i < 60 && f.angelika.action === null; i++) stepFight(f, sample);
    assert.ok(f.angelika.action, `seed ${seed} opens an exchange`);
    kinds.add(f.angelika.action!.kind);
    f.session.dispose();
  }
  return kinds;
}

test('several seeded rounds vary their opener across the standing and crouching kits', () => {
  const seeds = [0, 1, 2, 3, 4, 5, 6, 7];
  const standing = firstOpenings(() => idle(), seeds);
  assert.deepEqual([...standing].sort(), ['angelikaNearPalm', 'angelikaShoulderBump', 'angelikaToeNudge'].sort(),
    'the calibrated close standing field opens with the near palm, shoulder bump and toe nudge across seeds');
  const crouching = firstOpenings(f => { f.target.crouch = true; return idle({ down: true }); }, seeds);
  assert.deepEqual([...crouching].sort(), [...ANGELIKA_CROUCH_ATTACKS].sort(),
    'the crouching answer opens with every crouching normal across seeds');
});

interface ExchangeStart { kind: AngelikaAttack; at: number; gap: number; outcome: string | null }

function runCarriedScenario(difficulty: Difficulty, seat: Seat, sampleFor: () => FightInput): {
  f: Fixture; starts: ExchangeStart[]; gaps: number[]; blocks: number; hits: number;
} {
  const f = roundFixture(seat, difficulty, 3);
  const spawnGap = Math.abs(f.target.x - f.angelika.x);
  const starts: ExchangeStart[] = [];
  const gaps: number[] = [];
  let lastExec: number | undefined, seen = false, idleTime = 0, current: ExchangeStart | null = null;
  let blocks = 0, hits = 0;
  for (let tick = 0; tick < 120 * 18 && starts.length < 8; tick++) {
    keepAlive(f);
    const events = stepFight(f, sampleFor());
    if (f.angelika.action) {
      if (f.angelika.action.exec !== lastExec) {
        lastExec = f.angelika.action.exec;
        if (seen) gaps.push(idleTime);
        current = { kind: f.angelika.action.kind as AngelikaAttack, at: tick, gap: Math.abs(f.target.x - f.angelika.x), outcome: null };
        starts.push(current);
        idleTime = 0; seen = true;
      }
    } else if (seen) idleTime += dt;
    for (const event of events) {
      if (event.type === 'block') blocks += 1;
      if (event.type === 'hit') hits += 1;
      if ((event.type === 'hit' || event.type === 'block' || event.type === 'miss')
        && (event.attack === undefined || (event.attack as string).startsWith('angelika'))) {
        if (current) current.outcome = event.type;
      }
    }
  }
  // Store the initial distance for the walk-in assertion without changing the type.
  (f as Fixture & { spawnGap?: number }).spawnGap = spawnGap;
  return { f, starts, gaps, blocks, hits };
}

interface LauncherPressureReport {
  f: Fixture;
  startGap: number;
  cleanUpperHits: number;
  guardBlocks: number;
  spacingWhiffs: number;
  unreachableAttacks: number;
  walkOnlySec: number;
  punishHits: number;
  answeredIntervals: number;
}

/**
 * The issue #1170 input pattern from a real countdown: human Boxer walks into
 * ~190 world units of Angelika, then holds Down (`S`) and taps Heavy (`K`)
 * three times per second. Health, position and reactions carry across every
 * exchange without a reset, and the run separates real guard blocks, genuine
 * spacing whiffs, fallback walk-only time and Angelika's own unreachable attacks.
 */
function runLauncherPressure(seat: Seat, difficulty: Difficulty, seed: number, seconds = 15): LauncherPressureReport {
  const f = roundFixture(seat, difficulty, seed);
  for (let i = 0; i < 2000 && Math.abs(f.target.x - f.angelika.x) > 193 && f.state.phase === 'fighting'; i++) {
    stepFight(f, idle(f.angelika.x > f.target.x ? { right: true } : { left: true }));
  }
  const startGap = Math.abs(f.target.x - f.angelika.x);
  const upperOutcome = new Map<number, 'hit' | 'block' | null>();
  const upperStarts: number[] = [], aHitTicks: number[] = [];
  let unreachableAttacks = 0, punishHits = 0, walkOnlyTicks = 0;
  const totalTicks = Math.round(seconds / dt);
  for (let tick = 0; tick < totalTicks && f.state.phase === 'fighting' && f.angelika.hp > 0 && f.target.hp > 0; tick++) {
    const before = actionOf(f.target);
    const inNonHitRecovery = !!(before && before.result !== 'hit'
      && before.time > moves[before.kind].windup + moves[before.kind].active);
    const events = stepFight(f, idle({ down: true }, tick % 40 === 0 ? [{ type: 'press', button: 'heavy' }] : []));
    const after = actionOf(f.target);
    if (after && after.kind === 'upper') {
      const exec = after.exec ?? 0;
      if (!upperOutcome.has(exec)) upperStarts.push(tick);
      upperOutcome.set(exec, after.result ?? upperOutcome.get(exec) ?? null);
    }
    for (const event of events) {
      if (event.type === 'miss' && event.target === seatSlot[f.seat]) unreachableAttacks++;
      if (event.type === 'hit' && event.target === f.targetSlot && typeof event.attack === 'string' && event.attack.startsWith('angelika')) {
        aHitTicks.push(tick);
        if (inNonHitRecovery) punishHits++;
      }
    }
    if (!actionOf(f.angelika) && !f.angelika.blocking && f.angelika.stun <= 0 && !f.angelika.reaction && Math.abs(f.angelika.velocity) > 1) walkOnlyTicks++;
  }
  let cleanUpperHits = 0, guardBlocks = 0, spacingWhiffs = 0;
  for (const outcome of upperOutcome.values()) {
    if (outcome === 'hit') cleanUpperHits++;
    else if (outcome === 'block') guardBlocks++;
    else spacingWhiffs++;
  }
  let answeredIntervals = 0;
  for (let i = 0; i + 1 < upperStarts.length; i++) {
    if (aHitTicks.some(t => t >= upperStarts[i]! && t < upperStarts[i + 1]!)) answeredIntervals++;
  }
  return {
    f, startGap, cleanUpperHits, guardBlocks, spacingWhiffs, unreachableAttacks,
    walkOnlySec: walkOnlyTicks * dt, punishHits, answeredIntervals,
  };
}

/**
 * A correctly timed player punish: the human Boxer guards Angelika's live moves
 * and answers her non-hit recovery and post-action response windows with a timed
 * Heavy, carrying health, position and reactions throughout without resets.
 */
function runTimedPlayerPunish(seat: Seat, difficulty: Difficulty, seed: number, seconds = 20): {
  playerHitsOnA: number; openSeconds: number; aHp: number; pHp: number; phase: string;
} {
  const f = roundFixture(seat, difficulty, seed);
  const a = f.angelika, p = f.target;
  let playerHitsOnA = 0, openTicks = 0;
  const totalTicks = Math.round(seconds / dt);
  for (let tick = 0; tick < totalTicks && f.state.phase === 'fighting' && a.hp > 0 && p.hp > 0; tick++) {
    const m = a.action ? moves[a.action.kind] : null;
    const inRec = !!(a.action && m && a.action.time > m.windup + m.active);
    const openWindow = (!a.action && f.state.angelika[seat].attackPause > 0.05) || (inRec && a.action!.result !== 'hit');
    if (openWindow) openTicks += 1;
    const held: Partial<Record<'left' | 'right' | 'down' | 'up' | 'block', boolean>> = {};
    const events: FightInput['events'][number][] = [];
    const gap = Math.abs(a.x - p.x);
    const toward = a.x > p.x ? { right: true } : { left: true };
    if (openWindow) {
      if (gap > 220) Object.assign(held, toward);
      else events.push({ type: 'press', button: 'heavy' });
    } else {
      held.block = true;
      if (gap > 230) Object.assign(held, toward);
    }
    for (const event of stepFight(f, idle(held, events))) {
      if (event.type === 'hit' && event.target === seatSlot[f.seat]) playerHitsOnA++;
    }
  }
  const result = { playerHitsOnA, openSeconds: openTicks * dt, aHp: a.hp, pHp: p.hp, phase: f.state.phase };
  f.session.dispose();
  return result;
}

test('the carried-state multiple-exchange scenarios start from round start with varied openings and readable windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = angelikaPacing(difficulty);
    // Opening diversity from real round start: the same seed field draws all
    // four standing opening families in both CPU seats, not one fixed opener.
    for (const seat of ['p1', 'p2'] as const) {
      const openings = new Set<string>();
      for (const seed of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const f = roundFixture(seat, difficulty, seed);
        let kind: string | null = null;
        for (let tick = 0; tick < 1200 && kind === null; tick++) {
          stepFight(f);
          kind = f.angelika.action?.kind ?? null;
        }
        assert.ok(kind, `${difficulty} ${seat} seed ${seed}: the round opens an exchange`);
        openings.add(kind!);
        f.session.dispose();
      }
      assert.ok(openings.size >= 3, `${difficulty} ${seat}: the round-start openers span the standing families (${[...openings].join(', ')})`);
    }

    for (const seat of ['p1', 'p2'] as const) {
      // Carried state against a stationary standing player.
      const { f, starts, gaps, hits } = runCarriedScenario(difficulty, seat, () => idle());
      const spawnGap = (f as Fixture & { spawnGap?: number }).spawnGap!;
      assert.ok(spawnGap - starts[0]!.gap > 100, `${difficulty} ${seat}: the CPU measured its walk-in from spawn (${spawnGap} -> ${starts[0]!.gap.toFixed(1)})`);
      assert.ok(starts.length >= 5, `${difficulty} ${seat}: several exchanges run (${starts.length})`);
      assert.ok(new Set(starts.map(entry => entry.kind)).size >= 3,
        `${difficulty} ${seat}: the exchange varies its actions (${[...new Set(starts.map(entry => entry.kind))].join(', ')})`);
      assert.ok(starts.every((entry, index) => index === 0 || entry.at > starts[index - 1]!.at), `${difficulty} ${seat}: move start times increase`);
      for (const gap of gaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: each finished action leaves its response window (${gap.toFixed(3)}s)`);
      const finished = starts.slice(0, -1).filter(entry => entry.outcome !== null);
      assert.ok(finished.length >= 3, `${difficulty} ${seat}: finished actions record their outcomes`);
      assert.ok(hits >= 2, `${difficulty} ${seat}: the standing player is scored against`);
      assert.ok([...new Set(finished.map(entry => entry.outcome))].includes('hit'), `${difficulty} ${seat}: the standing exchange includes landed hits`);
      // No uninterrupted shooing chain beyond three starts.
      let streak = 0, longest = 0;
      for (const entry of starts) {
        streak = (ANGELIKA_SHOO_ATTACKS as readonly string[]).includes(entry.kind) ? streak + 1 : 0;
        longest = Math.max(longest, streak);
      }
      assert.ok(longest <= 3, `${difficulty} ${seat}: continuous poke pressure breaks (${longest})`);
      f.session.dispose();

      // Carried guard: the held crouching guard blocks the grounded kit and the
      // repeatedly guarded route yields the longer readable interval.
      const guarded = runCarriedScenario(difficulty, seat, () => idle({ down: true, block: true }));
      assert.ok(guarded.blocks >= 2, `${difficulty} ${seat}: the crouching guard blocks the repeated offense (${guarded.blocks})`);
      assert.ok(guarded.starts.length >= 4, `${difficulty} ${seat}: the guarded exchange keeps offering non-blocked windows (${guarded.starts.length})`);
      assert.ok(new Set(guarded.starts.map(entry => entry.kind)).size >= 2,
        `${difficulty} ${seat}: the guarding answer still varies (${[...new Set(guarded.starts.map(entry => entry.kind))].join(', ')})`);
      for (const gap of guarded.gaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: a blocked offense leaves its window (${gap.toFixed(3)}s)`);
      assert.ok(guarded.gaps.some(gap => gap >= pacing.burstYield - 0.02),
        `${difficulty} ${seat}: the repeatedly guarded exchange yields longer (${Math.max(...guarded.gaps).toFixed(3)}s)`);
      guarded.f.session.dispose();
    }
  }

  // Repeated crouching launcher pressure (#1170) on Street, both CPU seats, several
  // fixed seeds, carrying HP, positions and reactions with no per-exchange resets.
  const seeds = [3, 7, 11, 19, 23, 31, 42, 58];
  const streetTotals = { boxerHpLeft: 0, punishHits: 0 };
  const warmupTotals = { boxerHpLeft: 0, punishHits: 0 };
  for (const seat of ['p1', 'p2'] as const) {
    for (const seed of seeds) {
      const label = `street ${seat} seed ${seed}`;
      const r = runLauncherPressure(seat, 'street', seed, 15);
      const { f } = r;
      assert.ok(r.startGap >= 187 && r.startGap <= 196, `${label}: walk-in lands inside the 187-196 band (${r.startGap.toFixed(1)})`);
      assert.ok(f.angelika.hp >= f.angelika.maxHp - 25 && f.angelika.hp > 0 && f.state.phase === 'fighting',
        `${label}: Angelika exits repeated pressure instead of losing by launch spam (HP ${f.angelika.hp}/${f.angelika.maxHp}, phase ${f.state.phase})`);
      // Real defense = guard blocks plus genuine spacing whiffs of upper; fallback walk-only time is measured apart and never counted as defense.
      const realDefenses = r.guardBlocks + r.spacingWhiffs;
      assert.ok(r.guardBlocks >= 1 && realDefenses >= 8, `${label}: real guard/spacing defenses (${r.guardBlocks} guard, ${r.spacingWhiffs} whiffs)`);
      assert.ok(r.cleanUpperHits <= 2, `${label}: clean launcher contacts on Angelika are rare under the spam (${r.cleanUpperHits})`);
      assert.ok(r.walkOnlySec < 4, `${label}: fallback walk-only time stays a minority of the run (${r.walkOnlySec.toFixed(2)}s of 15s)`);
      assert.ok(r.unreachableAttacks <= 1, `${label}: unreachable attack attempts stay near zero, distinct from landed answers (${r.unreachableAttacks})`);
      assert.ok(r.punishHits >= 3 && r.answeredIntervals >= 4,
        `${label}: actionable punish answers land between attempts (${r.punishHits} recovery hits, ${r.answeredIntervals} answered intervals)`);
      streetTotals.boxerHpLeft += f.target.hp;
      streetTotals.punishHits += r.punishHits;

      // Ordinary close-range and crouching answers stay reachable after the pressure, carrying the same live state.
      // keepAlive holds both seats' HP at max so the hit-count windows run their full 8 s without an early KO ending the round.
      keepAlive(f);
      const standKinds = new Set<string>();
      let standHits = 0, lastStandExec = 0;
      for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
        const events = stepFight(f, idle());
        keepAlive(f);
        if (f.angelika.action && (f.angelika.action.exec ?? 0) !== lastStandExec) {
          lastStandExec = f.angelika.action.exec ?? 0;
          if (ANGELIKA_STANDING_ATTACKS.includes(f.angelika.action.kind as AngelikaAttack)) standKinds.add(f.angelika.action.kind);
        }
        standHits += events.filter(event => event.type === 'hit' && event.target === f.targetSlot).length;
      }
      assert.ok(standKinds.size >= 2 && standHits >= 3,
        `${label}: stationary standing Boxer after the trap still draws varied standing answers (${[...standKinds].join(', ')}, ${standHits} hits)`);
      let crouchHits = 0;
      for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
        const events = stepFight(f, idle({ down: true }));
        keepAlive(f);
        crouchHits += events.filter(event => event.type === 'hit' && event.target === f.targetSlot).length;
      }
      assert.ok(crouchHits >= 2, `${label}: crouching answers still land from carried state (${crouchHits} hits)`);
      f.session.dispose();

      // Warmup under the same launcher input still defends without collapsing but leaves a bigger opening for the player.
      const w = runLauncherPressure(seat, 'warmup', seed, 15);
      assert.ok(w.f.angelika.hp > 0, `${label.replace('street', 'warmup')}: Warmup still defends itself`);
      warmupTotals.boxerHpLeft += w.f.target.hp;
      warmupTotals.punishHits += w.punishHits;
      w.f.session.dispose();
    }

    // Correctly timed player punish still lands on Street and finds a much wider opening on Warmup.
    // Sustained close guard is also Back to Your Mark's public read cue (#1178): its catch links
    // the rival and releases at 230 px clearance (outside the script's 220 px Heavy threshold),
    // so open-window seconds and surviving player HP measure the usable opening alongside
    // per-seed punish hit floors rather than comparing aggregate Heavy counts across catches.
    let streetOpenSeconds = 0, warmupOpenSeconds = 0, streetPlayerHpLeft = 0, warmupPlayerHpLeft = 0;
    for (const seed of [7, 41]) {
      const s = runTimedPlayerPunish(seat, 'street', seed, 20);
      const w = runTimedPlayerPunish(seat, 'warmup', seed, 20);
      assert.ok(s.playerHitsOnA >= 1, `${seat} seed ${seed}: a correctly timed player punish still lands on Street (${s.playerHitsOnA})`);
      assert.ok(w.playerHitsOnA >= 3, `${seat} seed ${seed}: Warmup's timed-punish opening lets several answers land (${w.playerHitsOnA})`);
      streetOpenSeconds += s.openSeconds; warmupOpenSeconds += w.openSeconds;
      streetPlayerHpLeft += s.pHp; warmupPlayerHpLeft += w.pHp;
    }
    assert.ok(warmupOpenSeconds > streetOpenSeconds && warmupPlayerHpLeft > streetPlayerHpLeft,
      `${seat}: Warmup leaves a larger readable opening for the timed player punish than Street (${warmupOpenSeconds.toFixed(2)}s/${warmupPlayerHpLeft} HP vs ${streetOpenSeconds.toFixed(2)}s/${streetPlayerHpLeft} HP)`);
  }
  assert.ok(warmupTotals.boxerHpLeft > streetTotals.boxerHpLeft && warmupTotals.punishHits < streetTotals.punishHits,
    `Warmup is more forgiving to the repeated-launcher player than Street (Boxer HP ${warmupTotals.boxerHpLeft} vs ${streetTotals.boxerHpLeft}, punishes ${warmupTotals.punishHits} vs ${streetTotals.punishHits})`);
});

test('the fallback closes in on foot and reopens after a retreat, and misses leave response windows', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const f = angelikaFight(seat, CLOSE);
    seedAngelika(f, 3);
    for (let i = 0; i < 30 && f.angelika.action === null; i++) stepFight(f);
    assert.ok(f.angelika.action, `${seat}: the exchange opens before the retreat`);
    // Let the action finish and then move the target beyond every reach.
    for (let i = 0; i < 300 && f.angelika.action !== null; i++) { keepAlive(f); stepFight(f); }
    keepAlive(f); f.angelika.action = null; f.angelika.stun = 0; f.angelika.reaction = null;
    const before = f.angelika.x;
    f.target.x = f.angelika.x + f.angelika.facing * FAR;
    f.target.facing = -f.angelika.facing as 1 | -1;
    f.target.action = null; f.target.reaction = null; f.target.stun = 0;
    let nextKind: string | null = null, walked = 0;
    for (let i = 0; i < 600 && nextKind === null; i++) {
      keepAlive(f);
      stepFight(f);
      const current = actionOf(f.angelika);
      if (current) nextKind = current.kind;
      else walked = Math.abs(f.angelika.x - before);
    }
    assert.ok(nextKind, `${seat}: the fallback closes the retreated gap and attacks again`);
    assert.ok(walked > 100, `${seat}: the fallback walked in on foot (${walked.toFixed(1)})`);
    f.session.dispose();
  }
});

test('a live Boxer-versus-Angelika replay reproduces the seeded policy decisions', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
  for (const seed of [7, 41]) {
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: seed });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'angelika-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    for (let i = 0; i < 1200; i++) {
      const input = idleFightInput();
      session.stepFrame(input);
      recorder.record(session.state, input);
    }
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'angelika-replay' });
    assert.deepEqual(replay.config.seeds, { p1: 7, p2: seed });
    assert.ok(replay.commands.some(command => command.actor === 'worker' && (CATALOG as readonly string[]).includes(command.kind)),
      `seed ${seed}: the recorded Angelika CPU starts her grounded kit`);
    const check = checkFightReplay(replay, { build: 'angelika-replay' });
    assert.equal(check.ok, true, `seed ${seed}: the live replay reproduces the seeded policy decisions (${check.mismatches.join('; ')})`);
    assert.deepEqual(check.mismatches, []);
    session.dispose();
  }
});

test('Warmup and Street saved-practice restores continue the same pending Angelika decisions and contacts', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = angelikaFight('p2', FAR, { difficulty, training: true });
    seedAngelika(f, 7);
    // Save while an action is still live and its execution/outcome is pending.
    for (let i = 0; i < 900 && f.angelika.action === null; i++) { keepAlive(f); stepFight(f); }
    assert.ok(f.angelika.action, `${difficulty}: the policy has started a pending action`);
    for (let i = 0; i < 3; i++) { keepAlive(f); stepFight(f); }
    const memory = f.state.angelika.p2;
    assert.ok(memory.liveExec > 0 && f.angelika.action !== null, `${difficulty}: the saved moment holds a pending execution`);
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    assert.deepEqual(snapshot.state.angelika, f.state.angelika, `${difficulty}: the file carries the live Angelika memory`);
    const restored = restoreTrainingSnapshot(snapshot);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const live: string[] = [], replay: string[] = [];
    const summarize = (fighter: Fighter, target: Fighter, state: Fight, side: 'live' | 'restored') => {
      const memory = side === 'live' ? state.angelika.p2 : restored.angelika.p2;
      const contacts = (state.events as FightEvent[]).filter(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss')
        .map(event => `${event.type}:${event.attack ?? ''}:${event.target}`).join(',');
      return `${fighter.action?.kind ?? ''}:${fighter.action?.exec ?? ''}:${fighter.x.toFixed(3)}:${target.hp}:${memory.attackPause.toFixed(4)}:${memory.heavyPause.toFixed(4)}:${memory.sweepPause.toFixed(4)}:${memory.shooStreak}:${memory.rngState}:${memory.threatExec}:${memory.threatSince.toFixed(4)}:${contacts}`;
    };
    for (let i = 0; i < 480; i++) {
      keepAlive(f);
      f.target.hp = f.target.maxHp; f.angelika.hp = f.angelika.maxHp;
      restored.player.hp = restored.player.maxHp; restored.worker.hp = restored.worker.maxHp;
      stepFight(f);
      restoredSession.stepFrame(idleFightInput());
      live.push(summarize(f.angelika, f.target, f.state, 'live'));
      replay.push(summarize(restored.worker, restored.player, restored, 'restored'));
    }
    assert.deepEqual(replay, live, `${difficulty}: restore continues the same policy decisions and contacts`);
    f.session.dispose();
    restoredSession.dispose();
  }
});

test('a saved moment with a pending cue observation continues the same guarded answer', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = angelikaFight('p2', CLOSE, { difficulty, training: true });
    // Human Boxer throws the readable high cue; save while Angelika's reaction episode is pending.
    const press = idle({}, [{ type: 'press', button: 'leadKick' }]);
    stepFight(f, press);
    for (let i = 0; i < 4 && f.state.angelika.p2.threatExec === 0; i++) { stepFight(f); }
    const memory = f.state.angelika.p2;
    assert.notEqual(memory.threatExec, 0, `${difficulty}: the cue episode is observed`);
    assert.equal(memory.threatDecided, false, `${difficulty}: the saved cue decision is still pending`);
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    const restored = restoreTrainingSnapshot(snapshot);
    assert.deepEqual(restored.angelika.p2, memory);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const live: string[] = [], replay: string[] = [];
    for (let i = 0; i < 80; i++) {
      stepFight(f);
      restoredSession.stepFrame(idleFightInput());
      const summarize = (fighter: Fighter, target: Fighter, state: Fight) => {
        const m = state.angelika.p2;
        return `${fighter.blocking}:${fighter.crouch}:${target.hp}:${m.threatExec}:${m.threatDecided}:${m.threatRespond}:${m.cueDecisions}`;
      };
      live.push(summarize(f.angelika, f.target, f.state));
      replay.push(summarize(restored.worker, restored.player, restored));
    }
    assert.deepEqual(replay, live, `${difficulty}: restore continues the pending cue answer`);
    f.session.dispose();
    restoredSession.dispose();
  }
});

test('default Angelika training dummies stay passive while the cpu recipe runs the policy', () => {
  for (const dummy of ['idle', 'guard', 'after-hit'] as const) {
    const fight = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, dummy);
    const session = sessionOf(fight);
    const startX = fight.worker.x;
    for (let i = 0; i < 240; i++) session.stepFrame(idleFightInput());
    assert.equal(fight.worker.action, null, `${dummy}: the default Angelika dummy starts no action`);
    assert.equal(fight.worker.x, startX, `${dummy}: the default Angelika dummy stays on its mark`);
    session.dispose();
  }
  const cpu = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu');
  const cpuSession = sessionOf(cpu);
  for (let i = 0; i < 1200 && cpu.worker.action === null; i++) cpuSession.stepFrame(idleFightInput());
  assert.ok(cpu.worker.action && (CATALOG as readonly string[]).includes(cpu.worker.action.kind), 'the cpu dummy runs the named Angelika policy');
  cpuSession.dispose();
});

test('the service Story seat, either CPU Versus seat and active Free Practice run the named policy', () => {
  // The released service Story chapter stages Angelika in the dressing room;
  // the same registry encounter identity drives the named policy.
  const story = stageById('service');
  assert.equal(story.encounter?.kind, 'fight');
  assert.equal(story.encounter?.arena, 'dressing-room');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Анжелика', character: 'angelika', arena: 'dressing-room' },
    'the public service chapter stages the released Angelika (#1090)');
  for (const seat of ['p1', 'p2'] as const) {
    const f = roundFixture(seat, 'street', 7);
    let storyStart: string | null = null;
    for (let i = 0; i < 600 && storyStart === null; i++) {
      stepFight(f, idleFightInput());
      storyStart = f.angelika.action?.kind ?? null;
    }
    assert.ok(storyStart && (CATALOG as readonly string[]).includes(storyStart as AngelikaAttack),
      `the service Story registry route runs the named Angelika policy on seat ${seat} (${storyStart})`);
    f.session.dispose();
  }

  // Versus against CPU: seat p2 behind the shared round contract.
  const round = createPvPRound({ p1: 'boxer', p2: 'angelika', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 300 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(versus.phase, 'fighting');
  let versusStart: string | null = null;
  for (let i = 0; i < 600 && versusStart === null; i++) {
    round.stepCpuRound(idleFightInput());
    versusStart = versus.worker.action?.kind ?? null;
  }
  assert.ok(versusStart && (CATALOG as readonly string[]).includes(versusStart as AngelikaAttack), `Versus CPU runs the named Angelika policy (${versusStart})`);
  assert.equal(versus.match.p2, 'angelika');
  round.dispose();

  // Active Free Practice CPU dummy: the staged Angelika answers through the same policy.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu');
  const practiceSession = sessionOf(practice);
  let practiceStart: string | null = null;
  for (let i = 0; i < 1200 && practiceStart === null; i++) {
    practiceSession.stepFrame(idleFightInput());
    practiceStart = practice.worker.action?.kind ?? null;
  }
  assert.ok(practiceStart && (CATALOG as readonly string[]).includes(practiceStart as AngelikaAttack), `active Free Practice CPU runs the named Angelika policy (${practiceStart})`);
  practiceSession.dispose();
});

test('the production Story dressing-room fight threatens an idle player and allows defense, retaliation and win progress (#1170)', () => {
  const story = stageById('service');
  const encounter = story.encounter;
  assert.ok(encounter?.kind === 'fight' && encounter.character === 'angelika' && encounter.arena === 'dressing-room');
  assert.equal(ARENAS.resolveFor('story', encounter.arena).id, 'dressing-room');
  const match: MatchConfig = { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } };
  const openStory = (): { state: Fight; session: FightSession } => {
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    Object.assign(state.player, { x: 700, y: 0, vy: 0, facing: 1 });
    Object.assign(state.worker, { x: 1100, y: 0, vy: 0, facing: -1 });
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    return { state, session };
  };

  // Idle player: the policy closes in and scores on the idle Boxer.
  const idleRun = openStory();
  for (let i = 0; i < 120 * 8; i++) idleRun.session.stepFrame(idleFightInput());
  assert.ok(idleRun.state.player.hp < idleRun.state.player.maxHp,
    `the Story CPU threatens an idle player (${idleRun.state.player.hp}/${idleRun.state.player.maxHp})`);
  idleRun.session.dispose();

  // Player defense: held low guard legally blocks her grounded kit without HP loss.
  const guardRun = openStory();
  let guardBlocks = 0;
  for (let i = 0; i < 120 * 10; i++) {
    guardRun.session.stepFrame(idle({ down: true, block: true }));
    guardBlocks += (guardRun.state.events as FightEvent[]).filter(event => event.type === 'block' && event.target === 'player').length;
  }
  // Back to Your Mark (#1178) is the documented command catch that takes a
  // held guard; every other hit through the low guard would be a defect.
  const guardHits = (guardRun.state.events as FightEvent[]).length;
  assert.ok(guardBlocks >= 2, `the player low guard blocks repeated Story offense (${guardBlocks} blocks)`);
  assert.ok(guardRun.state.player.hp >= guardRun.state.player.maxHp - 12 * 3,
    `only the command catch gets through a held guard (${guardRun.state.player.hp}/${guardRun.state.player.maxHp})`);
  void guardHits;
  guardRun.session.dispose();

  // Retaliate and progress: adaptive keyboard-equivalent inputs hit her back, win the round and reach the win state.
  const fightRun = openStory();
  const { state, session } = fightRun;
  for (let i = 0; i < 120 * 40 && state.phase !== 'win' && state.phase !== 'loss'; i++) {
    const gap = Math.abs(state.worker.x - state.player.x);
    const toward = state.worker.x > state.player.x ? { right: true } : { left: true };
    const threaten = !!state.worker.action;
    const held: Partial<Record<'left' | 'right' | 'down' | 'up' | 'block', boolean>> = {};
    const events: FightInput['events'][number][] = [];
    if (gap > 150) Object.assign(held, toward);
    if (threaten) {
      held.block = true;
      if (state.worker.action && moves[state.worker.action.kind].level === 'low') held.down = true;
    }
    if (!threaten && gap <= 150 && !state.player.action) events.push({ type: 'press', button: 'light' });
    session.stepFrame(idle(held, events));
  }
  assert.equal(state.phase, 'win', `the player can retaliate and win the Story fight (phase ${state.phase}, worker HP ${state.worker.hp}, player HP ${state.player.hp})`);
  assert.equal(state.worker.hp, 0);
  assert.ok(state.player.hp > 0);
  session.dispose();
});

test('the launcher counterplay stays deterministic across live replay and mid-answer saved moments (#1170)', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
  const BUILD = 'angelika-launcher-replay';
  const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 11 });
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  const spamSample = (tick: number): FightInput => {
    const gap = Math.abs(session.state.worker.x - session.state.player.x);
    if (gap > 193) {
      const dir = session.state.worker.x > session.state.player.x ? 'right' : 'left';
      return idle({ [dir]: true });
    }
    return idle({ down: true }, tick % 40 === 0 ? [{ type: 'press', button: 'heavy' }] : []);
  };
  for (let i = 0; i < 1200; i++) {
    const input = spamSample(i);
    session.stepFrame(input);
    recorder.record(session.state, input);
  }
  assert.ok(session.state.worker.hp > 0, 'the recorded run completes with Angelika standing');
  const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
  const replay = parseFightReplay(text, { build: BUILD });
  assert.ok(replay.commands.some(command => command.actor === 'worker' && (CATALOG as readonly string[]).includes(command.kind)),
    'the replay contains her counter/punish normals');
  const check = checkFightReplay(replay, { build: BUILD });
  assert.equal(check.ok, true, `replay reproduces launcher counterplay decisions (${check.mismatches.join('; ')})`);
  session.dispose();

  // Save mid-defense with a live counter/punish action and continue the exact launcher input on both copies.
  const f = angelikaFight('p2', 190, { training: true });
  seedAngelika(f, 7);
  let tick = 0;
  for (; tick < 240 && !(f.state.angelika.p2.liveExec > 0 && f.angelika.action); tick++) {
    stepFight(f, idle({ down: true }, tick % 40 === 0 ? [{ type: 'press', button: 'heavy' }] : []));
  }
  assert.ok(f.angelika.action && f.state.angelika.p2.liveExec > 0, 'saved while a counter/punish action is live');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.deepEqual(snapshot.state.angelika, f.state.angelika);
  const restored = restoreTrainingSnapshot(snapshot);
  const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
  const summarize = (state: Fight, fighter: Fighter): string => JSON.stringify({
    action: fighter.action ? { kind: fighter.action.kind, time: fighter.action.time, exec: fighter.action.exec, result: fighter.action.result ?? null } : null,
    x: fighter.x, y: fighter.y, hp: fighter.hp, guard: fighter.guard, blocking: fighter.blocking, crouch: fighter.crouch,
    stun: fighter.stun, reaction: fighter.reaction, memory: state.angelika.p2,
  });
  const live: string[] = [], replayLines: string[] = [];
  for (let i = 0; i < 240; i++) {
    const sample = idle({ down: true }, (tick + i) % 40 === 0 ? [{ type: 'press', button: 'heavy' }] : []);
    stepFight(f, sample);
    restoredSession.stepFrame(sample);
    live.push(summarize(f.state, f.angelika));
    replayLines.push(summarize(restored, restored.worker));
  }
  assert.deepEqual(replayLines, live, 'saved moment continues the same launcher defense and punish decisions');
  f.session.dispose();
  restoredSession.dispose();
});
