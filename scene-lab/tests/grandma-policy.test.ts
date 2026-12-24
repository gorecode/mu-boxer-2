import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, hasNamedPolicy, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { hasAiProfile } from '../src/fight/character.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_CROUCH_ATTACKS, GRANDMA_POLICY_ABILITIES, GRANDMA_POLICY_PATHS, GRANDMA_QUEUE_MAX_GAP,
  GRANDMA_QUEUE_MIN_GAP, GRANDMA_TICKET_MAX_GAP, GRANDMA_TICKET_MIN_GAP, grandmaPacing, grandmaReaches,
  type GrandmaAttack, type GrandmaPacingProfile,
} from '../src/fight/grandma-brain.ts';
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
const CLOSE = 145;
const FAR = 520;
const ALL_ATTACKS: readonly GrandmaAttack[] = GRANDMA_ATTACKS;
const CROUCHED = GRANDMA_CROUCH_ATTACKS;
const SPEC_ATTACKS: readonly GrandmaAttack[] = ['grandmaTicket', 'grandmaQueue'];
const HEAVY: readonly GrandmaAttack[] = ['grandmaDoublePalm', 'grandmaLowRise'];

type Stance = 'stand' | 'crouch' | 'guard';

/** Read the live action without the narrow control-flow view of one loop. */
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  grandma: Fighter;
  target: Fighter;
  targetSlot: 'player' | 'worker';
}

function idle(held: Partial<FightInput['held']> = {}, events: FightInput['events'] = []): FightInput {
  return { held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false };
}

function stanceInput(stance: Stance): FightInput {
  return stance === 'crouch' ? idle({ down: true }) : stance === 'guard' ? idle({ block: true }) : idle();
}

/** A live fight under the production Grandma policy; the opposing Boxer is human and takes only the staged sample. */
function grandmaFight(seat: Seat, gap: number, options: {
  difficulty?: Difficulty;
  onLeft?: boolean;
  casterX?: number;
  training?: boolean;
  registry?: FighterRegistry;
  id?: string;
} = {}): Fixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slot = seatSlot[seat], targetSlot = seatSlot[opponentSeat(seat)];
  const grandma = state[slot], target = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  grandma.x = options.casterX ?? (onLeft ? 400 : 1000);
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, seat, grandma, target, targetSlot };
}

function stepFight(f: Fixture, sample: FightInput = idle(), pinGap?: number): readonly FightEvent[] {
  if (pinGap !== undefined && f.target.action === null && f.target.reaction === null && f.grandma.action === null) {
    f.target.x = f.grandma.x + f.grandma.facing * pinGap;
    f.target.facing = -f.grandma.facing as 1 | -1;
  }
  if (f.seat === 'p2') f.session.stepFrame(sample);
  else f.session.stepRound({ p1: idleFightInput(), p2: sample });
  return [...(f.state.events as FightEvent[])];
}

function seedGrandma(f: Fixture, seed: number): void {
  const memory = f.state.grandma[f.seat];
  memory.seed = seed;
  memory.rngState = seed;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
  f.grandma.hp = f.grandma.maxHp;
}

