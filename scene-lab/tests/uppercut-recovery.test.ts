import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, CombatDataError, recoveryExtensionLimit, validateCombatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import {
  actionDeadline, celAt, createMoveCatalog, editCel, moves, recoveryExtension, recoveryOutcome,
  resetCels, snapshotCels, strikeAt,
} from '../src/fight/moves.ts';
import { copyTraining, idleInput, stepFight } from '../src/fight/model.ts';
import { createFightState, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';
import {
  parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError,
} from '../src/fight/snapshot.ts';
import {
  checkFightReplay, FightReplayRecorder, parseFightReplay, ReplayError, serializeFightReplay,
} from '../src/fight/replay.ts';
import { remainingTimingMs } from '../src/fight/training.ts';

const dt = STEP_SECONDS;
const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const frameInput = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const downHeavy = (): FightInput => frameInput({ down: true }, [press('heavy')]);
const actionOf = (fighter: { action: Fight['player']['action'] }): Fight['player']['action'] => fighter.action;

interface Launcher { kind: 'upper' | 'batonUpper'; character: 'boxer' | 'officer' }

const LAUNCHERS: readonly Launcher[] = [
  { kind: 'upper', character: 'boxer' },
  { kind: 'batonUpper', character: 'officer' },
];

interface TwoSeatFixture {
  session: FightSession;
  state: Fight;
  attackerSeat: Seat;
  attackerSlot: 'player' | 'worker';
  defenderSlot: 'player' | 'worker';
}

function twoHuman(launcher: Launcher, attackerSeat: Seat, defenderX: number, attackerX: number, attackerFacing: 1 | -1): TwoSeatFixture {
  const match: MatchConfig = attackerSeat === 'p1'
    ? { p1: launcher.character, p2: 'worker', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'worker', p2: launcher.character, controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  const attackerSlot = seatSlot[attackerSeat], defenderSlot = seatSlot[attackerSeat === 'p1' ? 'p2' : 'p1'];
  Object.assign(state[attackerSlot], { x: attackerX, y: 0, vy: 0, facing: attackerFacing });
  Object.assign(state[defenderSlot], { x: defenderX, y: 0, vy: 0, facing: attackerFacing === 1 ? -1 : 1 });
  const session = new FightSession('street', false, state);
  return { session, state, attackerSeat, attackerSlot, defenderSlot };
}

function stepTwo(f: TwoSeatFixture, attacker: FightInput, defender: FightInput): FightEvent[] {
  f.session.stepRound(f.attackerSeat === 'p1' ? { p1: attacker, p2: defender } : { p1: defender, p2: attacker });
  return [...(f.state.events as FightEvent[])];
}

function placement(name: 'rightWall' | 'leftWall' | 'center'): { attackerX: number; defenderX: number; facing: 1 | -1 } {
  if (name === 'rightWall') return { attackerX: 1185, defenderX: 1385, facing: 1 };
  if (name === 'leftWall') return { attackerX: 415, defenderX: 215, facing: -1 };
  return { attackerX: 700, defenderX: 900, facing: 1 };
}

test('the catalog validates optional outcome recovery tails and applies hit tails to both launchers', () => {
  assert.deepEqual(moves.upper.recoveryExtensions, { hit: 0.12 });
  assert.deepEqual(moves.batonUpper.recoveryExtensions, { hit: 0.36 });
  for (const move of Object.values(moves)) {
    if (move === moves.upper || move === moves.batonUpper) continue;
    assert.equal(move.recoveryExtensions, undefined, 'all other moves keep the current timing');
  }
  const upperBase = moves.upper.windup + moves.upper.active + moves.upper.recovery;
  assert.ok(Math.abs(upperBase - 0.72) < 1e-9);
  assert.ok(Math.abs(actionDeadline(moves.upper, 'hit') - 0.84) < 1e-9);
  assert.ok(Math.abs(actionDeadline(moves.upper, 'block') - upperBase) < 1e-9);
  assert.equal(recoveryExtension(moves.upper.recoveryExtensions, null), 0, 'the no-contact branch has no tail on upper');
  const batonBase = moves.batonUpper.windup + moves.batonUpper.active + moves.batonUpper.recovery;
  assert.ok(Math.abs(batonBase - 0.47) < 1e-9);
  assert.ok(Math.abs(actionDeadline(moves.batonUpper, 'hit') - 0.83) < 1e-9);
  assert.ok(Math.abs(actionDeadline(moves.upper, undefined) - upperBase) < 1e-9, 'an unresolved action uses the no-contact tail');
  assert.equal(recoveryOutcome('hit'), 'hit'); assert.equal(recoveryOutcome('block'), 'block');
  assert.equal(recoveryOutcome(undefined), 'miss'); assert.equal(recoveryOutcome(null), 'miss');
  const synthetic = { ...moves.upper, recoveryExtensions: { hit: 0.1, block: 0.2, miss: 0.3 } };
  assert.ok(Math.abs(actionDeadline(synthetic, 'block') - (upperBase + 0.2)) < 1e-9);
  assert.ok(Math.abs(actionDeadline(synthetic, undefined) - (upperBase + 0.3)) < 1e-9);
  assert.equal(recoveryExtension(synthetic.recoveryExtensions, null), 0.3);
  assert.equal(recoveryExtension(undefined, 'hit'), 0);
  const catalog = createMoveCatalog();
  editCel('upper', 0, { duration: 0.25 }, catalog);
  assert.deepEqual(catalog.upper.recoveryExtensions, { hit: 0.12 }, 'the private catalog keeps the authored tail');
  resetCels(catalog);
  assert.deepEqual(snapshotCels(catalog).upper, moves.upper.cels);

  const cases: Array<[string, unknown]> = [
    ['negative', -0.01], ['above bound', recoveryExtensionLimit.max + 0.01], ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY], ['string', '0.12'], ['array', []],
  ];
  for (const [name, value] of cases) {
    const raw = structuredClone(combatData) as unknown as { moves: Record<string, { recoveryExtensions: Record<string, unknown> }> };
    raw.moves.upper.recoveryExtensions = { hit: value };
    assert.throws(() => validateCombatData(raw), CombatDataError, name);
  }
  const unknown = structuredClone(combatData) as unknown as { moves: Record<string, { recoveryExtensions: Record<string, unknown> }> };
  unknown.moves.upper.recoveryExtensions = { hit: 0.12, extra: 0.1 };
  assert.throws(() => validateCombatData(unknown), CombatDataError, 'unknown outcome');
  const block = structuredClone(combatData) as unknown as { moves: Record<string, { recoveryExtensions: Record<string, unknown> }> };
  block.moves.upper.recoveryExtensions = { block: 0, miss: recoveryExtensionLimit.max };
  const parsed = validateCombatData(block);
  assert.deepEqual(parsed.moves.upper.recoveryExtensions, { block: 0, miss: recoveryExtensionLimit.max });
});

test('fixed-step held standing block stops the first repeat in the grounded corner reproduction for both launchers, seats, facings, walls and center', () => {
  for (const launcher of LAUNCHERS) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const where of ['rightWall', 'leftWall', 'center'] as const) {
        const p = placement(where);
        const f = twoHuman(launcher, seat, p.defenderX, p.attackerX, p.facing);
        const attacker = f.state[f.attackerSlot], defender = f.state[f.defenderSlot];
        const label = `${launcher.kind} ${seat} ${where}`;
        let firstHit = -1, repeatStart = -1, blockStep = -1, missStep = -1;
        let guardSeen = false, hits = 0;
        let seenExec = 0;
        let hpAfterFirst = -1;
        for (let step = 0; step < 500; step++) {
          const action = attacker.action;
          // Ordinary Down + Heavy starts the launcher; the same chord pressed on
          // the completion step buffers the earliest legal repeat.
          const nearCompletion = !!action && action.result === 'hit'
            && actionDeadline(moves[action.kind], action.result) - action.time <= dt + 1e-9;
          const attackerInput = frameInput({ down: true }, step === 0 || nearCompletion ? [press('heavy')] : []);
          const defenderInput = frameInput(firstHit >= 0 ? { block: true } : {});
          const events = stepTwo(f, attackerInput, defenderInput);
          if (firstHit >= 0 && defender.blocking) guardSeen = true;
          const exec = attacker.action?.exec ?? 0;
          if (exec && exec !== seenExec) {
            if (seenExec !== 0 && firstHit >= 0 && repeatStart < 0) repeatStart = step;
            seenExec = exec;
          }
          for (const event of events) {
            if (event.type === 'hit') {
              hits++;
              if (firstHit < 0) {
                assert.equal(event.target, f.defenderSlot, `${label}: first hit targets the defender`);
                assert.equal(event.attack, launcher.kind, `${label}: ordinary Down + Heavy starts the launcher`);
                firstHit = step;
                hpAfterFirst = defender.hp;
                assert.equal(hpAfterFirst, defender.maxHp - 25, `${label}: the attacker still lands the first hit`);
              } else {
                assert.fail(`${label}: the held standing block let a later hit through at step ${step}`);
              }
            } else if (event.type === 'block' || event.type === 'break') {
              if (firstHit >= 0 && blockStep < 0) {
                assert.equal(event.type, 'block', `${label}: the ordinary standing guard holds`);
                assert.equal(event.attack, launcher.kind, `${label}: the repeat meets the guard`);
                blockStep = step;
              }
            } else if (event.type === 'miss' && repeatStart >= 0 && missStep < 0) {
              missStep = step;
            }
          }
          if (firstHit >= 0 && (blockStep >= 0 || missStep >= 0)) break;
        }
        assert.ok(firstHit >= 0, `${label}: first hit landed`);
        assert.ok(repeatStart > firstHit, `${label}: the repeated launcher started (${repeatStart})`);
        assert.ok(guardSeen, `${label}: the held standing guard was live before the repeat`);
        assert.equal(hits, 1, `${label}: one hit in the exchange`);
        assert.equal(defender.hp, hpAfterFirst, `${label}: the held guard keeps the repeat from landing (${where})`);
        if (where === 'center') {
          // At the center the launch knockback separates the pair; the repeat
          // either meets the held guard or whiffs outside its live range.
          assert.ok(blockStep > repeatStart || missStep > repeatStart, `${label}: the repeat resolves without damage`);
        } else {
          assert.ok(blockStep > repeatStart, `${label}: the repeat meets the standing guard in the corner (${blockStep})`);
        }
        f.session.dispose();
      }
    }
  }
});

