import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { edgeReturnPlan } from '../src/fight/abilities.ts';
import { EDGE_RETURN_HIDDEN_END, EDGE_RETURN_LANDING_OFFSET, EDGE_RETURN_TOUCHDOWN, edgeReturnExitEnd, edgeReturnX } from '../src/fight/moves.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import type { DirectionFrame, Fight, InputEvent, PressButton, Seat } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...directionFrame(idleInput()), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const chord = (facing: 1 | -1, crouch = false): FightInput =>
  frame({ ...(facing === 1 ? { right: true } : { left: true }), ...(crouch ? { down: true } : {}) }, [press('heavy')]);

function humanRound(seat: Seat, animatorX: number, targetX: number, crouch = false) {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const me = s[seatSlot[seat]], other = s[seatSlot[opponentSeat(seat)]];
  me.x = animatorX; me.facing = facing;
  other.x = targetX; other.facing = facing === 1 ? -1 : 1;
  if (crouch) me.crouch = true;
  return { round, s, me, other, seat, facing };
}

test('human Forward + Heavy starts the shared flight from the middle and from each corner, in both seats and facings', () => {
  const cases: Array<{ seat: Seat; animatorX: number; targetX: number; crouch?: boolean }> = [
    { seat: 'p1', animatorX: 800, targetX: 1050 },
    { seat: 'p1', animatorX: 800, targetX: 1050, crouch: true },
    { seat: 'p2', animatorX: 800, targetX: 550 },
    { seat: 'p1', animatorX: combatData.arena.minX, targetX: 700 },
    { seat: 'p2', animatorX: combatData.arena.maxX, targetX: 900 },
    { seat: 'p1', animatorX: 1120, targetX: 700 },
    { seat: 'p2', animatorX: 480, targetX: 900 },
  ];
  for (const staged of cases) {
    const b = humanRound(staged.seat, staged.animatorX, staged.targetX, staged.crouch);
    if (staged.crouch) {
      for (let i = 0; i < 10 && !b.me.crouch; i++) {
        b.round.stepFrame(b.seat === 'p1' ? { p1: frame({ down: true }), p2: idle() } : { p1: idle(), p2: frame({ down: true }) });
      }
    }
    const plan = edgeReturnPlan(b.s, staged.seat);
    assert.ok(plan, `${staged.seat} ${staged.animatorX}: the shared corridor exists`);
    const input = chord(b.facing, staged.crouch === true);
    b.round.stepFrame(b.seat === 'p1' ? { p1: input, p2: idle() } : { p1: idle(), p2: input });
    assert.equal(b.me.action?.kind, 'animatorEdgeReturn', `${staged.seat} starts from ${staged.animatorX}`);
    assert.deepEqual(b.me.action!.edge, plan, 'the committed plan rides the action');
    let hidden = false, returned = false;
    for (let i = 0; i < 240 && b.me.action !== null; i++) {
      b.round.stepFrame({ p1: idle(), p2: idle() });
      if (b.me.action?.kind === 'animatorEdgeReturn') {
        hidden ||= b.me.action.time > 0.23 && b.me.action.time <= EDGE_RETURN_HIDDEN_END;
        returned ||= b.me.action.time > EDGE_RETURN_HIDDEN_END && b.me.action.time < EDGE_RETURN_TOUCHDOWN;
        assert.ok(Math.abs(b.me.x - edgeReturnX(plan!, b.me.action.time)) < 1e-6, 'the live root stays on the committed arc');
      }
    }
    assert.equal(b.me.action, null, `${staged.seat} completes the flight`);
    assert.equal(hidden, true, 'the hidden interval stays bounded');
    assert.equal(returned, true, 'the visible return stays bounded');
    assert.equal(b.me.x, plan!.landing, 'the landing stays behind the starting side');
    b.round.dispose();
  }
});

