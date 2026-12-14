import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, OFFICER_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { celAt, moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusCommand, versusGuideEntries } from '../src/game/versus-guide.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const direction = (held: Partial<DirectionFrame>): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const heavy = (): FightInput => frame({}, [press('heavy')]);
const forward = { right: true };

/** Two forward taps and the heavy press: the Officer's closing lunge chord (#734). */
const LUNGE: readonly FightInput[] = [
  frame(forward, [direction(forward)]),
  frame({}, [direction({})]),
  frame(forward, [direction(forward)]),
  frame({}, [press('heavy')]),
];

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

/** A two-human round with the Officer on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 640): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 1100; s.worker.facing = -1;
    s.player.x = 1100 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** The screen-space forward direction of a facing. */
const forwardOf = (facing: number): Partial<DirectionFrame> => facing === 1 ? { right: true } : { left: true };

/** Types the four-step lunge chord for the seat's facing and returns the events of every step. */
function chord(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const ahead = forwardOf(b.me.facing);
  const samples: FightInput[] = [frame(ahead, [direction(ahead)]), frame({}, [direction({})]), frame(ahead, [direction(ahead)]), frame({}, [press('heavy')])];
  const events: FightEvent[] = [];
  for (const sample of samples) events.push(...step(b, sample, other));
  return events;
}

/** Steps until the seat's action clears; returns every collected event and the finish step. */
function finish(b: Branch, other: FightInput = idleFightInput()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 240 && b.me.action !== null; i++) {
    events.push(...step(b, idleFightInput(), other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the lunge completes');
  return { events, steps };
}

test('the sliding lunge is one approved composite clip with one mid contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('batonLunge'));
  assert.ok(OFFICER_ATTACK_IDS.includes('batonLunge'), 'the Officer move stays outside the Boxer art family');
  const m = moves.batonLunge;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.1, 20], ['windup', 0.085, 21], ['windup', 0.147, 27],
    ['active', 0.157, 22], ['recovery', 0.096, 24], ['recovery', 0.106, 23], ['recovery', 0.344, 1],
  ], 'draw 100 ms, reveal 85 ms, low slide 147 ms, extended contact 157 ms, turn 96 ms, stow 106 ms and the idle finish 344 ms');
  assert.ok(Math.abs(m.windup - 0.332) < 1e-9);
  assert.ok(Math.abs(m.active - 0.157) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.546) < 1e-9);
  assert.equal(m.damage, 22);
  assert.equal(m.level, 'mid');
  assert.equal(m.reaction, 'heavy');
  assert.deepEqual(m.slide, { distance: 246, cels: [2, 3] }, 'one continuous 246 px slide over the low slide and its contact');
  // Both slide cels and the draw/recovery stay inactive; only the extended contact
  // cel carries the one strike window.
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'draw, slide and stow stay inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the lunge resolves exactly one window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The registered baton contact key (132, 121) at anchor (466, 570), scale 1.07.
  const tipForward = (466 - 132) * 1.07, tipHeight = (570 - 121) * 1.07;
  assert.ok(Math.abs(active[0]!.hit[0]!.right - tipForward) <= 2.5, 'the active zone follows the visible baton tip');
  assert.ok(active[0]!.hit[0]!.bottom <= tipHeight && active[0]!.hit[0]!.top >= tipHeight, 'the mid contact sits inside the zone');
  // Each drawn pose keeps the measured envelope of the approved set it comes from.
  for (const cel of m.cels) {
    const source = cel.pose === 27 ? combatData.geometry.officerBatonUpper[0]
      : cel.pose === 24 ? combatData.geometry.officerBatonReturn[0]
      : cel.pose === 1 ? combatData.geometry.officer
      : combatData.geometry.officerBaton[cel.pose - 20];
    assert.deepEqual(cel.hurt, source, `pose ${cel.pose} keeps its approved envelope`);
  }
  // The production grants and inputs: the chord, the unchanged heavy single and the shared panel.
  assert.ok(FIGHTERS.descriptor('officer').grants.includes('batonLunge'));
  assert.ok(fighterAttackGrants('officer').includes('batonLunge'));
  assert.ok(fighterTouchInputs('officer').includes('heavy'), 'the touch panel keeps its plain Heavy button');
  assert.ok(fighterTouchInputs('officer').includes('up'), 'the touch panel keeps the standing launcher direction');
  assert.ok(fighterTouchInputs('officer').includes('shot'), 'the touch panel keeps the direct shot buttons');
  for (const character of ['boxer', 'worker'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'batonLunge'), `${character} keeps no lunge row`);
  }
  const guide = versusGuideEntries('officer', FIGHTERS).find(entry => entry.move === 'batonLunge');
  assert.ok(guide, 'the Officer guide teaches the lunge');
  assert.equal(versusCommand(guide!, null, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + K');
  assert.equal(versusCommand(guide!, null, 'p2', -1, 'officer', FIGHTERS), '← ×2 + Num 9');
  assert.equal(RULES_IDENTITY_VERSION, 63);
});

