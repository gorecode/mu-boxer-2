import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { fightInput, idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt, type Attack } from '../src/fight/moves.ts';
import { PadFightInput } from '../src/fight/pad-input.ts';
import { PadReader } from '../src/input/gamepad.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession } from '../src/fight/session.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

/**
 * #908 release evidence for the Animator's standing and crouching Light
 * bites: the catalog moves on the registered #907 jaw geometry, the human
 * routes through the shared gate in both seats and facings, the shared pad
 * mapping, every contact outcome, interruption, recovery, pause, hitstop,
 * restart and the saved moment, and the untouched Heavy claws, specials and
 * kicks. The named CPU policy owns its own fixed-step witnesses in
 * `animator-policy.test.ts`.
 */
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const light = (): FightInput => frame({}, [press('light')]);
const lowLight = (): FightInput => frame({ down: true }, [press('light')]);
const stand = (): FightInput => frame();
const highGuard = (): FightInput => frame({ block: true });
const lowGuard = (): FightInput => frame({ block: true, down: true });
const crouch = (): FightInput => frame({ down: true });
const STANDING_BITE: Attack = 'animatorStandingBite';
const CROUCHING_BITE: Attack = 'animatorCrouchingBite';
const BITES = [STANDING_BITE, CROUCHING_BITE] as const;
const STARTERS: readonly (readonly [Attack, FightInput])[] = [[STANDING_BITE, light()], [CROUCHING_BITE, lowLight()]];
const PAD_CASES: readonly (readonly [Attack, boolean])[] = [[STANDING_BITE, false], [CROUCHING_BITE, true]];

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Animator on the named seat, facing the Boxer across `gap`. */
function branch(seat: 'p1' | 'p2', gap: number, onLeft = seat === 'p1'): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  const facing: 1 | -1 = onLeft ? 1 : -1;
  const ax = onLeft ? 430 : 1170;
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

function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 260 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the bite completes');
  return events;
}

interface Tick { before: string; beforePose: number; after: string | null; afterPose: number | null; events: FightEvent[] }

/** Steps the live action to its end and records the cel drawn before and after every step. */
function trace(b: Branch, kind: Attack, other: FightInput = idleFightInput(), limit = 160): Tick[] {
  const ticks: Tick[] = [];
  for (let i = 0; i < limit && b.me.action !== null; i++) {
    const before = celAt(kind, b.me.action.time).cel;
    const events = step(b, idleFightInput(), other);
    const after = b.me.action ? celAt(kind, b.me.action.time).cel : null;
    ticks.push({ before: before.phase, beforePose: before.pose, after: after?.phase ?? null, afterPose: after?.pose ?? null, events });
  }
  assert.equal(b.me.action, null, `${kind}: the clip ends`);
  return ticks;
}

const contactsOf = (events: readonly FightEvent[], kind: Attack): FightEvent[] =>
  events.filter(event => (event.type === 'hit' || event.type === 'block' || event.type === 'break') && event.attack === kind);

