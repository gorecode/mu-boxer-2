import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFallbackDrawData, idleFallbackPose } from '../src/fight/boxer-animation.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { directionFrame, idleInput } from '../src/fight/model.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor } from '../src/fight/fighters.ts';
import type { DirectionFrame, InputEvent, MatchConfig } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';

const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput => ({
  held: { ...directionFrame(idleInput()), ...held },
  events,
  jump: false,
  dodge: false,
});

/** Stages two live human seats past the countdown; the officer takes the named slot. */
function staged(officerSeat: 'p1' | 'p2', officerX = 950, gap = 160):
  { session: FightSession; fight: ReturnType<typeof createFightState>; officerSeat: 'p1' | 'p2' } {
  const match: MatchConfig = officerSeat === 'p2'
    ? { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const fight = createFightState('street', false, match);
  const session = new FightSession('street', false, fight, undefined, undefined);
  fight.phase = 'fighting'; fight.countdown = 0;
  const attacker = officerSeat === 'p2' ? fight.player : fight.worker;
  const officer = officerSeat === 'p2' ? fight.worker : fight.player;
  // The attacker stands on the near side and faces the officer.
  if (officerSeat === 'p2') { attacker.x = officerX - gap; attacker.facing = 1; officer.facing = -1; }
  else { attacker.x = officerX + gap; attacker.facing = -1; officer.facing = 1; }
  officer.x = officerX;
  return { session, fight, officerSeat };
}

const attackerSeat = (officerSeat: 'p1' | 'p2'): 'p1' | 'p2' => officerSeat === 'p2' ? 'p1' : 'p2';

test('an ordinary hit draws the approved hurt cel and the officer recovers to his stance', () => {
  const { session, fight, officerSeat } = staged('p2');
  const officer = fight.worker;
  const other = attackerSeat(officerSeat);
  for (let i = 0; i < 10; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  // A real jab into the unguarded officer: the shared rules land it.
  for (let i = 0; i < 4; i++) {
    const frames = { p1: seatFrame(), p2: seatFrame() };
    frames[other] = i === 0 ? seatFrame({}, [{ type: 'press', button: 'light' }]) : seatFrame();
    session.stepRound(frames);
  }
  let sawHit = false, sawHurtPose = false;
  for (let i = 0; i < 60 && !sawHit; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame() });
    sawHit ||= fight.events.some(event => event.type === 'hit' && event.target === 'worker');
    sawHurtPose ||= officer.reaction !== null && idleFallbackPose('officer', officer, fight.time) === 14;
  }
  assert.ok(sawHit, 'the jab lands');
  assert.ok(officer.hp < officer.maxHp, 'the jab takes real health');
  assert.ok(sawHurtPose, 'the ordinary damage draws the approved hit cel');
  assert.equal(idleFallbackDrawData('officer', officer, fight.time)?.stateCel, 14,
    'the diagnostic names the hit cel while the reaction runs');
  // The reaction settles and the officer returns to his own idle cels.
  for (let i = 0; i < 120 && officer.reaction !== null; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(officer.reaction, null, 'the hit stun ends');
  assert.ok([0, 1].includes(idleFallbackPose('officer', officer, fight.time)), 'the recovery returns to the idle stance');
  session.dispose();
});

test('the launch reaction keeps the generic hit cel in the air', () => {
  const { session, fight, officerSeat } = staged('p2', 950, 130);
  const officer = fight.worker;
  const other = attackerSeat(officerSeat);
  for (let i = 0; i < 10; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  const frames = { p1: seatFrame(), p2: seatFrame() };
  frames[other] = seatFrame({}, [{ type: 'attack', kind: 'upper' }]);
  session.stepRound(frames);
  let airborne = false;
  for (let i = 0; i < 160; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame() });
    if (officer.y > 0) {
      airborne = true;
      assert.equal(officer.reaction, 'launch', 'the launch reaction engages');
      assert.equal(idleFallbackPose('officer', officer, fight.time), 14,
        'no dedicated launch art: the generic hit fallback draws the approved hit cel');
      assert.ok(officer.hp > 0, 'the launch stays nonlethal here');
    }
  }
  assert.ok(airborne, 'the upper lifts the officer');
  session.dispose();
});

