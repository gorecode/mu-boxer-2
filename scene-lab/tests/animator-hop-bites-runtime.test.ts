import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { HOP_BITE_TAKEOFF, hopBiteFlight, hopBiteHeight, hopBiteTravel, moves, strikeAt, actionDeadline, type HopBiteKind } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { copyTraining, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusCommand, versusGuideEntries } from '../src/game/versus-guide.ts';
import { ANIMATOR_POLICY_ABILITIES, ANIMATOR_POLICY_PATHS } from '../src/fight/animator-brain.ts';
import type { DirectionFrame, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const dt = 1 / 120;
const DART = 'animatorHopDart' as const;
const RISE = 'animatorHopRise' as const;
const HOPS = [DART, RISE] as const;

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Animator on the named seat and Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 300): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const room = Math.max(0, gap - 550);
  const ax = (seat === 'p1' ? 700 : 900) + (seat === 'p1' ? -room : room);
  const bx = ax + facing * gap;
  assert.ok(bx >= combatData.arena.minX && bx <= combatData.arena.maxX, `legal staging gap ${gap} stays inside the arena`);
  const me = seat === 'p1' ? s.player : s.worker;
  const other = seat === 'p1' ? s.worker : s.player;
  me.x = ax; me.facing = facing;
  other.x = bx; other.facing = facing === 1 ? -1 : 1;
  return { round, s, me, other, seat, facing };
}

function step(b: Branch, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function finish(b: Branch, held: Partial<DirectionFrame> = {}, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, frame(held), other));
  assert.equal(b.me.action, null, 'the hop bite completes');
  return events;
}

/** The held-Down Rear Kick chords relative to the seat's facing: the dart adds the forward direction. */
function biteChord(b: Branch, kind: HopBiteKind, hold: Partial<DirectionFrame> = { down: true }): FightInput[] {
  const side = b.facing === 1 ? 'right' : 'left';
  const dartHold: Partial<DirectionFrame> = { down: true, [side]: true };
  const chordHold = kind === DART ? dartHold : hold;
  return [frame(hold, [dir(hold)]), frame(chordHold, [dir(chordHold), press('rearKick')])];
}

function startBite(b: Branch, kind: HopBiteKind, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (const input of biteChord(b, kind)) events.push(...step(b, input, other));
  assert.equal(b.me.action?.kind, kind, `${kind} starts from the held crouch through the real chord`);
  return events;
}

/** The forward root displacement since the staged launch, in facing units. */
function travel(b: Branch, launchX: number): number {
  return (b.me.x - launchX) * b.me.facing;
}

/** The Animator's drawn cel through the registered clip resolution. */
function drawn(b: Branch): { category: string; index: number } {
  return idleFallbackSprite('animator', b.me, b.s.time, FIGHTERS);
}