function withoutGrants(id: string, dropped: readonly VoluntaryAbility[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !dropped.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

interface Witness {
  readonly kind: GrandmaAttack;
  readonly stance: Stance;
  readonly gap: number;
  readonly crouched: boolean;
  readonly seed?: number;
  readonly hand?: 'jab' | 'cross';
}

/**
 * One legal authored setup per move of Grandma's kit. Every seeded opening is a
 * legal per-round memory state; the specials sit in their measured contact
 * corridors, the crouching clips hold Down and the far palm follows the shared
 * hand alternation. No action is hand-staged.
 */
const WITNESSES: readonly Witness[] = [
  { kind: 'grandmaNearPalm', stance: 'stand', gap: 145, crouched: false, seed: 0 },
  { kind: 'grandmaFarPalm', stance: 'stand', gap: 145, crouched: false, seed: 0, hand: 'cross' },
  { kind: 'grandmaDoublePalm', stance: 'stand', gap: 160, crouched: false, seed: 4 },
  { kind: 'grandmaScuff', stance: 'stand', gap: 145, crouched: false, seed: 6 },
  { kind: 'grandmaBoot', stance: 'stand', gap: 165, crouched: false, seed: 2 },
  { kind: 'grandmaLowRise', stance: 'crouch', gap: 145, crouched: true, seed: 0 },
  { kind: 'grandmaLowNudge', stance: 'crouch', gap: 145, crouched: true, seed: 1 },
  { kind: 'grandmaLowPalm', stance: 'crouch', gap: 145, crouched: true, seed: 2 },
  { kind: 'grandmaLowSweep', stance: 'crouch', gap: 145, crouched: true, seed: 12 },
  { kind: 'grandmaTicket', stance: 'stand', gap: 600, crouched: false, seed: 0 },
  { kind: 'grandmaQueue', stance: 'crouch', gap: 300, crouched: false, seed: 0 },
];

function stageWitness(f: Fixture, witness: Witness): FightInput {
  if (witness.seed !== undefined) seedGrandma(f, witness.seed);
  if (witness.hand) seatRuntime(f.state, f.seat).lightHand = witness.hand;
  if (witness.stance === 'crouch') f.target.crouch = true;
  if (witness.stance === 'guard') f.target.blocking = true;
  return stanceInput(witness.stance);
}

test('the named Grandma policy declares both seats and the complete authored kit', () => {
  assert.deepEqual([...fighterAttackGrants('grandma')], [...ALL_ATTACKS]);
  assert.equal(FIGHTERS.descriptor('grandma').policy, 'grandma');
  assert.equal(hasNamedPolicy('grandma'), true);
  assert.equal(hasAiProfile('grandma'), true, 'the released Grandma names her own CPU brain');
  assert.equal(fighterPubliclyPickable('grandma'), true, 'the released Grandma joins the public pickers (#1020)');
  assert.deepEqual(FIGHTERS.descriptor('grandma').publication, { state: 'released' });

  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.deepEqual(policyPaths('grandma', 'p2'), GRANDMA_POLICY_PATHS);
  assert.deepEqual(policyAbilities('grandma', 'p1'), GRANDMA_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('grandma', 'p2'), GRANDMA_POLICY_ABILITIES);
  for (const kind of ALL_ATTACKS) assert.ok(GRANDMA_POLICY_ABILITIES.includes(kind), `${kind} is reachable by the policy`);
  for (const kind of CROUCHED) assert.deepEqual(GRANDMA_POLICY_PATHS.find(path => path.at(-1) === kind), ['crouch', kind],
    `${kind} declares its held-crouch prerequisite`);
  for (const kind of SPEC_ATTACKS) assert.deepEqual(GRANDMA_POLICY_PATHS.find(path => path.at(-1) === kind), [kind],
    `${kind} stays a standalone committed special`);
  assert.equal(seatCanScore('grandma', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('grandma', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [],
    'every scoring grant of every named policy has a complete installed route');

  const warmup = grandmaPacing('warmup'), street = grandmaPacing('street');
  assert.ok(warmup.neutralGap > street.neutralGap, 'Warmup leaves the longer readable response window');
  assert.ok(warmup.burstYield > street.burstYield);
  assert.ok(warmup.heavyYield > street.heavyYield);
  assert.ok(warmup.sweepYield > street.sweepYield);
  assert.ok(warmup.specialYield > street.specialYield);
  for (const key of ['neutralGap', 'burstYield', 'guardYieldAfter', 'heavyYield', 'sweepYield', 'specialYield'] as const) {
    assert.ok(warmup[key] > 0 && street[key] > 0, `${key} is a real readable timing on both difficulties`);
  }
  const reach = grandmaReaches({ moves } as unknown as Parameters<typeof grandmaReaches>[0]);
  assert.ok(reach.scuff < reach.nearPalm && reach.nearPalm < reach.boot && reach.boot < reach.farPalm && reach.farPalm < reach.doublePalm,
    'the standing kit fills ordered reach bands from the low scuff to the committed double palm');
  assert.ok(reach.lowRise < reach.lowSweep && reach.lowSweep < reach.lowNudge && reach.lowNudge < reach.lowPalm,
    'the crouching kit fills ordered reach bands from the short rise to the long low palm');
  assert.ok(GRANDMA_QUEUE_MIN_GAP < GRANDMA_QUEUE_MAX_GAP && GRANDMA_TICKET_MIN_GAP < GRANDMA_TICKET_MAX_GAP);
  assert.ok(GRANDMA_QUEUE_MAX_GAP < GRANDMA_TICKET_MAX_GAP, 'the queue owns the short band and the ticket the ranged corridor');
});

test('the production policy starts each move from a legal setup on both seats and facings and reaches contact', () => {
  for (const witness of WITNESSES) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = grandmaFight(seat, witness.gap, { onLeft });
        const sample = stageWitness(f, witness);
        assert.equal(f.grandma.action, null, 'the witness enters idle before the policy starts');
        assert.equal(f.state.actionSeq, 0, 'no action is staged before the policy step');
        for (let i = 0; i < 90 && actionOf(f.grandma) === null; i++) stepFight(f, sample);
        const started = actionOf(f.grandma);
        assert.ok(started, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the named policy starts the move`);
        assert.equal(started.kind, witness.kind, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the intended move starts`);
        assert.equal(started.exec, 1, `${witness.kind} ${seat}: one authorized execution id`);
        assert.equal(started.time, 0, `${witness.kind} ${seat}: the clip starts on its first step`);
        assert.equal(f.grandma.crouch, witness.crouched, `${witness.kind} ${seat}: the move starts from its valid stance`);
        // Run the started move to its single contact without staging another action.
        let contact: FightEvent | undefined;
        const isSpecial = SPEC_ATTACKS.includes(witness.kind);
        for (let i = 0; i < 240 && !contact; i++) {
          keepAlive(f);
          const events = stepFight(f, sample);
          contact = events.find(event => isSpecial
            ? event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.owner === seatSlot[f.seat]
            : event.type === 'hit' && event.attack === witness.kind) as FightEvent | undefined;
        }
        assert.ok(contact, `${witness.kind} ${seat} ${onLeft ? 'left' : 'right'}: the started move reaches its legal contact`);
        assert.equal(contact!.target, f.targetSlot, `${witness.kind} ${seat}: the contact lands on the opposing seat`);
        if (isSpecial) assert.equal(contact!.projectile!.outcome, 'body', `${witness.kind} ${seat}: the unguarded target takes the clean contact`);
        f.session.dispose();
      }
    }
  }
});

test('an unavailable grant or contact opportunity refuses the inaccessible move without inventing a start', () => {
  // Missing crouch grant: the crouching target never opens a crouch or a crouching move,
  // while the granted standing kit still answers.
  const noCrouch = withoutGrants('grandma-no-crouch', ['crouch']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, CLOSE, { registry: noCrouch, id: 'grandma-no-crouch' });
    const started = new Set<string>();
    for (let i = 0; i < 900; i++) {
      keepAlive(f);
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.grandma.crouch, false, `${seat}: no crouch without the grant`);
      if (f.grandma.action) started.add(f.grandma.action.kind);
    }
    assert.equal([...started].some(kind => (CROUCHED as readonly string[]).includes(kind)), false, `${seat}: no crouching move starts without crouch`);
    assert.equal([...started].some(kind => !(CROUCHED as readonly string[]).includes(kind)), true, `${seat}: the standing kit still answers`);
    f.session.dispose();
  }

  // Missing the sweep grant: every crouching seed still draws the granted crouching kit and never invents the sweep.
  const noSweep = withoutGrants('grandma-no-sweep', ['grandmaLowSweep']);
  for (const seat of ['p1', 'p2'] as const) {
    const kinds = new Set<GrandmaAttack>();
    for (let seed = 0; seed < 16; seed++) {
      const f = grandmaFight(seat, CLOSE, { registry: noSweep, id: 'grandma-no-sweep' });
      seedGrandma(f, seed);
      f.target.crouch = true;
      for (let i = 0; i < 60 && f.grandma.action === null; i++) stepFight(f, idle({ down: true }));
      if (f.grandma.action) kinds.add(f.grandma.action.kind as GrandmaAttack);
      f.session.dispose();
    }
    assert.equal(kinds.has('grandmaLowSweep'), false, `${seat}: a missing sweep grant never invents the sweep`);
    assert.ok([...kinds].some(kind => CROUCHED.includes(kind)), `${seat}: the granted crouching kit still answers`);
  }

  // Missing the queue grant at its band: the granted ticket answers instead and the queue never starts.
  const noQueue = withoutGrants('grandma-no-queue', ['grandmaQueue']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 300, { registry: noQueue, id: 'grandma-no-queue' });
    for (let i = 0; i < 30 && f.grandma.action === null; i++) stepFight(f);
    assert.equal(f.grandma.action?.kind, 'grandmaTicket', `${seat}: the granted ranged ticket answers the missing queue`);
    f.session.dispose();
  }

  // Missing the ticket, the trolley and the walk grant at range: the seat starts nothing and stays rooted.
  const noTicketNoWalk = withoutGrants('grandma-no-ticket-walk', ['grandmaTicket', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'walk']);
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 600, { registry: noTicketNoWalk, id: 'grandma-no-ticket-walk' });
    const startX = f.grandma.x;
    for (let i = 0; i < 420; i++) {
      stepFight(f);
      assert.equal(f.grandma.action, null, `${seat}: no out-of-reach or ungranted move starts`);
      assert.equal(f.grandma.x, startX, `${seat}: no movement without the walk grant`);
    }
    f.session.dispose();
  }

  // A downed target is not attacked even at point-blank reach.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, CLOSE);
    for (let i = 0; i < 240; i++) {
      f.target.reaction = 'down'; f.target.stun = 5; f.target.y = 0;
      stepFight(f, idle({ down: true }), CLOSE);
      assert.equal(f.grandma.action, null, `${seat}: a downed target is not attacked`);
      assert.equal(f.grandma.crouch, false, `${seat}: the unavailable-target wait releases the crouch`);
    }
    f.session.dispose();
  }

  // One live ticket per owner: an expired special pause with the flight still live cannot open a second cast.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 600);
    for (let i = 0; i < 30 && actionOf(f.grandma) === null; i++) stepFight(f);
    assert.equal(f.grandma.action?.kind, 'grandmaTicket', `${seat}: the ticket cast starts`);
    let spawns = 0;
    for (let i = 0; i < 240 && (f.grandma.action !== null || f.state.ticket.active.length === 0); i++) {
      const events = stepFight(f);
      spawns += events.filter(event => event.type === 'projectile' && event.projectile.owner === seatSlot[f.seat] && event.projectile.phase === 'spawn').length;
    }
    assert.equal(f.state.ticket.active.length, 1, `${seat}: one ticket is live`);
    assert.equal(spawns, 1, `${seat}: the cast released exactly one ticket`);
    const memory = f.state.grandma[f.seat];
    memory.attackPause = 0; memory.specialPause = 0;
    for (let i = 0; i < 10 && f.state.ticket.active.length > 0; i++) {
      const events = stepFight(f);
      spawns += events.filter(event => event.type === 'projectile' && event.projectile.owner === seatSlot[f.seat] && event.projectile.phase === 'spawn').length;
      assert.notEqual(f.grandma.action?.kind, 'grandmaTicket', `${seat}: a second ticket never starts behind the live flight`);
    }
    assert.equal(spawns, 1, `${seat}: the live flight stays the only ticket`);
    f.session.dispose();
  }
});

