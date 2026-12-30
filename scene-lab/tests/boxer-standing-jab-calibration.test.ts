import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterPubliclyPickable, fighterVitals } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { BOXER_BODY_JAB_GEOMETRY, BOXER_BODY_JAB_POSE, boxerBodyJabCalibration, boxerBodyJabForSlot } from '../src/fight/matchup-calibration.ts';
import { boxerPose, spriteSelection } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import type { CharacterId, DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Boxer's close standing-jab matchup calibration (#1134, #1160): the runtime
 * scale calibrations raise Angelika, Grandma and Bandit into Boxer's ordinary
 * standing high-jab band, so all three keep the standard high jab while the
 * boxer-8 body-jab drawing/geometry remains the fallback for any future
 * upright grounded opponent below that band. Worker keeps the ordinary high
 * jab, crouching targets still duck it, and the low inputs keep their routes.
 */
const SHORT: readonly CharacterId[] = ['angelika', 'grandma', 'bandit'];
const GAP = 177;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent { return { type: 'press', button }; }

interface Duel {
  round: PvPRound;
  s: Fight;
  boxer: Fight['player'];
  target: Fight['player'];
  boxerSlot: 'player' | 'worker';
  sawLightReaction?: boolean;
}

function duel(boxerSeat: 'p1' | 'p2', opponent: CharacterId, gap = GAP): Duel {
  const round = createPvPRound(boxerSeat === 'p1'
    ? { p1: 'boxer', p2: opponent, p2Controller: 'human' }
    : { p1: opponent, p2: 'boxer', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  if (boxerSeat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return {
    round, s,
    boxer: boxerSeat === 'p1' ? s.player : s.worker,
    target: boxerSeat === 'p1' ? s.worker : s.player,
    boxerSlot: boxerSeat === 'p1' ? 'player' : 'worker',
  };
}

function step(d: Duel, boxerInput: FightInput, targetInput: FightInput = idleFightInput()): FightEvent[] {
  d.round.stepFrame(d.boxerSlot === 'player' ? { p1: boxerInput, p2: targetInput } : { p1: targetInput, p2: boxerInput });
  return [...(d.s.events as FightEvent[])];
}

function playBoxer(d: Duel, first: FightInput, targetInput: FightInput = idleFightInput()): FightEvent[] {
  d.sawLightReaction = false;
  const take = (sample: FightInput): FightEvent[] => {
    const batch = step(d, sample, targetInput);
    if (d.target.reaction === 'light' || d.target.hurt > 0) d.sawLightReaction = true;
    return batch;
  };
  const events = [...take(first)];
  for (let i = 0; i < 160 && d.boxer.action !== null; i++) events.push(...take(idleFightInput()));
  return events;
}

test('the calibrated body jab uses the existing boxer-8 drawing and its aligned measured geometry', () => {
  assert.equal(RULES_IDENTITY_VERSION, 180, 'the matchup calibration moves the rules identity');
  assert.equal(BOXER_BODY_JAB_POSE, 8, 'the calibrated contact reuses the approved boxer-8 drawing');
  assert.deepEqual(BOXER_BODY_JAB_GEOMETRY.pose, 8);
  assert.deepEqual(BOXER_BODY_JAB_GEOMETRY.hurt, combatData.geometry.boxer[8], 'the hurt envelope is the boxer-8 measured envelope');
  assert.deepEqual(BOXER_BODY_JAB_GEOMETRY.hit, moves.low.cels[1]!.hit, 'the calibrated hit zone is the matching measured active low cel');
  assert.ok(BOXER_BODY_JAB_GEOMETRY.hit[0]!.bottom < 420 && BOXER_BODY_JAB_GEOMETRY.hit[0]!.top > 0,
    'the retained body-jab fallback band stays below the ordinary high-jab floor');
  const ox = 700;
  for (const facing of [1, -1] as const) {
    const f = createFightState('street', false, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS).player;
    f.x = ox; f.facing = facing; f.action = { kind: 'jab', time: moves.jab.windup + .01, connected: false };
    const standard = fighterGeometry(f, false, moves, 'boxer', FIGHTERS, false);
    const calibrated = fighterGeometry(f, false, moves, 'boxer', FIGHTERS, true);
    assert.deepEqual(standard.hit, [{ left: ox + (facing === 1 ? 55 : -273), right: ox + (facing === 1 ? 273 : -55), bottom: 420, top: 493 }], 'the ordinary jab keeps its high zone');
    assert.deepEqual(Box2(calibrated.hit[0]!), Box2({ left: ox + (facing === 1 ? 55 : -338), right: ox + (facing === 1 ? 338 : -55), bottom: 153, top: 223 }), 'the calibrated zone mirrors on both facings');
  }
  for (const opponent of SHORT) {
    const d = duel('p1', opponent);
    d.boxer.action = { kind: 'jab', time: moves.jab.windup + .02, connected: false };
    assert.equal(boxerBodyJabCalibration(d.boxer, d.target, 'boxer', opponent), false, `${opponent}: calibrated short target stays above the body-jab fallback floor`);
    assert.equal(boxerBodyJabForSlot(d.s, 'player'), false, `${opponent}: live slot keeps the ordinary standing jab`);
    d.round.dispose();
  }
  const d = duel('p1', 'angelika');
  d.boxer.action = { kind: 'jab', time: moves.jab.windup + .02, connected: false };
  assert.equal(boxerPose(d.boxer, moves, true), 8, 'the retained body-jab drawing path still draws the approved boxer-8');
  assert.deepEqual(spriteSelection(d.boxer, false, false, moves, true), { category: 'boxer', index: 8 }, 'the shared resolver draws boxer-8 when the fallback applies');
  assert.equal(boxerPose(d.boxer, moves, false), 2, 'the calibrated short target keeps the ordinary standing jab drawing');
  // The state guard still refuses the fallback for crouching, airborne and downed targets.
  d.target.crouch = true;
  assert.equal(boxerBodyJabForSlot(d.s, 'player'), false, 'a crouching short target keeps the high jab (duck stays intact)');
  d.target.crouch = false; d.target.y = 40;
  assert.equal(boxerBodyJabForSlot(d.s, 'player'), false, 'an airborne target keeps the high jab');
  d.target.y = 0; d.target.reaction = 'down';
  assert.equal(boxerBodyJabForSlot(d.s, 'player'), false, 'a downed target keeps the high jab');
  d.target.reaction = null;
  d.boxer.action = null;
  assert.equal(boxerBodyJabCalibration(d.boxer, d.target, 'boxer', 'angelika'), false, 'outside the active window no calibration drawing appears');
});

function Box2(box: { left: number; right: number; bottom: number; top: number }) {
  return { left: box.left, right: box.right, bottom: box.bottom, top: box.top };
}

test('close standing Light lands on Angelika, Grandma and Bandit in both seats and facings', () => {
  for (const opponent of SHORT) for (const seat of ['p1', 'p2'] as const) {
    const d = duel(seat, opponent);
    const before = d.target.hp;
    const events = playBoxer(d, frame({}, [press('light')]));
    const hits = events.filter(event => event.type === 'hit' && event.attack === 'jab');
    assert.equal(hits.length, 1, `${seat} vs ${opponent}: one close standing jab contact`);
    assert.equal(hits[0]!.power, moves.jab.damage, `${seat} vs ${opponent}: the ordinary light damage applies`);
    assert.equal(d.target.hp, before - moves.jab.damage, `${seat} vs ${opponent}: HP drops by the standing light damage`);
    assert.equal(d.target.hp, d.target.maxHp - 9, `${seat} vs ${opponent}: one jab costs 9 HP`);
    assert.equal(d.target.y, 0, `${seat} vs ${opponent}: the light reaction stays grounded`);
    assert.equal(d.sawLightReaction, true, `${seat} vs ${opponent}: the hit carries the ordinary light hurt reaction`);
  }
});

test('Grandma keeps the ordinary high jab after her runtime scale calibration', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const d = duel(seat, 'grandma');
    d.boxer.action = { kind: 'jab', time: moves.jab.windup + .02, connected: false };
    assert.equal(boxerBodyJabForSlot(d.s, seat === 'p1' ? 'player' : 'worker'), false, `${seat}: scaled Grandma no longer needs the body-jab drawing`);
    assert.equal(boxerPose(d.boxer, moves, false), 2, `${seat}: the active frame draws the ordinary standing jab`);
    const hit = fighterGeometry(d.boxer, false, moves, 'boxer', FIGHTERS, false);
    const hurt = fighterGeometry(d.target, seat === 'p2', moves, 'grandma', FIGHTERS, false);
    assert.equal(hit.hit.some(box => hurt.hurt.some(t => box.left <= t.right && box.right >= t.left && box.bottom <= t.top && box.top >= t.bottom)), true, `${seat}: the standard high jab zone overlaps the calibrated Grandma hurt envelope`);
  }
});

test('Worker keeps the ordinary standing jab as the positive control in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const d = duel(seat, 'worker');
    const before = d.target.hp;
    const events = playBoxer(d, frame({}, [press('light')]));
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'jab').length, 1, `${seat}: Worker is hit once`);
    assert.equal(d.target.hp, before - moves.jab.damage, `${seat}: Worker takes the same light damage`);
    assert.equal(d.target.hp, 240 - moves.jab.damage, `${seat}: Worker remains the standing benchmark`);
    assert.equal(boxerBodyJabForSlot(d.s, seat === 'p1' ? 'player' : 'worker'), false, `${seat}: Worker never triggers the short-target calibration`);
  }
});