test('the forward-forward heavy chord starts the lunge on both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    chord(b);
    assert.equal(b.me.action?.kind, 'batonLunge', `${seat}: the chord starts the granted lunge`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    const start = b.me.x;
    finish(b);
    const advanced = (b.me.x - start) * b.me.facing;
    assert.ok(Math.abs(advanced - moves.batonLunge.slide!.distance) < 1, `${seat}: the full slide advances ${advanced.toFixed(2)} px`);
    b.round.dispose();
  }
});

test('the mid contact lands once in the extended pose and never in the slide or recovery', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 640);
    const hp = b.other.hp;
    chord(b);
    assert.equal(b.me.action?.kind, 'batonLunge');
    const hits: FightEvent[] = [];
    let poseAtHit = -1, phaseAtHit = '', timeAtHit = -1;
    for (let i = 0; i < 240 && b.me.action !== null; i++) {
      const events = step(b, idleFightInput());
      const hit = events.find(event => event.type === 'hit');
      if (hit) {
        hits.push(hit);
        // The visible contact pose is the extended baton cel, reached through the active window.
        timeAtHit = b.me.action?.time ?? -1;
        const live = celAt('batonLunge', timeAtHit);
        phaseAtHit = live.cel.phase;
        poseAtHit = live.cel.pose;
      }
    }
    assert.equal(hits.length, 1, `${seat}: exactly one contact`);
    assert.equal(hits[0]!.attack, 'batonLunge');
    assert.equal(b.other.hp, hp - 22, `${seat}: the mid contact resolves the provisional damage once`);
    assert.equal(phaseAtHit, 'active');
    assert.equal(poseAtHit, 22, `${seat}: the contact frame draws the extended baton pose`);
    assert.ok(timeAtHit >= moves.batonLunge.windup && timeAtHit < moves.batonLunge.windup + moves.batonLunge.active, `${seat}: the contact lands inside the active window`);
    assert.equal(b.me.action, null);

    // From the same distance the stationary heavy never reaches: the lunge is the
    // only reason the contact exists.
    const still = branch(seat, 640);
    step(still, heavy());
    assert.equal(still.me.action?.kind, 'baton', `${seat}: the plain heavy keeps its single from the same distance`);
    const whiff = finish(still);
    assert.equal(whiff.events.filter(event => event.type === 'hit').length, 0, `${seat}: the stationary single cannot arrive at 640 px`);
    assert.equal(still.other.hp, hp, `${seat}: the stationary single deals nothing from the lunge's distance`);
    still.round.dispose();
    b.round.dispose();
  }
});