test('early and late active contacts both resolve the hit branch of the live deadline', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const runContact = (late: boolean): { contactTime: number; maxTailTime: number; clearedAt: number; actionSteps: number } => {
      const f = twoHuman(launcher, 'p1', 900, 700, 1);
      const attacker = f.state.player, defender = f.state.worker;
      if (late) defender.x = 1200; // out of reach until moved in near the end of the active window
      let contactTime = -1, maxTailTime = -1, clearedAt = -1, actionSteps = 0;
      for (let step = 0; step < 260; step++) {
        if (late && contactTime < 0 && attacker.action && attacker.action.time >= move.windup + move.active - 3 * dt) {
          defender.x = attacker.x + 200;
        }
        stepTwo(f, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput());
        const action = attacker.action;
        if (action) {
          actionSteps++;
          if (action.result === 'hit' && action.time > move.windup + move.active - 1e-9) maxTailTime = Math.max(maxTailTime, action.time);
        }
        if (contactTime < 0) {
          const hit = (f.state.events as FightEvent[]).find(event => event.type === 'hit');
          if (hit) {
            assert.equal(hit.attack, launcher.kind);
            contactTime = action?.time ?? -1;
          }
        } else if (!action && clearedAt < 0) {
          clearedAt = step;
          break;
        }
      }
      f.session.dispose();
      return { contactTime, maxTailTime, clearedAt, actionSteps };
    };
    const early = runContact(false);
    const late = runContact(true);
    assert.ok(early.contactTime >= move.windup - 1e-9 && early.contactTime <= move.windup + dt + 1e-9,
      `${launcher.kind}: early contact is on the first active step (${early.contactTime})`);
    assert.ok(late.contactTime >= move.windup + move.active - 4 * dt && late.contactTime < move.windup + move.active,
      `${launcher.kind}: late contact is near the active end (${late.contactTime})`);
    const deadline = actionDeadline(move, 'hit');
    const base = move.windup + move.active + move.recovery;
    assert.ok(early.maxTailTime > base && early.maxTailTime < deadline, `${launcher.kind}: early hit runs in the tail`);
    assert.ok(late.maxTailTime > base && late.maxTailTime < deadline, `${launcher.kind}: late hit runs in the tail`);
    assert.ok(early.clearedAt > 0 && late.clearedAt > 0, `${launcher.kind}: the action clears in both cases`);
  }
});