test('the production policy walks in from outside every reach and never starts before genuine contact range', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = grandmaFight(seat, 1100, { onLeft, casterX: onLeft ? 230 : 1370 });
      const startX = f.grandma.x;
      let firstAttackGap: number | null = null, firstKind: string | null = null;
      for (let i = 0; i < 1200 && firstAttackGap === null; i++) {
        stepFight(f);
        if (f.grandma.action) {
          firstAttackGap = Math.abs(f.target.x - f.grandma.x);
          firstKind = f.grandma.action.kind;
        }
      }
      assert.ok(firstAttackGap !== null, `${seat} ${onLeft ? 'left' : 'right'}: the policy closes the staged distance and opens an exchange`);
      assert.ok(Math.abs(f.grandma.x - startX) > 40, `${seat} ${onLeft ? 'left' : 'right'}: the CPU walked in on foot`);
      assert.ok(firstAttackGap! <= GRANDMA_TICKET_MAX_GAP + 1, `${seat}: the first attack starts inside a declared reach (${firstAttackGap})`);
      assert.equal(firstKind, 'grandmaTicket', `${seat} ${onLeft ? 'left' : 'right'}: the standing target opens the ranged ticket corridor`);
      f.session.dispose();

      // Without the walk grant the seat cannot close an out-of-reach distance and starts nothing.
      const fixed = withoutGrants('grandma-rooted', ['walk']);
      const rooted = grandmaFight(seat, 1100, { onLeft, casterX: onLeft ? 230 : 1370, registry: fixed, id: 'grandma-rooted' });
      const x = rooted.grandma.x;
      for (let i = 0; i < 420; i++) {
        stepFight(rooted);
        assert.equal(rooted.grandma.action, null, `${seat}: a rooted out-of-reach seat starts nothing`);
        assert.equal(rooted.grandma.x, x);
      }
      rooted.session.dispose();
    }
  }
});