test('the catalog carries two light-class bites on the registered jaw geometry', () => {
  const standing = moves[STANDING_BITE], crouching = moves[CROUCHING_BITE];
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-ground-bites-v3/runtime-assets.json', import.meta.url), 'utf8')) as {
    id: string; jaw?: { left: number; bottom: number; right: number; top: number };
  }[];
  // Light-class tuning, read against the existing close-range attacks: the
  // standing bite carries the jab's price and frame data, the crouching bite
  // sits between the cross and the low straight.
  assert.deepEqual([standing.damage, standing.push, standing.hitstun, standing.stop, standing.reaction, standing.lift],
    [moves.jab.damage, moves.jab.push, moves.jab.hitstun, moves.jab.stop, 'light', 0]);
  assert.equal(standing.level, 'mid');
  assert.deepEqual([crouching.damage, crouching.push, crouching.hitstun, crouching.stop, crouching.reaction, crouching.lift],
    [10, 22, 0.34, moves.jab.stop, 'light', 0]);
  assert.ok(crouching.damage >= moves.cross.damage && crouching.damage <= moves.low.damage, 'the crouching bite stays inside the light class');
  assert.equal(crouching.level, 'low', 'the crouching bite rides the shared low-defense rules');
  // A short reach: inside the claw swipes and far inside the crouching kick.
  assert.ok(standing.range < Math.min(moves.animatorLightLeft.range, moves.animatorLightRight.range), 'the standing bite is shorter than both swipes');
  assert.ok(crouching.range < moves.animatorCrouchKick.range / 2, 'the crouching bite is a close-range move');
  for (const [kind, move] of [[STANDING_BITE, standing], [CROUCHING_BITE, crouching]] as const) {
    assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, `${kind}: one active cel`);
    assert.equal(move.strikes, undefined, `${kind}: one strike per snap`);
    assert.equal(move.advance, undefined, `${kind}: no travel`);
    assert.equal(move.slide, undefined, `${kind}: no slide`);
    assert.equal(move.pounce, undefined, `${kind}: no pounce`);
    assert.equal(move.hop, undefined, `${kind}: no hop`);
    assert.equal(lightHandOf(kind), null, `${kind}: a bite is not a light hand`);
  }
  // The one strike zone is the measured jaw contact of the snapped cel.
  const jawOf = (id: string) => records.find(entry => entry.id === id)!.jaw!;
  assert.deepEqual(standing.cels.find(cel => cel.phase === 'active')!.hit, [jawOf('animator-standing-bite-standingBite')]);
  assert.deepEqual(crouching.cels.find(cel => cel.phase === 'active')!.hit, [jawOf('animator-crouching-bite-crouchingBite')]);
  const standingJaw = standing.cels.find(cel => cel.phase === 'active')!.hit[0]!;
  const crouchingJaw = crouching.cels.find(cel => cel.phase === 'active')!.hit[0]!;
  assert.ok(standingJaw.bottom >= 300 && standingJaw.top <= 450, 'the standing jaw rides the upper body band');
  assert.ok(crouchingJaw.top <= 130, 'the crouching jaw rides the low band');
  assert.deepEqual(meleeRoute(STANDING_BITE), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.deepEqual(meleeRoute(CROUCHING_BITE), { stance: 'crouched', entry: 'standalone', transition: 'hold' });
  for (const kind of BITES) {
    assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes(kind)), false, `${kind}: no combo recipe names the bite`);
  }
  // The off-screen claw jump (#896) appends its own grant after the bites.
  assert.deepEqual(FIGHTERS.descriptor('animator').grants.slice(-5), [...BITES, 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise'], 'both bites, the off-screen claw jump and both hop bites are granted to the production Animator');
});