test('a facing guard stops the slide and its forward travel in front of the defender', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 640);
    const hp = b.other.hp;
    const guard = { ...idleFightInput(), held: { ...neutral(), block: true } };
    const events = chord(b, guard);
    const start = b.me.x;
    for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), guard));
    const blocked = events.filter(event => event.type === 'block');
    assert.equal(blocked.length, 1, `${seat}: one held guard contact`);
    assert.equal(blocked[0]!.attack, 'batonLunge');
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: the guard takes no health damage`);
    assert.equal(b.other.hp, hp, `${seat}: the guard keeps full health`);
    const advanced = (b.me.x - start) * b.me.facing;
    assert.ok(advanced > 100 && advanced < moves.batonLunge.slide!.distance - 20, `${seat}: the guard stops the slide early (${advanced.toFixed(2)} px)`);
    // The guard met the thrust in front of the defender: the pair keeps the
    // ordinary standing gap and the officer never overlaps or passes the target.
    const gap = Math.abs(b.other.x - b.me.x);
    assert.ok(gap >= 140 - 1e-6, `${seat}: the guard keeps the ordinary body separation (${gap.toFixed(2)} px)`);
    assert.ok((b.other.x - b.me.x) * b.me.facing > 0, `${seat}: the officer stays in front of the defender`);
    b.round.dispose();
  }
});

test('the whiff completes the bounded slide and leaves the visible recovery window', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 640);
    const hp = b.other.hp;
    chord(b);
    const start = b.me.x;
    // The target retreats out of the reach while the lunge is committed.
    const retreat = { ...idleFightInput(), held: { ...neutral(), [seat === 'p1' ? 'right' : 'left']: true } };
    const events: FightEvent[] = [];
    let activeEnd = -1, finished = -1, pressed = false, startedInsideRecovery = false;
    const execution = b.me.action?.exec;
    for (let i = 0; i < 240 && b.me.action !== null; i++) {
      const press = !pressed && b.me.action && b.me.action.time >= moves.batonLunge.windup + moves.batonLunge.active;
      if (press) pressed = true;
      events.push(...step(b, press ? heavy() : idleFightInput(), retreat));
      if (press && b.me.action && b.me.action.exec !== execution) startedInsideRecovery = true;
      if (activeEnd < 0 && b.me.action && b.me.action.time >= moves.batonLunge.windup + moves.batonLunge.active) activeEnd = i;
      if (b.me.action === null) finished = i;
    }
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the retreat leaves clearance at full reach`);
    assert.equal(b.other.hp, hp, `${seat}: the whiff deals no damage`);
    const advanced = (b.me.x - start) * b.me.facing;
    assert.ok(Math.abs(advanced - moves.batonLunge.slide!.distance) < 1, `${seat}: the whiff completes the bounded ${advanced.toFixed(2)} px slide`);
    // Visible response opportunity: the recovery is a long, uncancelable tail.
    assert.ok(moves.batonLunge.recovery >= 0.5, `${seat}: the recovery stays a real window`);
    assert.ok(activeEnd >= 0 && finished > activeEnd, `${seat}: the recovery plays after the active window`);
    assert.ok((finished - activeEnd) * dt >= 0.45, `${seat}: the visible recovery lasts ${((finished - activeEnd) * dt).toFixed(2)} s`);
    // The officer cannot start anything inside that tail: the pressed Heavy waits for the stance.
    assert.equal(startedInsideRecovery, false, `${seat}: no action starts inside the recovery`);
    b.round.dispose();
  }
});

test('the ordinary body gap and the arena bounds hold while the capped slide still lands', () => {
  // Body and wall together: the defender stands two hundred pixels away with the
  // arena edge right behind him, so the slide is capped by the ordinary gap while
  // the contact itself still reaches. Every step keeps both bodies in the arena.
  const body = branch('p1', 200);
  body.other.x = combatData.arena.maxX;
  body.me.x = combatData.arena.maxX - 200;
  chord(body);
  const bodyStart = body.me.x;
  let closest = Infinity, inBounds = true;
  for (let i = 0; i < 240 && body.me.action !== null; i++) {
    step(body, idleFightInput());
    closest = Math.min(closest, Math.abs(body.other.x - body.me.x));
    inBounds &&= body.me.x >= combatData.arena.minX && body.me.x <= combatData.arena.maxX &&
      body.other.x >= combatData.arena.minX && body.other.x <= combatData.arena.maxX;
  }
  assert.ok(closest >= 140 - 1e-6, `the bodies never overlap (${closest.toFixed(2)} px)`);
  assert.equal(inBounds, true, 'the arena bounds hold for both bodies');
  assert.ok(body.me.x - bodyStart <= (200 - 140) + 1e-6, 'the body gap caps the travel');
  assert.equal(body.other.hp, 200 - 22, 'the capped slide still lands the one baton contact');
  body.round.dispose();
});