test('block, guard break and miss keep the base timing; only a clean hit runs the extension pose without contact', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const base = move.windup + move.active + move.recovery;
    const deadline = actionDeadline(move, 'hit');
    const trace = (defenderInput: () => FightInput) => {
      const f = twoHuman(launcher, 'p1', 900, 700, 1);
      const attacker = f.state.player;
      const seen = { maxLive: -1, cleared: false, events: [] as FightEvent[], result: undefined as string | undefined };
      for (let step = 0; step < 260; step++) {
        const attackerInput = frameInput({ down: true }, step === 0 ? [press('heavy')] : []);
        const events = stepTwo(f, attackerInput, defenderInput());
        seen.events.push(...events);
        const action = attacker.action;
        if (action) {
          seen.result = action.result;
          seen.maxLive = Math.max(seen.maxLive, action.time);
          if (action.time >= base - 1e-9) {
            assert.equal(strikeAt(action.kind, action.time, moves), -1, `${launcher.kind}: the tail has no strike window`);
            assert.equal(celAt(action.kind, action.time, moves).index, move.cels.length - 1, `${launcher.kind}: the tail holds the recovery pose`);
            assert.ok((action.contacts?.length ?? 0) <= 1, `${launcher.kind}: the tail adds no contact`);
          }
        } else if (step > 0 && !seen.cleared) {
          seen.cleared = true;
          break;
        }
      }
      assert.ok(seen.cleared, `${launcher.kind}: the action completes`);
      f.session.dispose();
      return seen;
    };

    const hit = trace(() => frameInput());
    assert.equal(hit.result, 'hit');
    assert.ok(hit.events.filter(event => event.type === 'hit').length === 1);
    assert.ok(hit.maxLive > base && hit.maxLive < deadline, `${launcher.kind}: clean hit runs the +${deadline - base}s tail`);
    assert.equal(hit.events.filter(event => event.type === 'miss').length, 0);

    const blocked = trace(() => frameInput({ block: true }));
    assert.equal(blocked.result, 'block');
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1);
    assert.ok(blocked.maxLive < base && blocked.maxLive < deadline, `${launcher.kind}: block keeps the base timing (${blocked.maxLive})`);

    // Dedicated guard-break fixture: the same ordinary chord, the defender's guard already low.
    {
      const f = twoHuman(launcher, 'p1', 900, 700, 1);
      const attacker = f.state.player, defender = f.state.worker;
      defender.guard = 5;
      let broke = 0, result: string | undefined;
      let maxLive = -1, cleared = false;
      for (let step = 0; step < 260; step++) {
        const events = stepTwo(f, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput({ block: true }));
        broke += events.filter(event => event.type === 'break').length;
        assert.equal(events.filter(event => event.type === 'block').length, 0, `${launcher.kind}: the broken guard reports break`);
        if (attacker.action) { result = attacker.action.result; maxLive = Math.max(maxLive, attacker.action.time); }
        else if (step > 0) { cleared = true; break; }
      }
      assert.ok(cleared && broke === 1, `${launcher.kind}: the blocked strike breaks the guard once`);
      assert.equal(result, 'block', `${launcher.kind}: a guard break uses the block outcome branch`);
      assert.ok(maxLive < base, `${launcher.kind}: guard break stays on the base block timing (${maxLive})`);
      assert.equal(defender.hp, defender.maxHp, `${launcher.kind}: guard break deals no health damage`);
      f.session.dispose();
    }

    // A real miss with the defender out of reach.
    {
      const f = twoHuman(launcher, 'p1', 1385, 700, 1);
      const attacker = f.state.player;
      let missEvents = 0, result: string | undefined, maxLive = -1, cleared = false;
      for (let step = 0; step < 260; step++) {
        const events = stepTwo(f, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput());
        missEvents += events.filter(event => event.type === 'miss').length;
        assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block' || event.type === 'break').length, 0);
        if (attacker.action) { result = attacker.action.result; maxLive = Math.max(maxLive, attacker.action.time); }
        else if (step > 0) { cleared = true; break; }
      }
      assert.ok(cleared, `${launcher.kind}: the whiff completes`);
      assert.equal(missEvents, 1, `${launcher.kind}: one miss event`);
      assert.equal(result, undefined, `${launcher.kind}: a miss has no resolved contact`);
      assert.ok(maxLive < base && maxLive < deadline, `${launcher.kind}: miss keeps the base timing (${maxLive})`);
      f.session.dispose();
    }

    // Uninterrupted authored finite combo: Heavy lands, Down + Heavy continues into upper.
    if (launcher.kind === 'upper') {
      const f = twoHuman(launcher, 'p1', 900, 700, 1);
      const attacker = f.state.player, defender = f.state.worker;
      // Heavy lands as the starter.
      stepTwo(f, frameInput({}, [press('heavy')]), frameInput());
      let heavyHit = false;
      for (let step = 0; step < 80 && !heavyHit; step++) {
        heavyHit = stepTwo(f, frameInput(), frameInput()).some(event => event.type === 'hit' && event.attack === 'heavy');
        assert.equal(attacker.action?.kind ?? 'heavy', 'heavy');
      }
      assert.equal(heavyHit, true, 'heavy starter lands');
      // While Heavy is still in its hit-confirm corridor, Down + Heavy continues into Upper.
      const before = f.state.hits;
      let upperStarted = false;
      for (let step = 0; step < 40 && !upperStarted; step++) {
        stepTwo(f, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput());
        upperStarted = attacker.action?.kind === 'upper' && (attacker.action.chain ?? 0) === 1;
      }
      assert.equal(upperStarted, true, 'confirmed Heavy to Upper continuation still starts');
      let upperHit = false, tailLive = false;
      for (let step = 0; step < 200; step++) {
        const events = stepTwo(f, frameInput({ down: true }), frameInput());
        if (events.some(event => event.type === 'hit' && event.attack === 'upper')) upperHit = true;
        if (attacker.action?.kind === 'upper' && attacker.action.result === 'hit') {
          const base = moves.upper.windup + moves.upper.active + moves.upper.recovery;
          if (attacker.action.time > base) tailLive = true;
        }
        if (!attacker.action && upperHit) break;
      }
      assert.equal(upperHit, true, 'the continued upper lands');
      assert.equal(f.state.hits, before + 1, 'the confirmed continuation adds one hit');
      assert.equal(defender.hp, defender.maxHp - 20 - 22, 'starter and continuation use their authored damages');
      assert.equal(tailLive, true, 'the confirmed upper still receives the hit recovery tail');
      f.session.dispose();
    }
  }
});