test('plain Light and Down + Light start the standing and crouching bites in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const label = `${seat} ${onLeft ? 'left' : 'right'}`;
      const handBefore = (b: Branch): string => seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand;
      // The standing bite: plain Light from the stance, the open jaw as the
      // visible preparation, the snapped jaw as the one contact, then the
      // ordinary recovery back to the idle drawing.
      const b = branch(seat, 250, onLeft);
      const x = b.me.x;
      step(b, light());
      assert.equal(b.me.action?.kind, STANDING_BITE, `${label}: plain Light starts the standing bite`);
      assert.equal(b.me.action?.time, 0, `${label}: the start is the first frame of the clip`);
      assert.equal(b.me.action?.chain, 0, `${label}: a standalone start`);
      assert.equal(b.me.crouch, false, `${label}: the standing route keeps the stance`);
      assert.equal(b.s.series.length, 0, `${label}: the standalone bite invents no series`);
      const ticks = trace(b, STANDING_BITE);
      const prep = ticks.filter(tick => tick.before === 'windup');
      assert.ok(prep.length >= 8, `${label}: the open jaw is shown before the snap (${prep.length} ticks)`);
      assert.ok(prep.every(tick => tick.beforePose === 1), `${label}: the preparation draws the open jaw`);
      assert.equal(contactsOf(ticks.flatMap(tick => tick.events), STANDING_BITE).length, 1, `${label}: one result per snap`);
      const contact: Tick = ticks.find(tick => contactsOf(tick.events, STANDING_BITE).length > 0)!;
      assert.equal(contact.after, 'active', `${label}: the contact resolves inside the active cel`);
      assert.equal(contact.afterPose, 2, `${label}: the contact cel draws the snapped jaw`);
      for (const kind of BITES) {
        const move = moves[kind];
        assert.equal(strikeAt(kind, move.windup - 0.01), -1, `${label}: ${kind} has no strike before the windup boundary`);
        assert.equal(strikeAt(kind, move.windup), 0, `${label}: ${kind} opens its single strike at the windup boundary`);
        assert.equal(strikeAt(kind, move.windup + move.active), -1, `${label}: ${kind} closes its strike with the active cel`);
      }
      const recovery = ticks.filter(tick => tick.before === 'recovery');
      assert.deepEqual([...new Set(recovery.map(tick => tick.beforePose))], [1, 0], `${label}: the recovery returns through the open jaw to the idle`);
      assert.equal(contactsOf(recovery.flatMap(tick => tick.events), STANDING_BITE).length, 0, `${label}: the recovery deals nothing`);
      assert.equal(b.other.hp, b.other.maxHp - 9, `${label}: one 9-damage application`);
      assert.equal(b.me.x, x, `${label}: the visible lean is not travel`);
      assert.equal(handBefore(b), 'jab', `${label}: the shared light hand is untouched`);

      // The crouching bite: Down and Light in the same sample start it in that
      // step, and the stance stays held through the snap and the recovery.
      const low = branch(seat, 250, onLeft);
      step(low, lowLight());
      assert.equal(low.me.action?.kind, CROUCHING_BITE, `${label}: Down + Light starts the crouching bite in the same step`);
      assert.equal(low.me.crouch, true, `${label}: the crouching route holds the stance from its own step`);
      const lowTicks: Tick[] = [];
      for (let i = 0; i < 160 && low.me.action !== null; i++) {
        const before = celAt(CROUCHING_BITE, low.me.action.time).cel;
        // Down is released right after the start: the clip keeps its own stance.
        const events = step(low, stand());
        if (low.me.action !== null) assert.equal(low.me.crouch, true, `${label}: the crouching bite stays low through its snap and recovery`);
        const after = low.me.action ? celAt(CROUCHING_BITE, low.me.action.time).cel : null;
        lowTicks.push({ before: before.phase, beforePose: before.pose, after: after?.phase ?? null, afterPose: after?.pose ?? null, events });
      }
      assert.equal(low.me.action, null, `${label}: the crouching clip ends`);
      assert.ok(lowTicks.filter(tick => tick.before === 'windup').every(tick => tick.beforePose === 1), `${label}: the crouching preparation draws the open jaw`);
      assert.equal(contactsOf(lowTicks.flatMap(tick => tick.events), CROUCHING_BITE).length, 1, `${label}: one result per snap`);
      assert.equal(low.other.hp, low.other.maxHp - 10, `${label}: one 10-damage application`);
      assert.equal(low.me.crouch, false, `${label}: the released Down leaves the crouch after the clip`);
      assert.equal(handBefore(low), 'jab', `${label}: the shared light hand is untouched`);

      // The stance transition: a held crouch answers Light with the crouching
      // bite, and the released stance answers the next press with the standing one.
      const flip = branch(seat, 250, onLeft);
      step(flip, crouch());
      step(flip, lowLight());
      assert.equal(flip.me.action?.kind, CROUCHING_BITE, `${label}: the held crouch answers Light with the crouching bite`);
      finish(flip);
      step(flip, stand());
      step(flip, light());
      assert.equal(flip.me.action?.kind, STANDING_BITE, `${label}: the released stance answers Light with the standing bite`);
      flip.round.dispose();
      b.round.dispose();
      low.round.dispose();
    }
  }
});

