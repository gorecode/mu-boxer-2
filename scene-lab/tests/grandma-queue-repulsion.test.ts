import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
import type { Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Grandma's Queue Starts Here repulsion (#1081, #1037): a clean barrier pulse
 * displaces the defender away from the caster through the shared hit reaction
 * in both facings, the arena wall keeps clamping the push, a whiff moves and
 * damages nobody, and a held guard still blocks the pulse for zero health loss.
 */
const tuning = combatData.projectile.queue;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
/** One relative Forward → Forward + Heavy chord: real direction-change events plus the press. */
const chord = (facing: 1 | -1): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left';
  return [
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [press('heavy')]),
  ];
};

interface Round {
  round: PvPRound;
  s: Fight;
  me: Fighter;
  other: Fighter;
  seat: 'p1' | 'p2';
}

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

/** A two-human round with Grandma on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 290): Round {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'grandma', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'grandma', p2Controller: 'human' });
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

function step(b: Round, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function cast(b: Round, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (const sample of chord(b.me.facing as 1 | -1)) events.push(...step(b, sample, other));
  assert.equal(b.me.action?.kind, 'grandmaQueue', `${b.seat}: the chord starts the queue cast`);
  return events;
}

/** Idles both seats until the cast, barrier, reaction and residual motion all settle. */
function settle(b: Round, other: FightInput = idleFightInput(), limit = 400): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit; i++) {
    const active = b.me.action !== null || b.s.queue.pending.player !== null || b.s.queue.pending.worker !== null ||
      b.s.queue.active.length > 0 || b.other.knockback !== 0 || b.other.stun > 0 || b.other.stop > 0 || b.other.reaction !== null;
    if (!active) return events;
    events.push(...step(b, idleFightInput(), other));
  }
  assert.fail(`${b.seat}: the cast, barrier and reaction settle within ${limit} steps`);
  return events;
}

const contacts = (events: FightEvent[]): Extract<FightEvent, { type: 'projectile' }>[] =>
  events.filter((event): event is Extract<FightEvent, { type: 'projectile' }> =>
    event.type === 'projectile' && (event.projectile as { phase?: string }).phase === 'contact');

test('one clean barrier pulse displaces the defender away from Grandma in both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const facing = b.me.facing as 1 | -1;
    const startX = b.other.x, hp0 = b.other.hp;
    const events = [...cast(b), ...settle(b)];
    const landed = contacts(events);
    assert.equal(landed.length, 1, `${seat}: the barrier resolves exactly one contact`);
    assert.equal((landed[0]!.projectile as { outcome: string }).outcome, 'body', `${seat}: the clean pulse lands`);
    assert.equal(b.other.hp, hp0 - tuning.damage, `${seat}: the barrier takes its configured damage once`);
    const delta = b.other.x - startX;
    assert.ok(delta * facing > 0, `${seat}: the defender is displaced away from the caster (${delta})`);
    assert.ok(Math.abs(delta) >= tuning.push / 2, `${seat}: the configured push carries the defender (${delta})`);
    assert.equal(b.round.outcome(), null, `${seat}: the pulse leaves the round running`);
    b.round.dispose();
  }
});

test('the arena walls clamp the barrier push from either side', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 270);
    const facing = b.me.facing as 1 | -1;
    const wall = facing === 1 ? combatData.arena.maxX : combatData.arena.minX;
    b.me.x = wall - facing * tuning.launchAhead;
    b.other.x = wall - facing * 10;
    const hp0 = b.other.hp;
    const events = cast(b);
    assert.equal(contacts(events).length, 0, `${seat}: the wall reach starts before contact`);
    let extreme = b.other.x;
    for (let i = 0; i < 400; i++) {
      const active = b.me.action !== null || b.s.queue.pending.player !== null || b.s.queue.pending.worker !== null ||
        b.s.queue.active.length > 0 || b.other.knockback !== 0 || b.other.stun > 0 || b.other.stop > 0 || b.other.reaction !== null;
      if (!active) break;
      events.push(...step(b, idleFightInput()));
      assert.ok(b.other.x >= combatData.arena.minX && b.other.x <= combatData.arena.maxX, `${seat}: step ${i + 1} stays inside the arena`);
      extreme = facing === 1 ? Math.max(extreme, b.other.x) : Math.min(extreme, b.other.x);
    }
    assert.equal(contacts(events).length, 1, `${seat}: the wall-side defender still takes the pulse`);
    assert.equal(b.other.hp, hp0 - tuning.damage, `${seat}: the wall does not suppress the pulse damage`);
    assert.equal(b.other.x, wall, `${seat}: the push stops at the wall`);
    assert.equal(extreme, wall, `${seat}: the body never crosses the wall`);
    b.round.dispose();
  }
});

test('a barrier whiff moves nobody and takes no health', () => {
  const b = branch('p1', 500);
  const startX = b.other.x, hp0 = b.other.hp;
  const events = [...cast(b), ...settle(b)];
  assert.equal(contacts(events).length, 0, 'the whiff resolves no contact');
  assert.equal(b.other.x, startX, 'the whiff displaces nobody');
  assert.equal(b.other.hp, hp0, 'the whiff takes no health');
  assert.equal(b.s.queue.active.length, 0, 'the whiffed barrier expires through its TTL');
  assert.equal(b.me.action, null, 'the cast completes into idle');
  b.round.dispose();
});

test('a held guard still blocks the barrier pulse for zero health loss', () => {
  const b = branch('p1');
  const guard = frame({ block: true });
  const startX = b.other.x, hp0 = b.other.hp;
  const events = [...cast(b, guard), ...settle(b, guard)];
  const landed = contacts(events);
  assert.equal(landed.length, 1, 'the held guard resolves the barrier once');
  assert.equal((landed[0]!.projectile as { outcome: string }).outcome, 'blocked', 'the guard outcome blocks the barrier');
  assert.equal(b.other.hp, hp0, 'the blocked barrier takes no health');
  assert.equal(b.other.x, startX, 'the blocked barrier does not displace the guard');
  assert.equal(b.s.queue.active.length, 0, 'the resolved barrier is cleaned up');
  b.round.dispose();
});