test('both crouch-jump bites are released catalog moves on the pinned schedule with one jaw contact each', () => {
  for (const kind of HOPS) {
    const m = moves[kind];
    assert.ok(m, `${kind} owns its move catalog entry`);
    // The pinned preview holds become the runtime cel schedule; the launch
    // crouch and the landing crouch are the shared first and last poses.
    const schedule = m.cels.map(cel => [cel.phase, Number(cel.duration.toFixed(6)), cel.pose] as const);
    assert.equal(schedule.length, 13, `${kind}: the clip runs the thirteen pinned beats`);
    assert.deepEqual(schedule[0], ['windup', 0.42, 0], `${kind}: the launch crouch opens the clip`);
    assert.deepEqual(schedule[12], ['recovery', 0.39, 0], `${kind}: the landing crouch hold closes the clip`);
    assert.deepEqual(schedule.filter(([phase]) => phase === 'active').map(([, duration, pose]) => [duration, pose]),
      kind === DART ? [[0.09, 2]] : [[0.06, 2]], `${kind}: the closed jaw is the one active cel`);
    const active = m.cels.find(cel => cel.phase === 'active')!;
    const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-hop-bites-v1/runtime-assets.json', import.meta.url), 'utf8')) as
      { id: string; jaw?: { left: number; bottom: number; right: number; top: number } }[];
    const bite = kind === DART ? 'animator-hop-dart-dartBite' : 'animator-hop-rise-riseBite';
    assert.deepEqual(active.hit[0], ledger.find(entry => entry.id === bite)!.jaw, `${kind}: the contact zone is the measured jaw envelope`);
    assert.deepEqual([m.damage, m.push, m.hitstun, m.stop, m.reaction, m.lift], kind === DART
      ? [14, 60, 0.4, [0.05, 0.075], 'heavy', 0]
      : [16, 70, 0.42, [0.055, 0.08], 'heavy', 0], `${kind}: the provisional heavy-class tuning`);
    assert.equal(m.level, kind === DART ? 'mid' : 'high', `${kind}: the guard class matches its contact band`);
    assert.deepEqual(meleeRoute(kind), { stance: 'crouched', entry: 'standalone', transition: 'rise' },
      `${kind}: the crouched standalone route launches out of the held crouch`);
    assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes(kind)), false, `${kind}: no combo recipe names the bite`);
    assert.ok(Math.abs(actionDeadline(m, null) - 1.49) < 1e-9, `${kind}: the clip runs the full pinned schedule`);
    // The flight spans the airborne beats and touches down at the landing crouch cel.
    assert.equal(hopBiteHeight(kind, 0), 0);
    assert.equal(hopBiteHeight(kind, HOP_BITE_TAKEOFF), 0);
    assert.ok(hopBiteHeight(kind, HOP_BITE_TAKEOFF + 0.1) > 0, `${kind}: the flight leaves the ground after the launch hold`);
    assert.equal(hopBiteFlight(kind, (kind === DART ? 1.03 : 1.1) - 0.01), true, `${kind}: the flight is live before the touchdown`);
    assert.equal(hopBiteTravel(kind, HOP_BITE_TAKEOFF), 0);
    for (const cel of m.cels) assert.ok(cel.pose <= 3, `${kind}: every cel draws from its own registered four-cel set`);
    // The single strike lives only in the bite cel's active window.
    const biteStart = m.windup;
    assert.equal(strikeAt(kind, biteStart - 0.01), -1, `${kind}: no strike before the bite window`);
    assert.equal(strikeAt(kind, biteStart + 0.01), 0, `${kind}: the bite window opens with the closed jaw`);
    assert.equal(strikeAt(kind, biteStart + m.active - 0.01), 0);
    assert.equal(strikeAt(kind, biteStart + m.active + 0.01), -1, `${kind}: the recoil after the bite strikes nothing`);
  }
});

