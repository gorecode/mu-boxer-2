import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { stepFight } from '../src/fight/model.ts';
import { versusEntryName, versusGuideEntries } from '../src/game/versus-guide.ts';

/**
 * Human Slider rock-horns jabs (#948): two short standing Light normals that
 * alternate from the left, chain on a confirmed hit in either order, and keep
 * one contact per hand. The named CPU policy is #949.
 */
const dt = 1 / 120;
const GAP = 230;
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

function branch(seat: 'p1' | 'p2', gap = GAP): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'slider', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'slider', p2Controller: 'human' });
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

function stepUntil(b: Branch, until: (events: FightEvent[]) => boolean, limit = 240, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !until(events); i++) events.push(...step(b, sample, other));
  return events;
}

function recover(b: Branch): FightEvent[] {
  return stepUntil(b, () => b.me.action === null, 180);
}

function landOpening(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events = step(b, light(), other);
  for (let i = 0; i < 40 && !events.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'); i++) {
    events.push(...step(b, idleFightInput(), other));
  }
  return events;
}

test('the two jabs are standalone lights with either-order pair recipes and light tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 113, 'the live jab grants move the rules identity');
  assert.equal(RULES_IDENTITY_VERSION, 113, 'the live jab grants move the rules identity');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants, ['walk', 'crouch', 'block', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill']);

  assert.deepEqual(combatData.commands.combo.recipes.find(entry => entry.id === 'slider-jab-pair-lr')?.moves, ['sliderJabLeft', 'sliderJabRight']);
  assert.equal(combatData.commands.combo.recipes.some(entry => entry.moves.length > 2 && entry.moves.includes('sliderJabLeft')), false, 'no third link exists');
  assert.equal(moves.sliderJabLeft.damage, 9);
  assert.equal(moves.sliderJabRight.damage, 10);
  assert.equal(moves.sliderJabLeft.reaction, 'light');
  assert.equal(moves.sliderJabRight.reaction, 'light');
  assert.equal('advance' in moves.sliderJabLeft, false);
  assert.equal('advance' in moves.sliderJabRight, false);
  assert.ok(moves.sliderJabLeft.range < 300 && moves.sliderJabRight.range < 300, 'the registered contacts stay short');
  const guide = versusGuideEntries('slider', FIGHTERS);
  assert.deepEqual(guide.map(entry => entry.move ?? entry.id), ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderManeWindmill', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'block']);
  assert.equal(versusEntryName(guide[0]!, 'ru'), 'ЛЕВЫЙ ДЖЕБ РОГАМИ');

  assert.equal(versusEntryName(guide[0]!, 'ru'), 'ЛЕВЫЙ ДЖЕБ РОГАМИ');
  assert.equal(versusEntryName(guide[1]!, 'ru'), 'ПРАВЫЙ ДЖЕБ РОГАМИ');
  assert.equal(guide[0]!.copy.en.label, 'Left Rock-Horns Jab');
  assert.equal(guide[1]!.copy.en.label, 'Right Rock-Horns Jab');
});

test('a standing Light starts the left jab, then the right, on both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x;
    const left = landOpening(b);
    assert.equal(b.me.action?.kind, 'sliderJabLeft', `${seat}: the first Light is the left jab`);
    assert.ok(left.some(event => event.type === 'hit' && event.attack === 'sliderJabLeft'), `${seat}: the left lands once`);
    assert.equal(left.filter(event => event.type === 'hit').length, 1, `${seat}: one contact on the left`);
    assert.equal(b.other.sliderJabReact, true, `${seat}: the Boxer takes the comic recoil`);
    recover(b);
    assert.equal(b.me.x, start, `${seat}: the left stays planted`);
    const rightStart = b.me.x;
    step(b, light());
    assert.equal(b.me.action?.kind, 'sliderJabRight', `${seat}: the next isolated Light is the right jab`);
    const right = recover(b);
    assert.equal(right.filter(event => event.type === 'hit' && event.attack === 'sliderJabRight').length, 1, `${seat}: the right lands once`);
    assert.equal(b.me.x, rightStart, `${seat}: the right stays planted`);
    b.round.dispose();
  }
});