test('a defender who walks after takeoff can make the committed strike miss, and a held guard still answers the reentry', () => {
  const miss = humanRound('p1', 800, 1050);
  miss.round.stepFrame({ p1: chord(1), p2: idle() });
  assert.equal(miss.me.action?.kind, 'animatorEdgeReturn');
  const landing = miss.me.action!.edge!.landing;
  let events: Array<{ type: string; attack?: string }> = [];
  for (let i = 0; i < 240 && miss.me.action !== null; i++) {
    miss.round.stepFrame({ p1: idle(), p2: frame({ left: true }) });
    events = events.concat(miss.s.events as typeof events);
  }
  assert.equal(miss.me.x, landing, 'the landing never chases the defender');
  assert.ok(!events.some(event => event.type === 'hit' || event.type === 'block'), 'the moved defender is not struck');
  miss.round.dispose();

  const guard = humanRound('p1', 800, 1050);
  guard.round.stepFrame({ p1: chord(1), p2: idle() });
  let blocked = false;
  for (let i = 0; i < 240 && guard.me.action !== null; i++) {
    guard.round.stepFrame({ p1: idle(), p2: frame({ block: true }) });
    blocked ||= (guard.s.events as Array<{ type: string; attack?: string }>).some(event => event.type === 'block' && event.attack === 'animatorEdgeReturn');
  }
  assert.equal(blocked, true, 'the visible reentry stays defendable');
  assert.equal(guard.other.maxHp - guard.other.hp, 0, 'the guarded strike takes no health');
  guard.round.dispose();
});

test('a mid-arena departure can be interrupted, and the body falls back inside the walls', () => {
  const b = humanRound('p1', 700, 900);
  b.round.stepFrame({ p1: chord(1), p2: idle() });
  assert.equal(b.me.action?.kind, 'animatorEdgeReturn');
  let interrupted = false;
  for (let i = 0; i < 300 && !(interrupted && b.me.y === 0); i++) {
    b.round.stepFrame({ p1: idle(), p2: frame({}, [press('light')]) });
    interrupted ||= (b.s.events as Array<{ type: string; target?: string }>).some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.equal(interrupted, true, 'the defender interrupts the open-space departure');
  assert.equal(b.me.action, null, 'the interrupted jump leaves the ordinary fall');
  assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, 'the interrupted body stays inside the walls');
  assert.equal(b.me.y, 0, 'the interrupted body lands');
  b.round.dispose();
});

test('hitstop can delay reentry without changing the committed landing, and an illegal landing never lifts the fighter', () => {
  const delayed = humanRound('p1', 800, 1050);
  delayed.round.stepFrame({ p1: chord(1), p2: idle() });
  for (let i = 0; i < 80 && !(delayed.me.action && delayed.me.action.time > EDGE_RETURN_HIDDEN_END); i++) {
    delayed.round.stepFrame({ p1: idle(), p2: idle() });
  }
  delayed.me.stop = 0.2;
  const frozen = delayed.me.action!.time;
  for (let i = 0; i < 8; i++) delayed.round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(delayed.me.action!.time, frozen, 'hitstop holds the delayed reentry');
  delayed.me.stop = 0;
  for (let i = 0; i < 240 && delayed.me.action !== null; i++) delayed.round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(delayed.me.x, 1050 + EDGE_RETURN_LANDING_OFFSET, 'the delayed flight still lands on the committed root');
  delayed.round.dispose();

  const blocked = humanRound('p1', 800, 1300);
  assert.equal(edgeReturnPlan(blocked.s, 'p1'), null, 'a landing outside the walls is refused');
  blocked.round.stepFrame({ p1: chord(1), p2: idle() });
  assert.equal(blocked.me.action, null, 'the refused corridor starts nothing');
  assert.equal(blocked.me.y, 0, 'the refused corridor never lifts the fighter');
  blocked.round.dispose();
});