test('a refused bite starts nothing and leaves no buffered start', () => {
  const base = FIGHTERS.descriptor('animator');
  const registry = defineFighterRegistry([
    { ...base, id: 'animator-no-bites', grants: base.grants.filter(grant => grant !== STANDING_BITE && grant !== CROUCHING_BITE) },
    FIGHTERS.descriptor('boxer'),
  ]);
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const label = `${seat} ${onLeft ? 'left' : 'right'}`;
      // The crouching route needs the held crouch: a neutral macro carries none.
      const noCrouch = branch(seat, 250, onLeft);
      step(noCrouch, frame({}, [{ type: 'attack', kind: CROUCHING_BITE }]));
      for (let i = 0; i < 30; i++) step(noCrouch);
      assert.equal(noCrouch.me.action, null, `${label}: the crouching bite never starts without the held crouch`);
      assert.equal(noCrouch.me.crouch, false, `${label}: a refused crouching route enters no stance`);
      assert.equal(noCrouch.s.actionSeq, 0, `${label}: a refused start issues no execution id`);
      noCrouch.round.dispose();

      // The standing route needs the stance: the held crouch refuses it.
      const crouched = branch(seat, 250, onLeft);
      step(crouched, crouch());
      step(crouched, frame({ down: true }, [{ type: 'attack', kind: STANDING_BITE }]));
      for (let i = 0; i < 30; i++) step(crouched, crouch());
      assert.equal(crouched.me.action, null, `${label}: the standing bite never starts from the held crouch`);
      crouched.round.dispose();

      // A Light press under a held side direction answers nothing.
      const held = branch(seat, 250, onLeft);
      step(held, frame({ left: true }, [press('light')]));
      step(held, frame({ right: true }, [press('light')]));
      for (let i = 0; i < 30; i++) step(held);
      assert.equal(held.me.action, null, `${label}: Light under a held side direction starts no bite`);
      held.round.dispose();

      // A guarded press is consumed without storing a bite.
      const guarded = branch(seat, 250, onLeft);
      step(guarded, frame({ block: true }, [press('light')]));
      for (let i = 0; i < 20; i++) step(guarded, highGuard());
      assert.equal(guarded.me.action, null, `${label}: a guarded press starts no bite`);
      for (let i = 0; i < 30; i++) step(guarded);
      assert.equal(guarded.me.action, null, `${label}: releasing the guard starts no delayed bite`);
      guarded.round.dispose();

      // An airborne seat cannot start a grounded bite, and the press is not
      // buffered into a landing bite.
      const air = branch(seat, 250, onLeft);
      air.me.y = 120; air.me.vy = 0;
      step(air, light());
      for (let i = 0; i < 20; i++) step(air);
      assert.equal(air.me.action, null, `${label}: airborne input cannot start a bite`);
      air.me.y = 0; air.me.vy = 0;
      for (let i = 0; i < 30; i++) step(air);
      assert.equal(air.me.action, null, `${label}: the airborne press is not buffered into a landing bite`);
      air.round.dispose();

      // A stunned seat answers nothing, and the buffer expires inside the stun.
      const stunned = branch(seat, 250, onLeft);
      stunned.me.stun = 0.3;
      step(stunned, light());
      for (let i = 0; i < 60; i++) step(stunned);
      assert.equal(stunned.me.action, null, `${label}: a stunned seat starts no bite`);
      stunned.round.dispose();

      // A seat without the grants keeps the plain Worker mapping, whose kind the gate refuses.
      const round = createPvPRound(seat === 'p1'
        ? { p1: 'animator-no-bites', p2: 'boxer', p2Controller: 'human' }
        : { p1: 'boxer', p2: 'animator-no-bites', p2Controller: 'human' }, registry);
      round.start();
      const s = round.state as unknown as Fight;
      for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
      const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
      me.x = onLeft ? 430 : 1170; me.facing = onLeft ? 1 : -1;
      other.x = me.x + me.facing * 250; other.facing = onLeft ? -1 : 1;
      round.stepFrame(seat === 'p1' ? { p1: light(), p2: idleFightInput() } : { p1: idleFightInput(), p2: light() });
      round.stepFrame(seat === 'p1' ? { p1: lowLight(), p2: idleFightInput() } : { p1: idleFightInput(), p2: lowLight() });
      for (let i = 0; i < 30; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
      assert.equal(me.action, null, `${label}: a seat without the bite grants starts no bite`);
      round.dispose();
    }
  }
});