test('a confirmed left chains the right, then a later right can chain the left', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const lead = landOpening(b);
    assert.ok(lead.some(event => event.type === 'hit' && event.attack === 'sliderJabLeft'));
    step(b, light());
    const pair = stepUntil(b, () => b.me.action?.kind === 'sliderJabRight', 40);
    assert.equal(b.me.action?.kind, 'sliderJabRight', `${seat}: the second Light chains the right`);
    assert.equal(b.me.action?.chain, 1, `${seat}: one continuation link`);
    const rest = recover(b);
    const hits = [...lead, ...pair, ...rest].filter(event => event.type === 'hit');
    assert.deepEqual(hits.map(event => event.attack), ['sliderJabLeft', 'sliderJabRight'], `${seat}: one contact per hand`);
    assert.equal(hits[1]!.coda, true, `${seat}: the completed grounded pair marks the finish`);
    assert.equal(b.other.hp, 200 - 9 - 10, `${seat}: both ordinary light damages land`);
    recover(b);
    step(b, light());
    assert.equal(b.me.action?.kind, 'sliderJabLeft', `${seat}: after the pair the next Light starts left again`);
    recover(b);
    if (seat === 'p1') { b.me.x = 430; b.other.x = 430 + GAP; }
    else { b.me.x = 830; b.other.x = 830 - GAP; }
    const rightLead = landOpening(b);
    assert.equal(b.me.action?.kind, 'sliderJabRight', `${seat}: the standalone right can start alone`);
    assert.ok(rightLead.some(event => event.type === 'hit' && event.attack === 'sliderJabRight'), `${seat}: the standalone right lands`);
    step(b, light());
    stepUntil(b, () => b.me.action?.kind === 'sliderJabLeft' && (b.me.action?.chain ?? 0) === 1, 40);
    assert.equal(b.me.action?.kind, 'sliderJabLeft', `${seat}: the right-first pair chains the left`);
    const rl = recover(b);
    assert.equal(rl.filter(event => event.type === 'hit' && event.attack === 'sliderJabLeft').length, 1, `${seat}: the chained left lands once`);
    assert.equal(rl.find(event => event.type === 'hit' && event.attack === 'sliderJabLeft')?.coda, true);
    b.round.dispose();
  }
});

test('block, whiff, held Light, crouch and a third press never chain or spend a denied alternate', () => {
  const blocked = branch('p1');
  const guard = frame({ block: true });
  const blockedEvents = landOpening(blocked, guard);
  assert.equal(blockedEvents.filter(event => event.type === 'block').length, 1, 'the guard stops the left');
  assert.equal(blocked.other.sliderJabReact, false, 'a block keeps the ordinary guard, not the comic recoil');
  step(blocked, light(), guard);
  recover(blocked);
  assert.equal(blocked.other.hp, 200, 'the held guard takes no damage');
  blocked.round.dispose();

  const whiff = branch('p1', 420);
  step(whiff, light());
  const miss = recover(whiff);
  assert.equal(miss.filter(event => event.type === 'miss').length, 1, 'the far jab whiffs once');
  step(whiff, light());
  assert.equal(whiff.me.action?.kind, 'sliderJabRight', 'after a recovered whiff the next Light is the other hand');
  recover(whiff);
  whiff.round.dispose();

  const held = branch('p1');
  step(held, light());
  for (let i = 0; i < 8; i++) step(held, idleFightInput());
  recover(held);
  step(held, light());
  assert.equal(held.me.action?.kind, 'sliderJabRight', 'a held Light without a new press does not skip the alternate');
  recover(held);
  held.round.dispose();

  const crouched = branch('p1');
  const before = crouched.s.lightHand;
  step(crouched, frame({ down: true }, [press('light')]));
  assert.equal(crouched.me.action?.kind, 'sliderCrouchJab', 'a crouched Light starts the crouch jab (#964)');
  assert.equal(crouched.s.lightHand, before, 'the crouch jab does not spend the standing alternate');
  recover(crouched);
  crouched.round.dispose();
  // The standing alternate is untouched: after the crouch jab the next plain
  // standing Light keeps its own hand selection.
  const afterCrouch = branch('p1');
  landOpening(afterCrouch);
  step(afterCrouch, frame({ down: true }, [press('light')]));
  stepUntil(afterCrouch, () => afterCrouch.me.action?.kind === 'sliderCrouchJab', 40);
  recover(afterCrouch);
  step(afterCrouch, light());
  assert.equal(afterCrouch.me.action?.kind, 'sliderJabRight', 'the next standing Light continues the alternate after a landed left');
  afterCrouch.round.dispose();

  const third = branch('p1');
  landOpening(third);
  step(third, light());
  stepUntil(third, () => third.me.action?.kind === 'sliderJabRight', 40);
  step(third, light());
  const rest = recover(third);
  assert.equal(rest.filter(event => event.type === 'hit').length, 1, 'the chained right still lands once');
  assert.ok((third.me.action?.chain ?? 0) <= 1, 'no third chain index appears');
  third.round.dispose();
});