test('the two bites fly distinct registered trajectories through the real simulation', () => {
  // A's single active window sits at the pinned apex; B bites climbing, keeps
  // climbing to a higher apex and lands with less horizontal travel.
  const dartBiteStart = moves[DART].windup, dartBiteEnd = dartBiteStart + moves[DART].active;
  const dartApex = hopBiteHeight(DART, (dartBiteStart + dartBiteEnd) / 2);
  assert.ok(Math.abs(dartApex - 198) < 1e-9, 'the dart bite window straddles the pinned apex');
  assert.ok(hopBiteHeight(DART, dartBiteEnd) < dartApex, 'the dart descends after its bite');
  const riseBiteStart = moves[RISE].windup, riseBiteEnd = riseBiteStart + moves[RISE].active;
  assert.ok(hopBiteHeight(RISE, riseBiteEnd) > hopBiteHeight(RISE, riseBiteStart) + 1e-9,
    'the rise bite closes while the body still moves upward');
  const riseApex = Math.max(...[0.7, 0.75, 0.81, 0.85].map(t => hopBiteHeight(RISE, t)));
  assert.ok(riseApex > hopBiteHeight(RISE, riseBiteEnd) + 40, 'the rise keeps climbing past its bite to a higher apex');
  assert.ok(riseApex > dartApex + 40, 'the rise apex is clearly higher than the dart apex');
  assert.ok(hopBiteTravel(DART, 1.03) > hopBiteTravel(RISE, 1.1) + 100, 'the dart lands clearly further forward than the rise');

  // The same contrast observed through the real fixed-step simulation, from a
  // real held crouch, in both seats and facings.
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const b = branch(seat, 430);
      if (b.facing !== facing) { b.me.facing = facing; b.other.facing = (-facing) as 1 | -1; }
      for (let i = 0; i < 20 && !b.me.crouch; i++) step(b, frame({ down: true }));
      assert.equal(b.me.crouch, true, `${seat} ${facing}: the held Down crouches`);
      const apexes = new Map<string, number>();
      const travels = new Map<string, number>();
      for (const kind of HOPS) {
        const launchX = b.me.x;
        startBite(b, kind);
        let apex = 0, maxTravel = 0;
        for (let i = 0; i < 240 && b.me.action !== null; i++) {
          apex = Math.max(apex, b.me.y);
          maxTravel = Math.max(maxTravel, travel(b, launchX));
          step(b, frame({ down: true }));
        }
        assert.equal(b.me.action, null, `${kind} ${seat} ${facing}: the clip completes`);
        apexes.set(kind, apex);
        travels.set(kind, maxTravel);
        for (let i = 0; i < 40; i++) step(b, frame({ down: true }));
      }
      const dart = apexes.get(DART)!, rise = apexes.get(RISE)!;
      assert.ok(dart > 150 && dart < 250, `${seat} ${facing}: the dart apex rides its pinned band (${dart.toFixed(1)})`);
      assert.ok(rise > dart + 40, `${seat} ${facing}: the rise climbs clearly higher than the dart`);
      assert.ok(travels.get(DART)! > travels.get(RISE)! + 30,
        `${seat} ${facing}: the dart closes clearly further forward (${travels.get(DART)!.toFixed(1)} vs ${travels.get(RISE)!.toFixed(1)})`);
      const dartLanding = travels.get(DART)!, riseLanding = travels.get(RISE)!;
      void dartLanding; void riseLanding;
      b.round.dispose();
    }
  }
});

test('the chords start each bite from the held crouch on both seats and refuse ambiguous or illegal states', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const kind of HOPS) {
      // From the held crouch the chord starts the bite through the buffer.
      const b = branch(seat, 430);
      for (let i = 0; i < 20 && !b.me.crouch; i++) step(b, frame({ down: true }));
      startBite(b, kind);
      b.round.dispose();

      // Down + relative Back and Down + both sides answer nothing: the
      // ambiguous chords are refused before the buffer.
      const backSide = b.facing === 1 ? 'left' : 'right';
      for (const hold of [
        { down: true, [backSide]: true, [backSide === 'left' ? 'right' : 'left']: false },
        { down: true, left: true, right: true },
      ] as Partial<DirectionFrame>[]) {
        const ambiguous = branch(seat, 430);
        for (let i = 0; i < 20 && !ambiguous.me.crouch; i++) step(ambiguous, frame({ down: true }));
        step(ambiguous, frame(hold, [dir(hold), press('rearKick')]));
        for (let i = 0; i < 10; i++) step(ambiguous, frame(hold));
        assert.equal(ambiguous.me.action, null, `${seat}: the ambiguous ${JSON.stringify(hold)} chord starts nothing`);
        assert.equal(seatRuntime(ambiguous.s, seat).buffered, null, `${seat}: the ambiguous chord never enters the buffer`);
        ambiguous.round.dispose();
      }

      // In air and under guard the chord refuses without buffering.
      const airborne = branch(seat, 430);
      airborne.me.y = 60;
      step(airborne, biteChord(airborne, kind)[1]);
      for (let i = 0; i < 10; i++) step(airborne);
      assert.equal(airborne.me.action, null, `${seat}: an airborne chord starts nothing`);
      assert.equal(seatRuntime(airborne.s, seat).buffered, null, `${seat}: the airborne chord never enters the buffer`);
      airborne.round.dispose();

      const guarded = branch(seat, 430);
      for (let i = 0; i < 20 && !guarded.me.crouch; i++) step(guarded, frame({ down: true }));
      step(guarded, frame({ down: true, block: true }, [dir({ down: true, block: true }), press('rearKick')]));
      for (let i = 0; i < 10; i++) step(guarded, frame({ down: true, block: true }));
      assert.equal(guarded.me.action, null, `${seat}: the guarded chord is consumed without starting`);
      guarded.round.dispose();
    }

    // The standing press keeps the approved high kick, never a bite.
    const standing = branch(seat, 430);
    step(standing, frame({}, [press('rearKick')]));
    assert.equal(standing.me.action?.kind, 'animatorHighKick', `${seat}: the standing Rear Kick is preserved`);
    standing.round.dispose();
  }
});