test('the tail keeps the existing input buffer and action gate without extending the cancel window', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const deadline = actionDeadline(move, 'hit');
    // A press early in the extended tail waits in the existing buffer and starts
    // fresh on the first legal completion step; it never replaces the action early.
    const f = twoHuman(launcher, 'p1', 900, 700, 1);
    const attacker = f.state.player;
    stepTwo(f, downHeavy(), frameInput());
    let hit = false;
    for (let step = 0; step < 80 && !hit; step++) {
      hit = stepTwo(f, frameInput({ down: true }), frameInput()).some(event => event.type === 'hit');
      assert.equal(attacker.action?.kind, launcher.kind);
    }
    assert.equal(hit, true);
    const oldExec = attacker.action!.exec!;
    let pressedStep = -1, switchedAt = -1, previousTime = -1;
    let earlySwitch = false;
    for (let step = 0; step < 260; step++) {
      const action = attacker.action;
      const remaining = action ? deadline - action.time : -1;
      const pressNow = pressedStep < 0 && !!action && action.result === 'hit'
        && action.time > move.windup + move.active + move.recovery && remaining <= 0.10 && remaining > dt;
      if (pressNow) pressedStep = step;
      stepTwo(f, frameInput({ down: true }, pressNow ? [press('heavy')] : []), frameInput());
      if (attacker.action?.exec === oldExec) {
        assert.ok(attacker.action.time < deadline + 1e-9, `${launcher.kind}: the tail is not extended by a buffered press`);
        previousTime = attacker.action.time;
      } else if (attacker.action) {
        switchedAt = step;
        if (previousTime + dt < deadline - 1e-9) earlySwitch = true;
        assert.equal(attacker.action.kind, launcher.kind, `${launcher.kind}: the buffered repeat starts the same launcher`);
        assert.equal(attacker.action.chain ?? 0, 0, `${launcher.kind}: a fresh repeat is chain zero`);
        assert.equal(attacker.action.result, undefined, `${launcher.kind}: the fresh action has no premature contact`);
        break;
      } else if (previousTime > 0) {
        assert.fail(`${launcher.kind}: the buffered repeat was lost at completion`);
      }
    }
    assert.ok(pressedStep > 0, `${launcher.kind}: the repeat was pressed inside the tail`);
    assert.ok(switchedAt > pressedStep, `${launcher.kind}: the buffered repeat waited for completion`);
    assert.equal(earlySwitch, false, `${launcher.kind}: the buffered repeat started on the first legal completion step`);
    f.session.dispose();

    // A press too early expires in the small existing buffer and starts nothing later.
    const g = twoHuman(launcher, 'p1', 900, 700, 1);
    const earlyAttacker = g.state.player;
    stepTwo(g, downHeavy(), frameInput());
    let gHit = false;
    for (let step = 0; step < 80 && !gHit; step++) {
      gHit = stepTwo(g, frameInput({ down: true }), frameInput()).some(event => event.type === 'hit');
    }
    assert.equal(gHit, true);
    stepTwo(g, frameInput({ down: true }, [press('heavy')]), frameInput());
    let cleared = false;
    for (let step = 0; step < 260; step++) {
      stepTwo(g, frameInput({ down: true }), frameInput());
      if (!earlyAttacker.action) { cleared = true; break; }
    }
    assert.equal(cleared, true);
    assert.equal(earlyAttacker.action, null, `${launcher.kind}: an expired buffer leaves no ghost repeat`);
    stepTwo(g, frameInput({ down: true }, [press('heavy')]), frameInput());
    assert.equal(actionOf(earlyAttacker)?.kind, launcher.kind, `${launcher.kind}: a fresh press still starts after completion`);
    g.session.dispose();
  }
});

