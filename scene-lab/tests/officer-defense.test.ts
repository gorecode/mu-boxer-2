import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFallbackDrawData, idleFallbackPose, officerIdleIndex } from '../src/fight/boxer-animation.ts';
import { createFightState, idleInput, directionFrame } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import type { DirectionFrame, InputEvent, MatchConfig } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';

const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput => ({
  held: { ...directionFrame(idleInput()), ...held },
  events,
  jump: false,
  dodge: false,
});

/** Stages a live human Officer seat at `officerX` facing the Boxer, past the countdown. */
function staged(officerX = 950): { session: FightSession; fight: ReturnType<typeof createFightState> } {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'human' } };
  const fight = createFightState('street', false, match);
  const session = new FightSession('street', false, fight, undefined, undefined);
  fight.phase = 'fighting'; fight.countdown = 0;
  fight.player.x = officerX - 180; fight.worker.x = officerX;
  fight.player.facing = 1; fight.worker.facing = -1;
  return { session, fight };
}

test('the approved state poses follow the live stance through the shared resolver', () => {
  const { session, fight } = staged();
  const officer = fight.worker;
  // Standing: the idle breathing cels of the fight clock.
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(officer.blocking, false);
  assert.equal(officer.crouch, false);
  assert.ok([0, 1].includes(idleFallbackPose('officer', officer, fight.time)), 'the idle stance draws the idle cels');
  // Held down selects the approved crouch pose.
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ down: true }) });
  assert.equal(officer.crouch, true, 'the granted crouch engages');
  assert.equal(idleFallbackPose('officer', officer, fight.time), 11, 'held down draws the approved crouch pose');
  assert.equal(idleFallbackDrawData('officer', officer, fight.time)?.stateCel, 11, 'the diagnostic names the state cel');
  assert.equal(idleFallbackDrawData('officer', officer, fight.time)?.idleCel, null, 'no idle cel while a state pose draws');
  // The guard over held down selects the low guard.
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ down: true, block: true }) });
  assert.equal(officer.blocking, true);
  assert.equal(officer.crouch, true);
  assert.equal(idleFallbackPose('officer', officer, fight.time), 13, 'the crouched guard draws the approved low guard');
  // Releasing the guard while down stays held returns to the ordinary crouch.
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ down: true }) });
  assert.equal(officer.blocking, false);
  assert.equal(officer.crouch, true);
  assert.equal(idleFallbackPose('officer', officer, fight.time), 11, 'the released guard returns to the crouch');
  // Releasing down returns to the idle stance.
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(officer.crouch, false);
  assert.ok(idleFallbackDrawData('officer', officer, fight.time)?.idleCel !== null, 'the idle cel reports again');
  session.dispose();
});

test('the standing guard draws the high pose and keeps it through the guard reaction', () => {
  const { session, fight } = staged();
  const officer = fight.worker;
  for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ block: true }) });
  assert.equal(officer.blocking, true);
  assert.equal(officer.crouch, false);
  assert.equal(idleFallbackPose('officer', officer, fight.time), 12, 'the standing guard draws the approved high guard');
  // A jab into the held guard: the shared rules defend it and the pose stays the high guard.
  for (let i = 0; i < 4; i++) {
    session.stepRound({ p1: i === 0 ? seatFrame({}, [{ type: 'press', button: 'light' }]) : seatFrame(), p2: seatFrame({ block: true }) });
  }
  let sawBlock = false, sawReaction = false, minHp = officer.hp;
  for (let i = 0; i < 80; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame({ block: true }) });
    if (fight.events.some(event => event.type === 'block' && event.target === 'worker')) sawBlock = true;
    if (officer.reaction === 'guard') sawReaction = true;
    minHp = Math.min(minHp, officer.hp);
  }
  assert.ok(sawBlock, 'the guarded jab reports a block');
  assert.ok(sawReaction, 'the guard reaction engages');
  assert.equal(minHp, officer.maxHp, 'the held guard gives no health away');
  assert.equal(idleFallbackPose('officer', officer, fight.time), 12, 'the guard pose holds through the reaction');
  session.dispose();
});

test('the low guard defends what the standing guard cannot', () => {
  const runLow = (held: Partial<DirectionFrame>): { defended: boolean; damage: number } => {
    const { session, fight } = staged();
    const officer = fight.worker;
    for (let i = 0; i < 20; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame(held) });
    let defended = false, minHp = officer.hp;
    // `low` is the trusted diagnostic injection: the boxer's leg hit with its real level.
    for (let i = 0; i < 4; i++) {
      session.stepRound({ p1: i === 0 ? seatFrame({}, [{ type: 'attack', kind: 'low' }]) : seatFrame(), p2: seatFrame(held) });
    }
    for (let i = 0; i < 80; i++) {
      session.stepRound({ p1: seatFrame(), p2: seatFrame(held) });
      if (fight.events.some(event => event.type === 'block' && event.target === 'worker')) defended = true;
      minHp = Math.min(minHp, officer.hp);
    }
    session.dispose();
    return { defended, damage: officer.maxHp - minHp };
  };
  const standing = runLow({ block: true });
  assert.equal(standing.defended, false, 'the standing guard cannot answer the leg hit');
  assert.equal(standing.damage, 11, 'the unguarded level takes the real damage');
  const low = runLow({ block: true, down: true });
  assert.equal(low.defended, true, 'the crouching guard defends the leg hit');
  assert.equal(low.damage, 0, 'the low guard gives no health away');
});

test('the states the Officer does not declare stay refused in a live seat', () => {
  const { session, fight } = staged();
  const officer = fight.worker;
  const before = { seq: fight.actionSeq, y: officer.y };
  let sawJump = false;
  for (let i = 0; i < 40; i++) {
    session.stepRound({ p1: seatFrame(), p2: { ...seatFrame({ block: false }), jump: true } });
    if (fight.events.some(event => event.type === 'jump' && event.target === 'worker')) sawJump = true;
  }
  assert.equal(officer.y, before.y, 'no jump capability, no air time');
  assert.equal(sawJump, false, 'the refused input emits no jump');
  assert.equal(officer.action, null, 'no hidden action');
  assert.equal(fight.actionSeq, before.seq, 'no execution id');
  assert.equal(fight.shot.ammo.worker, 6, 'the refused input spends no cartridge');
  session.dispose();
});

test('the officer panel and idle adapter agree with the declarations', () => {
  assert.deepEqual([...fighterTouchInputs('officer')], ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'shot', 'shotDown', 'dogSummon']);
  // The idle adapter reads the same declared clip the presentation draws.
  assert.ok(officerIdleIndex(0.1) === 0 || officerIdleIndex(0.1) === 1);
});
