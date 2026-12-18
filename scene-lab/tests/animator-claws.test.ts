import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { moves } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): FightInput => frame({}, [{ type: 'press', button }]);
const light = (): FightInput => press('light');
const heavy = (): FightInput => press('heavy');
const manifest = validateSpriteManifest(manifestJson);

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
}

function branch(seat: 'p1' | 'p2', gap = 300): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

function step(b: Branch, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function until(b: Branch, predicate: () => boolean, limit = 120, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !predicate(); i++) events.push(...step(b, sample, other));
  assert.ok(predicate(), 'the fixed-step condition is reached');
  return events;
}

function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events = until(b, () => b.me.action === null, 200, idleFightInput(), other);
  assert.equal(b.me.action, null);
  return events;
}

function drawn(b: Branch): { category: string; index: number } {
  return idleFallbackSprite('animator', b.me, b.s.time);
}

const actionKind = (b: Branch): string => b.me.action?.kind ?? '';
const actionChain = (b: Branch): number => b.me.action?.chain ?? -1;

test('the approved swipes own distinct grounded moves, clips and contact geometry, without a combo recipe', () => {
  for (const kind of ANIMATOR_ATTACK_IDS) assert.ok(ATTACK_IDS.includes(kind));
  const left = moves.animatorLightLeft, right = moves.animatorLightRight;
  assert.deepEqual(left.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.08, 15], ['active', 0.1, 16], ['recovery', 0.06, 9], ['recovery', 0.1, 0],
  ]);
  assert.deepEqual(right.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.1, 17], ['active', 0.12, 18], ['recovery', 0.06, 17], ['recovery', 0.06, 9], ['recovery', 0.1, 0],
  ]);
  assert.equal(left.windup, 0.08); assert.equal(left.active, 0.1); assert.equal(left.recovery, 0.16);
  assert.equal(right.windup, 0.1); assert.equal(right.active, 0.12); assert.ok(Math.abs(right.recovery - 0.22) < 1e-9);
  assert.equal(left.damage, 9); assert.equal(right.damage, 10);
  assert.equal(left.push, 18); assert.equal(right.push, 22);
  for (const move of [left, right]) {
    assert.equal(move.level, 'mid'); assert.equal(move.reaction, 'heavy'); assert.equal(move.lift, 0);
    assert.equal(move.hitstun, 0.32);
    assert.deepEqual(move.stop, [0.04, 0.065]);
    assert.equal('advance' in move, false); assert.equal('slide' in move, false);
    assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1);
    for (const cel of move.cels) assert.equal(cel.hit.length, cel.phase === 'active' ? 1 : 0);
  }
  assert.deepEqual(left.cels[1]!.hit, [{ left: 120, bottom: 400, right: 312, top: 480 }]);
  assert.deepEqual(right.cels[1]!.hit, [{ left: 170, bottom: 390, right: 289, top: 456 }]);
  assert.ok(left.cels[1]!.hit[0]!.right - 304.5 >= 7 && left.cels[1]!.hit[0]!.right - 304.5 <= 9);
  assert.ok(right.cels[1]!.hit[0]!.right - 281.112 >= 7 && right.cels[1]!.hit[0]!.right - 281.112 <= 9);
  for (const [kind, poses] of [['animatorLightLeft', [15, 16]], ['animatorLightRight', [17, 18]]] as const) {
    for (const pose of poses) {
      const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, kind, pose);
      assert.equal(binding.set, 'animator'); assert.equal(binding.frame, pose);
      assert.deepEqual(binding.contact, { table: 'animatorStates', entry: pose });
    }
  }
  for (const pose of [15, 16, 17, 18]) assert.equal(combatData.geometry.animatorStates[pose]!.length, 4);
  assert.deepEqual(left.cels[2]!.hurt, combatData.geometry.animatorWalk[4], 'the left returns through strut-load');
  assert.deepEqual(left.cels[3]!.hurt, combatData.geometry.animator, 'the left finishes on the registered idle');
  assert.deepEqual(right.cels[2]!.hurt, combatData.geometry.animatorStates[17]);
  assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.some(kind => ANIMATOR_ATTACK_IDS.includes(kind))), false);
  assert.deepEqual(FIGHTERS.descriptor('animator').commands, ['light', 'heavy', 'leadKick', 'rearKick'],
    'the Heavy button joins the answered buttons beside the Light, Lead Kick and Rear Kick ones');
  assert.deepEqual(fighterAttackGrants('animator'), [
      'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.equal(FIGHTERS.descriptor('animator').policy, 'animator', 'the kit answers the named CPU policy (#857)');
  assert.ok(fighterTouchInputs('animator').includes('light'));
  assert.ok(fighterTouchInputs('animator').includes('heavy'), 'the shared touch panel exposes the semantic Heavy button');
});

test('the four runtime cels match the pinned sources, registrations and lossless ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-claw-swipes-v5/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [15, 16, 17, 18]);
  assert.deepEqual(records.map(record => record.id), ['animator-claw-a-windup', 'animator-claw-a-left', 'animator-claw-a-turn', 'animator-claw-a-right']);
  const sums = new Map(readFileSync(new URL('../../handoff/animator/claw-swipes-a-v5/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path, hash]; }));
  for (const record of records) {
    assert.equal(record.key, 'animator');
    assert.equal(record.source_revision, 'aa9c7916c922b1e982af2b4c76bcc20087772ede');
    assert.equal(record.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/claw-swipes-a-v5/', '')));
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.deepEqual(manifest.animator[record.index], record.registration);
    assert.equal(record.sole_above_anchor, 0);
  }
});

test('isolated Heavy presses alternate left then right in either facing, stay planted, and a fresh round resets to left', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const startX = b.me.x;
    step(b, heavy());
    assert.equal(actionKind(b), 'animatorLightLeft', `${seat}: fresh round starts left`);
    assert.equal(b.s.actionSeq, 1);
    const firstEvents = until(b, () => (b.me.action?.time ?? 0) >= 0.08);
    assert.equal(drawn(b).index, 16, `${seat}: chest-facing left contact draws`);
    firstEvents.push(...finish(b));
    assert.equal(firstEvents.filter(event => event.type === 'hit').length, 1);
    assert.equal(firstEvents.find(event => event.type === 'hit')?.attack, 'animatorLightLeft');
    assert.equal(b.other.hp, 191);
    assert.equal(b.me.x, startX, `${seat}: no preview travel becomes root motion`);
    for (let i = 0; i < 15; i++) step(b);
    step(b, heavy());
    assert.equal(actionKind(b), 'animatorLightRight', `${seat}: the next legal press uses the other hand`);
    const secondEvents = until(b, () => (b.me.action?.time ?? 0) >= 0.1);
    assert.equal(drawn(b).index, 18, `${seat}: back-facing right contact draws`);
    secondEvents.push(...finish(b));
    assert.equal(secondEvents.filter(event => event.type === 'hit').length, 1);
    assert.equal(secondEvents.find(event => event.type === 'hit')?.attack, 'animatorLightRight');
    assert.equal(b.other.hp, 181);
    assert.equal(b.me.x, startX);
    step(b, heavy());
    assert.equal(actionKind(b), 'animatorLightLeft', `${seat}: the pair wraps to left`);
    b.round.dispose();

    const fresh = branch(seat);
    step(fresh, heavy());
    assert.equal(fresh.me.action?.kind, 'animatorLightLeft', `${seat}: a new round resets the hand`);
    fresh.round.dispose();
  }
});

test('blocked, crouched, airborne and direction-held Heavy presses do not consume the next hand; an early legal buffer stays combo-free', () => {
  const b = branch('p1');
  until(b, () => b.me.crouch, 20, frame({ down: true }));
  step(b, frame({ down: true }, [{ type: 'press', button: 'heavy' }]));
  for (let i = 0; i < 30; i++) step(b, frame({ down: true }));
  assert.equal(b.me.action, null, 'a crouched press cannot start a standing swipe');
  step(b, frame({ block: true }, [{ type: 'press', button: 'heavy' }]));
  for (let i = 0; i < 10; i++) step(b, frame({ block: true }));
  assert.equal(b.me.action, null, 'a guard-held press is consumed without starting later');
  b.me.y = 50;
  step(b, heavy());
  for (let i = 0; i < 30; i++) step(b);
  assert.equal(b.me.action, null, 'an airborne press cannot start a grounded swipe');
  b.me.y = 0;
  // The reserved chords keep their own commands: the grounded held-Back + Heavy
  // chord starts the brick toss (#891) before the swipe mapping, the held
  // Forward + Heavy chord starts the open-space edge return (#930), and a Heavy
  // press under Up answers nothing — none of these rotates the swipe hand, so
  // the plain Heavy afterwards still takes the untouched left swipe.
  for (const held of [{ left: true }, { right: true }, { up: true }] as const) {
    // The seat p1 Animator faces right, so held Left is the relative Back of
    // the brick chord and held Right is the relative Forward of the jump.
    const brick = (held as { left?: boolean }).left === true;
    const jump = (held as { right?: boolean }).right === true;
    step(b, frame(held, [{ type: 'press', button: 'heavy' }]));
    for (let i = 0; i < 30; i++) step(b, frame(held));
    if (brick) {
      assert.equal(actionKind(b), 'animatorBrickPocket', `Heavy under ${JSON.stringify(held)} starts the brick toss chord`);
      for (let i = 0; i < 140 && b.me.action !== null; i++) step(b);
    } else if (jump) {
      assert.equal(actionKind(b), 'animatorEdgeReturn', `Heavy under ${JSON.stringify(held)} starts the edge return chord`);
      for (let i = 0; i < 240 && b.me.action !== null; i++) step(b);
    } else {
      assert.equal(b.me.action, null, `Heavy under ${JSON.stringify(held)} starts no swipe`);
    }
  }
  step(b, heavy());
  assert.equal(actionKind(b), 'animatorLightLeft', 'all refused starts preserved the initial left hand');
  until(b, () => (b.me.action?.time ?? 0) >= 0.25);
  step(b, heavy());
  assert.equal(actionKind(b), 'animatorLightLeft', 'the early second press waits for recovery');
  assert.equal(b.s.comboQueue.length, 0, 'the Animator owns no combo queue link');
  until(b, () => actionKind(b) === 'animatorLightRight', 100);
  assert.equal(actionChain(b), 0, 'the buffered right is a standalone action, not a combo');
  assert.deepEqual(b.s.series, [], 'no landed-series bookkeeping is invented');
  b.round.dispose();
});

test('standing and crouching Light route to the bites and never to a claw, and the declared kick buttons keep their own moves', () => {
  const b = branch('p1');
  step(b, light());
  assert.equal(actionKind(b), 'animatorStandingBite', 'plain standing Light starts the standing bite (#908), not a claw swipe');
  finish(b);
  step(b, frame({ down: true }));
  step(b, frame({ down: true }, [{ type: 'press', button: 'light' }]));
  assert.equal(actionKind(b), 'animatorCrouchingBite', 'crouching Light starts the crouching bite, not a claw swipe');
  assert.equal(b.me.crouch, true, 'the crouching bite keeps the held crouch');
  until(b, () => b.me.action === null, 200, frame({ down: true }));
  for (let i = 0; i < 30; i++) step(b);
  step(b, heavy());
  assert.equal(actionKind(b), 'animatorLightLeft', 'the bite presses left the first claw hand untouched');
  finish(b);
  step(b, press('rearKick'));
  assert.equal(actionKind(b), 'animatorHighKick', 'the standing Rear Kick route is untouched');
  finish(b);
  step(b, frame({ down: true }));
  step(b, frame({ down: true }, [{ type: 'press', button: 'leadKick' }]));
  assert.equal(actionKind(b), 'animatorCrouchKick', 'the crouching Lead Kick route is untouched');
  until(b, () => b.me.action === null, 200, frame({ down: true }));
  b.round.dispose();
});

test('a saved Practice moment keeps the swipe action ids and resolves the same single contact', () => {
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1; state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(heavy());
  for (let i = 0; i < 6; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'animatorLightLeft', 'the moment is saved inside the live swipe');
  const savedText = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const snapshot = parseTrainingSnapshot(savedText, { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'animatorLightLeft', 'the persisted action id still resolves');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'animatorLightLeft');
  const reference = sessionOf(restored);
  let hits = 0;
  for (let i = 0; i < 120 && (state.player.action !== null || restored.player.action !== null); i++) {
    if (state.player.action !== null) session.stepFrame(idleFightInput());
    if (restored.player.action !== null) reference.stepFrame(idleFightInput());
    if ((restored.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'animatorLightLeft')) hits++;
  }
  assert.equal(hits, 1, 'the restored moment resolves the same single contact');
  assert.equal(restored.worker.hp, state.worker.hp, 'the restored moment lands the same heavy-normal damage');
  session.dispose();
  reference.dispose();
});

test('hit, guard and whiff resolve once with ordinary hitstop and no active zone outside the contact cel', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const hit = branch(seat);
    step(hit, heavy());
    let contactTime = -1;
    const events = until(hit, () => hit.s.events.some(event => event.type === 'hit'), 60);
    contactTime = hit.me.action!.time;
    assert.equal(events.filter(event => event.type === 'hit').length, 1);
    assert.ok(hit.me.stop > 0, 'the clean contact applies hitstop');
    assert.equal(drawn(hit).index, 16);
    assert.equal(hit.other.reaction, 'heavy', 'the swipe lands as a heavy normal');
    step(hit);
    assert.equal(hit.me.action!.time, contactTime, 'hitstop holds the authored contact pose and clock');
    assert.equal(finish(hit).filter(event => event.type === 'hit').length, 0, 'the same swipe never scores twice');
    hit.round.dispose();

    const guarded = branch(seat);
    step(guarded, heavy(), frame({ block: true }));
    const guardEvents = finish(guarded, frame({ block: true }));
    assert.equal(guardEvents.filter(event => event.type === 'block').length, 1);
    assert.equal(guardEvents.filter(event => event.type === 'hit').length, 0);
    assert.equal(guarded.other.hp, 200);
    guarded.round.dispose();

    const whiff = branch(seat, 700);
    step(whiff, heavy());
    const missEvents = finish(whiff);
    assert.equal(missEvents.filter(event => event.type === 'miss').length, 1);
    assert.equal(missEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0);
    assert.equal(whiff.other.hp, 200);
    whiff.round.dispose();
  }

  const timing = branch('p1');
  step(timing, heavy());
  assert.deepEqual(fighterGeometry(timing.me, false, undefined, 'animator').hit, [], 'preparation has no strike');
  until(timing, () => (timing.me.action?.time ?? 0) >= 0.08);
  assert.equal(fighterGeometry(timing.me, false, undefined, 'animator').hit.length, 1, 'the contact has one live strike');
  until(timing, () => (timing.me.action?.time ?? 0) >= 0.18);
  assert.deepEqual(fighterGeometry(timing.me, false, undefined, 'animator').hit, [], 'recovery has no strike');
  timing.round.dispose();
});