test('the close low inputs keep working and both standing Light and S+N miss out of reach', () => {
  for (const opponent of SHORT) for (const seat of ['p1', 'p2'] as const) {
    const low = duel(seat, opponent);
    const lowEvents = playBoxer(low, frame({ down: true }, [press('leadKick')]), frame({ down: true }));
    const lowHits = lowEvents.filter(event => event.type === 'hit' && event.attack === 'crouchKick');
    assert.equal(lowHits.length, 1, `${seat} vs ${opponent}: close S+N still lands`);
    assert.equal(low.target.hp, low.target.maxHp - moves.crouchKick.damage, `${seat} vs ${opponent}: S+N keeps its 13 damage`);
    assert.equal(low.target.hp, low.target.maxHp - 13, `${seat} vs ${opponent}: the low input costs 13 HP`);

    const far = 520;
    const farJab = duel(seat, opponent, far);
    const missed = playBoxer(farJab, frame({}, [press('light')]));
    assert.equal(missed.filter(event => event.type === 'hit').length, 0, `${seat} vs ${opponent}: standing Light misses at ${far}`);
    assert.equal(farJab.target.hp, farJab.target.maxHp, `${seat} vs ${opponent}: the far jab scores nothing`);

    const farLow = duel(seat, opponent, far);
    const missedLow = playBoxer(farLow, frame({ down: true }, [press('leadKick')]), frame({ down: true }));
    assert.equal(missedLow.filter(event => event.type === 'hit').length, 0, `${seat} vs ${opponent}: S+N misses at ${far}`);
    assert.equal(farLow.target.hp, farLow.target.maxHp, `${seat} vs ${opponent}: the far low input scores nothing`);
  }
});