test('the committed plan ignores camera width: the same roots produce the same exit from the catalog arena', () => {
  const state = createFightState('street', false, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
  state.phase = 'fighting';
  state.player.x = 800; state.player.facing = 1;
  state.worker.x = 1050; state.worker.facing = -1;
  const plan = edgeReturnPlan(state, 'p1');
  assert.ok(plan);
  assert.equal(edgeReturnX(plan!, 0.33), edgeReturnExitEnd(-1, combatData.arena.width));
  assert.equal(edgeReturnExitEnd(-1, 1600), -166);
  assert.equal(edgeReturnExitEnd(1, 1600), 1766);
});

test('the named CPU keeps the brick as the live long-range opener before the open-space return can draw', () => {
  const open = createFightState('street', false, { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } });
  open.phase = 'fighting'; open.countdown = 0;
  open.player.x = 430; open.worker.x = 1170;
  open.player.facing = 1; open.worker.facing = -1;
  const session = new FightSession('street', false, open);
  session.start();
  let jumped = false;
  for (let i = 0; i < 360; i++) {
    session.stepFrame(idle());
    jumped ||= open.worker.action?.kind === 'animatorEdgeReturn';
    if (open.animator.p2.lastWasBrick) break;
  }
  assert.equal(jumped, false, 'the live brick band keeps the open-space return out of the first draw');
  session.dispose();
});

test('the named CPU starts the edge return from open space and from the corner, then refuses an immediate repeat', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const match = seat === 'p1'
      ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } as const }
      : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } as const };
    const open = createFightState('street', false, match);
    open.phase = 'fighting'; open.countdown = 0;
    const me = open[seatSlot[seat]], other = open[seatSlot[opponentSeat(seat)]];
    me.x = seat === 'p1' ? 480 : 1120;
    other.x = seat === 'p1' ? 980 : 620;
    me.facing = seat === 'p1' ? 1 : -1;
    other.facing = seat === 'p1' ? -1 : 1;
    open.cooldowns.brickToss[seatSlot[seat]] = 10;
    open.animator[seat].lastWasBrick = true;
    open.animator[seat].lastWasPounce = true;
    open.animator[seat].lastWasAirWheel = true;
    open.animator[seat].airWheelPause = 2.5;
    const session = new FightSession('street', false, open);
    session.start();
    let started = false, launchX = me.x;
    for (let i = 0; i < 900 && !started; i++) {
      session.stepFrame(idle());
      if (me.action?.kind === 'animatorEdgeReturn') {
        started = true;
        launchX = me.action.edge!.x0;
      }
    }
    assert.equal(started, true, `${seat}: the named CPU selects the open-space return`);
    assert.ok(launchX > 335 && launchX < 1265, `${seat}: the launch sits outside the former corner bands (${launchX})`);
    assert.equal(open.animator[seat].lastWasEdgeReturn, true, `${seat}: the start arms the repeat guard`);
    for (let i = 0; i < 240 && me.action !== null; i++) session.stepFrame(idle());
    const again = me.action?.kind === 'animatorEdgeReturn';
    assert.equal(again, false, `${seat}: the same step after landing does not restart the return`);
    let next: string | null = null;
    for (let i = 0; i < 180 && next === null; i++) {
      session.stepFrame(idle());
      if (me.action && me.action.kind !== 'animatorEdgeReturn') next = me.action.kind;
      assert.notEqual(me.action?.kind, 'animatorEdgeReturn', `${seat}: the reuse interval still refuses the repeat`);
    }
    assert.ok(next, `${seat}: the next legal selection starts after the refused repeat`);
    session.dispose();

    const corner = createFightState('street', false, match);
    corner.phase = 'fighting'; corner.countdown = 0;
    const cMe = corner[seatSlot[seat]], cOther = corner[seatSlot[opponentSeat(seat)]];
    cMe.x = seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX;
    cOther.x = seat === 'p1' ? combatData.arena.minX + 250 : combatData.arena.maxX - 250;
    cMe.facing = seat === 'p1' ? 1 : -1;
    cOther.facing = seat === 'p1' ? -1 : 1;
    corner.cooldowns.brickToss[seatSlot[seat]] = 10;
    corner.animator[seat].lastWasBrick = true;
    corner.animator[seat].lastWasPounce = true;
    const cornerSession = new FightSession('street', false, corner);
    cornerSession.start();
    let escaped = false;
    for (let i = 0; i < 900 && !escaped; i++) {
      cornerSession.stepFrame(idle());
      escaped = cMe.action?.kind === 'animatorEdgeReturn';
    }
    assert.equal(escaped, true, `${seat}: the cornered CPU still takes the escape`);
    cornerSession.dispose();
  }
});