test('training timing, Worker punish observation and the live action deadline agree on the hit tail', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const deadline = actionDeadline(move, 'hit');
    const s = createFightState('street', true);
    const tailTime = deadline - 0.04;
    s.player.action = { kind: launcher.kind, time: tailTime, connected: true, contacts: [0], result: 'hit', exec: 1 };
    assert.equal(remainingTimingMs(s.player, () => moves), 40, `${launcher.kind}: training timing reads the extended deadline`);
    s.player.action.result = 'block';
    assert.equal(remainingTimingMs(s.player, () => moves), 0,
      `${launcher.kind}: training timing reads the block branch deadline and never goes negative`);
    s.player.stop = 0.02;
    assert.equal(remainingTimingMs(s.player, () => moves), 20,
      `${launcher.kind}: training timing keeps the existing stop addend`);
  }
  // Worker punish observation records the same extended deadline for a contactless
  // recovering action and never outlives the live execution.
  const match: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 300; state.player.facing = 1; state.worker.x = 1200; state.worker.facing = -1;
  const session = new FightSession('street', false, state);
  session.stepFrame(frameInput({ down: true }, [press('heavy')]));
  let observed = false;
  for (let step = 0; step < 80 && !observed; step++) {
    session.stepFrame(frameInput({ down: true }));
    const action = state.player.action;
    if (state.brain.punishUntil > 0) {
      observed = true;
      assert.ok(action && action.kind === 'upper' && action.result === undefined, 'the punish window observes the recovering whiff');
      assert.ok(Math.abs(state.brain.punishUntil - (state.time + actionDeadline(moves.upper, action.result) - action.time)) < 1e-9,
        'Worker punish observation uses the same action deadline');
    }
  }
  assert.equal(observed, true, 'the Worker poll armed a punish window on the visible whiff');
  session.dispose();
});

test('the extended tail obeys pause, hitstop, interruption and exact completion', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const base = move.windup + move.active + move.recovery;
    const deadline = actionDeadline(move, 'hit');
    const f = twoHuman(launcher, 'p1', 900, 700, 1);
    const attacker = f.state.player;
    let hitStep = -1;
    for (let step = 0; step < 80 && hitStep < 0; step++) {
      const events = stepTwo(f, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput());
      if (events.some(event => event.type === 'hit')) hitStep = step;
    }
    assert.ok(hitStep >= 0);
    // Advance into the extended tail.
    while (attacker.action && attacker.action.time <= base + dt) {
      stepTwo(f, frameInput(), frameInput());
    }
    assert.ok(attacker.action && attacker.action.time > base && attacker.action.time < deadline, `${launcher.kind}: action is in the tail`);
    const tailTime = attacker.action.time;
    // Pause freezes the action clock.
    f.session.pause();
    for (let i = 0; i < 10; i++) stepTwo(f, frameInput(), frameInput());
    assert.equal(attacker.action?.time, tailTime, `${launcher.kind}: pause freezes the tail`);
    f.session.resume();
    // Hitstop freezes the action clock on the existing actor clock.
    f.state.hitstop = 0.05; attacker.stop = 0.05;
    stepTwo(f, frameInput(), frameInput());
    assert.equal(attacker.action?.time, tailTime, `${launcher.kind}: hitstop holds the tail`);
    f.state.hitstop = 0; attacker.stop = 0;
    stepTwo(f, frameInput(), frameInput());
    // Step until exact completion, observing that no live action time reaches the deadline.
    let previousTime = attacker.action?.time ?? tailTime;
    let clearedAt = -1;
    for (let step = 0; step < 200; step++) {
      stepTwo(f, frameInput(), frameInput());
      if (!attacker.action) { clearedAt = step; break; }
      assert.ok(attacker.action.time < deadline + 1e-9, `${launcher.kind}: no live action sits past the deadline`);
      assert.ok(attacker.action.time >= previousTime, `${launcher.kind}: action time advances monotonically`);
      previousTime = attacker.action.time;
    }
    assert.ok(clearedAt >= 0, `${launcher.kind}: the tail completes`);
    assert.ok(previousTime <= deadline && previousTime + dt >= deadline - 1e-9,
      `${launcher.kind}: completion lands on the deadline (${previousTime} -> ${previousTime + dt}, deadline ${deadline})`);
    f.session.dispose();

    // A fresh tail interrupted by an opposing hit clears the action with no residual timer.
    const interrupted = twoHuman(launcher, 'p1', 900, 700, 1);
    const attacker2 = interrupted.state.player, defender2 = interrupted.state.worker;
    for (let step = 0; step < 80; step++) {
      const events = stepTwo(interrupted, frameInput({ down: true }, step === 0 ? [press('heavy')] : []), frameInput());
      if (events.some(event => event.type === 'hit')) break;
    }
    while (attacker2.action && attacker2.action.time <= base + dt) stepTwo(interrupted, frameInput(), frameInput());
    assert.ok(attacker2.action && attacker2.action.time > base);
    defender2.x = attacker2.x + 160; defender2.y = 0; defender2.facing = -1;
    defender2.action = { kind: 'poke', time: moves.poke.windup - dt, connected: false };
    const interruptEvents = stepTwo(interrupted, frameInput(), frameInput());
    assert.ok(interruptEvents.some(event => event.type === 'hit' && event.target === 'player'), `${launcher.kind}: the interruption hits`);
    assert.equal(attacker2.action, null, `${launcher.kind}: interruption ends the extended action at once`);
    for (let i = 0; i < 180; i++) {
      stepTwo(interrupted, frameInput(), frameInput());
      if (!attacker2.stun && !attacker2.reaction) break;
    }
    assert.equal(attacker2.action, null, `${launcher.kind}: the old tail never resumes after interruption`);
    interrupted.session.dispose();
  }
});