test('crouching short targets still duck the high standing jab, keeping the vertical rule intact', () => {
  for (const opponent of SHORT) for (const seat of ['p1', 'p2'] as const) {
    const d = duel(seat, opponent);
    const targetCrouch = frame({ down: true });
    for (let i = 0; i < 4; i++) step(d, idleFightInput(), targetCrouch);
    assert.equal(d.target.crouch, true, `${seat} vs ${opponent}: the held Down crouches the target`);
    const events = playBoxer(d, frame({}, [press('light')]), targetCrouch);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat} vs ${opponent}: a crouching target ducks the standing Light`);
    assert.equal(d.target.hp, d.target.maxHp, `${seat} vs ${opponent}: the ducked jab scores nothing`);
  }
});

interface StandingLightMatchupException {
  /** Owner decision that makes the close miss deliberate rather than a defect. */
  readonly approval: string;
  /** Documented readable ordinary alternative for the close exchange. */
  readonly alternative: string;
}

/**
 * Explicit, owner-approved exceptions to Boxer's close standing Light
 * connecting. No exceptions are in effect after #1134: Grandma's calibrated
 * scale and Boxer's body-jab calibration make the neutral close Light land on
 * every released playable opponent. A future exception must cite the owner's
 * decision and the documented readable alternative (docs/FIGHTER_CREATION.md).
 */
const OWNER_APPROVED_EXCEPTIONS: Readonly<Partial<Record<CharacterId, StandingLightMatchupException>>> = {};
/** Staging separation well beyond the ordinary standing Light reach; this is not a hitbox measurement. */
const FAR_GAP = 520;

function assertReadyPair(d: Duel, opponent: CharacterId, seat: 'p1' | 'p2'): void {
  const label = `${seat} vs ${opponent}`;
  assert.equal(d.s.phase, 'fighting', `${label}: round is live`);
  assert.equal(d.s.ending, null, `${label}: no round ending is active`);
  for (const [name, fighter] of [['Boxer', d.boxer], ['opponent', d.target]] as const) {
    assert.equal(fighter.y, 0, `${label}: ${name} is grounded`);
    assert.equal(fighter.action, null, `${label}: ${name} is actionable without an action`);
    assert.equal(fighter.reaction, null, `${label}: ${name} has no reaction`);
    assert.equal(fighter.stun, 0, `${label}: ${name} is not stunned`);
    assert.equal(fighter.hurt, 0, `${label}: ${name} is not in hitstun`);
    assert.equal(fighter.stop, 0, `${label}: ${name} has no hitstop`);
    assert.equal(fighter.hp, fighter.maxHp, `${label}: ${name} starts at full HP`);
  }
  assert.equal(d.target.crouch, false, `${label}: the opponent stays upright`);
  assert.equal(d.target.blocking, false, `${label}: the opponent stays unguarded`);
  assert.equal(d.boxer.crouch, false, `${label}: Boxer starts from the upright neutral stance`);
  assert.equal(d.boxer.blocking, false, `${label}: Boxer starts from neutral without guard`);
  assert.equal(d.boxer.hp, fighterVitals('boxer', FIGHTERS).hp, `${label}: Boxer starts on the catalog vitals`);
  assert.equal(d.target.hp, fighterVitals(opponent, FIGHTERS).hp, `${label}: the opponent starts on its catalog vitals`);
  const towardOpponent = d.boxer.x < d.target.x ? 1 : -1;
  assert.equal(d.boxer.facing, towardOpponent, `${label}: Boxer faces the opponent`);
  assert.equal(d.target.facing, -towardOpponent as 1 | -1, `${label}: the opponent faces Boxer`);
}

function playStandingLight(d: Duel): { hits: FightEvent[]; sawLightReaction: boolean } {
  const hits: FightEvent[] = [];
  let sawLightReaction = false;
  const take = (sample: FightInput): void => {
    for (const event of step(d, sample)) if (event.type === 'hit') hits.push(event);
    if (d.target.reaction === 'light') sawLightReaction = true;
  };
  take(frame({}, [press('light')]));
  for (let i = 0; i < 160 && d.boxer.action !== null; i++) take(idleFightInput());
  return { hits, sawLightReaction };
}

test('every released playable opponent takes neutral close standing Light and misses out of range', () => {
  // Registry-driven so each future released fighter joins the same matchup matrix.
  const opponents = FIGHTERS.ids.filter(id => id !== 'boxer' && fighterPubliclyPickable(id, FIGHTERS));
  assert.ok(['angelika', 'grandma', 'bandit', 'worker'].every(id => opponents.includes(id)),
    'the repaired short opponents and the Worker control are in the registry-driven matrix');
  for (const exceptionId of Object.keys(OWNER_APPROVED_EXCEPTIONS)) {
    assert.ok(opponents.includes(exceptionId), `${exceptionId}: an explicit matchup exception must name a released playable opponent`);
  }

  for (const opponent of opponents) {
    const exception = OWNER_APPROVED_EXCEPTIONS[opponent];
    for (const seat of ['p1', 'p2'] as const) {
      const close = duel(seat, opponent);
      assertReadyPair(close, opponent, seat);
      const before = close.target.hp;
      const { hits, sawLightReaction } = playStandingLight(close);
      if (exception) {
        assert.equal(hits.length, 0, `${seat} vs ${opponent}: owner-approved exception (${exception.approval}) keeps the close Light a deliberate miss`);
        assert.equal(close.target.hp, before, `${seat} vs ${opponent}: the deliberate miss leaves HP unchanged`);
        assert.equal(sawLightReaction, false, `${seat} vs ${opponent}: the deliberate miss plays no hurt reaction`);
      } else {
        assert.equal(hits.length, 1, `${seat} vs ${opponent}: neutral close standing Light makes one contact`);
        const hit = hits[0]!;
        assert.equal(hit.type, 'hit', `${seat} vs ${opponent}: the contact is a clean hit`);
        assert.equal(hit.target, seat === 'p1' ? 'worker' : 'player', `${seat} vs ${opponent}: the hit lands on the P2-side opponent`);
        assert.equal(hit.attack, 'jab', `${seat} vs ${opponent}: the ordinary neutral Light starts the standing jab`);
        assert.equal(hit.power, moves.jab.damage, `${seat} vs ${opponent}: the ordinary Light damage applies`);
        assert.equal(close.target.hp, before - moves.jab.damage, `${seat} vs ${opponent}: HP drops by the landed Light power`);
        assert.equal(close.target.hp, fighterVitals(opponent, FIGHTERS).hp - moves.jab.damage, `${seat} vs ${opponent}: the opponent keeps its catalog HP base`);
        assert.equal(sawLightReaction, true, `${seat} vs ${opponent}: the ordinary light hurt reaction plays`);
        assert.equal(close.target.y, 0, `${seat} vs ${opponent}: the light reaction keeps the opponent grounded`);
      }
      assert.equal(close.boxer.hp, close.boxer.maxHp, `${seat} vs ${opponent}: Boxer takes no contact from the neutral opponent`);
      close.round.dispose();

      const far = duel(seat, opponent, FAR_GAP);
      assertReadyPair(far, opponent, seat);
      const farBefore = far.target.hp;
      const farAttempt = playStandingLight(far);
      assert.equal(farAttempt.hits.length, 0, `${seat} vs ${opponent}: neutral standing Light misses out of range at ${FAR_GAP}`);
      assert.equal(far.target.hp, farBefore, `${seat} vs ${opponent}: out-of-range Light leaves HP unchanged`);
      assert.equal(farAttempt.sawLightReaction, false, `${seat} vs ${opponent}: out-of-range Light leaves no hurt reaction`);
      assert.equal(far.boxer.hp, far.boxer.maxHp, `${seat} vs ${opponent}: out-of-range Light leaves Boxer untouched`);
      far.round.dispose();
    }
  }
});