test('each snap resolves one result: hit, guard, stance whiff and distance whiff', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const label = `${seat} ${onLeft ? 'left' : 'right'}`;
      const run = (kind: Attack, gap: number, other: FightInput, starter: FightInput = kind === STANDING_BITE ? light() : lowLight()) => {
        const b = branch(seat, gap, onLeft);
        step(b, starter, other);
        assert.equal(b.me.action?.kind, kind, `${label}: ${kind} starts`);
        const events = finish(b, other);
        const contacts = contactsOf(events, kind);
        const result = { contacts, hp: b.other.hp, guard: b.other.guard, misses: events.filter(event => event.type === 'miss').length };
        b.round.dispose();
        return result;
      };
      // The standing bite reaches the upper body band of a standing target.
      const hit = run(STANDING_BITE, 250, stand());
      assert.deepEqual(hit.contacts.map(event => event.type), ['hit'], `${label}: the standing bite hits a standing target`);
      assert.equal(hit.hp, 200 - 9, `${label}: one 9-damage application`);
      const blocked = run(STANDING_BITE, 250, highGuard());
      assert.deepEqual(blocked.contacts.map(event => event.type), ['block'], `${label}: a facing standing guard takes the standing bite`);
      assert.equal(blocked.hp, 200, `${label}: the block preserves HP`);
      assert.ok(blocked.guard < 100, `${label}: the block spends the shared guard meter`);
      const overCrouch = run(STANDING_BITE, 250, crouch());
      assert.equal(overCrouch.contacts.length, 0, `${label}: the standing bite passes over the drawn crouch`);
      assert.equal(overCrouch.misses, 1, `${label}: the stance whiff reports one miss`);
      assert.equal(overCrouch.hp, 200, `${label}: the stance whiff deals no damage`);
      const short = run(STANDING_BITE, 320, stand());
      assert.equal(short.contacts.length, 0, `${label}: the standing bite whiffs beyond its short reach`);
      assert.equal(short.misses, 1, `${label}: the distance whiff reports one miss`);
      assert.equal(short.hp, 200, `${label}: the distance whiff deals no damage`);

      // The crouching bite rides the low band: it reaches a standing and a
      // crouching target, a standing guard does not stop it and a low guard does.
      const lowHit = run(CROUCHING_BITE, 250, stand());
      assert.deepEqual(lowHit.contacts.map(event => event.type), ['hit'], `${label}: the crouching bite hits a standing target`);
      assert.equal(lowHit.hp, 200 - 10, `${label}: one 10-damage application`);
      const lowOnCrouch = run(CROUCHING_BITE, 250, crouch());
      assert.deepEqual(lowOnCrouch.contacts.map(event => event.type), ['hit'], `${label}: the crouching bite hits a crouching target`);
      const standingGuard = run(CROUCHING_BITE, 250, highGuard());
      assert.deepEqual(standingGuard.contacts.map(event => event.type), ['hit'], `${label}: a standing guard does not stop the low bite`);
      assert.equal(standingGuard.hp, 200 - 10, `${label}: the unguarded low bite deals its damage`);
      const lowBlocked = run(CROUCHING_BITE, 250, lowGuard());
      assert.deepEqual(lowBlocked.contacts.map(event => event.type), ['block'], `${label}: the low guard takes the crouching bite`);
      assert.equal(lowBlocked.hp, 200, `${label}: the low block preserves HP`);
      const lowShort = run(CROUCHING_BITE, 360, stand());
      assert.equal(lowShort.contacts.length, 0, `${label}: the crouching bite whiffs beyond its short reach`);
      assert.equal(lowShort.misses, 1, `${label}: the crouching distance whiff reports one miss`);
      assert.equal(lowShort.hp, 200, `${label}: the crouching distance whiff deals no damage`);
    }
  }
});

