import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, ATTACK_IDS, OFFICER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

/**
 * The Officer's linked baton return (#655): a second plain Heavy during a
 * landed first swing continues through the approved cross-body turn into the
 * return contact and the closing stow. The return starts only from the
 * ordinary hit-confirm corridor, so a block, a whiff or a late press falls
 * back to the standalone single; no recipe grows a third link.
 */
const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const heavy = (): FightInput => frame({}, [press('heavy')]);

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

function branch(seat: 'p1' | 'p2', gap = 340): Branch {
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

/** The opening press followed by a second Heavy on the contact step, the buffered link route. */
function openBufferedPair(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events = step(b, heavy(), other);
  for (let i = 0; i < 40 && !events.some(event => event.type === 'hit'); i++) events.push(...step(b, idleFightInput(), other));
  assert.ok(events.some(event => event.type === 'hit' && event.attack === 'baton'), 'the opening swing lands first');
  // The hitstop keeps the seat frozen, so this press is buffered for the hit-confirm corridor.
  events.push(...step(b, heavy(), other));
  return events;
}

test('the linked return is one authored three-key continuation with one active contact', () => {
  assert.ok(ATTACK_IDS.includes('batonReturn'));
  assert.ok(OFFICER_ATTACK_IDS.includes('batonReturn'), 'the Officer move stays outside the Boxer art family');
  const m = moves.batonReturn;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.12, 24], ['active', 0.12, 25], ['recovery', 0.12, 26],
  ], 'cross-body turn 120 ms, return contact 120 ms, closing stow 120 ms');
  assert.ok(Math.abs(m.windup - .12) < 1e-9 && Math.abs(m.active - .12) < 1e-9 && Math.abs(m.recovery - .12) < 1e-9);
  assert.equal(m.damage, moves.baton.damage, 'the return continues the same strike strength');
  assert.equal(m.level, 'high');
  assert.equal(m.reaction, 'heavy');
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the turn and the closing stow stay inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the return resolves exactly one window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The registered second contact tip (129, 122) at anchor (466, 570), scale 1.07.
  const tipForward = (466 - 129) * 1.07, tipHeight = (570 - 122) * 1.07;
  assert.ok(Math.abs(active[0]!.hit[0]!.right - tipForward) <= 2.5, 'the active zone follows the approved return tip');
  assert.ok(active[0]!.hit[0]!.bottom <= tipHeight && active[0]!.hit[0]!.top >= tipHeight, 'the high return contact sits inside the zone');
  assert.equal(combatData.geometry.officerBatonReturn.length, 3);
  for (const cel of m.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerBatonReturn[cel.pose - 24]);
  // The one finite recipe keeps the pair and cannot grow a third link.
  const recipe = combatData.commands.combo.recipes.find(entry => entry.id === 'baton-return');
  assert.deepEqual(recipe?.moves, ['baton', 'batonReturn']);
  assert.equal(combatData.commands.combo.recipes.filter(entry => entry.moves[0] === 'baton' && entry.moves[1] === 'batonReturn').length, 1);
  assert.equal(combatData.commands.combo.recipes.some(entry => entry.moves.length > 2 && entry.moves[0] === 'baton' && entry.moves[1] === 'batonReturn'), false, 'no third link exists');
  // The production grant and the registered drawings.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.equal(FIGHTERS.descriptor('officer').poseLimit, 36);
  const manifest = validateSpriteManifest(manifestJson);
  for (const index of [24, 25, 26]) {
    assert.deepEqual(manifest.officer[index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 }, `officer-${index}`);
  }
  assert.equal(manifest.officer.length, 37);
});

test('a timely second Heavy after the landed single plays the uninterrupted pair once per contact', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const lead = openBufferedPair(b);
    assert.equal(b.me.action?.kind, 'baton', `${seat}: the queued return waits for the hit-confirm corridor`);
    assert.equal(b.other.hp, 180, `${seat}: the single lands its 20`);
    const pair = stepUntil(b, () => b.me.action?.kind === 'batonReturn', 40);
    assert.equal(b.me.action?.kind, 'batonReturn', `${seat}: the second Heavy chains the return`);
    assert.equal(b.me.action?.chain, 1, `${seat}: one continuation link`);
    assert.ok((b.me.action?.time ?? 1) < .06, `${seat}: the turn starts at the linked startup`);
    assert.equal(b.s.actionSeq, 2, `${seat}: the pair is two executions`);
    assert.equal(b.me.action?.contacts?.length ?? 0, 0, `${seat}: the return starts without a contact`);
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const events = [...lead, ...pair, ...rest];
    const hits = events.filter(event => event.type === 'hit');
    assert.deepEqual(hits.map(event => event.attack), ['baton', 'batonReturn'], `${seat}: exactly one contact per swing`);
    assert.equal(hits.filter(event => event.attack === 'baton').length, 1, `${seat}: the first contact resolves once`);
    assert.equal(hits.filter(event => event.attack === 'batonReturn').length, 1, `${seat}: the return contact resolves once`);
    assert.equal(b.other.hp, 160, `${seat}: the pair takes the ordinary heavy damage twice`);
    assert.equal(events.filter(event => event.type === 'miss').length, 0, `${seat}: no whiff between the linked contacts`);
    assert.equal(b.me.reaction, null, `${seat}: the closing stow returns the stance`);
    b.round.dispose();
  }
});