test('the policy uses the queue and ticket in their real corridors without cycling them', () => {
  // The queue spacing barrier answers a crouching target beyond the crouching melee reach.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 300);
    f.target.crouch = true;
    const events: FightEvent[] = [];
    for (let i = 0; i < 30 && actionOf(f.grandma) === null; i++) events.push(...stepFight(f, idle({ down: true })));
    assert.equal(f.grandma.action?.kind, 'grandmaQueue', `${seat}: the queue answers the crouching target in its corridor`);
    for (let i = 0; i < 120 && !events.some(event => event.type === 'projectile' && event.projectile.phase === 'contact'); i++) {
      keepAlive(f);
      events.push(...stepFight(f, idle({ down: true })));
    }
    assert.ok(events.some(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.owner === seatSlot[f.seat]),
      `${seat}: the queue barrier reaches the crouching target inside its band`);
    f.session.dispose();
  }
  // The ticket passes over a crouching target and only claims a standing one.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 600);
    const memory = f.state.grandma[f.seat];
    f.target.crouch = true;
    for (let i = 0; i < 30; i++) stepFight(f, idle({ down: true }));
    assert.notEqual(f.grandma.action?.kind, 'grandmaTicket', `${seat}: the ticket does not start over a crouching target`);
    assert.equal(f.state.ticket.active.length + (f.state.ticket.pending[seat === 'p1' ? 'player' : 'worker'] ? 1 : 0), 0);
    memory.specialPause = 0;
    f.session.dispose();
  }
  // A shared special pause blocks both specials after one finishes, so alternating them cannot lock a defender.
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = grandmaFight('p2', 300, { difficulty });
    for (let i = 0; i < 30 && actionOf(f.grandma) === null; i++) stepFight(f);
    assert.ok(f.grandma.action && SPEC_ATTACKS.includes(f.grandma.action.kind as GrandmaAttack), `${difficulty}: a special opens in the corridor`);
    for (let i = 0; i < 240 && f.grandma.action !== null; i++) stepFight(f);
    const pause = grandmaPacing(difficulty).specialYield;
    assert.ok(f.state.grandma.p2.specialPause > pause - 0.05, `${difficulty}: the finished special charges the shared reuse pause`);
    const startedDuringPause = new Set<string>();
    for (let i = 0; i < Math.floor(pause * 120) - 6; i++) {
      keepAlive(f);
      stepFight(f);
      if (f.grandma.action) startedDuringPause.add(f.grandma.action.kind);
    }
    assert.equal([...startedDuringPause].some(kind => SPEC_ATTACKS.includes(kind as GrandmaAttack)), false,
      `${difficulty}: the partner special cannot start during the shared reuse pause`);
    f.session.dispose();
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
  f.grandma.x = 600; f.target.x = f.grandma.x + f.grandma.facing * gap;
  f.target.facing = -f.grandma.facing as 1 | -1;
  for (const fighter of [f.grandma, f.target]) {
    Object.assign(fighter, { action: null, reaction: null, stun: 0, y: 0, vy: 0, knockback: 0, velocity: 0, walk: null, blocking: false, crouch: false, hurt: 0, invulnerable: 0 });
  }
}