function trainingSession(launcher: Launcher): { session: FightSession; state: Fight } {
  const match: MatchConfig = { p1: launcher.character, p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match);
  state.phase = 'fighting'; state.countdown = 0; state.training.dummy = 'idle';
  Object.assign(state.player, { x: 700, y: 0, vy: 0, facing: 1 });
  Object.assign(state.worker, { x: 900, y: 0, vy: 0, facing: -1 });
  const session = new FightSession('street', true, state);
  return { session, state };
}

test('mid-recovery training snapshots round-trip and reject times outside the resolved bound', () => {
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const base = move.windup + move.active + move.recovery;
    const deadline = actionDeadline(move, 'hit');
    const { session, state } = trainingSession(launcher);
    for (let step = 0; step < 80; step++) {
      session.stepFrame(frameInput({ down: true }, step === 0 ? [press('heavy')] : []));
      if ((state.events as FightEvent[]).some(event => event.type === 'hit')) break;
    }
    while (state.player.action && state.player.action.time <= base + dt) session.stepFrame(idleFightInput());
    assert.ok(state.player.action && state.player.action.time > base && state.player.action.time < deadline, `${launcher.kind}: snapshot is in the tail`);
    const savedTime = state.player.action.time;
    const text = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.equal(parsed.state.player.action?.kind, launcher.kind);
    assert.equal(parsed.state.player.action?.result, 'hit');
    assert.ok(Math.abs((parsed.state.player.action?.time ?? 0) - savedTime) < 1e-12);
    const restored = restoreTrainingSnapshot(parsed);
    assert.equal(restored.player.action?.kind, launcher.kind);
    assert.ok(Math.abs((restored.player.action?.time ?? 0) - savedTime) < 1e-12);
    // Continue both the restored moment and an uninterrupted copy to exact completion.
    const reference = copyTraining(state);
    let restoredSteps = 0, referenceSteps = 0;
    while (restored.player.action && restoredSteps < 200) {
      stepFight(restored, idleInput(), dt);
      restoredSteps++;
      assert.ok((restored.player.action?.time ?? 0) < deadline + 1e-9);
    }
    while (reference.player.action && referenceSteps < 200) {
      stepFight(reference, idleInput(), dt);
      referenceSteps++;
    }
    assert.equal(restoredSteps, referenceSteps, `${launcher.kind}: the restored tail completes in the same steps`);
    assert.equal(restored.player.action, null);
    assert.equal(restored.player.hp, reference.player.hp);
    assert.equal(restored.worker.hp, state.worker.maxHp - 25);
    assert.equal(restored.worker.action, null);
    session.dispose();

    // Reject a time beyond the outcome-selected deadline.
    const data = JSON.parse(text) as { state: { player: { action: Record<string, unknown> } } };
    const over = structuredClone(data) as typeof data;
    over.state.player.action.time = deadline + dt;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(over), { fighters: FIGHTERS }), SnapshotError,
      `${launcher.kind}: over-deadline recovery time`);
    // The hit extension is not accepted for a block or an unresolved action.
    const asBlock = structuredClone(data) as typeof data;
    asBlock.state.player.action.result = 'block';
    asBlock.state.player.action.time = base + dt;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(asBlock), { fighters: FIGHTERS }), SnapshotError,
      `${launcher.kind}: block branch has no extension`);
    const unresolved = structuredClone(data) as typeof data;
    delete unresolved.state.player.action.contacts;
    delete unresolved.state.player.action.result;
    unresolved.state.player.action.connected = false;
    unresolved.state.player.action.time = base + dt;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(unresolved), { fighters: FIGHTERS }), SnapshotError,
      `${launcher.kind}: unresolved branch has no hit extension`);
  }
});