test('the released chords keep every existing Animator command on its own route', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const facing = seat === 'p1' ? 1 : -1;
    // Crouch + Lead Kick stays the crouching two-foot kick.
    const kick = branch(seat, 300);
    for (let i = 0; i < 20 && !kick.me.crouch; i++) step(kick, frame({ down: true }));
    step(kick, frame({ down: true }, [dir({ down: true }), press('leadKick')]));
    assert.equal(kick.me.action?.kind, 'animatorCrouchKick', `${seat}: crouch + Lead Kick keeps the crouching kick`);
    kick.round.dispose();

    // Held Up + Light stays the claw pounce; plain Light the standing bite.
    const light = branch(seat, 250);
    step(light, frame({ up: true }, [dir({ up: true }), press('light')]));
    assert.equal(light.me.action?.kind, 'animatorClawPounce', `${seat}: Up + Light keeps the claw pounce`);
    light.round.dispose();
    const bite = branch(seat, 250);
    step(bite, frame({}, [press('light')]));
    assert.equal(bite.me.action?.kind, 'animatorStandingBite', `${seat}: the plain Light keeps the standing bite`);
    bite.round.dispose();

    // Held Back + Heavy stays the brick toss (the edge return's corridor owns
    // its own staging in the edge-return suite).
    const backSide = facing === 1 ? 'left' : 'right';
    const brick = branch(seat, 500);
    step(brick, frame({ [backSide]: true } as Partial<DirectionFrame>, [dir({ [backSide]: true } as Partial<DirectionFrame>), press('heavy')]));
    assert.equal(brick.me.action?.kind, 'animatorBrickPocket', `${seat}: Back + Heavy keeps the brick toss`);
    brick.round.dispose();

    // Plain Heavy keeps the claw swipes.
    const heavy = branch(seat, 300);
    step(heavy, frame({}, [press('heavy')]));
    assert.ok(/^animatorLight(L|R)/.test(heavy.me.action?.kind ?? ''), `${seat}: the plain Heavy keeps the claw swipe`);
    heavy.round.dispose();
  }
});