function runCue(f: Fixture, cue: 'high' | 'low'): CueResult {
  freeFighters(f, CLOSE);
  const memory = f.state.grandma[f.seat];
  memory.attackPause = 0.6;
  const result: CueResult = { guard: null, blocked: false, punishKind: null, punishDuringRecovery: false, punishHit: false, remainingPause: 0 };
  const cueButton = cue === 'high' ? 'leadKick' as const : 'light' as const;
  const cueMove = cue === 'high' ? 'leadKick' : 'low';
  let lastExec = 0;
  for (let tick = 0; tick < 300; tick++) {
    const held = cue === 'low' && tick < 6 ? { down: true } : {};
    const sample = idle(held, tick === 0 ? [{ type: 'press', button: cueButton }] : []);
    const events = stepFight(f, sample);
    if (f.grandma.blocking) result.guard = f.grandma.crouch ? 'low' : 'high';
    if (events.some(event => event.type === 'block' && event.attack === cueMove)) result.blocked = true;
    if (f.grandma.action && f.grandma.action.exec !== lastExec) {
      lastExec = f.grandma.action.exec ?? 0;
      const targetAction = f.target.action;
      if (targetAction) {
        const move = moves[targetAction.kind];
        result.punishDuringRecovery = targetAction.time > move.windup + move.active + 1e-9;
        result.remainingPause = memory.attackPause;
      }
      result.punishKind = f.grandma.action.kind;
    }
    if (events.some(event => event.type === 'hit' && ALL_ATTACKS.includes(event.attack as GrandmaAttack))) result.punishHit = true;
    if (result.blocked && result.punishHit) break;
  }
  return result;
}

function waitSettled(f: Fixture, gap: number): void {
  for (let i = 0; i < 420; i++) {
    const memory = f.state.grandma[f.seat];
    memory.attackPause = 0.6;
    keepAlive(f);
    const free = f.grandma.action === null && f.target.action === null && f.target.reaction === null && f.grandma.reaction === null
      && f.target.stun <= 0 && f.grandma.stun <= 0;
    if (free) { freeFighters(f, gap); return; }
    stepFight(f, idle(), gap);
  }
  assert.fail('the exchange never settled');
}

test('the production policy answers readable high and low cues and punishes a repeated mistake on both seats', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = grandmaFight(seat, CLOSE, { difficulty, onLeft });
        const high = runCue(f, 'high');
        assert.equal(high.guard, 'high', `${difficulty} ${seat} ${onLeft}: the standing guard answers the readable high cue`);
        assert.equal(high.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer lead kick is blocked`);
        assert.equal(f.grandma.hp, f.grandma.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded cue costs no health`);
        assert.ok(high.punishKind, `${difficulty} ${seat} ${onLeft}: the recovering mistake is answered`);
        assert.equal(high.punishDuringRecovery, true, `${difficulty} ${seat} ${onLeft}: the answer starts inside the recovery`);
        assert.equal(high.punishHit, true, `${difficulty} ${seat} ${onLeft}: the punish lands on the Boxer`);

        waitSettled(f, CLOSE);
        const low = runCue(f, 'low');
        assert.equal(low.guard, 'low', `${difficulty} ${seat} ${onLeft}: the crouching low guard answers the readable low cue`);
        assert.equal(low.blocked, true, `${difficulty} ${seat} ${onLeft}: the Boxer low strike is blocked`);
        assert.equal(f.grandma.hp, f.grandma.maxHp, `${difficulty} ${seat} ${onLeft}: the guarded low costs no health`);
        assert.ok(low.punishKind && low.punishHit, `${difficulty} ${seat} ${onLeft}: the recovering low mistake is punished`);
        f.session.dispose();
      }
    }
  }

  // A repeated mistake is still punished on every attempt after the first exchange.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = grandmaFight(seat, CLOSE, { difficulty });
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
    const f = grandmaFight('p2', CLOSE);
    seedGrandma(f, seed);
    const sample = setup(f);
    for (let i = 0; i < 60 && f.grandma.action === null; i++) stepFight(f, sample);
    assert.ok(f.grandma.action, `seed ${seed} opens an exchange`);
    kinds.add(f.grandma.action!.kind);
    f.session.dispose();
  }
  return kinds;
}

test('several seeded rounds vary their opener across the standing and crouching kits', () => {
  const seeds = Array.from({ length: 16 }, (_, i) => i);
  const standing = firstOpenings(() => idle(), seeds);
  assert.deepEqual([...standing].sort(), ['grandmaBoot', 'grandmaDoublePalm', 'grandmaNearPalm', 'grandmaScuff'].sort(),
    'the close standing field opens with every standing family across seeds; the far palm follows the near hand on the next Light');
  const crouching = firstOpenings(f => { f.target.crouch = true; return idle({ down: true }); }, seeds);
  assert.deepEqual([...crouching].sort(), ['grandmaLowNudge', 'grandmaLowPalm', 'grandmaLowRise', 'grandmaLowSweep'].sort(),
    'the crouching answer opens with every crouching move across seeds');
});

