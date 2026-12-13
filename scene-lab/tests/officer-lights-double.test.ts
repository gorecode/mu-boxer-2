import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';

/**
 * The Officer's chained light double (#652): a second plain Light press inside
 * the ordinary hit-confirm corridor continues a landed left with the approved
 * planted right. It is the finite `light-double` recipe over the two standalone
 * singles (#651), so a block, a whiff or a press after recovery never chains,
 * no third link exists, and a single press still plays one light. The right
 * starts where the left step reached and stays there: the worker motion path
 * has no lunge and the right declares no advance.
 */
const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const light = (): FightInput => frame({}, [press('light')]);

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
function branch(seat: 'p1' | 'p2', gap = 280): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'officer', p2Controller: 'human' });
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

function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** Steps until `until` answers true on the accumulated events or the limit runs out. */
function stepUntil(b: Branch, until: (events: FightEvent[]) => boolean, limit = 240, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !until(events); i++) events.push(...step(b, sample, other));
  return events;
}

/** The opening press followed by a second Light on the contact step, the buffered link route. */
function openBufferedDouble(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events = step(b, light(), other);
  for (let i = 0; i < 40 && !events.some(event => event.type === 'hit'); i++) events.push(...step(b, idleFightInput(), other));
  assert.ok(events.some(event => event.type === 'hit' && event.attack === 'lightLeft'), 'the opening left lands first');
  // The hitstop keeps the seat frozen, so this press rides the hit-confirm corridor.
  events.push(...step(b, light(), other));
  return events;
}

test('the double is one finite recipe over the two standalone singles', () => {
  const recipe = combatData.commands.combo.recipes.find(entry => entry.id === 'light-double');
  assert.deepEqual(recipe?.moves, ['lightLeft', 'lightRight'], 'the recipe chains the approved left into the right');
  assert.equal(combatData.commands.combo.recipes.filter(entry => entry.moves[0] === 'lightLeft' && entry.moves[1] === 'lightRight').length, 1);
  assert.equal(combatData.commands.combo.recipes.some(entry => entry.moves.length > 2 && entry.moves[0] === 'lightLeft' && entry.moves[1] === 'lightRight'),
    false, 'no third link exists');
  // The links reuse the two singles: no separate move data, no retuned link damage or startup.
  assert.equal(combatData.commands.combo.damage.lightRight, undefined, 'the link keeps the ordinary right damage');
  assert.equal(combatData.commands.combo.windup.lightRight, undefined, 'the link keeps the ordinary right windup');
  assert.equal('advance' in moves.lightRight, false, 'the right stays planted in the chain as standalone');
  assert.equal(RULES_IDENTITY_VERSION, 48, 'the crouch kick (#680), the uppercut (#675) and the grounded sweep (#681) move the rules identity');
});

test('a timely second Light after the landed left plays the uninterrupted double once per hand', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const lead = openBufferedDouble(b);
    assert.equal(b.me.action?.kind, 'lightLeft', `${seat}: the queued right waits for the hit-confirm corridor`);
    assert.equal(b.other.hp, 200 - 9, `${seat}: the left lands its ordinary light damage first`);
    const pair = stepUntil(b, () => b.me.action?.kind === 'lightRight', 40);
    assert.equal(b.me.action?.kind, 'lightRight', `${seat}: the second Light chains the right`);
    assert.equal(b.me.action?.chain, 1, `${seat}: one continuation link`);
    assert.ok((b.me.action?.time ?? 1) < .02, `${seat}: the right plays its own travel from the start`);
    assert.equal(b.s.actionSeq, 2, `${seat}: the double is two executions`);
    assert.equal(b.me.action?.contacts?.length ?? 0, 0, `${seat}: the right starts without a contact`);
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const events = [...lead, ...pair, ...rest];
    const hits = events.filter(event => event.type === 'hit');
    assert.deepEqual(hits.map(event => event.attack), ['lightLeft', 'lightRight'], `${seat}: exactly one contact per hand`);
    assert.equal(hits[0]!.power, 9, `${seat}: the left keeps its single damage`);
    assert.equal(hits[1]!.power, 10, `${seat}: the chained right keeps its single damage`);
    assert.equal(b.other.hp, 200 - 9 - 10, `${seat}: the double takes the ordinary light damage twice`);
    assert.equal(events.filter(event => event.type === 'miss').length, 0, `${seat}: no whiff between the linked contacts`);
    b.round.dispose();
  }
});