test('an interruption before the snap removes the bite and no contact resolves', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const [kind, starter] of STARTERS) {
        const label = `${seat} ${onLeft ? 'left' : 'right'} ${kind}`;
        const b = branch(seat, 140, onLeft);
        // The opponent's crouching kick starts in the same step and lands
        // inside the bite's windup, under the standing and the crouching jaw.
        const events: FightEvent[] = [];
        step(b, starter, frame({ down: true }, [press('leadKick')]));
        assert.equal(b.me.action?.kind, kind, `${label}: the bite starts`);
        events.push(...step(b, idleFightInput(), frame({ down: true }, [press('leadKick')])));
        for (let i = 0; i < 40; i++) events.push(...step(b));
        assert.equal(b.me.action, null, `${label}: the interrupted windup ends`);
        assert.ok(b.me.reaction !== null || b.me.stun > 0, `${label}: the interrupt landed`);
        assert.equal(contactsOf(events, kind).length, 0, `${label}: an interrupted bite resolves no contact`);
        assert.equal(b.other.hp, b.other.maxHp, `${label}: the opponent takes no damage`);
        b.round.dispose();
      }
    }
  }
});

test('recovery, pause, hitstop, restart and a saved moment keep one bite and one result', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const label = seat;
    // Ordinary recovery: a second press inside the clip waits for its end and
    // then starts a fresh standalone bite.
    const b = branch(seat, 250);
    step(b, light());
    assert.equal(b.me.action?.kind, STANDING_BITE);
    const deadline = moves[STANDING_BITE].windup + moves[STANDING_BITE].active + moves[STANDING_BITE].recovery;
    for (let i = 0; i < 120 && b.me.action !== null && deadline - b.me.action.time > 0.06; i++) step(b);
    step(b, light());
    assert.equal(b.me.action?.exec, 1, `${label}: the second press inside the recovery waits for the clip end`);
    for (let i = 0; i < 200 && (b.me.action?.exec ?? 0) < 2; i++) step(b);
    assert.equal(b.me.action?.exec, 2, `${label}: the buffered press starts the next execution`);
    assert.equal(b.me.action?.chain, 0, `${label}: the next bite is standalone`);
    const events = finish(b);
    assert.equal(contactsOf(events, STANDING_BITE).length, 1, `${label}: the second snap resolves once`);
    assert.equal(b.other.hp, 200 - 18, `${label}: two bites deal two light-class results`);
    b.round.dispose();

    // Pause freezes the clip with the world; resuming continues the same snap.
    const paused = branch(seat, 250);
    step(paused, light());
    for (let i = 0; i < 6; i++) step(paused);
    paused.round.pause();
    const frozen = { time: paused.me.action?.time ?? null, fight: paused.s.time };
    for (let i = 0; i < 20; i++) step(paused);
    assert.deepEqual({ time: paused.me.action?.time ?? null, fight: paused.s.time }, frozen, `${label}: pause freezes the bite`);
    paused.round.resume();
    const resumed = finish(paused);
    assert.equal(contactsOf(resumed, STANDING_BITE).length, 1, `${label}: the resumed bite resolves once`);
    assert.equal(paused.other.hp, 200 - 9, `${label}: the resumed bite deals its one result`);
    paused.round.dispose();

    // Hitstop holds the contact cel for the catalog stop before the recovery.
    const stopped = branch(seat, 250);
    step(stopped, light());
    let contactTime = -1;
    for (let i = 0; i < 60 && contactTime < 0; i++) {
      const stepEvents = step(stopped);
      if (contactsOf(stepEvents, STANDING_BITE).length) contactTime = stopped.me.action?.time ?? -1;
    }
    assert.ok(contactTime >= moves[STANDING_BITE].windup - 1e-9 && contactTime < moves[STANDING_BITE].windup + moves[STANDING_BITE].active,
      `${label}: the contact happens inside the active cel (${contactTime})`);
    assert.ok(stopped.me.stop > 0, `${label}: the attacker carries its catalog hitstop`);
    step(stopped);
    assert.equal(stopped.me.action?.time, contactTime, `${label}: hitstop freezes the clip at the contact`);
    const after = finish(stopped);
    assert.equal(contactsOf(after, STANDING_BITE).length, 0, `${label}: hitstop adds no second result`);
    stopped.round.dispose();

    // A practice restart returns to the marks and leaves no bite behind.
    const state = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
    session.stepFrame(light());
    const liveAction = (): Fight['player']['action'] => state.player.action;
    assert.equal(liveAction()?.kind, STANDING_BITE);
    for (let i = 0; i < 6; i++) session.stepFrame(idleFightInput());
    session.training.stageFreePractice(false);
    assert.equal(liveAction(), null, `${label}: the restart clears the live bite`);
    assert.deepEqual([state.player.x, state.worker.x], [600, 830], `${label}: the restart returns to the marks`);
    session.stepFrame(light());
    assert.equal(liveAction()?.kind, STANDING_BITE, `${label}: the restarted practice starts a fresh bite`);
    session.dispose();
  }
});