test('the return contact follows the approved 240 ms beat after the first contact', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer', p2Controller: 'human' });
  const s = begin(round);
  s.player.x = 430; s.player.facing = 1; s.worker.x = 770; s.worker.facing = -1;
  const clock = { first: -1, second: -1 };
  round.stepFrame({ p1: heavy(), p2: idleFightInput() });
  let queued = false;
  for (let i = 1; i < 240 && clock.second < 0; i++) {
    const eventsThisStep = [...(s.events as FightEvent[])];
    for (const event of eventsThisStep) {
      if (event.type !== 'hit') continue;
      if (event.attack === 'baton' && clock.first < 0) clock.first = i;
      if (event.attack === 'batonReturn' && clock.second < 0) clock.second = i;
    }
    // The second press rides the first contact; the hit-confirm corridor gates it.
    const input: FightInput = clock.first >= 0 && !queued ? (queued = true, heavy()) : idleFightInput();
    round.stepFrame({ p1: input, p2: idleFightInput() });
  }
  round.dispose();
  assert.ok(clock.first > 0 && clock.second > clock.first, 'both contacts happen');
  const beat = (clock.second - clock.first) * dt;
  assert.ok(beat >= .21 && beat <= .27, `the turn holds the approved 240 ms beat between contacts (${(beat * 1000).toFixed(0)} ms)`);
});

test('a late second press starts a fresh standalone single instead of the return', () => {
  const b = branch('p1');
  step(b, heavy());
  const events = stepUntil(b, () => b.me.action === null, 120);
  assert.equal(events.filter(event => event.type === 'hit').length, 1);
  const late = step(b, heavy());
  assert.equal(b.me.action?.kind, 'baton', 'after recovery the same button starts the standalone single');
  assert.equal(b.me.action?.chain, 0, 'the late press is not a link');
  const rest = stepUntil(b, () => b.me.action === null, 120);
  const all = [...events, ...late, ...rest];
  assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'batonReturn').length, 0, 'a late press never plays the return');
  b.round.dispose();
});

test('a blocked first swing never chains, and a fresh Heavy afterwards starts the single', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const guard = frame({ block: true });
    const blocked = stepUntil(b, events => events.some(event => event.type === 'block'), 60, heavy(), guard);
    assert.equal(blocked.filter(event => event.type === 'block').length, 1, `${seat}: the guard stops the opening swing`);
    assert.equal(b.me.action?.result, 'block');
    // The second press rides the blocked single; a block is not a hit-confirm.
    const second = step(b, heavy(), guard);
    const drain = stepUntil(b, () => b.me.action === null, 120, idleFightInput(), guard);
    const all = [...blocked, ...second, ...drain];
    assert.equal(all.filter(event => event.type === 'hit').length, 0, `${seat}: a held guard takes no damage`);
    assert.equal(all.filter(event => event.type === 'block' && event.attack === 'batonReturn').length, 0, `${seat}: a block never triggers the return`);
    assert.equal(b.other.hp, 200, `${seat}: the guard keeps full health`);
    const fresh = step(b, heavy(), guard);
    assert.equal(b.me.action?.kind, 'baton', `${seat}: after recovery a fresh Heavy starts the single`);
    assert.equal(b.me.action?.chain, 0);
    stepUntil(b, () => b.me.action === null, 120, idleFightInput(), guard);
    b.round.dispose();
    assert.ok(fresh.length >= 0);
  }
});