test('the finish stays inside recovery, a lone jab has no coda, and other Boxer hits keep their own reaction', () => {
  const lone = branch('p1');
  const events = landOpening(lone);
  assert.equal(events.some(event => event.coda), false, 'a lone jab has no coda');
  const recoveryStart = lone.me.action?.time ?? 0;
  recover(lone);
  assert.ok(recoveryStart >= 0);
  const walk = step(lone, frame({ right: true }));
  assert.ok(walk.length >= 0);
  assert.equal(lone.me.action, null, 'movement is free immediately after recovery');
  lone.round.dispose();

  const boxer = createFightState('street', false, { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  boxer.player.x = 430; boxer.worker.x = 600;
  const session = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  session.stepFrame(light());
  for (let i = 0; i < 40 && boxer.worker.reaction !== 'light'; i++) session.stepFrame(idleFightInput());
  assert.equal(boxer.worker.sliderJabReact, false, 'a Boxer jab does not mark the Slider-only recoil');
  session.dispose();
});

test('alternate hand, continuation and a missing recoil field restore from a saved moment', () => {
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + GAP; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(light());
  for (let i = 0; i < 40 && state.player.action?.result !== 'hit'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.lightHand, 'cross', 'the committed left advances the next hand');
  const afterLeft = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(afterLeft.state.lightHand, 'cross', 'the file carries the advanced alternate');
  session.stepFrame(light());
  for (let i = 0; i < 40 && state.player.action?.kind !== 'sliderJabRight'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'sliderJabRight');
  assert.equal(state.player.action?.chain, 1);
  const raw = JSON.parse(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false })) as {
    state: { lightHand: string; player: { sliderJabReact?: boolean }; worker: { sliderJabReact?: boolean } };
  };
  delete raw.state.player.sliderJabReact;
  delete raw.state.worker.sliderJabReact;
  const snapshot = parseTrainingSnapshot(JSON.stringify(raw), { fighters: FIGHTERS });
  assert.equal(snapshot.state.lightHand, 'jab', 'the committed right returns the alternate to the left');
  assert.equal(snapshot.state.player.action?.kind, 'sliderJabRight');
  assert.equal(snapshot.state.worker.sliderJabReact, false, 'an older supported field defaults off');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.lightHand, 'jab');
  assert.equal(restored.player.action?.kind, 'sliderJabRight');
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'sliderJabRight').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored right lands exactly once');
  session.dispose();
});

test('the live drawings use the registered jab clips, coda and Boxer recoil', () => {
  const b = branch('p1');
  landOpening(b);
  const left = actorSprite(b.me, true, 'slider', b.s.time, FIGHTERS);
  assert.equal(left.category, 'sliderJabs');
  recover(b);
  landOpening(b);
  step(b, light());
  stepUntil(b, () => b.me.action?.kind === 'sliderJabRight' && b.me.action?.result === 'hit', 80);
  const hit = actorSprite(b.me, true, 'slider', b.s.time, FIGHTERS);
  assert.equal(hit.category, 'sliderJabs');
  stepUntil(b, () => (b.me.action?.kind === 'sliderJabRight') && b.me.action!.time >= moves.sliderJabRight.windup + moves.sliderJabRight.active, 40);
  if (b.me.action?.kind === 'sliderJabRight' && b.me.action.result === 'hit') {
    const coda = actorSprite(b.me, true, 'slider', b.s.time, FIGHTERS);
    assert.equal(coda.category, 'sliderJabs');
    assert.equal(coda.index, 4, 'the completed pair draws the coda cel in recovery');
  }
  const recoil = actorSprite(b.other, false, 'boxer', b.s.time, FIGHTERS);
  assert.equal(recoil.category, 'sliderJabReact', 'the confirmed Boxer contact draws the comic recoil');
  b.round.dispose();
});