test('a moment saved inside the bite restores the same clip and lands once', () => {
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const saved = createFightState('street', true, match, FIGHTERS);
  saved.phase = 'fighting'; saved.countdown = 0;
  const me = saved.player, other = saved.worker;
  me.x = 430; me.facing = 1;
  other.x = 680; other.facing = -1;
  const live = new FightSession('street', true, saved, undefined, undefined, FIGHTERS);
  live.stepFrame(light());
  for (let i = 0; i < 4; i++) live.stepFrame(idleFightInput());
  assert.equal(me.action?.kind, STANDING_BITE, 'the saved moment is inside the bite');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(saved, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  const restoredMe = restored.player;
  assert.equal(restoredMe.action?.kind, STANDING_BITE, 'the restored moment keeps the bite');
  const reference = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  const hits = (s: Fight): number => (s.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === STANDING_BITE).length;
  let liveHits = 0, restoredHits = 0;
  for (let i = 0; i < 80 && (me.action !== null || restoredMe.action !== null); i++) {
    live.stepFrame(idleFightInput());
    reference.stepFrame(idleFightInput());
    liveHits += hits(saved);
    restoredHits += hits(restored);
  }
  assert.equal(liveHits, 1, 'the uninterrupted bite lands once');
  assert.equal(restoredHits, 1, 'the restored bite lands once');
  assert.equal(restored.worker.hp, other.hp, 'the restored contact matches the uninterrupted one');
  live.dispose();
  reference.dispose();
});

test('plain Heavy still alternates the claws and the modifier specials and kicks keep precedence', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const label = `${seat} ${onLeft ? 'left' : 'right'}`;
      const back = onLeft ? { left: true } : { right: true };
      const forward = onLeft ? { right: true } : { left: true };
      // The bites never touch the shared hand: plain Heavy still alternates.
      const claws = branch(seat, 250, onLeft);
      step(claws, light());
      assert.equal(claws.me.action?.kind, STANDING_BITE, `${label}: Light is the standing bite`);
      finish(claws);
      step(claws, frame({}, [press('heavy')]));
      assert.equal(claws.me.action?.kind, 'animatorLightLeft', `${label}: plain Heavy still starts the left claw`);
      finish(claws);
      step(claws, frame({}, [press('heavy')]));
      assert.equal(claws.me.action?.kind, 'animatorLightRight', `${label}: the next plain Heavy is the other claw`);
      finish(claws);
      step(claws, lowLight());
      assert.equal(claws.me.action?.kind, CROUCHING_BITE, `${label}: Down + Light is the crouching bite`);
      finish(claws);
      step(claws, frame({}, [press('heavy')]));
      assert.equal(claws.me.action?.kind, 'animatorLightLeft', `${label}: the hand alternation continued behind the bites`);
      claws.round.dispose();

      // Held Up + Light keeps the claw pounce; Down stays more specific.
      const pounce = branch(seat, 520, onLeft);
      step(pounce, frame({ up: true }, [press('light')]));
      assert.equal(pounce.me.action?.kind, 'animatorClawPounce', `${label}: Up + Light keeps the pounce`);
      pounce.round.dispose();
      const upAndDown = branch(seat, 520, onLeft);
      step(upAndDown, frame({ up: true, down: true }, [press('light')]));
      assert.equal(upAndDown.me.action?.kind, CROUCHING_BITE, `${label}: Down stays more specific than Up`);
      upAndDown.round.dispose();

      // Held Back + Heavy keeps the brick toss.
      const brick = branch(seat, 700, onLeft);
      step(brick, frame(back, [press('heavy')]));
      assert.equal(brick.me.action?.kind, 'animatorBrickPocket', `${label}: Back + Heavy keeps the brick toss`);
      brick.round.dispose();

      // Both kick buttons keep their own moves.
      const high = branch(seat, 250, onLeft);
      step(high, frame({}, [press('rearKick')]));
      assert.equal(high.me.action?.kind, 'animatorHighKick', `${label}: the Rear Kick route is untouched`);
      high.round.dispose();
      const lowKick = branch(seat, 550, onLeft);
      step(lowKick, frame({ down: true }, [press('leadKick')]));
      assert.equal(lowKick.me.action?.kind, 'animatorCrouchKick', `${label}: Down + Lead Kick keeps the crouching kick`);
      lowKick.round.dispose();
      const wheel = branch(seat, 500, onLeft);
      const dir = (held: Partial<DirectionFrame>): FightInput => frame(held, [{ type: 'directions', frame: { ...neutral(), ...held } }]);
      step(wheel, dir(forward));
      step(wheel, dir({}));
      step(wheel, dir(forward));
      step(wheel, frame(forward, [{ type: 'directions', frame: { ...neutral(), ...forward } }, press('leadKick')]));
      assert.equal(wheel.me.action?.kind, 'animatorAirWheel', `${label}: forward ×2 + Lead Kick keeps the Air Wheel`);
      wheel.round.dispose();
    }
  }
});