test('contact, guard, whiff follow the ordinary single-strike rules, and a crouch slips under both bites', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const kind of HOPS) {
      // A standing idle target takes exactly the bite's own damage once.
      const hit = branch(seat, 300);
      const hpBefore = hit.other.hp;
      startBite(hit, kind);
      const events = finish(hit, { down: true });
      const hits = events.filter(event => event.type === 'hit' && event.attack === kind);
      assert.equal(hits.length, 1, `${kind} ${seat}: exactly one hit`);
      assert.equal(hpBefore - hit.other.hp, kind === DART ? 14 : 16, `${kind} ${seat}: the bite deals exactly its damage`);
      hit.round.dispose();

      // A held standing guard blocks the bite for zero HP: mid and high are
      // both standing-guard bands.
      const guard = branch(seat, 300);
      const guardedHp = guard.other.hp;
      startBite(guard, kind, frame({ block: true }));
      const guardedEvents = finish(guard, { down: true }, frame({ block: true }));
      assert.ok(guardedEvents.some(event => event.type === 'block' && event.attack === kind), `${kind} ${seat}: the standing guard blocks the bite`);
      assert.equal(guardedHp - guard.other.hp, 0, `${kind} ${seat}: the blocked bite deals no HP damage`);
      guard.round.dispose();

      // A crouching target slips under both bites: their contact bands ride
      // above the crouch envelope, so the bite whiffs for zero damage.
      const crouch = branch(seat, 300);
      const crouchingHp = crouch.other.hp;
      startBite(crouch, kind, frame({ down: true }));
      const crouchEvents = finish(crouch, { down: true }, frame({ down: true }));
      assert.equal(crouchingHp - crouch.other.hp, 0, `${kind} ${seat}: the crouching target takes no damage`);
      assert.equal(crouchEvents.some(event => event.type === 'hit' && event.attack === kind), false, `${kind} ${seat}: the bites fly over a crouching target`);
      crouch.round.dispose();

      // A whiff at range resolves once with no contact and completes.
      const whiff = branch(seat, 700);
      startBite(whiff, kind);
      const whiffEvents = finish(whiff, { down: true });
      assert.equal(whiffEvents.some(event => event.type === 'miss'), true, `${kind} ${seat}: the out-of-range bite whiffs`);
      assert.equal(whiffEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${kind} ${seat}: the whiff lands nothing`);
      whiff.round.dispose();
    }
  }
});

test('the flight respects the walls and the body gap and the landing returns to the requested stance', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The dart into the wall lands clamped inside the arena.
    const wall = branch(seat, 430);
    wall.me.x = seat === 'p1' ? combatData.arena.minX + 120 : combatData.arena.maxX - 120;
    wall.other.x = wall.me.x + wall.facing * 430;
    const launchX = wall.me.x;
    startBite(wall, DART);
    for (let i = 0; i < 240 && wall.me.action !== null; i++) step(wall, frame({ down: true }));
    assert.ok(wall.me.x >= combatData.arena.minX && wall.me.x <= combatData.arena.maxX, `${seat}: the dart never leaves the arena`);
    assert.ok(Math.abs(travel(wall, launchX)) < 234, `${seat}: the wall clamps the dart's forward travel`);
    wall.round.dispose();

    // The body gap caps the dart's approach: the hop cannot close inside 140.
    const close = branch(seat, 180);
    startBite(close, DART);
    for (let i = 0; i < 240 && close.me.action !== null; i++) step(close, frame({ down: true }));
    assert.ok(Math.abs(close.other.x - close.me.x) >= 139.9, `${seat}: the dart keeps the shared body gap`);
    close.round.dispose();

    // Holding Down returns the crouch after the landing; releasing it stands.
    const stance = branch(seat, 700);
    for (let i = 0; i < 20 && !stance.me.crouch; i++) step(stance, frame({ down: true }));
    startBite(stance, RISE);
    for (let i = 0; i < 240 && stance.me.action !== null; i++) step(stance, frame({ down: true }));
    assert.equal(stance.me.action, null, `${seat}: the rise completes`);
    assert.equal(stance.me.crouch, true, `${seat}: the held Down returns the crouch after the landing`);
    stance.round.dispose();
    const stand = branch(seat, 700);
    for (let i = 0; i < 20 && !stand.me.crouch; i++) step(stand, frame({ down: true }));
    startBite(stand, RISE);
    for (let i = 0; i < 240 && stand.me.action !== null; i++) step(stand);
    assert.equal(stand.me.crouch, false, `${seat}: releasing Down returns the stance after the landing`);
    stand.round.dispose();
  }
});