test('Replay records and continues through the extended tail and rejects recovery times outside the bound', () => {
  const BUILD = 'uppercut-recovery-test';
  for (const launcher of LAUNCHERS) {
    const move = moves[launcher.kind];
    const base = move.windup + move.active + move.recovery;
    const deadline = actionDeadline(move, 'hit');
    const match: MatchConfig = { p1: launcher.character, p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
    const state = createFightState('street', true, match);
    state.training.dummy = 'idle';
    const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: true, dummy: 'idle', build: BUILD, match }, session.profile());
    session.start(); recorder.transition('start');
    const step = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
    for (let i = 0; i < 200 && state.phase !== 'fighting'; i++) step(idleFightInput());
    assert.equal(state.phase, 'fighting');
    // Reach the training dummy and start the ordinary launcher.
    for (let i = 0; i < 260 && Math.abs(state.worker.x - state.player.x) > 230; i++) step(frameInput({ right: true }));
    const down = frameInput({ down: true }, [press('heavy')]);
    step(down);
    let recordedHit = false;
    for (let i = 0; i < 80 && !recordedHit; i++) {
      step(frameInput({ down: true }));
      recordedHit = (state.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === launcher.kind);
    }
    assert.equal(recordedHit, true, `${launcher.kind}: replay recorded the opening hit`);
    while (state.player.action && state.player.action.time <= base + dt) step(idleFightInput());
    assert.ok(state.player.action && state.player.action.time > base && state.player.action.time < deadline, `${launcher.kind}: final checkpoint is in the tail`);
    const midText = serializeFightReplay(recorder.snapshot(state, session.profile()));
    const mid = parseFightReplay(midText, { build: BUILD });
    assert.equal(mid.final.player.action?.kind, launcher.kind);
    assert.equal(mid.final.player.action?.result, 'hit');
    const midCheck = checkFightReplay(mid, { build: BUILD });
    assert.deepEqual(midCheck.mismatches, [], `${launcher.kind}: mid-tail replay continues through the same tail`);
    assert.equal(midCheck.ok, true);

    // Continue the same recording through exact completion.
    let completed = false;
    for (let i = 0; i < 200; i++) {
      step(idleFightInput());
      if (!state.player.action && i > 0) { completed = true; break; }
    }
    assert.ok(completed, `${launcher.kind}: replay continuation reaches completion`);
    const fullText = serializeFightReplay(recorder.snapshot(state, session.profile()));
    const full = parseFightReplay(fullText, { build: BUILD });
    const fullCheck = checkFightReplay(full, { build: BUILD });
    assert.deepEqual(fullCheck.mismatches, [], `${launcher.kind}: full replay matches the extended timing`);
    assert.equal(fullCheck.ok, true);

    const raw = JSON.parse(midText) as { final: { player: { action: Record<string, unknown> } } };
    const over = structuredClone(raw) as typeof raw;
    over.final.player.action.time = deadline + dt;
    assert.throws(() => parseFightReplay(JSON.stringify(over), { build: BUILD }), ReplayError,
      `${launcher.kind}: Replay rejects over-deadline recovery time`);
    const asBlock = structuredClone(raw) as typeof raw;
    asBlock.final.player.action.result = 'block';
    asBlock.final.player.action.time = base + dt;
    assert.throws(() => parseFightReplay(JSON.stringify(asBlock), { build: BUILD }), ReplayError,
      `${launcher.kind}: Replay rejects the hit extension on the block branch`);
    session.dispose();
  }
});

test('the production Officer policy starts the crouching launcher and runs its hit recovery tail', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const match: MatchConfig = seat === 'p1'
        ? { p1: 'officer', p2: 'boxer', controllers: { p1: 'ai', p2: 'ai' } }
        : { p1: 'boxer', p2: 'officer', controllers: { p1: 'ai', p2: 'ai' } };
      const state = createFightState('street', false, match);
      state.phase = 'fighting'; state.countdown = 0;
      const slot = seatSlot[seat], targetSlot = seatSlot[seat === 'p1' ? 'p2' : 'p1'];
      const officer = state[slot], target = state[targetSlot];
      officer.x = 800; target.x = onLeft ? 1020 : 580;
      officer.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
      state.shot.ammo[slot] = 0;
      state.cooldowns.dogSummon[slot] = Number.POSITIVE_INFINITY;
      const session = new FightSession('street', false, state);
      const holdTarget = (): void => {
        const free = target.hp > 0 && target.reaction === null && target.stun <= 0 && target.y === 0;
        target.crouch = free;
        target.blocking = free;
      };
      let started = false, hit = false, tailSeen = false;
      const move = moves.batonUpper, base = move.windup + move.active + move.recovery, deadline = actionDeadline(move, 'hit');
      for (let step = 0; step < 300; step++) {
        holdTarget();
        session.step(idleInput(), dt);
        const action = officer.action;
        if (action?.kind === 'batonUpper') {
          started = true;
          assert.equal(action.exec, 1, `${seat}: the policy starts one execution`);
        }
        if ((state.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'batonUpper')) hit = true;
        if (action?.kind === 'batonUpper' && action.result === 'hit' && action.time > base) {
          tailSeen = true;
          assert.ok(action.time < deadline, `${seat}: the policy launcher stays inside the authored deadline`);
        }
        if (started && hit && tailSeen && !action) break;
      }
      assert.equal(started, true, `${seat} ${onLeft ? 'left' : 'right'}: the production policy starts batonUpper`);
      assert.equal(hit, true, `${seat}: the policy launcher lands its hit`);
      assert.equal(tailSeen, true, `${seat}: the policy launcher observes the extended recovery tail`);
      assert.equal(target.hp, target.maxHp - 25);
      session.dispose();
    }
  }
});

function boxerVsDefender(difficulty: 'warmup' | 'street', defender: 'worker' | 'officer', wall: boolean, opts: { ammo?: number } = {}) {
  const match: MatchConfig = { p1: 'boxer', p2: defender, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match);
  state.phase = 'fighting'; state.countdown = 0;
  if (wall) { state.player.x = 1185; state.worker.x = 1385; } else { state.player.x = 700; state.worker.x = 900; }
  state.player.facing = 1; state.worker.facing = -1;
  if (defender === 'officer') {
    state.shot.ammo.worker = opts.ammo ?? 0;
    state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  }
  return { session: new FightSession(difficulty, false, state), state };
}