test('pause, hitstop and a restored moment keep the slide and its one contact', () => {
  // Pause freezes the sliding body exactly like every other clock.
  const paused = branch('p1', 640);
  chord(paused);
  for (let i = 0; i < 12; i++) step(paused, idleFightInput());
  const frozenX = paused.me.x;
  paused.s.phase = 'paused';
  for (let i = 0; i < 30; i++) paused.round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(paused.me.x, frozenX, 'pause freezes the slide');
  paused.s.phase = 'fighting';
  for (let i = 0; i < 30; i++) step(paused, idleFightInput());
  assert.ok(paused.me.x !== frozenX, 'the resumed slide continues from the same execution');
  const pausedEvents = finish(paused);
  assert.equal(pausedEvents.events.filter(event => event.type === 'hit').length, 1, 'the resumed lunge still lands once');
  paused.round.dispose();

  // Hitstop holds the body and the active pose; movement resumes with the same clock.
  const stopped = branch('p1', 640);
  chord(stopped);
  for (let i = 0; i < 6; i++) step(stopped, idleFightInput());
  stopped.me.stop = 0.2;
  const stopX = stopped.me.x, stopTime = stopped.me.action?.time;
  step(stopped, idleFightInput());
  assert.equal(stopped.me.x, stopX, 'hitstop freezes the slide');
  assert.equal(stopped.me.action?.time, stopTime, 'hitstop freezes the action clock');
  const stopEvents = finish(stopped);
  assert.equal(stopEvents.events.filter(event => event.type === 'hit').length, 1, 'the frozen lunge lands once after the stop');
  stopped.round.dispose();

  // A saved moment inside the slide restores the same execution and completes it.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 1070; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of LUNGE) session.stepFrame(sample);
  for (let i = 0; i < 24; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'batonLunge', 'the saved moment sits inside the slide');
  const used = state.player.action?.slide ?? 0;
  assert.ok(used > 0, 'the slide has already spent distance');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'batonLunge');
  assert.ok(Math.abs((snapshot.state.player.action?.slide ?? 0) - used) < 1e-6, 'the file keeps the spent slide distance');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  let hits = 0;
  for (let i = 0; i < 240; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored slide lands exactly once');
  assert.equal(restored.worker.hp, restored.worker.maxHp - 22, 'the restored contact keeps the catalog damage');
  session.dispose();
});

test('the shared commands keep their precedence around the chord', () => {
  // Plain heavy keeps the baton single; its landed return link is unchanged.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 400);
    step(b, heavy());
    assert.equal(b.me.action?.kind, 'baton', `${seat}: the plain heavy stays the single`);
    finish(b);
    b.round.dispose();
  }
  // Down + heavy stays the crouching launcher even after the double-forward taps.
  const crouch = branch('p1', 400);
  step(crouch, frame(forward, [direction(forward)]));
  step(crouch, frame({}, [direction({})]));
  step(crouch, frame(forward, [direction(forward)]));
  step(crouch, frame({}, [direction({})]));
  step(crouch, frame({ down: true }, [direction({ down: true })]));
  step(crouch, frame({ down: true }, [press('heavy')]));
  assert.equal(crouch.me.action?.kind, 'batonUpper', 'the crouching launcher keeps its own route');
  crouch.round.dispose();
  // Up + heavy stays the dog call.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame(forward, [direction(forward)]));
  dogSession.stepFrame(frame({}, [direction({})]));
  dogSession.stepFrame(frame(forward, [direction(forward)]));
  dogSession.stepFrame(frame({}, [direction({})]));
  dogSession.stepFrame(frame({ up: true }, [direction({ up: true })]));
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no baton lunge');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'the dog call keeps the heavy press with up held');
  dogSession.dispose();
  // Both firearm chords keep their aims.
  for (const [chordKind, aim] of [['straight', 'shot'], ['down', 'shotDown']] as const) {
    const match = legacyMatch();
    match.p1 = 'officer';
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    const back = state.player.facing === 1 ? { left: true } : { right: true };
    const ahead = state.player.facing === 1 ? { right: true } : { left: true };
    const first = chordKind === 'straight' ? back : ahead, second = chordKind === 'straight' ? ahead : back;
    session.stepFrame(frame(first, [direction(first)]));
    session.stepFrame(frame({}, [direction({})]));
    session.stepFrame(frame(second, [direction(second), press('light')]));
    assert.equal(state.player.action?.kind, aim, `the ${chordKind} chord keeps its firearm aim`);
    session.dispose();
  }
  // A landed lunge is not a series starter: the next heavy is a fresh chain-zero single.
  const fresh = branch('p1', 640);
  chord(fresh);
  for (let i = 0; i < 240 && fresh.me.action !== null; i++) step(fresh, idleFightInput());
  step(fresh, heavy());
  assert.equal(fresh.me.action?.kind, 'baton');
  assert.equal(fresh.me.action?.chain, 0, 'the lunge never opens the baton-return recipe');
  fresh.round.dispose();
});