test('the chained right starts where the left step reached and stays planted there', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x;
    openBufferedDouble(b);
    stepUntil(b, () => b.me.action?.kind === 'lightRight', 40);
    // The left was replaced at its contact cel, so the body sits at that cel's
    // registered offset: past the step, before the standalone settle, never reset.
    const reached = (b.me.x - start) * b.me.facing;
    assert.ok(reached > 17 && reached < 36.4, `${seat}: the right starts at the reached stance (${reached.toFixed(2)})`);
    const planted = b.me.x;
    const rest = stepUntil(b, () => b.me.action === null, 120);
    assert.ok(rest.length > 0, `${seat}: the double completes`);
    assert.ok(Math.abs(b.me.x - planted) < 1e-6, `${seat}: the right neither retreats nor shoves forward`);
    assert.ok((b.me.x - start) * b.me.facing > 17, `${seat}: no reset to the entry footprint`);
    b.round.dispose();
  }
  // Body-close range: the same link runs with the body limit holding the step.
  const b = branch('p1', 150);
  const start = b.s.player.x;
  openBufferedDouble(b);
  stepUntil(b, () => b.s.player.action?.kind === 'lightRight', 40);
  const rest = stepUntil(b, () => b.s.player.action === null, 120);
  const hits = rest.filter(event => event.type === 'hit');
  assert.equal(hits.filter(event => event.attack === 'lightRight').length, 1, 'the close double still lands the right once');
  assert.ok((b.s.player.x - start) * b.s.player.facing >= 0, 'the body limit never moves the officer backward');
  b.round.dispose();
});

test('an early buffered double tap chains both hands without a pause', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    // Both presses arrive before the left starts: the first buffers, the second queues as the link.
    step(b, light());
    step(b, light());
    assert.equal(b.me.action === null || b.me.action.kind === 'lightLeft', true, `${seat}: the left starts from the buffer`);
    const events = stepUntil(b, () => b.me.action === null, 160);
    const hits = events.filter(event => event.type === 'hit');
    assert.deepEqual(hits.map(event => event.attack), ['lightLeft', 'lightRight'], `${seat}: both hands land from the early taps`);
    assert.equal(b.other.hp, 181, `${seat}: both contacts damage once`);
    b.round.dispose();
  }
});

test('a press inside the corridor but away from the contact still chains', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, light());
    for (let i = 0; i < 40 && !events.some(event => event.type === 'hit'); i++) events.push(...step(b, idleFightInput()));
    // A pause near the link: the second press comes well after the contact beat.
    for (let i = 0; i < 8; i++) events.push(...step(b, idleFightInput()));
    events.push(...step(b, light()));
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const hits = [...events, ...rest].filter(event => event.type === 'hit');
    assert.deepEqual(hits.map(event => event.attack), ['lightLeft', 'lightRight'], `${seat}: the paused press still chains the right`);
    b.round.dispose();
  }
});

test('a late second press starts a fresh standalone right instead of the link', () => {
  const b = branch('p1');
  step(b, light());
  const events = stepUntil(b, () => b.me.action === null, 120);
  assert.equal(events.filter(event => event.type === 'hit').length, 1);
  const late = step(b, light());
  assert.equal(b.me.action?.kind, 'lightRight', 'after recovery the same button starts the standalone right');
  assert.equal(b.me.action?.chain, 0, 'the late press is not a link');
  const rest = stepUntil(b, () => b.me.action === null, 120);
  const all = [...events, ...late, ...rest];
  assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'lightRight').length, 1, 'the standalone right lands once');
  // The standalone path keeps the full registered step: the left settled before the press.
  assert.ok(Math.abs((b.me.x - 430) - 36.38) < 1.0, `the standalone pair ends on the settled stance (${((b.me.x - 430)).toFixed(2)})`);
  b.round.dispose();
});