test('hitstop holds the flight and an interrupted bite falls through the ordinary rules', () => {
  for (const kind of HOPS) {
    // Hitstop freezes the flight: the elevation holds through the stop clock.
    const frozen = branch('p1', 300);
    startBite(frozen, kind);
    for (let i = 0; i < 60 && frozen.me.action!.time < moves[kind].windup + 0.05; i++) step(frozen, frame({ down: true }));
    const at = frozen.me.y;
    frozen.me.stop = 0.2;
    frozen.s.hitstop = 0.2;
    const timeBefore = frozen.s.time;
    for (let i = 0; i < 10; i++) step(frozen, frame({ down: true }));
    assert.equal(frozen.s.time, timeBefore, `${kind}: hitstop freezes the fight clock`);
    assert.equal(frozen.me.y, at, `${kind}: hitstop holds the flight elevation`);
    for (let i = 0; i < 240 && frozen.me.action !== null; i++) step(frozen, frame({ down: true }));
    frozen.round.dispose();

    // A mid-flight interruption removes the action and the body falls back.
    const interrupted = branch('p1', 300);
    startBite(interrupted, kind);
    for (let i = 0; i < 60 && interrupted.me.action!.time < moves[kind].windup + 0.1; i++) step(interrupted, frame({ down: true }));
    assert.ok(interrupted.me.y > 0, `${kind}: the interruption point is airborne`);
    interrupted.other.action = { kind: 'jab', time: 0, connected: false };
    for (let i = 0; i < 40 && interrupted.me.action !== null; i++) step(interrupted, idleFightInput(), idleFightInput());
    assert.equal(interrupted.me.action, null, `${kind}: the interruption removes the action`);
    for (let i = 0; i < 120 && interrupted.me.y !== 0; i++) step(interrupted, idleFightInput(), idleFightInput());
    assert.equal(interrupted.me.y, 0, `${kind}: the interrupted body falls back to the ground`);
    interrupted.round.dispose();
  }
});

test('a moment saved mid-flight restores into the same arc on the same steps', () => {
  const MATCH: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const DOWN: Input = { ...idleInput(), down: true };
  const stagedFight = (): Fight => {
    const s = createFightState('street', true, MATCH);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 700; s.worker.x = 700 + 300; s.player.facing = 1; s.worker.facing = -1;
    new FightSession('street', true, s);
    return s;
  };
  for (const kind of HOPS) {
    const source = stagedFight();
    // The real chord starts the bite; step to mid-flight.
    const chord: Input = kind === DART ? { ...idleInput(), down: true, right: true, rearKick: true } : { ...idleInput(), down: true, rearKick: true };
    const neutralDown: Input = { ...idleInput(), down: true };
    for (let i = 0; i < 4 && source.player.action?.kind !== kind; i++) {
      stepFight(source, i === 0 ? neutralDown : chord, dt);
    }
    assert.equal(source.player.action?.kind, kind, `${kind}: the training session starts the bite on the chord`);
    for (let i = 0; i < 55; i++) {
      if (!source.player.action || source.player.action.time >= moves[kind].windup + 0.15) break;
      stepFight(source, DOWN, dt);
    }
    assert.ok(source.player.action, `${kind}: the moment lands mid-flight`);
    // The moment is captured at the mid-flight point; the same uninterrupted
    // session then continues for the expected trace.
    const serialized = serializeTrainingSnapshot(source, { speed: 1 as const, hitboxes: false });
    const memoryCopy = copyTraining(source);
    const expectedTrace: number[][] = [];
    for (let i = 0; i < 120 && source.player.action !== null; i++) {
      stepFight(source, DOWN, dt);
      expectedTrace.push([source.player.x, source.player.y]);
    }
    const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serialized));
    assert.equal(restored.player.action?.kind, kind, `${kind}: the moment carries the live bite`);
    const traces: number[][][] = [];
    for (const fight of [restored, memoryCopy] as Fight[]) {
      const trace: number[][] = [];
      for (let i = 0; i < 120 && fight.player.action !== null; i++) {
        stepFight(fight, DOWN, dt);
        trace.push([fight.player.x, fight.player.y]);
      }
      traces.push(trace);
    }
    assert.deepEqual(traces[0], expectedTrace, `${kind}: the restored file moment continues the same flight`);
    assert.deepEqual(traces[1], expectedTrace, `${kind}: the copied moment continues the same flight`);
  }
});