test('the production officer policy opens the lunge at mid range and keeps its close and long options', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
  const start = () => {
    for (let i = 0; i < 600; i++) {
      round.stepCpuRound(idleFightInput());
      if (s.worker.action) return s.worker.action.kind;
    }
    return null;
  };
  // Mid range with both specials unavailable: the named policy chooses the lunge itself.
  s.player.x = 700; s.player.facing = 1;
  s.worker.x = 1320; s.worker.facing = -1;
  s.shot.ammo.worker = 0;
  s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  assert.equal(start(), 'batonLunge', 'the policy starts the lunge from mid range without an injection');
  round.dispose();

  // Long range keeps the approach, close range keeps the shipped close kit.
  const far = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  far.start();
  const fs = far.state as unknown as Fight;
  for (let i = 0; i < 200 && fs.phase !== 'fighting'; i++) far.stepCpuRound(idleFightInput());
  fs.player.x = 240; fs.player.facing = 1;
  fs.worker.x = 1320; fs.worker.facing = -1;
  fs.shot.ammo.worker = 0;
  fs.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const walkStart = fs.worker.x;
  let approachAction: string | null = null;
  for (let i = 0; i < 90; i++) {
    far.stepCpuRound(idleFightInput());
    if (fs.worker.action) { approachAction = fs.worker.action.kind; break; }
  }
  assert.equal(approachAction, null, 'beyond the lunge reach the policy still approaches');
  assert.ok(fs.worker.x < walkStart, 'the officer closes the open distance on the walk');
  far.dispose();

  const close = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  close.start();
  const cs = close.state as unknown as Fight;
  for (let i = 0; i < 200 && cs.phase !== 'fighting'; i++) close.stepCpuRound(idleFightInput());
  cs.player.x = 1000; cs.player.facing = 1;
  cs.worker.x = 1320; cs.worker.facing = -1;
  cs.shot.ammo.worker = 0;
  cs.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  let closeKind: string | null = null;
  for (let i = 0; i < 240; i++) {
    close.stepCpuRound(idleFightInput());
    if (cs.worker.action) { closeKind = cs.worker.action.kind; break; }
  }
  assert.ok(closeKind && ['batonUpperStand', 'officerLeadKick', 'lightLeft', 'baton', 'officerRearKick', 'batonLunge'].includes(closeKind), `the close kit still answers (${closeKind})`);
  assert.notEqual(closeKind, 'batonLunge', 'the close bands still answer before the lunge');
  // The lunge is the policy's own declared path and reaches the mid band.
  close.dispose();
});

test('a fixed-step CPU Versus round resolves the policy-started lunge contact', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  s.player.x = 700; s.player.facing = 1;
  s.worker.x = 1320; s.worker.facing = -1;
  s.shot.ammo.worker = 0;
  s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const hp = s.player.hp;
  let started = false, hits = 0;
  for (let i = 0; i < 600; i++) {
    round.stepCpuRound(idleFightInput());
    if (s.worker.action?.kind === 'batonLunge') started = true;
    hits += (s.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'batonLunge').length;
    if (started && s.worker.action === null) break;
  }
  assert.equal(started, true, 'the policy started the lunge');
  assert.equal(hits, 1, 'the aimed lunge landed one contact');
  assert.equal(s.player.hp, hp - 22);
  round.dispose();
});
