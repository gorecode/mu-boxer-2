import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, fighterAttackGrants, fighterControlFamily } from '../src/fight/fighters.ts';
import { celAt, moves, poseLimit, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import { angelikaBackToMarkChord, commandState, lightHandOf, meleeRoute, observeDirections } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { ANGELIKA_X_SCALE, angelikaMoveFamily, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { ANGELIKA_POLICY_PATHS } from '../src/fight/angelika-brain.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { stageById } from '../src/game/route.ts';
import {
  BACK_TO_MARK_BODY_GAP, BACK_TO_MARK_CLEARANCE, BACK_TO_MARK_NATIVE_FACINGS, backToMarkBoundaries, backToMarkDrawFacing,
  backToMarkHeldVictim, backToMarkNativeFacing, backToMarkReleasePlan, canBackToMarkCatch, initialBackToMarkState,
} from '../src/fight/angelika-back-to-mark.ts';
import { fighterSprites, spriteDrawBounds, spriteMatrix, apply as applySprite, type SpriteDraw } from '../src/fight/sprite.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import type { CharacterId, Fight, FightEvent, Input, MatchConfig } from '../src/fight/types.ts';

/**
 * Angelika's Back to Your Mark («На своё место», #1178): pinned specials-v1
 * art, the eight-cel clip, the front-only catch through either held guard, the
 * linked pivot, one release with light damage and a brief grounded stumble, the
 * side swap and its same-side wall fallback, the hands-extended whiff, control
 * hand-back and the moment/replay round trip.
 */

const SOURCE_REVISION = '3eb6ed9ee2bf415e0cae77b00ccbef463edee91f';
const MARK = 'angelikaBackToMark' as const;
const NINE_NORMALS = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo',
  'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick',
  'angelikaCrouchSweep',
] as const;

type Frame = FightInput;
const dirFrame = (h: Partial<FightInput['held']> = {}): FightInput['held'] =>
  ({ left: false, right: false, down: false, up: false, block: false, ...h });
/** One device sample: the held directions and the direction edge the command history reads. */
const held = (h: Partial<FightInput['held']> = {}): Frame =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }], jump: false, dodge: false });
const press = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick', h: Partial<FightInput['held']> = {}): Frame =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }, { type: 'press', button }], jump: false, dodge: false });

interface Fixture { state: Fight; session: FightSession; a: Fight['player']; b: Fight['worker'] }

