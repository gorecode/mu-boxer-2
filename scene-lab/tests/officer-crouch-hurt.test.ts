import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight } from '../src/fight/model.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * The Officer's grounded crouch and low guard draw their declared state poses
 * (#599), so their hurt geometry must be the measured envelope of that drawing
 * (#698). The standing envelope reaches into the standing baton uppercut's high
 * band; the crouched drawing does not, and a held crouch at the authored 360-unit
 * spacing must whiff instead of taking the 25 HP launcher.
 */
/** A time inside the launcher's active sweep, when the one authored strike is live. */
const ACTIVE_SWEEP = 0.12;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** One standing launcher: up stays held with the light press, so the launcher route resolves. */
const upLight = (): FightInput => frame({ up: true }, [press('light')]);

/** Starts the round and steps past the countdown; the returned state is the mutable fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
}

/** A two-human Officer mirror at `gap` world units, with the tested Officer on `seat`. */
function mirror(seat: 'p1' | 'p2', gap = 360): Branch {
  const round = createPvPRound({ p1: 'officer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

const world = (box: { left: number; right: number; bottom: number; top: number }, f: Fight['player']) => ({
  left: f.x + (f.facing === 1 ? box.left : -box.right), right: f.x + (f.facing === 1 ? box.right : -box.left),
  bottom: f.y + box.bottom, top: f.y + box.top,
});

test('the crouch and low guard carry their own measured state envelopes, not the standing torso', () => {
  const states = combatData.geometry.officerStates;
  assert.deepEqual(Object.keys(states).sort(), ['11', '13'], 'only the drawn crouch and low guard declare state envelopes');
  assert.deepEqual(states[11], [
    { left: -157.3, bottom: 0, right: 166.9, top: 350 },
    { left: -65.3, bottom: 350, right: 92.0, top: 423.7 },
  ], 'the crouch A drawing: legs and the measured crouched body up to its 423.7 crown');
  assert.deepEqual(states[13], [
    { left: -157.3, bottom: 0, right: 166.9, top: 350 },
    { left: -56.7, bottom: 350, right: 95.2, top: 429.1 },
  ], 'the low guard A drawing: the same legs and its own deeper 429.1 crown');
  // The launcher's authored high band starts at 400, so the long reach of the
  // standing torso is what made the crouched target take the swing at 360.
  const active = combatData.moves.batonUpperStand.cels.find(cel => cel.phase === 'active')!;
  const hit = active.hit[0]!;
  assert.equal(hit.bottom, 400, 'the authored high band stays untouched');
  assert.equal(hit.right, 239.7, 'the authored reach stays untouched');
  assert.ok(360 - combatData.geometry.officer[1]!.right <= hit.right, 'the standing torso reaches into the band at 360');
  assert.ok(360 - states[11]![1]!.right > hit.right, 'the crouched body clears the band at 360');
  assert.ok(360 - states[13]![1]!.right > hit.right, 'the low guard clears the band at 360');
});

test('the geometry resolver follows the drawn crouch, the low guard and a live action envelope in both facings', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const standing = fighterGeometry(state.player, false, undefined, 'officer');
  assert.deepEqual(standing.hurt, combatData.geometry.officer.map(box => world(box, state.player)), 'the standing stance keeps the idle envelope');
  // A flipped body maps the same local envelopes in the opposite direction.
  state.worker.x = 900; state.worker.facing = -1;
  state.worker.crouch = true;
  assert.deepEqual(fighterGeometry(state.worker, false, undefined, 'officer').hurt,
    combatData.geometry.officerStates[11]!.map(box => world(box, state.worker)), 'the drawn crouch A carries its own envelope');
  state.worker.blocking = true;
  assert.deepEqual(fighterGeometry(state.worker, false, undefined, 'officer').hurt,
    combatData.geometry.officerStates[13]!.map(box => world(box, state.worker)), 'the drawn low guard A carries its own envelope');
  // A live action draws its own clip cel, so its measured envelope stays first.
  state.player.crouch = true;
  state.player.action = { kind: 'batonUpperStand', time: ACTIVE_SWEEP, connected: false };
  const attacking = fighterGeometry(state.player, false, undefined, 'officer');
  assert.deepEqual(attacking.hurt, combatData.geometry.officerBatonUpperStand[1]!.map(box => world(box, state.player)),
    'the active launcher cel keeps its measured envelope');
  assert.equal(attacking.hit.length, 1, 'the launcher keeps its one authored strike zone');
});

test('the standing launcher still lands one 25 HP launch on a standing Officer at 360 in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = mirror(seat, 360);
    step(b, frame({ up: true }));
    step(b, upLight());
    assert.equal(b.me.action?.kind, 'batonUpperStand', `${seat}: the mirror starts the standing launcher`);
    let hits = 0, launched = false;
    for (let i = 0; i < 160; i++) {
      const events = step(b, frame({}));
      for (const event of events) if (event.type === 'hit') { hits++; launched ||= b.other.reaction === 'launch' && b.other.y > 0; }
      if (!b.me.action && i > 1) break;
    }
    assert.equal(hits, 1, `${seat}: one contact at 360`);
    assert.equal(b.other.hp, 215, `${seat}: the standing target takes the authored 25 of 240`);
    assert.equal(launched, true, `${seat}: the standing target is launched`);
    b.round.dispose();
  }
});

test('a standing guard holds the launcher at 360 without damage in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = mirror(seat, 360);
    const guard = frame({ block: true });
    step(b, frame({ up: true }), guard);
    step(b, upLight(), guard);
    const events: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      events.push(...step(b, frame({}), guard));
      if (!b.me.action && i > 1) break;
    }
    assert.equal(events.filter(event => event.type === 'block').length, 1, `${seat}: the standing guard holds the high line`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: a standing guard takes no damage`);
    assert.equal(b.other.hp, 240, `${seat}: the guard keeps full health`);
    b.round.dispose();
  }
});

test('a held crouch or low guard that clears the swing at 360 whiffs once with no reaction in both seats', () => {
  const stances = {
    crouch: { held: { down: true } as const, pose: 11 },
    lowGuard: { held: { down: true, block: true } as const, pose: 13 },
  };
  for (const seat of ['p1', 'p2'] as const) {
    for (const [name, stance] of Object.entries(stances)) {
      const b = mirror(seat, 360);
      const target = frame(stance.held);
      step(b, frame({ up: true }), target);
      step(b, upLight(), target);
      const events: FightEvent[] = [];
      const drawn = new Set<number>();
      for (let i = 0; i < 160; i++) {
        events.push(...step(b, frame({}), target));
        if (strikeAt('batonUpperStand', b.me.action?.time ?? -1) >= 0) drawn.add(actorSprite(b.other, false, 'officer', b.s.time).index);
        if (!b.me.action && i > 1) break;
      }
      assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat} ${name}: the swing passes over the drawn crouch`);
      assert.equal(events.filter(event => event.type === 'block').length, 0, `${seat} ${name}: nothing is held in a guard above the swing`);
      assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat} ${name}: the whiff resolves once`);
      assert.equal(b.other.hp, 240, `${seat} ${name}: the cleared crouch takes nothing`);
      assert.equal(b.other.reaction, null, `${seat} ${name}: no contact reaction on the whiff`);
      assert.equal(b.other.hurt, 0, `${seat} ${name}: no hurt flash on the whiff`);
      assert.deepEqual([...drawn], [stance.pose], `${seat} ${name}: the whiff happens against the drawn state pose`);
      b.round.dispose();
    }
  }
});

test('a low attack still reaches the crouching Officer and resolves against the low guard in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The crouch kick is the authored low line: it reaches the drawn crouch body.
    const hit = mirror(seat, 300);
    const attacker = frame({ down: true }, [press('leadKick')]);
    step(hit, frame({ down: true }), frame({ down: true }));
    step(hit, attacker, frame({ down: true }));
    assert.equal(hit.me.action?.kind, 'officerCrouchKick', `${seat}: down + Lead Kick starts the low kick`);
    const hits: FightEvent[] = [];
    for (let i = 0; i < 120; i++) {
      hits.push(...step(hit, frame({ down: true }), frame({ down: true })));
      if (!hit.me.action && i > 1) break;
    }
    assert.equal(hits.filter(event => event.type === 'hit').length, 1, `${seat}: the low kick reaches the crouched body`);
    assert.equal(hit.other.hp, 227, `${seat}: the crouched target takes the authored 13`);
    hit.round.dispose();
    // The same low line against the held low guard resolves as a normal block.
    const guarded = mirror(seat, 300);
    const lowGuard = frame({ down: true, block: true });
    step(guarded, frame({ down: true }), lowGuard);
    step(guarded, attacker, lowGuard);
    const events: FightEvent[] = [];
    for (let i = 0; i < 120; i++) {
      events.push(...step(guarded, frame({ down: true }), lowGuard));
      if (!guarded.me.action && i > 1) break;
    }
    assert.equal(events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard holds the low kick`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: the low guard takes no damage`);
    assert.equal(guarded.other.hp, 240, `${seat}: the low guard keeps full health`);
    guarded.round.dispose();
  }
});