test('a blocked or whiffed left never chains, and a fresh Light afterwards starts a single', () => {
  // Guard: the target holds the block from the first step; the link never starts.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const guard = frame({ block: true });
    const blocked = stepUntil(b, events => events.some(event => event.type === 'block'), 60, light(), guard);
    assert.equal(blocked.filter(event => event.type === 'block').length, 1, `${seat}: the guard stops the left`);
    assert.equal(b.me.action?.result, 'block');
    const second = step(b, light(), guard);
    // A block is not a hit-confirm: the second press is not queued as the link;
    // it waits in the buffer as an ordinary follow-up single (chain 0).
    const queue = b.seat === 'p1' ? b.s.comboQueue : b.s.p2.comboQueue;
    assert.equal(queue.length, 0, `${seat}: a blocked left queues no link`);
    const drain = stepUntil(b, () => b.me.action === null, 120, idleFightInput(), guard);
    const all = [...blocked, ...second, ...drain];
    assert.equal(all.filter(event => event.type === 'hit').length, 0, `${seat}: a held guard takes no damage`);
    assert.equal(b.other.hp, 200, `${seat}: the guard keeps full health`);
    const fresh = step(b, light(), guard);
    assert.ok(['lightLeft', 'lightRight'].includes(b.me.action?.kind ?? ''), `${seat}: after recovery a fresh Light starts a single`);
    assert.equal(b.me.action?.chain, 0, `${seat}: the follow-up is never a link`);
    stepUntil(b, () => b.me.action === null, 120, idleFightInput(), guard);
    b.round.dispose();
    assert.ok(second.length >= 0 && fresh.length >= 0);
  }
  // Whiff: the opening gap leaves the left short; the queued right dies with the whiff.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 420);
    step(b, light());
    const opening = stepUntil(b, () => (b.me.action?.time ?? 0) > .1, 40);
    const second = step(b, light());
    const drain = stepUntil(b, () => b.me.action === null, 120);
    const all = [...opening, ...second, ...drain];
    assert.equal(all.filter(event => event.type === 'miss').length, 1, `${seat}: the whiff resolves once`);
    assert.equal(all.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the swing never reaches`);
    assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'lightRight').length, 0, `${seat}: a whiff never triggers the link`);
    b.round.dispose();
  }
});

test('a guarded right link resolves without a second health loss', () => {
  // After a clean first hit the defender sits in light hitstun, so the link's own
  // guard rule is staged through the trusted diagnostic injection: the same contact
  // resolver, the real held guard and the same move.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const guard = frame({ block: true });
    const injected = frame({}, [{ type: 'attack', kind: 'lightRight' }]);
    const events = step(b, injected, guard);
    assert.equal(b.me.action?.kind, 'lightRight');
    events.push(...stepUntil(b, () => b.me.action === null, 120, idleFightInput(), guard));
    const blocked = events.filter(event => event.type === 'block');
    assert.equal(blocked.length, 1, `${seat}: the held guard stops the right once`);
    assert.equal(blocked[0]!.attack, 'lightRight');
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded right deals no damage`);
    assert.equal(b.other.hp, 200, `${seat}: the guard keeps full health`);
    b.round.dispose();
  }
});

test('a third press cannot create a third link', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    openBufferedDouble(b);
    stepUntil(b, () => b.me.action?.kind === 'lightRight', 40);
    // The third press rides the chained right; no recipe extends the pair.
    step(b, light());
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const hits = rest.filter(event => event.type === 'hit');
    assert.equal(hits.filter(event => event.attack === 'lightRight').length, 1, `${seat}: the right resolves once`);
    assert.equal(b.other.hp, 181, `${seat}: the double caps at two contacts`);
    assert.ok((b.me.action?.chain ?? 0) <= 1, `${seat}: no action reaches a third chain index`);
    // After the double, the extra press starts a fresh standalone single.
    const fresh = step(b, light());
    assert.ok(['lightLeft', 'lightRight'].includes(b.me.action?.kind ?? ''), `${seat}: the extra press starts a standalone single`);
    assert.equal(b.me.action?.chain, 0);
    stepUntil(b, () => b.me.action === null, 120);
    b.round.dispose();
    assert.ok(fresh.length >= 0);
  }
});

test('the double leaves the other fighters and the Officer specials untouched', () => {
  // The Boxer's plain light is still the alternating jab/cross with its own recipes.
  const boxer = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  const boxerSession = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(light());
  assert.equal(boxer.player.action?.kind, 'jab');
  boxerSession.dispose();

  // The Worker's plain light is still the poke.
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(light());
  assert.equal(worker.player.action?.kind, 'poke');
  workerSession.dispose();

  // Both shot chords still take their aims over a plain light press.
  const match = legacyMatch();
  match.p1 = 'officer';
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  const back = state.player.facing === 1 ? { left: true } : { right: true };
  const forward = state.player.facing === 1 ? { right: true } : { left: true };
  session.stepFrame(frame(back, [{ type: 'directions', frame: { ...neutral(), ...back } }]));
  session.stepFrame(frame({}, [{ type: 'directions', frame: neutral() }]));
  session.stepFrame(frame(forward, [{ type: 'directions', frame: { ...neutral(), ...forward } }, press('light')]));
  assert.equal(state.player.action?.kind, 'shot', 'the straight chord keeps its firearm aim');
  session.dispose();
});

test('a moment saved inside the chained right restores the link and lands it once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 710; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(light());
  for (let i = 0; i < 40 && state.player.action?.result !== 'hit'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.result, 'hit', 'the left landed');
  session.stepFrame(light());
  for (let i = 0; i < 40 && state.player.action?.kind !== 'lightRight'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'lightRight');
  assert.equal(state.player.action?.chain, 1);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'lightRight', 'the file carries the live right link');
  assert.deepEqual(snapshot.state.series, ['lightLeft', 'lightRight'], 'the file carries the landed series with the live link');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'lightRight', 'the restored moment keeps the linked right');
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'lightRight').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored right lands exactly once');
  assert.equal(restored.worker.hp, 181, 'the restored double keeps the ordinary damage');
  session.dispose();
});