function markFight(gap: number, options: { onLeft?: boolean; rival?: CharacterId; arenaX?: number; training?: boolean } = {}): Fixture {
  const match: MatchConfig = { p1: 'angelika', p2: options.rival ?? 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const training = options.training === true;
  const state = createFightState('street', training, match, FIGHTERS);
  if (training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const a = state.player, b = state.worker;
  const onLeft = options.onLeft ?? true;
  a.x = options.arenaX ?? 600;
  b.x = onLeft ? a.x + gap : a.x - gap;
  a.facing = onLeft ? 1 : -1;
  b.facing = -a.facing as 1 | -1;
  const session = new FightSession('street', training, state, undefined, undefined, FIGHTERS);
  return { state, session, a, b };
}

function step(f: Fixture, p1: Frame = idleFightInput(), p2: Frame = idleFightInput()): readonly FightEvent[] {
  f.session.stepRound({ p1, p2 });
  return [...(f.state.events as FightEvent[])];
}

/** The relative Forward → Forward + Light chord through the shared command history. */
function startChord(f: Fixture, frames = 5): void {
  const forward = f.a.facing === 1 ? { right: true } : { left: true };
  step(f, held(forward));
  step(f, held());
  step(f, held(forward));
  for (let i = 0; i < frames; i++) step(f, held());
  step(f, press('light'));
}

test('the pinned specials-v1 art is certified: sources, lossless WebP, manifest registration and the reused idle slot', () => {
  const root = new URL('../../', import.meta.url);
  const ledger = JSON.parse(readFileSync(new URL('assets/prototypes/gameplay/angelika-back-to-mark-v1/runtime-assets.json', root), 'utf8'));
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  const sums = new Map(readFileSync(new URL('handoff/fighters/angelika/specials-v1/SHA256SUMS', root), 'utf8')
    .split('\n').filter(line => line.trim()).map(line => { const [digest, rel] = line.split(/\s+/); return [rel!.replace(/^\.\//, ''), digest!] as const; }));
  const digest = (path: string): string => createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex');
  assert.equal(ledger.slots.length, 7, 'six approved drawings plus the reused idle-a slot');
  for (const [index, slot] of ledger.slots.entries()) {
    const rel = `handoff/fighters/angelika/specials-v1/${slot.source}`;
    assert.equal(digest(rel), sums.get(slot.source), `${slot.source} is the pinned handoff file`);
    if (index < 6) {
      assert.equal(digest(`scene-lab/public/art/fight/angelika-back-to-mark-${index}.webp`), slot.runtime_sha256 ?? digest(ledger.uniqueWebps[index].path));
    }
  }
  const manifest = validateSpriteManifest(manifestJson);
  assert.equal(manifest.angelikaBackToMark.length, spriteSets.angelikaBackToMark.count);
  assert.deepEqual(reusedFrameSource('angelikaBackToMark', 6), { category: 'angelika', index: 0 });
  assert.deepEqual(manifest.angelikaBackToMark[6], manifest.angelika[0], 'the stance slot reuses the approved idle-a registration');
  for (let index = 0; index < 7; index++) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, MARK, index);
    assert.equal(binding.set, 'angelikaBackToMark');
    assert.equal(binding.frame, index);
    assert.ok(poseContactBoxes(binding.contact).length > 0, `pose ${index} carries its measured envelope`);
  }
  assert.equal(poseLimit(MARK), 6);
});

test('the clip keeps the registered phase contract, one front-only catch zone and the calibrated geometry', () => {
  const move = moves[MARK];
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'settle', 'settle', 'settle', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 0, 2, 3, 4, 5, 6]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.18, 0.13, 0.22, 0.09, 0.12, 0.1, 0.2, 0.4]);
  assert.equal(move.cels.filter(cel => cel.hit.length).length, 1, 'only the catch cel carries a zone');
  assert.equal(move.cels[1]!.hit.length, 1);
  assert.ok(move.cels[1]!.hit[0]!.left > 0, 'the catch zone opens in front of her own body');
  assert.deepEqual(strikeStarts(MARK, move.cels), [0.18]);
  assert.deepEqual(backToMarkBoundaries(), {
    start: 0, catchStart: 0.18, catchEnd: 0.31, whiffEnd: 0.53, pivot: 0.53, turn: 0.62,
    release: 0.74, point: 0.84, recoveryStart: 1.04, total: 1.44,
  });
  for (const cel of move.cels) {
    assert.deepEqual(cel.hurt, combatData.geometry.angelikaBackToMark[cel.pose],
      `pose ${cel.pose}: the cel collides with the calibrated envelope of the drawing it shows`);
  }
  const raw = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8'));
  assert.deepEqual(combatData.geometry.angelikaBackToMark[0], scaleAngelikaBoxes(raw.geometry.angelikaBackToMark[0], angelikaMoveFamily(MARK)));
  assert.deepEqual(combatData.geometry.angelikaBackToMark[6], combatData.geometry.angelika,
    'the reused stance slot keeps the base standing envelope');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0, 'no launcher');
  assert.notEqual(move.reaction, 'down', 'no knockdown');
  assert.ok(move.damage <= 14, 'light damage');
});

test('the granted special keeps the nine normals, its standing route and the named policy path', () => {
  const grants = fighterAttackGrants('angelika');
  assert.deepEqual(grants, [...NINE_NORMALS, 'angelikaHotSet', MARK, 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance']);
  assert.deepEqual(ANGELIKA_ATTACK_IDS, [...NINE_NORMALS, 'angelikaHotSet', MARK, 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance']);
  assert.deepEqual(meleeRoute(MARK), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf(MARK), null, 'the special is no light hand');
  assert.ok(ANGELIKA_POLICY_PATHS.some(path => path.length === 1 && path[0] === MARK));
  assert.deepEqual(policyAbilities('angelika', 'p1'), policyAbilities('angelika', 'p2'));
  assert.ok(policyPaths('angelika', 'p1').some(path => path.at(-1) === MARK));
  assert.ok(versusGuideEntries('angelika', FIGHTERS).some(entry => entry.move === MARK), 'the ordinary move list wires the special');
  assert.deepEqual(
    { id: stageById('service').encounter?.character, arena: stageById('service').encounter?.arena },
    { id: 'angelika', arena: 'dressing-room' },
  );
});

test('the relative Forward → Forward + Light chord resolves the invitation and refuses every other history', () => {
  const forward = (facing: number) => ({ left: facing === -1, right: facing === 1 });
  const back = (facing: number) => ({ left: facing === 1, right: facing === -1 });
  const input = (dirs: Partial<Input>, extra: Partial<Input> = {}): Input =>
    ({ left: false, right: false, down: false, up: false, block: false, jump: false, light: false, heavy: false, ...dirs, ...extra });
  for (const facing of [1, -1] as const) {
    const state = commandState();
    observeDirections(state, input(forward(facing)), facing, 0);
    observeDirections(state, input({}), facing, 0.05);
    observeDirections(state, input(forward(facing)), facing, 0.1);
    assert.equal(angelikaBackToMarkChord(state, input({}), facing, 0.15), true, `${facing}: the chord opens`);
    assert.equal(state.forwardDouble, -Infinity, 'a resolved chord consumes its taps');
    assert.equal(angelikaBackToMarkChord(state, input({}), facing, 0.16), false, 'one sequence starts one attempt');

    const stale = commandState();
    observeDirections(stale, input(forward(facing)), facing, 0);
    observeDirections(stale, input({}), facing, 0.05);
    observeDirections(stale, input(forward(facing)), facing, 0.1);
    assert.equal(angelikaBackToMarkChord(stale, input({}), facing, 0.6), false, 'the press window closes');

    const wrong = commandState();
    observeDirections(wrong, input(back(facing)), facing, 0);
    observeDirections(wrong, input({}), facing, 0.05);
    observeDirections(wrong, input(forward(facing)), facing, 0.1);
    assert.equal(angelikaBackToMarkChord(wrong, input({}), facing, 0.15), false, 'Back → Forward is not this chord');

    const single = commandState();
    observeDirections(single, input(forward(facing)), facing, 0);
    assert.equal(angelikaBackToMarkChord(single, input({}), facing, 0.05), false, 'one tap is not enough');
    for (const refusal of [input(back(facing)), input({}, { down: true }), input({}, { up: true }), input({}, { block: true }),
      input({ left: true, right: true })]) {
      const held2 = commandState();
      observeDirections(held2, input(forward(facing)), held2.facing || facing, 0);
      observeDirections(held2, input({}), facing, 0.05);
      observeDirections(held2, input(forward(facing)), facing, 0.1);
      assert.equal(angelikaBackToMarkChord(held2, refusal, facing, 0.15), false, 'held directions, guard and both sides refuse');
    }
  }
  assert.equal(angelikaBackToMarkChord(commandState(), input({}), 1, 0, false), false, 'airborne refuses');
});

test('a legal human input starts the invitation and a grounded rival inside either held guard is caught once', () => {
  for (const onLeft of [true, false]) {
    for (const guard of [{ block: true }, { block: true, down: true }]) {
      const f = markFight(210, { onLeft });
      const startFacing = f.a.facing;
      startChord(f);
      assert.equal(f.a.action?.kind, MARK, `${onLeft} ${JSON.stringify(guard)}: the chord starts the invitation`);
      assert.equal(f.a.action?.time, 0);
      let hits = 0, caught = false, swap = false;
      for (let i = 0; i < 400 && f.a.action !== null; i++) {
        for (const event of step(f, idleFightInput(), held(guard))) {
          if (event.type === 'hit' && event.attack === MARK) hits += 1;
        }
        if (backToMarkHeldVictim(f.state) !== null) caught = true;
        if (f.state.backToMark.live) swap = f.state.backToMark.live.swap;
      }
      assert.ok(caught, `${onLeft} ${JSON.stringify(guard)}: the catch links the rival`);
      assert.equal(hits, 1, 'one damage event at the release');
      assert.equal(swap, true, 'a legal side swap fits in the open arena');
      assert.equal(f.b.hp, f.b.maxHp - moves[MARK].damage);
      assert.equal(f.b.y, 0, 'the rival stays grounded');
      assert.notEqual(f.b.reaction, 'down', 'no knockdown');
      // Post-release orientation and separation.
      assert.equal(Math.abs(f.b.x - f.a.x) >= BACK_TO_MARK_BODY_GAP - 1e-6, true, 'the pair is separated at release');
      assert.equal((f.b.x - f.a.x) * startFacing < 0, true, 'the rival ends on the opposite side');
      assert.equal(f.a.facing, f.b.x > f.a.x ? 1 : -1, 'the attacker faces the released rival');
      assert.equal(f.b.facing, f.a.x > f.b.x ? 1 : -1, 'the released rival faces the attacker');
      f.session.dispose();
    }
  }
});

test('a missed invitation recovers visibly with hands extended and deals nothing', () => {
  const f = markFight(520);
  startChord(f);
  assert.equal(f.a.action?.kind, MARK);
  const poses: number[] = [];
  let hits = 0;
  for (let i = 0; i < 400 && f.a.action !== null; i++) {
    for (const event of step(f)) if (event.type === 'hit' && event.attack === MARK) hits += 1;
    poses.push(celAt(MARK, Math.min(f.a.action?.time ?? 1.44, 1.44 - 1e-6), moves).cel.pose);
  }
  assert.equal(hits, 0, 'a miss deals nothing');
  assert.equal(f.b.hp, f.b.maxHp);
  assert.equal(backToMarkHeldVictim(f.state), null);
  assert.ok(poses.includes(0), 'the whiff tail keeps the open-hands drawing');
  assert.ok(!poses.includes(2) && !poses.includes(3) && !poses.includes(4) && !poses.includes(5),
    'a miss never reaches the pivot, the release or the pointing');
  f.session.dispose();
});

test('withdrawal, an airborne, downed or protected rival and an intercepting attack all refuse the catch', () => {
  // Withdrawal before the catch.
  const retreat = markFight(210);
  startChord(retreat);
  for (let i = 0; i < 40 && retreat.a.action !== null; i++) {
    const away = retreat.b.x > retreat.a.x ? { right: true } : { left: true };
    retreat.b.x += (retreat.b.x > retreat.a.x ? 1 : -1) * 6;
    step(retreat, idleFightInput(), held(away));
  }
  assert.equal(retreat.b.hp, retreat.b.maxHp, 'a withdrawing rival is not caught');

  // Airborne, downed and protected rivals.
  for (const setup of [
    (f: Fixture) => { f.b.y = 40; f.b.vy = 0; },
    (f: Fixture) => { f.b.reaction = 'down'; f.b.stun = 2; },
    (f: Fixture) => { f.b.invulnerable = 2; },
    (f: Fixture) => { f.b.reaction = 'heavy'; f.b.stun = 0.5; },
  ]) {
    const f = markFight(210);
    setup(f);
    assert.equal(canBackToMarkCatch(f.state, 'player', 'worker'), false, 'the state check refuses');
    startChord(f);
    // The refused state is held for the whole invitation so the catch window
    // really sees it.
    for (let i = 0; i < 300 && f.a.action !== null; i++) { setup(f); step(f); }
    assert.equal(f.b.hp, f.b.maxHp, 'a refused rival takes no damage');
    assert.equal(backToMarkHeldVictim(f.state), null);
    f.session.dispose();
  }

  // An intercepting legal attack before the catch stops the invitation.
  const intercepted = markFight(210);
  startChord(intercepted);
  assert.equal(intercepted.a.action?.kind, MARK);
  for (let i = 0; i < 6; i++) step(intercepted);
  const before = intercepted.a.hp;
  for (let i = 0; i < 40 && intercepted.a.action !== null; i++) {
    step(intercepted, idleFightInput(), press('light'));
  }
  assert.equal(intercepted.a.hp < before, true, 'the interceptor lands');
  assert.equal(intercepted.a.action, null, 'the invitation is interrupted');
  assert.equal(intercepted.b.hp, intercepted.b.maxHp);
  intercepted.session.dispose();
});

test('the release hands control back on the first permitted frame and a KO during control ends the round', () => {
  const f = markFight(210);
  startChord(f);
  let releasedAt = -1;
  for (let i = 0; i < 400 && f.a.action !== null; i++) {
    const events = step(f, idleFightInput(), held({ block: true }));
    if (releasedAt < 0 && events.some(event => event.type === 'hit' && event.attack === MARK)) releasedAt = i;
  }
  assert.ok(releasedAt >= 0, 'the release happened');
  assert.equal(f.b.invulnerable, 0, 'the protected interval ends with the stumble');
  // The rival regains real control: it can start its own action on the first permitted frame.
  const free = markFight(210);
  startChord(free);
  let released = false, freed = false;
  for (let i = 0; i < 400; i++) {
    for (const event of step(free, idleFightInput(), held({ block: true }))) {
      if (event.type === 'hit' && event.attack === MARK) released = true;
    }
    if (released && free.b.stun <= 0 && free.b.reaction === null && free.b.invulnerable <= 0) { freed = true; break; }
  }
  assert.ok(released, 'the release happened');
  assert.ok(freed, 'the released rival is free after its protected stumble');
  assert.equal(free.state.backToMark.live, null, 'the link is gone');
  step(free, idleFightInput(), press('light'));
  assert.equal(free.b.action?.kind, 'jab', 'the released rival acts on its own first permitted frame');
  free.session.dispose();

  // KO during control.
  const ko = markFight(210);
  ko.b.hp = 1;
  startChord(ko);
  for (let i = 0; i < 400 && ko.state.phase === 'fighting'; i++) step(ko, idleFightInput(), held({ block: true }));
  assert.equal(ko.state.phase, 'ending', 'the release KO ends the round');
  assert.equal(ko.state.ending?.reason, 'ko');
  ko.session.dispose();
});

test('a wall behind the attacker falls back to the short same-side release with readable facing', () => {
  const plan = backToMarkReleasePlan(combatData.arena.minX + 40, 1, combatData.arena.minX + 250);
  assert.equal(plan.swap, false, 'the opposite slot does not fit');
  assert.ok(plan.releaseX >= combatData.arena.minX && plan.releaseX <= combatData.arena.maxX);
  assert.ok(plan.releaseX - (combatData.arena.minX + 40) >= BACK_TO_MARK_BODY_GAP - 1e-9, 'the rival stays in open space');
  assert.equal(backToMarkReleasePlan(800, 1, 1010).swap, true);
  assert.equal(backToMarkReleasePlan(800, 1, 1010).releaseX, 800 - BACK_TO_MARK_CLEARANCE);

  for (const [arenaX, onLeft] of [[combatData.arena.minX + 60, true], [combatData.arena.maxX - 60, false]] as const) {
    const f = markFight(210, { arenaX, onLeft });
    startChord(f);
    for (let i = 0; i < 400 && f.a.action !== null; i++) step(f, idleFightInput(), held({ block: true }));
    assert.equal(f.b.hp, f.b.maxHp - moves[MARK].damage, 'the same-side release still resolves once');
    assert.equal((f.b.x - f.a.x) * f.a.facing > 0, true, 'the rival stays on the same side');
    assert.equal(f.a.facing, f.b.x > f.a.x ? 1 : -1, 'readable facing after the same-side release');
    assert.ok(f.b.x >= combatData.arena.minX && f.b.x <= combatData.arena.maxX, 'the release stays inside the walls');
    f.session.dispose();
  }
});

test('the special links differently shaped rivals without imposing one opponent scale', () => {
  for (const rival of ['boxer', 'worker', 'bandit', 'grandma', 'slider'] as const) {
    const f = markFight(210, { rival });
    startChord(f);
    for (let i = 0; i < 400 && f.a.action !== null; i++) step(f, idleFightInput(), held({ block: true }));
    assert.equal(f.b.hp, f.b.maxHp - moves[MARK].damage, `${rival}: the catch and release resolve`);
    assert.equal(f.b.y, 0);
    assert.notEqual(f.b.reaction, 'down');
    f.session.dispose();
  }
});

test('a pending link and a committed release survive a saved Free Practice moment', () => {
  // The saved-moment composition is the human Boxer against the CPU Angelika;
  // the CPU offers the invitation after its own observed guard read.
  const practice = (): { state: Fight; session: FightSession } => {
    const match: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
    const state = createFightState('street', true, match, FIGHTERS);
    state.training.dummy = 'cpu';
    state.phase = 'fighting'; state.countdown = 0;
    Object.assign(state.player, { x: 810, y: 0, vy: 0, facing: -1 });
    Object.assign(state.worker, { x: 600, y: 0, vy: 0, facing: 1 });
    return { state, session: new FightSession('street', true, state, undefined, undefined, FIGHTERS) };
  };
  const guard = held({ block: true });
  const run = (f: { state: Fight; session: FightSession }, steps: number): void => {
    for (let i = 0; i < steps; i++) f.session.stepFrame(guard);
  };

  // Pending link.
  const pending = practice();
  for (let i = 0; i < 600 && backToMarkHeldVictim(pending.state) === null; i++) pending.session.stepFrame(guard);
  assert.notEqual(backToMarkHeldVictim(pending.state), null, 'the CPU catch links the rival');
  const pendingText = serializeTrainingSnapshot(pending.state, { speed: 1, hitboxes: false });
  const pendingRestored = restoreTrainingSnapshot(parseTrainingSnapshot(pendingText));
  assert.deepEqual(pendingRestored.backToMark, pending.state.backToMark, 'the pending link round-trips');
  assert.equal(pendingRestored.worker.action?.kind, MARK);

  // Committed release: save, restore and compare the continuation.
  const reference = practice();
  for (let i = 0; i < 900 && !reference.state.backToMark.live?.released; i++) reference.session.stepFrame(guard);
  assert.equal(reference.state.backToMark.live?.released, true, 'the release committed');
  run(reference, 30);

  const committed = practice();
  for (let i = 0; i < 900 && !committed.state.backToMark.live?.released; i++) committed.session.stepFrame(guard);
  const committedText = serializeTrainingSnapshot(committed.state, { speed: 1, hitboxes: false });
  const resumed = restoreTrainingSnapshot(parseTrainingSnapshot(committedText));
  const resumedSession = new FightSession('street', true, resumed, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 30; i++) resumedSession.stepFrame(guard);
  assert.equal(resumed.player.x, reference.state.player.x, 'positions continue identically');
  assert.equal(resumed.worker.x, reference.state.worker.x);
  assert.equal(resumed.player.facing, reference.state.player.facing);
  assert.equal(resumed.worker.facing, reference.state.worker.facing);
  assert.equal(resumed.player.hp, reference.state.player.hp, 'the contact continues identically');
  assert.equal(resumed.player.reaction, reference.state.player.reaction);
  resumedSession.dispose();
});

test('the initial state is inert and the release plan never leaves the arena', () => {
  assert.deepEqual(initialBackToMarkState(), { live: null });
  for (const attackerX of [combatData.arena.minX, 600, combatData.arena.maxX]) {
    for (const facing of [1, -1] as const) {
      const plan = backToMarkReleasePlan(attackerX, facing, attackerX + facing * 210);
      assert.ok(plan.releaseX >= combatData.arena.minX && plan.releaseX <= combatData.arena.maxX);
      assert.equal(Math.abs(plan.releaseX - attackerX) >= BACK_TO_MARK_BODY_GAP - 1e-9, true);
    }
  }
  assert.equal(ANGELIKA_X_SCALE > 1, true, 'the runtime calibration is applied once at load');
  assert.equal(strikeAt(MARK, 0.1, moves), -1, 'the invitation is inactive');
  assert.equal(strikeAt(MARK, 0.2, moves), 0, 'the catch window is the one strike');
});

interface SeatFixture { state: Fight; session: FightSession; a: Fight['player']; b: Fight['worker']; angelikaSlot: 'player' | 'worker' }

function seatMarkFight(angelikaSlot: 'player' | 'worker', gap: number, onLeft: boolean, arenaX?: number): SeatFixture {
  const match: MatchConfig = angelikaSlot === 'player'
    ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const a = state[angelikaSlot], b = state[angelikaSlot === 'player' ? 'worker' : 'player'];
  const ax = arenaX ?? (onLeft ? 700 : 900);
  a.x = ax; a.y = 0; a.vy = 0; a.facing = onLeft ? 1 : -1;
  b.x = onLeft ? ax + gap : ax - gap; b.y = 0; b.vy = 0; b.facing = -a.facing as 1 | -1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  return { state, session, a, b, angelikaSlot };
}

function stepSeat(f: SeatFixture, fa: Frame = idleFightInput(), fb: Frame = idleFightInput()): FightEvent[] {
  f.session.stepRound(f.angelikaSlot === 'player' ? { p1: fa, p2: fb } : { p1: fb, p2: fa });
  return [...(f.state.events as FightEvent[])];
}

function startSeatChord(f: SeatFixture): void {
  const forward = f.a.facing === 1 ? { right: true } : { left: true };
  stepSeat(f, held(forward));
  stepSeat(f, held());
  stepSeat(f, held(forward));
  for (let i = 0; i < 5; i++) stepSeat(f, held());
  stepSeat(f, press('light'));
}

const nativeManifest = validateSpriteManifest(manifestJson);

/**
 * One-frame proof that the rendered sprite (`fighterSprites`/`spriteMatrix`),
 * the authored `nativeFacing` and `fighterGeometry` describe one body facing
 * `a.facing`, grounded on the unchanged registered floor anchor.
 */
function checkMarkFrame(a: Fight['player']): { draw: SpriteDraw; worldFacing: number; nf: number; pose: number } {
  const draws = fighterSprites(a, fighterControlFamily('angelika', FIGHTERS) === 'worker', nativeManifest, 0, null, true,
    false, undefined, undefined, moves, 'angelika', FIGHTERS);
  assert.equal(draws.length, 1, 'one Mark drawing per frame');
  const draw = draws[0]!;
  assert.equal(draw.category, 'angelikaBackToMark');
  const expectedPose = celAt(MARK, a.action!.time, moves).cel.pose;
  assert.equal(draw.index, expectedPose, 'drawn Mark slot is the live cel pose');
  const nf = backToMarkNativeFacing(draw.index);
  assert.equal(draw.facing, backToMarkDrawFacing(draw.index, a.facing));
  assert.equal(draw.facing * nf, a.facing, 'drawn art direction equals model facing');
  assert.equal(a.y, 0, 'Angelika stays grounded');
  assert.equal(draw.x, a.x, 'draw root X keeps model root without horizontal shift');
  assert.equal(draw.y, combatData.arena.ground, 'draw floor anchor keeps arena ground');

  const m = spriteMatrix(draw);
  const [ax, ay] = applySprite(m, draw.frame.anchorX, draw.frame.anchorY);
  assert.ok(Math.abs(ax - a.x) < 1e-9 && Math.abs(ay - combatData.arena.ground) < 1e-9, 'matrix maps registered anchor to exact ground root');
  const [fx] = applySprite(m, draw.frame.anchorX + nf * 100, draw.frame.anchorY);
  assert.ok(Math.abs(fx - (a.x + a.facing * 100 * draw.frame.scale)) < 1e-9, '100 native forward source px lands 100*scale world px toward model facing');

  const localHurt = combatData.geometry.angelikaBackToMark[draw.index]!;
  const geom = fighterGeometry(a, fighterControlFamily('angelika', FIGHTERS) === 'worker', moves, 'angelika', FIGHTERS);
  assert.equal(geom.hurt.length, localHurt.length, 'measured hurt band count unchanged');
  const bounds = spriteDrawBounds(draw);
  for (let i = 0; i < localHurt.length; i++) {
    const b = localHurt[i]!, got = geom.hurt[i]!;
    const expLeft = a.x + (draw.facing === 1 ? b.left : -b.right);
    const expRight = a.x + (draw.facing === 1 ? b.right : -b.left);
    assert.ok(Math.abs(got.left - expLeft) < 1e-9 && Math.abs(got.right - expRight) < 1e-9, `pose ${draw.index} hurt[${i}] mirrors with the drawn scaleX`);
    assert.equal(got.bottom, b.bottom); assert.equal(got.top, b.top);
    // Map the band's source-image column edges through the real sprite matrix.
    const sx0 = draw.frame.anchorX + b.left / draw.frame.scale, sx1 = draw.frame.anchorX + b.right / draw.frame.scale;
    const [wx0] = applySprite(m, sx0, draw.frame.anchorY);
    const [wx1] = applySprite(m, sx1, draw.frame.anchorY);
    const tol = 0.1 * draw.frame.scale + 1e-6;
    assert.ok(Math.min(wx0, wx1) >= got.left - tol && Math.max(wx0, wx1) <= got.right + tol
      && Math.abs(Math.min(wx0, wx1) - got.left) <= tol && Math.abs(Math.max(wx0, wx1) - got.right) <= tol,
    `pose ${draw.index} hurt[${i}] coincides with drawn pixel columns`);
    assert.ok(got.left >= bounds.left - 1e-6 && got.right <= bounds.right + 1e-6, 'hurt band stays inside drawn horizontal bounds');
  }
  const activeCel = celAt(MARK, a.action!.time, moves).cel;
  const expHit = activeCel.hit.map(b => ({
    left: a.x + (a.facing === 1 ? b.left : -b.right), right: a.x + (a.facing === 1 ? b.right : -b.left),
    bottom: a.y + b.bottom, top: a.y + b.top,
  }));
  assert.deepEqual(geom.hit, expHit, 'hit zones keep their exact f.facing mapping');
  return { draw, worldFacing: draw.facing * nf, nf, pose: draw.index };
}

test('native Mark facing table matches the pinned registration and runtime ledger (#1195)', () => {
  const root = new URL('../../', import.meta.url);
  const reg = JSON.parse(readFileSync(new URL('handoff/fighters/angelika/specials-v1/registration.json', root), 'utf8'));
  const ledger = JSON.parse(readFileSync(new URL('assets/prototypes/gameplay/angelika-back-to-mark-v1/runtime-assets.json', root), 'utf8'));
  const names = ['mark-invite', 'mark-hold', 'mark-turn-front', 'mark-turn-back', 'mark-release', 'mark-point', 'idle-a'];
  assert.deepEqual(BACK_TO_MARK_NATIVE_FACINGS, [1, 1, 1, -1, -1, -1, 1]);
  for (const [index, name] of names.entries()) {
    const item = name === 'idle-a' ? reg.approved[name] : reg.frames[name];
    const native = item.nativeFacing ?? 1;
    assert.equal(backToMarkNativeFacing(index), native, `${name}: runtime nativeFacing matches pinned registration`);
    assert.equal(ledger.slots[index].nativeFacing, native, `${name}: runtime ledger records the same nativeFacing`);
  }
  for (const index of [0, 1, 2, 3, 4, 5, 6]) {
    for (const facing of [1, -1]) {
      const scaleX = backToMarkDrawFacing(index, facing);
      assert.equal(scaleX * backToMarkNativeFacing(index), facing);
    }
  }
});

test('swap turn, release, point and recovery honor native facing on both seats and both initial facings without mirror snap (#1195)', () => {
  const bnd = backToMarkBoundaries();
  for (const angelikaSlot of ['player', 'worker'] as const) {
    for (const onLeft of [true, false] as const) {
      const f = seatMarkFight(angelikaSlot, 198, onLeft);
      const startFacing = f.a.facing as 1 | -1;
      const hp0 = f.b.maxHp;
      startSeatChord(f);
      assert.equal(f.a.action?.kind, MARK, `${angelikaSlot} ${startFacing}: real chord starts Mark`);
      type MarkSample = ReturnType<typeof checkMarkFrame>;
      const hitsTimes: number[] = [];
      let releaseSample: MarkSample | null = null;
      let pointSample: MarkSample | null = null;
      let recoverySample: MarkSample | null = null;
      let lastReleaseFacing: number | null = null, lastPointFacing: number | null = null;
      let sawTurnFront = false, sawTurnBack = false;

      for (let i = 0; i < 500 && f.a.action !== null; i++) {
        const events = stepSeat(f, undefined, held({ block: i % 2 === 0 }));
        for (const e of events) if (e.type === 'hit' && e.attack === MARK) hitsTimes.push(f.state.time);
        if (f.a.action?.kind !== MARK) continue;
        const sample = checkMarkFrame(f.a);
        if (sample.pose === 2) {
          sawTurnFront = true;
          assert.equal(sample.worldFacing, startFacing, 'turn-front keeps linked start facing before turn boundary');
        }
        if (sample.pose === 3) {
          sawTurnBack = true;
          assert.equal(sample.worldFacing, -startFacing, 'turn-back follows committed pivot direction toward new side');
        }
        if (sample.pose === 4) lastReleaseFacing = sample.worldFacing;
        if (sample.pose === 5 && pointSample === null) {
          assert.ok(lastReleaseFacing !== null && sample.worldFacing === lastReleaseFacing, 'release to point keeps one continuous direction');
          pointSample = sample;
        }
        if (sample.pose === 5) lastPointFacing = sample.worldFacing;
        if (sample.pose === 6 && recoverySample === null) {
          assert.ok(lastPointFacing !== null && sample.worldFacing === lastPointFacing, 'point to recovery never mirror-snaps');
          recoverySample = sample;
        }
        if (f.a.action.time >= bnd.release - 1e-9) {
          assert.equal(f.a.facing, f.b.x > f.a.x ? 1 : -1, 'simulation faces rival on resolved side');
          assert.equal(sample.worldFacing, Math.sign(f.b.x - f.a.x), 'drawn art faces rival on resolved side');
          assert.equal(sample.worldFacing, f.a.facing);
          if (sample.pose === 4 && releaseSample === null) releaseSample = sample;
        }
      }
      assert.ok(sawTurnFront && sawTurnBack && releaseSample && pointSample && recoverySample, 'all turn/release/point/recovery cels observed');
      assert.equal(hitsTimes.length, 1, 'exactly one Mark damage event');
      assert.equal(f.b.hp, hp0 - 12, 'one 12 HP release damage on idle/guarding Boxer');
      assert.equal(f.state.backToMark.live, null, 'link cleared after hand-back');
      assert.equal(f.a.facing, Math.sign(f.b.x - f.a.x), 'post-action model facing toward rival');
      f.session.dispose();
    }
  }
});

test('issue #1195 timestamps 0.747 release, 0.847 point and 1.055 recovery face the new opponent side in public seats', () => {
  // Angelika P1 starting facing right (`live.facing = 1`): after swap Boxer is on her left at a.x - 230.
  {
    const f = seatMarkFight('player', 198, true);
    startSeatChord(f);
    const at = (target: number): ReturnType<typeof checkMarkFrame> => {
      for (let i = 0; i < 400 && f.a.action !== null; i++) {
        stepSeat(f);
        if (f.a.action?.kind === MARK && f.a.action.time >= target - 1e-9) return checkMarkFrame(f.a);
      }
      throw new Error(`Mark action ended before ${target}`);
    };
    const release = at(0.747);
    assert.equal(release.pose, 4, 'mark-release slot at 0.747 s');
    assert.equal(release.nf, -1);
    assert.equal(release.draw.facing, 1, 'native left-facing release art drawn unmirrored (scaleX = 1)');
    assert.equal(release.worldFacing, -1, 'release art faces left toward Boxer');
    assert.equal(f.a.facing, -1, 'model faces left');
    assert.equal(f.b.x - f.a.x, -BACK_TO_MARK_CLEARANCE, 'Boxer crossed 230 units to left side');
    assert.equal(f.b.hp, 188, 'Boxer has 188 of 200 HP');

    const point = at(0.847);
    assert.equal(point.pose, 5, 'mark-point slot at 0.847 s');
    assert.equal(point.draw.facing, 1, 'native left-facing point art still unmirrored');
    assert.equal(point.worldFacing, -1, 'point art still points left toward Boxer');

    const recovery = at(1.055);
    assert.equal(recovery.pose, 6, 'reused idle-a recovery slot at 1.055 s');
    assert.equal(recovery.draw.facing, -1, 'right-facing idle-a mirrored once to face left');
    assert.equal(recovery.worldFacing, -1, 'recovery faces left toward Boxer without mirror snap');
    f.session.dispose();
  }
  // Angelika P2 starting facing left (`live.facing = -1`): mirrored expectations, Boxer ends on her right.
  {
    const f = seatMarkFight('worker', 198, false);
    startSeatChord(f);
    const at = (target: number): ReturnType<typeof checkMarkFrame> => {
      for (let i = 0; i < 400 && f.a.action !== null; i++) {
        stepSeat(f);
        if (f.a.action?.kind === MARK && f.a.action.time >= target - 1e-9) return checkMarkFrame(f.a);
      }
      throw new Error(`Mark action ended before ${target}`);
    };
    const release = at(0.747);
    assert.equal(release.pose, 4);
    assert.equal(release.draw.facing, -1, 'release art mirrored once to face right');
    assert.equal(release.worldFacing, 1);
    assert.equal(f.a.facing, 1);
    assert.equal(f.b.x - f.a.x, BACK_TO_MARK_CLEARANCE, 'Boxer crossed 230 units to right side');
    assert.equal(f.b.hp, 188);
    const point = at(0.847);
    assert.equal(point.worldFacing, 1);
    assert.equal(point.draw.facing, -1);
    const recovery = at(1.055);
    assert.equal(recovery.worldFacing, 1);
    assert.equal(recovery.draw.facing, 1, 'idle-a unmirrored to face right without snap');
    f.session.dispose();
  }
});

test('same-side fallback at both walls and far whiff keep native art facing the rival without mirror snap or transfer (#1195)', () => {
  const bnd = backToMarkBoundaries();
  for (const [arenaX, onLeft] of [[combatData.arena.minX + 60, true], [combatData.arena.maxX - 60, false]] as const) {
    const f = seatMarkFight('player', 210, onLeft, arenaX);
    const startFacing = f.a.facing as 1 | -1;
    const hp0 = f.b.hp;
    startSeatChord(f);
    const worldFacings: number[] = [];
    let hits = 0, linked = false;
    for (let i = 0; i < 500 && f.a.action !== null; i++) {
      for (const e of stepSeat(f, undefined, held({ block: true }))) if (e.type === 'hit' && e.attack === MARK) hits += 1;
      if (f.state.backToMark.live) linked = true;
      if (f.a.action?.kind !== MARK) continue;
      const sample = checkMarkFrame(f.a);
      if (f.state.backToMark.live && !f.state.backToMark.live.swap) assert.equal(sample.worldFacing, startFacing);
      if (f.a.action.time >= bnd.pivot - 1e-9) {
        worldFacings.push(sample.worldFacing);
        assert.equal(sample.worldFacing, Math.sign(f.b.x - f.a.x), 'every pivot/release/point/recovery drawing faces same-side rival');
        assert.equal(sample.draw.facing, sample.worldFacing * sample.nf);
        if (startFacing === 1 && sample.pose >= 3 && sample.pose <= 5) assert.equal(sample.draw.facing, -1, 'left-authored cel mirrored to face right toward same-side rival');
      }
    }
    assert.equal(linked, true);
    assert.equal(hits, 1);
    assert.equal(f.b.hp, hp0 - 12);
    assert.ok(worldFacings.every(v => v === startFacing), 'no facing flip anywhere on same-side pivot-to-recovery sequence');
    assert.equal(f.a.facing, startFacing);
    assert.ok(Math.abs(f.b.x - f.a.x) >= BACK_TO_MARK_BODY_GAP - 1e-6, 'body separation unchanged');
    assert.equal(f.b.y, 0, 'rival stays grounded');

    // Whiff without transfer: never links, keeps start facing on invite/hold/tail/idle, no damage.
    const w = seatMarkFight('player', 540, true);
    const whiffStart = w.a.facing;
    startSeatChord(w);
    const whiffPoses = new Set<number>();
    for (let i = 0; i < 500 && w.a.action !== null; i++) {
      stepSeat(w);
      assert.equal(w.state.backToMark.live, null, 'whiff never opens a link');
      if (w.a.action?.kind !== MARK) continue;
      const sample = checkMarkFrame(w.a);
      whiffPoses.add(sample.pose);
      assert.equal(sample.worldFacing, whiffStart, 'whiff drawings never turn away from start side');
      assert.equal(sample.draw.facing, whiffStart, 'whiff nativeFacing=+1 cels use plain model scaleX');
    }
    assert.deepEqual([...whiffPoses].sort(), [0, 1, 6], 'whiff visits invite/hold, invite tail and idle recovery only');
    assert.equal(w.b.hp, w.b.maxHp, 'whiff without transfer deals no damage');
    w.session.dispose();
    f.session.dispose();
  }
});