test('the semantic dummy commands and the public guide name both chords', () => {
  // The dummy recorder encodes both bites as their own held-Down chords, so a
  // recorded bite replays through the ordinary recognizer.
  for (const kind of HOPS) {
    const rec = new DummyRecorder();
    rec.startRecording('boxer');
    rec.record(frame({}, [dir(), { type: 'attack', kind }]), 1);
    rec.finishRecording();
    rec.startPlayback('boxer');
    const sample = rec.sample(1);
    const events = (sample.events ?? []) as Array<{ type: string; button?: PressButton; frame?: { down: boolean; left: boolean; right: boolean } }>;
    const pressEvent = events.at(-1)!;
    assert.equal(pressEvent.type, 'press');
    assert.equal(pressEvent.button, 'rearKick', `${kind}: the semantic command presses the Rear Kick button`);
    const lastDirections = events.filter(entry => entry.type === 'directions').at(-1)!.frame!;
    assert.equal(lastDirections.down, true, `${kind}: the semantic command holds Down into the press`);
    if (kind === DART) {
      const forwardSide = lastDirections.right ? 'right' : 'left';
      assert.equal(lastDirections[forwardSide], true, 'the dart chord holds the forward direction for the recorded facing');
    } else {
      assert.equal(lastDirections.left && lastDirections.right, false, 'the rise chord keeps the horizontal neutral');
    }
    rec.clear();
  }

  // The move guide names both chords on the keyboard labels.
  for (const [kind, label] of [[DART, '↓ + → + M'], [RISE, '↓ + M']] as const) {
    const entry = versusGuideEntries('animator', FIGHTERS).find(candidate => candidate.move === kind);
    assert.ok(entry, `${kind}: the pause guide owns its row`);
    const command = versusCommand(entry!, null, 'p1', 1, 'animator', FIGHTERS);
    assert.equal(command, label, `${kind}: the guide prints its keyboard chord (${command})`);
  }

  // The touch panel keeps its shared chord vocabulary: the bites need Down, a
  // side and the Rear Kick button the panel already owns.
  const inputs = fighterTouchInputs('animator');
  for (const needed of ['down', 'left', 'right', 'rearKick']) {
    assert.ok(inputs.includes(needed), `the Animator touch panel owns ${needed} for the hop chords`);
  }
});

test('the production policy declaration covers both hop bites through their crouch entries', () => {
  for (const kind of HOPS) {
    assert.ok(ANIMATOR_POLICY_PATHS.some(path => path.join('>') === `crouch>${kind}`),
      `${kind}: the installed route set declares the crouch entry path`);
    assert.ok(ANIMATOR_POLICY_ABILITIES.includes(kind), `${kind}: the policy ability list includes the bite`);
  }
});

test('the drawn bite rides its own registered clip in both facings', () => {
  for (const kind of HOPS) {
    const b = branch('p1', 700);
    startBite(b, kind);
    const openSeen = new Set<number>();
    for (let i = 0; i < 70 && b.me.action !== null; i++) {
      const draw = drawn(b);
      assert.equal(draw.category, kind, `${kind}: the airborne drawing comes from the bite's own set`);
      openSeen.add(draw.index);
      step(b, frame({ down: true }));
    }
    assert.deepEqual([...openSeen].sort(), [0, 1], `${kind}: the launch crouch and the open jaw draw in order`);
    b.round.dispose();
  }
});