test('the shared pad mapping reaches both bites through the semantic Light button', () => {
  const pad = (): Gamepad => ({
    id: 'Xbox Wireless Controller', index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  } as unknown as Gamepad);
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const [kind, down] of PAD_CASES) {
        const label = `${seat} ${onLeft ? 'left' : 'right'} ${kind}`;
        const gamepad = pad();
        const input = new PadFightInput(new PadReader(() => [gamepad]));
        const set = (index: number, pressed: boolean): void => {
          const state = gamepad.buttons[index] as { pressed: boolean; value: number };
          state.pressed = pressed; state.value = pressed ? 1 : 0;
        };
        // The pad joins the fight with its own select press, then releases it.
        set(0, true); input.poll(() => false);
        set(0, false); input.poll(() => false);
        const b = branch(seat, 250, onLeft);
        if (down) (gamepad.axes as number[])[1] = 0.5;
        const held = input.poll(() => false);
        assert.equal(held.directions.down, down, `${label}: the stick reads the held Down`);
        set(0, true);
        const polled = input.poll(() => false);
        assert.deepEqual(polled.presses, ['light'], `${label}: the pad's Light button is one semantic press`);
        const sample = fightInput({
          held: { left: polled.directions.left, right: polled.directions.right, up: polled.directions.up, down: polled.directions.down, block: false },
          events: polled.presses.filter((button): button is PressButton => button !== 'block' && button !== 'jump' && button !== 'dodge')
            .map(button => ({ type: 'press' as const, button })),
        });
        step(b, sample);
        assert.equal(b.me.action?.kind, kind, `${label}: the pad press starts the bite`);
        b.round.dispose();
      }
    }
  }
  const guide = versusGuideEntries('animator', FIGHTERS);
  assert.deepEqual(guide.find(entry => entry.move === STANDING_BITE)?.steps, [{ button: 'light' }], 'the move guide names the plain Light');
  assert.deepEqual(guide.find(entry => entry.move === CROUCHING_BITE)?.steps, [{ hold: ['down'], button: 'light' }], 'the move guide names Down + Light');
  for (const input of ['light', 'down', 'heavy', 'leadKick', 'rearKick']) {
    assert.ok(fighterTouchInputs('animator').includes(input), `the shared touch panel keeps ${input}`);
  }
});