test('sustained Warmup and Street encounters walk in, score, and leave readable response windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing: GrandmaPacingProfile = grandmaPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      // A stationary standing player: the CPU opens from range, approaches,
      // scores repeatedly and keeps a readable idle interval after every action.
      const idleTarget = grandmaFight(seat, FAR, { difficulty });
      const startX = idleTarget.grandma.x;
      const starts: string[] = [];
      const gaps: number[] = [];
      let lastExec: number | undefined, idleSeconds = 0, seenAction = false, scored = false;
      for (let tick = 0; tick < 120 * 12 && starts.length < 8; tick++) {
        keepAlive(idleTarget);
        const events = stepFight(idleTarget);
        scored ||= events.some(event => event.type === 'hit' && ALL_ATTACKS.includes(event.attack as GrandmaAttack))
          || events.some(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.outcome === 'body' && event.projectile.owner === seatSlot[idleTarget.seat]);
        if (idleTarget.grandma.action) {
          if (idleTarget.grandma.action.exec !== lastExec) {
            lastExec = idleTarget.grandma.action.exec;
            starts.push(idleTarget.grandma.action.kind);
            if (seenAction) gaps.push(idleSeconds);
            idleSeconds = 0;
          }
          seenAction = true;
        } else if (seenAction) idleSeconds += dt;
      }
      assert.ok(Math.abs(idleTarget.grandma.x - startX) > 80, `${difficulty} ${seat}: the CPU walks in toward the stationary player`);
      assert.equal(scored, true, `${difficulty} ${seat}: the stationary player is scored against`);
      assert.ok(starts.length >= 3, `${difficulty} ${seat}: several exchanges run (${starts.length})`);
      assert.ok(new Set(starts).size >= 2, `${difficulty} ${seat}: the exchange varies its actions (${[...new Set(starts)].join(', ')})`);
      assert.ok(starts.some(kind => SPEC_ATTACKS.includes(kind as GrandmaAttack)), `${difficulty} ${seat}: a special participates in its corridor (${starts.join(', ')})`);
      for (const gap of gaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: each finished action leaves its response window (${gap.toFixed(3)}s)`);
      idleTarget.session.dispose();

      // A held standing high guard: the low scuff goes under it and lands, so
      // the guard is not a free lock and the exchange still completes.
      const standingGuard = grandmaFight(seat, CLOSE, { difficulty });
      standingGuard.target.blocking = true;
      const guardEvents: FightEvent[] = [];
      for (let tick = 0; tick < 120 * 4; tick++) {
        keepAlive(standingGuard);
        guardEvents.push(...stepFight(standingGuard, idle({ block: true })));
      }
      assert.ok(guardEvents.some(event => event.type === 'hit' && event.attack === 'grandmaScuff'),
        `${difficulty} ${seat}: the standing low scuff lands under a held high guard`);
      standingGuard.session.dispose();

      // Repeatedly guarded offense: a held crouching guard turns the crouching
      // kit into blocks; the guarded streak draws the longer yield while the
      // observed windup stays readable.
      const guarded = grandmaFight(seat, CLOSE, { difficulty });
      const guardSample = idle({ down: true, block: true });
      guarded.target.crouch = true;
      const guardStarts: { kind: string; at: number }[] = [];
      const guardGaps: number[] = [];
      const windups: number[] = [];
      let blocks = 0, guardLastExec: number | undefined, guardIdle = 0, guardSeen = false;
      let currentStart = -1, currentKind: string | null = null, contactSeen = false;
      for (let tick = 0; tick < 120 * 16 && guardStarts.length < 7; tick++) {
        keepAlive(guarded);
        const events = stepFight(guarded, guardSample);
        const block = events.find(event => event.type === 'block' && ALL_ATTACKS.includes(event.attack as GrandmaAttack));
        if (block) {
          blocks += 1;
          if (!contactSeen && currentKind && currentStart >= 0 && ALL_ATTACKS.includes(currentKind as GrandmaAttack)) {
            const elapsed = (tick - currentStart) * dt;
            const move = moves[currentKind as GrandmaAttack];
            windups.push(elapsed);
            assert.ok(elapsed >= move.windup - 1e-9 && elapsed <= move.windup + move.active + dt + 1e-9,
              `${difficulty} ${seat}: the ${currentKind} block lands inside its active window (${elapsed.toFixed(3)}s)`);
            contactSeen = true;
          }
        }
        if (guarded.grandma.action) {
          if (guarded.grandma.action.exec !== guardLastExec) {
            guardLastExec = guarded.grandma.action.exec;
            guardStarts.push({ kind: guarded.grandma.action.kind, at: tick });
            if (guardSeen) guardGaps.push(guardIdle);
            guardIdle = 0; guardSeen = true;
            currentStart = tick; currentKind = guarded.grandma.action.kind; contactSeen = false;
          }
        } else if (guardSeen) guardIdle += dt;
      }
      assert.ok(windups.length >= 2, `${difficulty} ${seat}: the observed contacts keep their readable windups`);
      assert.ok(blocks >= 2, `${difficulty} ${seat}: the held low guard blocks the repeated offense (${blocks})`);
      assert.ok(guardStarts.length >= 4, `${difficulty} ${seat}: several guarded starts run`);
      for (const gap of guardGaps) assert.ok(gap >= pacing.neutralGap - 0.02, `${difficulty} ${seat}: a blocked offense leaves its window (${gap.toFixed(3)}s)`);
      assert.ok(guardGaps.some(gap => gap >= pacing.burstYield - 0.02), `${difficulty} ${seat}: the repeatedly guarded exchange yields longer (${Math.max(...guardGaps).toFixed(3)}s)`);
      const sweeps = guardStarts.filter(entry => entry.kind === 'grandmaLowSweep');
      for (let i = 1; i < sweeps.length; i++) {
        assert.ok(sweeps[i]!.at - sweeps[i - 1]!.at >= pacing.sweepYield * 120 - 2,
          `${difficulty} ${seat}: the sweep stays inside its reuse window`);
      }
      const heavies = guardStarts.filter(entry => HEAVY.includes(entry.kind as GrandmaAttack));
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
    { difficulty: 'warmup' as const, kind: 'grandmaNearPalm' as const, expected: grandmaPacing('warmup').neutralGap, gap: 145, seed: 0 },
    { difficulty: 'street' as const, kind: 'grandmaNearPalm' as const, expected: grandmaPacing('street').neutralGap, gap: 145, seed: 0 },
    { difficulty: 'street' as const, kind: 'grandmaDoublePalm' as const, expected: grandmaPacing('street').heavyYield, gap: 160, seed: 4 },
    { difficulty: 'street' as const, kind: 'grandmaLowSweep' as const, expected: grandmaPacing('street').sweepYield, gap: 145, seed: 12, crouch: true },
  ];
  for (const item of cases) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = grandmaFight(seat, item.gap, { difficulty: item.difficulty });
      seedGrandma(f, item.seed);
      if (item.crouch) f.target.crouch = true;
      const sample = item.crouch ? idle({ down: true }) : idle();
      for (let i = 0; i < 40 && f.grandma.action === null; i++) stepFight(f, sample);
      assert.equal(f.grandma.action?.kind, item.kind, `${item.difficulty} ${seat}: the staged miss opens with ${item.kind}`);
      const hp0 = f.target.hp;
      // The target steps out of reach before the active window: the committed clip whiffs.
      f.target.x = f.grandma.x + f.grandma.facing * 420;
      f.target.facing = -f.grandma.facing as 1 | -1;
      f.target.crouch = item.crouch === true;
      f.target.blocking = false;
      let missed = false, endedTick: number | null = null, nextKind: string | null = null, nextTick: number | null = null;
      for (let tick = 0; tick < 1200; tick++) {
        keepAlive(f);
        const events = stepFight(f, sample);
        if (events.some(event => event.type === 'miss' && (event.attack === item.kind || !event.attack))) missed = true;
        if (endedTick === null && f.grandma.action === null) endedTick = tick;
        else if (endedTick !== null && f.grandma.action) {
          nextKind = f.grandma.action.kind; nextTick = tick; break;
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
  // The ticket whiff charges the shared special response window before the next action.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 600);
    for (let i = 0; i < 30 && f.grandma.action === null; i++) stepFight(f);
    assert.equal(f.grandma.action?.kind, 'grandmaTicket', `${seat}: the ticket cast opens the miss case`);
    f.target.invulnerable = 99;
    let expired = false, endedTick: number | null = null, nextTick: number | null = null, clearedAt: number | null = null;
    for (let tick = 0; tick < 1200; tick++) {
      const events = stepFight(f);
      if (events.some(event => event.type === 'projectile' && event.projectile.phase === 'expire')) expired = true;
      if (clearedAt === null && expired) { f.target.invulnerable = 0; clearedAt = tick; }
      if (endedTick === null && f.grandma.action === null) endedTick = tick;
      else if (endedTick !== null && f.grandma.action) { nextTick = tick; break; }
    }
    assert.equal(expired, true, `${seat}: the invulnerable target lets the ticket expire unhit`);
    assert.ok(endedTick !== null && nextTick !== null, `${seat}: a fresh action follows the spent ticket`);
    const idleAfter = (nextTick! - endedTick!) * dt;
    const expected = grandmaPacing('street').specialYield;
    assert.ok(idleAfter >= expected - 0.02, `${seat}: the next action waits ${idleAfter.toFixed(3)}s for the ${expected}s special window`);
    f.session.dispose();
  }
});

test('a live Boxer-versus-Grandma replay reproduces the seeded policy decisions', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
  for (const seed of [7, 41]) {
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: seed });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'grandma-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    for (let i = 0; i < 1200; i++) {
      const input = idleFightInput();
      session.stepFrame(input);
      recorder.record(session.state, input);
    }
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'grandma-replay' });
    assert.deepEqual(replay.config.seeds, { p1: 7, p2: seed });
    assert.ok(replay.commands.some(command => command.actor === 'worker' && ALL_ATTACKS.includes(command.kind as GrandmaAttack)),
      `seed ${seed}: the recorded Grandma CPU starts a move of her kit`);
    const check = checkFightReplay(replay, { build: 'grandma-replay' });
    assert.equal(check.ok, true, `seed ${seed}: the live replay reproduces the seeded policy decisions (${check.mismatches.join('; ')})`);
    assert.deepEqual(check.mismatches, []);
    session.dispose();
  }
});

test('Warmup and Street saved-practice restores continue the same Grandma decisions and contacts', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = grandmaFight('p2', FAR, { difficulty, training: true });
    seedGrandma(f, 7);
    for (let i = 0; i < 300; i++) { keepAlive(f); stepFight(f); }
    const memory = f.state.grandma.p2;
    assert.ok(memory.rngState !== 7 || memory.burstUsed > 0 || memory.liveExec > 0 || f.grandma.x !== 1000 || f.grandma.action !== null,
      `${difficulty}: the policy has already stored its decision state`);
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    assert.deepEqual(snapshot.state.grandma, f.state.grandma, `${difficulty}: the file carries the live Grandma memory`);
    const restored = restoreTrainingSnapshot(snapshot);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const live: string[] = [], replay: string[] = [];
    const summarize = (fighter: Fighter, target: Fighter, state: Fight, side: 'live' | 'restored') => {
      const memory = side === 'live' ? state.grandma.p2 : restored.grandma.p2;
      const contacts = (state.events as FightEvent[]).filter(event => event.type === 'hit' || event.type === 'block' || event.type === 'projectile')
        .map(event => `${event.type}:${event.attack ?? event.projectile?.phase ?? ''}:${event.target}:${event.projectile?.outcome ?? ''}`).join(',');
      return `${fighter.action?.kind ?? ''}:${fighter.action?.exec ?? ''}:${fighter.x.toFixed(3)}:${target.hp}:${memory.attackPause.toFixed(4)}:${memory.heavyPause.toFixed(4)}:${memory.sweepPause.toFixed(4)}:${memory.specialPause.toFixed(4)}:${memory.rngState}:${contacts}`;
    };
    for (let i = 0; i < 480; i++) {
      keepAlive(f);
      f.target.hp = f.target.maxHp; f.grandma.hp = f.grandma.maxHp;
      restored.player.hp = restored.player.maxHp; restored.worker.hp = restored.worker.maxHp;
      stepFight(f);
      restoredSession.stepFrame(idleFightInput());
      live.push(summarize(f.grandma, f.target, f.state, 'live'));
      replay.push(summarize(restored.worker, restored.player, restored, 'restored'));
    }
    assert.deepEqual(replay, live, `${difficulty}: restore continues the same policy decisions and contacts`);
    f.session.dispose();
    restoredSession.dispose();
  }
});

test('default Grandma training dummies stay passive while the cpu recipe runs the policy', () => {
  for (const dummy of ['idle', 'guard', 'after-hit'] as const) {
    const fight = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, dummy);
    const session = sessionOf(fight);
    const startX = fight.worker.x;
    for (let i = 0; i < 240; i++) session.stepFrame(idleFightInput());
    assert.equal(fight.worker.action, null, `${dummy}: the default Grandma dummy starts no action`);
    assert.equal(fight.worker.x, startX, `${dummy}: the default Grandma dummy stays on its mark`);
    session.dispose();
  }
  const cpu = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu');
  const cpuSession = sessionOf(cpu);
  for (let i = 0; i < 600 && cpu.worker.action === null; i++) cpuSession.stepFrame(idleFightInput());
  assert.ok(cpu.worker.action && ALL_ATTACKS.includes(cpu.worker.action.kind as GrandmaAttack), 'the cpu dummy runs the named Grandma policy');
  cpuSession.dispose();
});

test('the released MFC Queue story route, Versus CPU and active Free Practice run the named policy', () => {
  const story = stageById('queue');
  assert.equal(story.encounter?.kind, 'fight');
  assert.equal(story.encounter?.arena, 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', 'mfc-queue').id, 'mfc-queue');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' },
    'the public Story queue stages the released Grandma (#1020)');
  const storyState = createFightState('street', false, { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.player.x = 430; storyState.player.facing = 1; storyState.worker.x = 430 + 520; storyState.worker.facing = -1;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  let storyStart: string | null = null;
  for (let i = 0; i < 120 && storyStart === null; i++) {
    storySession.stepFrame(idleFightInput());
    storyStart = storyState.worker.action?.kind ?? null;
  }
  assert.ok(storyStart && ALL_ATTACKS.includes(storyStart as GrandmaAttack), `the MFC Queue registry route runs the named Grandma policy (${storyStart})`);
  storySession.dispose();

  // Versus against CPU: seat p2 behind the shared round contract.
  const round = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 300 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(versus.phase, 'fighting');
  versus.player.x = 430; versus.player.facing = 1; versus.worker.x = 430 + FAR; versus.worker.facing = -1;
  let versusStart: string | null = null;
  for (let i = 0; i < 120 && versusStart === null; i++) {
    round.stepCpuRound(idleFightInput());
    versusStart = versus.worker.action?.kind ?? null;
  }
  assert.ok(versusStart && ALL_ATTACKS.includes(versusStart as GrandmaAttack), `Versus CPU runs the named Grandma policy (${versusStart})`);
  assert.equal(versus.match.p2, 'grandma');
  round.dispose();

  // Active Free Practice CPU dummy: the staged Grandma answers through the same policy.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu');
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 600 + FAR; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  let practiceStart: string | null = null;
  for (let i = 0; i < 120 && practiceStart === null; i++) {
    practiceSession.stepFrame(idleFightInput());
    practiceStart = practice.worker.action?.kind ?? null;
  }
  assert.ok(practiceStart && ALL_ATTACKS.includes(practiceStart as GrandmaAttack), `active Free Practice CPU runs the named Grandma policy (${practiceStart})`);
  practiceSession.dispose();
});