test('a whiffed first swing never chains', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    step(b, heavy());
    const opening = stepUntil(b, () => (b.me.action?.time ?? 0) > .22, 40);
    const second = step(b, heavy());
    const drain = stepUntil(b, () => b.me.action === null, 120);
    const all = [...opening, ...second, ...drain];
    assert.equal(all.filter(event => event.type === 'miss').length, 1, `${seat}: the whiff resolves once`);
    assert.equal(all.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the swing never reaches`);
    assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'batonReturn').length, 0, `${seat}: a whiff never triggers the return`);
    const fresh = step(b, heavy());
    assert.equal(b.me.action?.kind, 'baton', `${seat}: after recovery a fresh Heavy starts the single`);
    stepUntil(b, () => b.me.action === null, 120);
    b.round.dispose();
    assert.ok(fresh.length >= 0);
  }
});

test('a guarded return resolves without a second health loss', () => {
  // After a clean first hit the defender is still in heavy hitstun, so the return's
  // own guard rule has no legal live route: the diagnostic return action is staged
  // on the officer body the trusted fixture way, the real contact resolver answers
  // the real held guard, and the voluntary channel refuses the unearned link (#716).
  const match = legacyMatch();
  match.p1 = 'boxer'; match.p2 = 'officer';
  match.controllers = { p1: 'human', p2: 'human' };
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 430; s.player.facing = 1;
  s.worker.x = 770; s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  // The voluntary return without its landed starter starts nothing: the request
  // buffers like any ordinary one and the shared gate refuses the activation.
  session.stepRound({ p1: idleFightInput(), p2: frame({}, [{ type: 'attack', kind: 'batonReturn' }]) });
  assert.equal(s.worker.action, null, 'the voluntary return without its starter starts nothing');
  assert.equal(s.actionSeq, 0, 'the refused link issues no execution id');
  for (let i = 0; i < 20 && s.p2.buffered; i++) session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.p2.buffered, null, 'the refused link expires without an activation');
  // The staged diagnostic action meets the real held guard on the contact resolver.
  s.worker.action = { kind: 'batonReturn', time: moves.batonReturn.windup - .01, connected: false };
  const events: FightEvent[] = [];
  for (let i = 0; i < 120 && s.worker.action; i++) {
    stepFight(s, { ...idleInput(), block: true }, dt);
    events.push(...(s.events as FightEvent[]));
  }
  assert.equal(s.worker.action, null, 'the staged return completes');
  const blocked = events.filter(event => event.type === 'block');
  assert.equal(blocked.length, 1, 'the held guard stops the return once');
  assert.equal(blocked[0]!.attack, 'batonReturn');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'a guarded return deals no damage');
  assert.equal(s.player.hp, s.player.maxHp, 'the guard keeps full health');
  session.dispose();
});

test('a whiffed return resolves once without a second health loss', () => {
  // The first clean hit knocks the standing target back; at the band's far edge
  // that push carries it out of the return's reach, which is the reachable whiff
  // of the linked pair.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 390);
    const lead = openBufferedPair(b);
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const events = [...lead, ...rest];
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'baton').length, 1, `${seat}: the opening swing lands`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'batonReturn').length, 0, `${seat}: the pushed target is outside the return's reach`);
    assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat}: the return swing whiffs once`);
    assert.equal(b.other.hp, 180, `${seat}: only the first swing took health`);
    b.round.dispose();
  }
});

test('a third press cannot create a third link', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    openBufferedPair(b);
    stepUntil(b, () => b.me.action?.kind === 'batonReturn', 40);
    // The third press rides the return; no recipe extends the pair.
    step(b, heavy());
    const rest = stepUntil(b, () => b.me.action === null, 120);
    const hits = rest.filter(event => event.type === 'hit');
    assert.equal(hits.filter(event => event.attack === 'batonReturn').length, 1, `${seat}: the return resolves once`);
    assert.equal(b.other.hp, 160, `${seat}: the pair caps at two contacts`);
    // No execution was ever issued as a third link: the pair stays two executions.
    assert.ok((b.me.action?.chain ?? 0) <= 1, `${seat}: no action reaches a third chain index`);
    // After the pair, the extra press starts a new standalone single, not a third link.
    const fresh = step(b, heavy());
    assert.equal(b.me.action?.kind, 'baton', `${seat}: the extra press starts the standalone single`);
    assert.equal(b.me.action?.chain, 0);
    stepUntil(b, () => b.me.action === null, 120);
    b.round.dispose();
    assert.ok(fresh.length >= 0);
  }
});

test('a moment saved inside the linked turn restores the return and lands it once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 770; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(heavy());
  for (let i = 0; i < 40 && state.player.action?.result !== 'hit'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.result, 'hit', 'the first swing landed');
  session.stepFrame(heavy());
  for (let i = 0; i < 40 && state.player.action?.kind !== 'batonReturn'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'batonReturn');
  assert.equal(state.player.action?.chain, 1);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'batonReturn', 'the file carries the live return action');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'batonReturn', 'the restored moment keeps the linked return');
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'batonReturn').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored return lands exactly once');
  assert.equal(restored.worker.hp, 160, 'the restored contact keeps the ordinary damage');
  session.dispose();
});

test('other fighters keep their own Heavy and recovery unchanged', () => {
  const boxer = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  const boxerSession = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(frame({}, [press('heavy')]));
  assert.equal(boxer.player.action?.kind, 'heavy');
  boxerSession.dispose();

  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({}, [press('heavy')]));
  assert.equal(worker.player.action?.kind, 'shove');
  workerSession.dispose();

  // The Officer keeps the dog and both firearm chords on the same Heavy press.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no baton');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call');
  dogSession.dispose();
});