test('a nonlethal knockdown shows the falling cel, then the grounded cel, then he rises', () => {
  const { session, fight, officerSeat } = staged('p2', 950, 150);
  const officer = fight.worker;
  const other = attackerSeat(officerSeat);
  for (let i = 0; i < 10; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  const frames = { p1: seatFrame(), p2: seatFrame() };
  frames[other] = seatFrame({}, [{ type: 'attack', kind: 'crouchSweep' }]);
  session.stepRound(frames);
  let sawFalling = false, sawGrounded = false;
  // The sweep keeps its own windup, so the window covers the whole swing.
  for (let i = 0; i < 220; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame() });
    sawFalling ||= officer.reaction === 'down' && officer.hurt > 0 && idleFallbackPose('officer', officer, fight.time) === 15;
    sawGrounded ||= officer.reaction === 'down' && officer.hurt <= 0 && idleFallbackPose('officer', officer, fight.time) === 16;
  }
  assert.ok(sawFalling, 'the knockdown opens on the approved falling cel');
  assert.ok(sawGrounded, 'the landing holds the approved grounded cel');
  assert.ok(officer.hp > 0, 'the sweep stays nonlethal');
  assert.equal(officer.reaction, null, 'the natural rise ends the reaction');
  assert.ok([0, 1].includes(idleFallbackPose('officer', officer, fight.time)), 'he rises back to the idle stance');
  session.dispose();
});

test('the KO holds the grounded pose through the whole round ending', () => {
  const { session, fight, officerSeat } = staged('p2', 950, 150);
  const officer = fight.worker;
  const other = attackerSeat(officerSeat);
  for (let i = 0; i < 10; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  // One decisive blow from the shared rules: the vitals leave a jab's worth.
  officer.hp = 9;
  const frames = { p1: seatFrame(), p2: seatFrame() };
  frames[other] = seatFrame({}, [{ type: 'attack', kind: 'crouchSweep' }]);
  session.stepRound(frames);
  let sawFalling = false, landed = false;
  for (let i = 0; i < 400; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame() });
    if (officer.hp <= 0) {
      assert.equal(officer.reaction, 'down', 'the ending keeps the knockdown reaction');
      sawFalling ||= officer.y > 0 && idleFallbackPose('officer', officer, fight.time) === 15;
      if (officer.y === 0 && officer.hurt <= 0) {
        landed = true;
        assert.equal(idleFallbackPose('officer', officer, fight.time), 16, 'the grounded pose holds after the landing');
        assert.equal(idleFallbackDrawData('officer', officer, fight.time)?.stateCel, 16,
          'the diagnostic names the grounded cel through the ending');
      }
      if (fight.ending?.stage === 'fade') assert.equal(idleFallbackPose('officer', officer, fight.time), 16,
        'the grounded pose holds through the fade');
    }
    if (fight.phase !== 'fighting' && fight.phase !== 'ending') break;
  }
  assert.equal(fight.ending?.reason, 'ko', 'the decisive blow ends the round by KO');
  assert.ok(sawFalling, 'the KO fall plays the approved falling cel');
  assert.ok(landed, 'the KO lands');
  session.dispose();
});

test('the reactions follow the officer into the first seat', () => {
  const { session, fight, officerSeat } = staged('p1', 950, 150);
  const officer = fight.player;
  const other = attackerSeat(officerSeat);
  for (let i = 0; i < 10; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  const frames = { p1: seatFrame(), p2: seatFrame() };
  frames[other] = seatFrame({}, [{ type: 'attack', kind: 'crouchSweep' }]);
  session.stepRound(frames);
  let sawFalling = false, sawGrounded = false;
  // The sweep keeps its own windup, so the window covers the whole swing.
  for (let i = 0; i < 220; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame() });
    sawFalling ||= officer.reaction === 'down' && officer.hurt > 0 && idleFallbackPose('officer', officer, fight.time) === 15;
    sawGrounded ||= officer.reaction === 'down' && officer.hurt <= 0 && idleFallbackPose('officer', officer, fight.time) === 16;
  }
  assert.ok(sawFalling && sawGrounded, 'the first seat plays the same fall and ground cels');
  assert.ok([0, 1].includes(idleFallbackPose('officer', officer, fight.time)), 'the first seat rises back to the idle stance');
  session.dispose();
});

test('a fighter without the reaction declarations keeps his own fallback', () => {
  const base = FIGHTERS.descriptor('officer') as FighterDescriptor;
  const source = defineFighterRegistry([
    FIGHTERS.descriptor('boxer') as FighterDescriptor,
    { ...(base as FighterDescriptor), id: 'cadet', art: { ...base.art, states: { crouch: 11 } } },
  ]);
  const fight = createFightState('street', false, { p1: 'boxer', p2: 'cadet', controllers: { p1: 'human', p2: 'human' } }, source);
  const cadet = fight.worker;
  cadet.reaction = 'down'; cadet.hurt = .2; cadet.hp = 100;
  assert.ok([0, 1].includes(idleFallbackPose('cadet', cadet, fight.time, source)),
    'no declared falling cel: the undeclared state falls back to the fighter\'s own cels');
  cadet.reaction = 'light'; cadet.hurt = .2;
  assert.ok([0, 1].includes(idleFallbackPose('cadet', cadet, fight.time, source)),
    'no declared hurt cel: the ordinary hit keeps the idle fallback');
  cadet.reaction = null; cadet.hp = 0;
  assert.ok([0, 1].includes(idleFallbackPose('cadet', cadet, fight.time, source)),
    'no declared ground cel: the KO keeps the idle fallback');
});