test('production Worker and Officer defenders answer a visible repeated launcher after the opening using the gate', () => {
  // Worker: existing block defense after a real opening hit (center keeps the
  // grounded opening deterministic on both difficulty profiles).
  for (const difficulty of ['warmup', 'street'] as const) {
    const { session, state } = boxerVsDefender(difficulty, 'worker', false);
    let firstHit = -1, repeatStart = -1, blockStep = -1, guard = -1;
    let seenExec = 0;
    for (let step = 0; step < 400; step++) {
      const action = state.player.action;
      const nearCompletion = !!action && action.result === 'hit'
        && actionDeadline(moves.upper, action.result) - action.time <= dt + 1e-9;
      session.stepFrame(frameInput({ down: true }, step === 0 || nearCompletion ? [press('heavy')] : []));
      if (firstHit >= 0 && state.worker.blocking && guard < 0) guard = step;
      const exec = state.player.action?.exec ?? 0;
      if (exec && exec !== seenExec) {
        if (seenExec !== 0 && firstHit >= 0 && repeatStart < 0) repeatStart = step;
        seenExec = exec;
      }
      for (const event of state.events as FightEvent[]) {
        if (event.type === 'hit' && event.target === 'worker') {
          if (firstHit < 0) firstHit = step;
          else assert.fail(`${difficulty}: Worker policy let the repeated upper hit at ${step}`);
        }
        if (event.type === 'block' && event.target === 'worker' && firstHit >= 0 && blockStep < 0) blockStep = step;
      }
      if (firstHit >= 0 && blockStep >= 0) break;
    }
    assert.ok(firstHit >= 0, `${difficulty}: the opening hit lands`);
    assert.ok(guard >= 0 && guard <= blockStep, `${difficulty}: Worker policy raises the legal guard`);
    assert.ok(repeatStart > firstHit && blockStep > repeatStart, `${difficulty}: the repeat meets the raised guard`);
    assert.equal(state.worker.hp, state.worker.maxHp - 25, `${difficulty}: Worker policy takes no repeat damage`);
    session.dispose();
  }

  // Officer: after an opening hit while committed to its own visible standing
  // launcher, the narrow high-block route answers the repeat in both moods.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const wall of [true, false]) {
      const { session, state } = boxerVsDefender(difficulty, 'officer', wall);
      let firstHit = -1, repeatStart = -1, blockStep = -1, guard = -1;
      let seenExec = 0;
      for (let step = 0; step < 400; step++) {
        const action = state.player.action;
        const nearCompletion = !!action && action.result === 'hit'
          && actionDeadline(moves.upper, action.result) - action.time <= dt + 1e-9;
        // Step 0 lets the Officer policy start its standing launcher; Boxer ducks
        // it from step 1 and starts the opening upper during the Officer recovery.
        const pressNow = step >= 2 && (firstHit < 0 || nearCompletion);
        const held = firstHit < 0 ? (step >= 1 ? { down: true } : {}) : { down: true };
        session.stepFrame(frameInput(held, pressNow ? [press('heavy')] : []));
        if (firstHit >= 0 && state.worker.blocking && guard < 0) guard = step;
        const exec = state.player.action?.exec ?? 0;
        if (exec && exec !== seenExec) {
          if (seenExec !== 0 && firstHit >= 0 && repeatStart < 0) repeatStart = step;
          seenExec = exec;
        }
        for (const event of state.events as FightEvent[]) {
          if (event.type === 'hit' && event.target === 'worker') {
            if (firstHit < 0) firstHit = step;
            else assert.fail(`${difficulty} ${wall ? 'wall' : 'center'}: Officer policy let the repeated upper hit at ${step}`);
          }
          if (event.type === 'block' && event.target === 'worker' && firstHit >= 0 && blockStep < 0) blockStep = step;
        }
        if (firstHit >= 0 && blockStep >= 0) break;
      }
      assert.ok(firstHit >= 0, `${difficulty} ${wall ? 'wall' : 'center'}: the opening upper hits`);
      assert.ok(guard >= 0 && guard <= blockStep, `${difficulty} ${wall ? 'wall' : 'center'}: Officer policy raises the high guard`);
      assert.ok(repeatStart > firstHit && blockStep > repeatStart, `${difficulty} ${wall ? 'wall' : 'center'}: the visible repeat meets the guard`);
      assert.equal(state.worker.hp, state.worker.maxHp - 25, `${difficulty}: Officer policy takes no repeat damage`);
      session.dispose();
    }
  }

  // The passive Story dummy keeps its neutral policy and never raises a guard.
  assert.equal(FIGHTERS.descriptor('story-dummy').policy, undefined);
  const match: MatchConfig = { p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 700; state.worker.x = 900; state.player.facing = 1; state.worker.facing = -1;
  const session = new FightSession('street', false, state);
  let dummyHit = 0, dummyBlocked = 0;
  for (let step = 0; step < 180; step++) {
    session.stepFrame(frameInput({ down: true }, step === 0 || step === 110 ? [press('heavy')] : []));
    dummyHit += (state.events as FightEvent[]).filter(event => event.type === 'hit' && event.target === 'worker').length;
    dummyBlocked += (state.events as FightEvent[]).filter(event => event.type === 'block' && event.target === 'worker').length;
  }
  assert.equal(dummyBlocked, 0, 'the story dummy never blocks');
  assert.ok(dummyHit >= 1, 'the story dummy still takes ordinary hits');
  session.dispose();
});
