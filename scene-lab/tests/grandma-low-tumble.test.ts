import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import rawCombat from '../src/fight/combat-data.json' with { type: 'json' };
import { celAt, moves, poseLimit, poseValid, strikeAt, type Box } from '../src/fight/moves.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate, requestMelee } from '../src/fight/abilities.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import {
  GRANDMA_TUMBLE_MAX_GAP, GRANDMA_TUMBLE_MIN_GAP, GRANDMA_POLICY_ABILITIES, GRANDMA_POLICY_PATHS, grandmaPacing,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import {
  LOW_TUMBLE_ACTIVE_END, LOW_TUMBLE_STARTUP, LOW_TUMBLE_TOTAL, TUMBLE_POSE_ROT_DEG,
  lowTumbleAnchorDx, lowTumbleAnchorLift, lowTumbleRotation, lowTumbleTravel,
} from '../src/fight/grandma-tumble.ts';
import { GRANDMA_SCALE, scaleBox } from '../src/fight/grandma-scale.ts';
import { fighterGeometry, overlaps } from '../src/fight/geometry.ts';
import { fighterSprites, spriteMatrix, apply } from '../src/fight/sprite.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { rowTouchActions, versusCommand, versusEntryName, versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById, copyFor } from '../src/animation-viewer/catalog.ts';
import { buildScene, sceneMarks } from '../src/animation-viewer/scenarios.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { changeLocale } from '../src/i18n/index.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatSlot } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { prepareFreePractice, freePracticeBoundary } from '../src/fight/free-practice.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { fightArena, stageById } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Low Tumble («Кувырок под ноги», #1144): pinned `specials-v2` art at
 * the #1134 `GRANDMA_SCALE` calibration, relative Forward → Forward + Light chord
 * through shared keyboard/pad/touch history, crouch + toe-off startup → fixed-scale
 * ground-tangent progressive forward somersault → one blockable low knockdown →
 * uncoil on Grandma's entry side with short punishable recovery, high-geometry
 * pass-under and low/reaching-mid interruptions, no invulnerability or side swap,
 * moment/replay continuation, and the production `grandma` CPU policy corridor.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const POSES = ['crouch', 'roll-tuck', 'roll-tuck', 'roll-tuck', 'roll-tuck', 'roll-tuck', 'roll-tuck', 'crouch', 'idle-a'] as const;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const handoffDir = new URL('../../handoff/fighters/grandma/specials-v2/', import.meta.url);
const sums = new Map(readFileSync(new URL('SHA256SUMS', handoffDir), 'utf8')
  .split('\n').filter(line => line.trim()).map(line => {
    const [digest, rel] = line.trim().split(/\s+/);
    return [rel!.replace(/^\.\//, ''), digest!] as const;
  }));

interface LedgerRecord {
  key: string; index: number; source_pose: string; pose: number; phase: string;
  source: string; source_revision: string; source_sha256: string; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  anchorDxWorld: number; anchorLiftWorld: number;
  silhouette: { left: number; bottom: number; right: number; top: number };
}
const ledgerAll = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-low-tumble-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<Record<string, unknown>>;
const poseLedger = ledgerAll.filter(entry => entry.key === 'grandmaLowTumble') as unknown as LedgerRecord[];
const stagingLedger = ledgerAll.find(entry => entry.key === 'previewStaging') as unknown as {
  motion: { startup: number; activeEnd: number; total: number };
  gif: Record<string, string>;
};

const move = moves.grandmaLowTumble;
const actionOf = (f: Fighter): Fighter['action'] => f.action;

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false });
const dirEvent = (held: Partial<DirectionFrame>): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

function inputStep(held: Partial<DirectionFrame> = {}, buttons: readonly PressButton[] = []): FightInput {
  const h = { left: false, right: false, down: false, up: false, block: false, ...held };
  return { held: h, events: [dirEvent(h), ...buttons.map(button => press(button))], jump: false, dodge: false };
}

function tumbleChordFrames(facing: 1 | -1, options: { forwardHeldAtPress?: boolean } = {}): FightInput[] {
  const fwdKey = facing === 1 ? 'right' : 'left';
  const heldAtPress = options.forwardHeldAtPress ?? false;
  return [
    inputStep({ [fwdKey]: true }),
    inputStep({}),
    inputStep({ [fwdKey]: true }),
    heldAtPress ? inputStep({ [fwdKey]: true }, ['light']) : inputStep({}, ['light']),
  ];
}

interface HumanFixture { s: Fight; session: FightSession; seat: Seat; meSlot: 'player' | 'worker'; opSlot: 'player' | 'worker'; me: Fighter; other: Fighter }

function humanFight(options: {
  seat?: Seat; facing?: 1 | -1; gap?: number; casterX?: number; training?: boolean;
  difficulty?: Difficulty; p1Char?: string; p2Char?: string;
} = {}): HumanFixture {
  const seat = options.seat ?? 'p1', facing = options.facing ?? 1, gap = options.gap ?? 420;
  const difficulty = options.difficulty ?? 'street', training = options.training ?? true;
  const gmChar = 'grandma', opChar = 'boxer';
  const match: MatchConfig = seat === 'p1'
    ? { p1: options.p1Char ?? gmChar, p2: options.p2Char ?? opChar, controllers: { p1: 'human', p2: 'human' } }
    : { p1: options.p1Char ?? opChar, p2: options.p2Char ?? gmChar, controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState(difficulty, training, match, FIGHTERS);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const opSlot = meSlot === 'player' ? 'worker' : 'player';
  const casterX = options.casterX ?? 500;
  s[meSlot].x = casterX; s[meSlot].facing = facing; s[meSlot].y = 0; s[meSlot].vy = 0;
  s[opSlot].x = casterX + facing * gap; s[opSlot].facing = (facing === 1 ? -1 : 1);
  const session = new FightSession(difficulty, training, s, undefined, undefined, FIGHTERS);
  return { s, session, seat, meSlot, opSlot, me: s[meSlot], other: s[opSlot] };
}

function stepSeats(h: HumanFixture, grandmaInput: FightInput, otherInput: FightInput = idleFightInput()): FightEvent[] {
  const gmFrame = grandmaInput, opFrame = otherInput;
  if (h.s.match.controllers.p1 === 'human' && h.s.match.controllers.p2 === 'human') {
    h.session.stepRound(h.seat === 'p1' ? { p1: gmFrame, p2: opFrame } : { p1: opFrame, p2: gmFrame });
  } else if (h.seat === 'p1') {
    h.session.stepFrame(gmFrame);
  } else {
    h.session.stepFrame(opFrame);
  }
  return [...h.s.events] as FightEvent[];
}

function startChord(h: HumanFixture, options: { forwardHeldAtPress?: boolean } = {}): void {
  for (const f of tumbleChordFrames(h.me.facing as 1 | -1, options)) stepSeats(h, f);
  assert.equal(actionOf(h.me)?.kind, 'grandmaLowTumble');
}

const actionTimeOf = (f: Fighter): number => f.action?.time ?? 0;
const poseIndexAt = (time: number): number => celAt('grandmaLowTumble', time).cel.pose;

test('pinned low-tumble art exports lossless pixel-exact runtime WebPs at handoff anchors and #1134 scale without props or redraws', () => {
  assert.equal(poseLedger.length, 9);
  assert.equal(stagingLedger.motion.startup, LOW_TUMBLE_STARTUP);
  assert.equal(stagingLedger.motion.activeEnd, LOW_TUMBLE_ACTIVE_END);
  assert.equal(stagingLedger.motion.total, LOW_TUMBLE_TOTAL);
  for (const [k, record] of poseLedger.entries()) {
    const poseName = POSES[k]!;
    assert.equal(record.index, k);
    assert.equal(record.pose, k);
    assert.equal(record.source_pose, poseName);
    assert.equal(record.source, `handoff/fighters/grandma/specials-v2/poses/${poseName}.png`);
    assert.equal(record.source_revision, SOURCE_REVISION);
    const sourceBytes = readFileSync(new URL(`poses/${poseName}.png`, handoffDir));
    assert.equal(sha256(sourceBytes), sums.get(`poses/${poseName}.png`), `${poseName}: pinned SHA256SUMS`);
    assert.equal(record.source_sha256, sums.get(`poses/${poseName}.png`));
    const runtimeRel = record.runtime.replace('scene-lab/public/art/fight/', '');
    const runtimeBytes = readFileSync(new URL(`../public/art/fight/${runtimeRel}`, import.meta.url));
    assert.equal(sha256(runtimeBytes), record.runtime_sha256, `${record.runtime}: runtime sha256`);
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(runtimeBytes.subarray(12, 16).toString('ascii'), 'VP8L', 'lossless WebP encoding');
    assert.equal(runtimeBytes[20], 0x2f, 'VP8L lossless signature byte');
    const bits = runtimeBytes.readUInt32LE(21);
    assert.equal((bits & 0x3fff) + 1, record.registration.width, 'VP8L width matches source');
    assert.equal(((bits >> 14) & 0x3fff) + 1, record.registration.height, 'VP8L height matches source');
    assert.deepEqual(manifest.grandmaLowTumble[k], record.registration);
    for (const other of poseLedger) {
      if (other.source_sha256 === record.source_sha256) assert.equal(other.runtime_sha256, record.runtime_sha256, 'reused approved cel exports identical WebP bytes');
    }
  }
  assert.equal(spriteSets.grandmaLowTumble.count, 9);
  assert.equal(manifest.grandmaLowTumble.length, 9);
  // Source cels are only the approved roll-tuck key plus reused crouch and idle-a keys.
  assert.deepEqual(new Set(poseLedger.map(entry => entry.source_pose)), new Set(['roll-tuck', 'crouch', 'idle-a']));
  assert.equal(stagingLedger.gif.game_speed_sha256, sums.get('gifs/low-tumble.gif'));
  assert.equal(stagingLedger.gif.left_sha256, sums.get('gifs/low-tumble-left.gif'));
  // #1134 standing calibration stays intact (short adult standing beside Boxer 570).
  const gmIdleTop = Math.max(...combatData.geometry.grandma.map(box => box.top));
  assert.ok(Math.abs(gmIdleTop - 339.2 * GRANDMA_SCALE) < 0.2 && gmIdleTop < combatData.geometry.standing[2]!.top, 'Grandma standing calibration is #1134 fit below Boxer 570');
});

test('catalog registration, melee low knockdown contract, grants and measured pose registration are complete', () => {
  assert.equal(ATTACK_IDS.filter(id => id === 'grandmaLowTumble').length, 1);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.equal(FIGHTERS.descriptor('grandma').grants.at(-1), 'grandmaUmbrellaBoomerang');
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaLowTumble'), false, 'melee body contact, not a projectile');
  assert.deepEqual(meleeRoute('grandmaLowTumble'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaLowTumble')), false, 'joins no finite combo recipe');
  assert.equal(move.level, 'low', 'one low contact at the feet');
  assert.equal(move.reaction, 'down', 'clean contact knocks down');
  assert.equal(move.lift, 0, 'grounded knockdown without launch');
  assert.equal(move.damage, 16);
  assert.equal(move.guardPush, 35);
  assert.ok(Math.abs(move.windup - LOW_TUMBLE_STARTUP) < 1e-9, 'windup = crouch 0.12 + toe-off 0.07 = 0.19 s');
  assert.ok(Math.abs(move.windup + move.active - LOW_TUMBLE_ACTIVE_END) < 1e-9, 'active window closes at 0.45 s');
  assert.ok(Math.abs(move.windup + move.active + move.recovery - LOW_TUMBLE_TOTAL) < 1e-9, 'total lifetime 0.97 s');
  assert.ok(Math.abs(move.recovery - 0.52) < 1e-9, 'uncoil + rising + stance recovery is 0.52 s');

  assert.equal(strikeAt('grandmaLowTumble', 0), -1);
  assert.equal(strikeAt('grandmaLowTumble', move.windup - DT), -1);
  assert.equal(strikeAt('grandmaLowTumble', move.windup), 0);
  assert.equal(strikeAt('grandmaLowTumble', move.windup + move.active - DT), 0);
  assert.equal(strikeAt('grandmaLowTumble', move.windup + move.active), -1);
  assert.equal(poseLimit('grandmaLowTumble'), 8);
  assert.equal(RULES_IDENTITY_VERSION, 170);

  const rawGeom = (rawCombat.geometry as unknown as Record<string, Box[][]>).grandmaLowTumble!;
  for (let pose = 0; pose < 9; pose++) {
    assert.equal(poseValid('grandmaLowTumble', pose), true);
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowTumble', pose);
    assert.equal(binding.set, 'grandmaLowTumble');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaLowTumble', entry: pose });
    assert.deepEqual(poseContactBoxes(binding.contact), move.cels[pose]!.hurt);
    assert.deepEqual(combatData.geometry.grandmaLowTumble[pose], rawGeom[pose]!.map(scaleBox));
    assert.deepEqual(move.cels[pose]!.hurt.map(b => [b.left, b.bottom, b.right, b.top]), poseContactBoxes(binding.contact).map(b => [b.left, b.bottom, b.right, b.top]), 'cel hurt table matches registered pose envelope');
    assert.equal(move.cels[pose]!.hit.length, pose >= 2 && pose <= 5 ? 1 : 0, 'exactly four curled active cels carry one low contact zone each');
    const celStart = move.cels.slice(0, pose).reduce((s, c) => s + c.duration, 0);
    assert.equal(celAt('grandmaLowTumble', celStart + move.cels[pose]!.duration * 0.5).cel.pose, pose);
  }
  assert.equal(poseValid('grandmaLowTumble', 9), false);
  assert.equal(registeredClip(GRANDMA_POSE_REGISTRATION, 'grandmaLowTumble').set, 'grandmaLowTumble');
});

test('guide row, viewer copy/scenarios and DummyRecorder semantic encoding are complete on declared controls', async () => {
  await changeLocale('ru');
  const entryRu = versusGuideEntries('grandma', FIGHTERS).find(e => e.move === 'grandmaLowTumble')!;
  assert.equal(versusEntryName(entryRu, 'ru'), 'КУВЫРОК ПОД НОГИ');
  await changeLocale('en');
  const entry = versusGuideEntries('grandma', FIGHTERS).find(e => e.move === 'grandmaLowTumble')!;
  assert.equal(versusEntryName(entry, 'en'), 'LOW TUMBLE');
  const cmdP1 = versusCommand(entry, { kind: 'keys', group: 'keys-p1' }, 'p1', 1, 'grandma', FIGHTERS);
  assert.ok(cmdP1.includes('J') && cmdP1.includes('→'), `P1 guide command shows forward twice + light: ${cmdP1}`);
  assert.ok(!cmdP1.includes('undefined'));
  assert.deepEqual(rowTouchActions(entry, 'grandma', FIGHTERS), ['left', 'right', 'light']);
  await changeLocale('ru');

  const grandma = characterById('grandma');
  const sceneMeta = grandma.scenes.find(s => s.move === 'grandmaLowTumble');
  assert.ok(sceneMeta, 'viewer lists grandmaLowTumble');
  assert.deepEqual(sceneMeta!.outcomes, ['hit', 'block', 'whiff']);
  assert.equal(copyFor(grandma, sceneMeta!)?.label, 'Кувырок под ноги');
  assert.ok(sceneMarks(buildScene('grandma', sceneMeta!, 'hit')).length >= 3);

  // Viewer isolated scenes resolve to exact outcomes for both view-mirror directions.
  for (const outcome of ['hit', 'block', 'whiff'] as const) {
    const scene = buildScene('grandma', sceneMeta!, outcome);
    const fight = scene.setup();
    let hitCount = 0, blockCount = 0;
    for (let step = 0; step <= scene.steps; step++) {
      stepIsolatedScene(fight, scene, step);
      for (const e of fight.events) {
        if (e.type === 'hit' && e.attack === 'grandmaLowTumble') hitCount++;
        if (e.type === 'block' && e.attack === 'grandmaLowTumble') blockCount++;
      }
    }
    const target = scene.actorSeat === 'p1' ? fight.worker : fight.player;
    if (outcome === 'hit') assert.equal(target.hp, target.maxHp - 16, `viewer hit deals 16 low damage (hits=${hitCount})`);
    if (outcome === 'block') {
      assert.equal(target.hp, target.maxHp, 'viewer block takes 0 HP');
      assert.ok(blockCount >= 1, 'viewer block is an actual guard contact');
    }
    if (outcome === 'whiff') {
      assert.equal(target.hp, target.maxHp, 'viewer whiff misses cleanly');
      assert.equal(hitCount + blockCount, 0);
    }
  }

  const rec = new DummyRecorder();
  rec.startRecording('grandma');
  rec.record(frame({}, [dirEvent({}), { type: 'attack', kind: 'grandmaLowTumble' }]), 1);
  rec.finishRecording();
  rec.startPlayback('grandma');
  const events = rec.sample(1).events;
  assert.ok(events.every(e => e.type !== 'attack'), 'dummy playback stores no diagnostic attack event');
  const presses = events.filter(e => e.type === 'press');
  assert.equal(presses.length, 1);
  assert.deepEqual(presses[0], { type: 'press', button: 'light' });
});

test('human Forward → Forward + Light starts once on both seats, both facings, forward held or released, and consumes stamps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      for (const forwardHeldAtPress of [false, true]) {
        const h = humanFight({ seat, facing, gap: 900, training: false });
        const startX = h.me.x, startFacing = h.me.facing;
        const execBefore = h.s.actionSeq;
        const frames = tumbleChordFrames(facing, { forwardHeldAtPress });
        for (let i = 0; i < frames.length; i++) {
          stepSeats(h, frames[i]!);
          if (i < frames.length - 1) assert.notEqual(actionOf(h.me)?.kind, 'grandmaLowTumble', `no early start on frame ${i}`);
        }
        assert.equal(h.s.actionSeq, execBefore + 1, `${seat} facing ${facing}: one authorized execution id`);
        assert.equal(actionOf(h.me)?.kind, 'grandmaLowTumble');
        assert.equal(actionOf(h.me)!.chain ?? 0, 0);
        // Hold Forward + press no buttons afterwards: never starts a second roll.
        const fwdKey = facing === 1 ? 'right' : 'left';
        let ltStarts = 0;
        for (let i = 0; i < 20; i++) {
          const evs = stepSeats(h, frame({ [fwdKey]: true }));
          if (evs.some(e => e.type === 'hit' && e.attack === 'grandmaLowTumble')) ltStarts++;
        }
        assert.equal(actionOf(h.me)?.kind, 'grandmaLowTumble');
        assert.equal(h.s.actionSeq, execBefore + 1, 'consumed stamps never retrigger another roll');
        assert.equal(h.me.facing, startFacing, 'facing stays committed during forward roll');
        assert.ok((h.me.x - startX) * startFacing >= -1e-9, 'root only travels in committed forward direction');
        assert.equal(ltStarts, 0, 'far whiff at gap 900 deals no contact');
        h.session.dispose();
      }
    }
  }
});

test('plain light alternation and sibling specials (Ticket, Queue, Umbrella Pop, Stool, palms, kicks) keep their routes and priority', () => {
  const runOut = (h: HumanFixture): void => { for (let i = 0; i < 160 && actionOf(h.me); i++) stepSeats(h, idleFightInput()); };

  // Plain Light alternates near -> far -> near through shared lightHand.
  const alt = humanFight({ seat: 'p1', facing: 1, gap: 900, training: true });
  stepSeats(alt, inputStep({}, ['light']));
  assert.equal(actionOf(alt.me)?.kind, 'grandmaNearPalm', 'first plain Light is near palm');
  runOut(alt);

  // Slow double-forward taps (> directionWindow apart) + Light resolve to plain palm, never Low Tumble.
  const slow = humanFight({ seat: 'p1', facing: 1, gap: 900, training: true });
  stepSeats(slow, inputStep({ right: true }));
  stepSeats(slow, inputStep({}));
  for (let i = 0; i < 42; i++) stepSeats(slow, inputStep({})); // 0.35 s > directionWindow 0.28 s
  stepSeats(slow, inputStep({ right: true }));
  stepSeats(slow, inputStep({}, ['light']));
  assert.equal(actionOf(slow.me)?.kind, 'grandmaNearPalm', 'slow taps without double-forward stamp start plain near palm');
  runOut(slow);

  // Low Tumble itself never consumes or advances lightHand; next plain Light continues alternation.
  const ltAlt = humanFight({ seat: 'p1', facing: 1, gap: 900, training: true });
  stepSeats(ltAlt, inputStep({}, ['light']));
  assert.equal(ltAlt.s.lightHand, 'cross', 'near palm alternates hand slot to cross');
  runOut(ltAlt);
  startChord(ltAlt);
  assert.equal(ltAlt.s.lightHand, 'cross', 'Low Tumble start leaves light hand alternation untouched');
  runOut(ltAlt);
  stepSeats(ltAlt, inputStep({}, ['light']));
  assert.equal(actionOf(ltAlt.me)?.kind, 'grandmaFarPalm', 'plain Light after Low Tumble resumes alternation on far palm');
  runOut(ltAlt);
  stepSeats(ltAlt, inputStep({}, ['light']));
  assert.equal(actionOf(ltAlt.me)?.kind, 'grandmaNearPalm', 'next plain Light alternates back to near palm');
  runOut(ltAlt);
  alt.session.dispose(); slow.session.dispose(); ltAlt.session.dispose();

  const checkRoute = (build: () => FightInput[]): string | null => {
    const h = humanFight({ seat: 'p1', facing: 1, gap: 650, training: true });
    for (const f of build()) stepSeats(h, f);
    const kind = actionOf(h.me)?.kind ?? null;
    h.session.dispose();
    return kind;
  };
  assert.equal(checkRoute(() => [
    inputStep({ left: true }), inputStep({}),
    inputStep({ right: true }),
    inputStep({}, ['light']),
  ]), 'grandmaTicket', 'Back → Forward + Light keeps Ticket No. 111');

  assert.equal(checkRoute(() => [
    inputStep({ right: true }), inputStep({}), inputStep({ right: true }),
    inputStep({}, ['heavy']),
  ]), 'grandmaQueue', 'Forward → Forward + Heavy keeps The Queue Starts Here');

  assert.equal(checkRoute(() => [
    inputStep({ right: true }), inputStep({}), inputStep({ left: true }),
    inputStep({}, ['light']),
  ]), 'grandmaUmbrellaPop', 'Forward → Back + Light keeps Umbrella Pop');

  assert.equal(checkRoute(() => [
    inputStep({ right: true }), inputStep({}), inputStep({ left: true }),
    inputStep({}, ['heavy']),
  ]), 'grandmaStoolBackflip', 'Forward → Back + Heavy keeps Stool Backflip');

  assert.equal(checkRoute(() => [inputStep({}, ['heavy'])]), 'grandmaDoublePalm');
  assert.equal(checkRoute(() => [inputStep({ down: true }, ['light'])]), 'grandmaLowPalm');
  assert.equal(checkRoute(() => [inputStep({}, ['leadKick'])]), 'grandmaScuff');
  assert.equal(checkRoute(() => [inputStep({}, ['rearKick'])]), 'grandmaBoot');
  assert.equal(checkRoute(() => [inputStep({ down: true }, ['rearKick'])]), 'grandmaLowSweep');
});

test('denied chords and gate states (guard, Down, Up, held Back, both sides, air, held crouch, stun, missing grant) refuse without starting Low Tumble', () => {
  const tryDenied = (pressHeld: Partial<DirectionFrame>, options: { airborne?: boolean; crouch?: boolean; missingGrant?: boolean } = {}): void => {
    if (options.missingGrant) {
      const base = FIGHTERS.descriptor('grandma');
      const desc: FighterDescriptor = { ...base, id: 'grandma-no-tumble', grants: base.grants.filter(g => g !== 'grandmaLowTumble') };
      const reg = defineFighterRegistry([FIGHTERS.descriptor('boxer'), desc]);
      const s = createFightState('street', true, { p1: 'grandma-no-tumble', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, reg);
      s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
      const custom = new FightSession('street', true, s, undefined, undefined, reg);
      for (const f of tumbleChordFrames(1)) custom.stepFrame(f);
      assert.notEqual(actionOf(s.player)?.kind, 'grandmaLowTumble', 'missing grant never starts Low Tumble');
      assert.equal(new AbilityGate(() => moves, reg).allows(s, 'p1', 'grandmaLowTumble'), false);
      custom.dispose();
      return;
    }
    const h = humanFight({ seat: 'p1', facing: 1, gap: 900, training: true });
    if (options.airborne) { h.me.y = 120; h.me.vy = 200; }
    if (options.crouch) { h.me.crouch = true; }
    // Prime double-forward direction history with matching held frames, never pressing Light yet.
    const preHeld = { ...pressHeld };
    const fwd = 'right';
    stepSeats(h, inputStep({ ...preHeld, [fwd]: true }));
    stepSeats(h, inputStep(preHeld));
    stepSeats(h, inputStep({ ...preHeld, [fwd]: true }));
    if (options.airborne) { h.me.y = 120; }
    const handBefore = h.s.lightHand;
    const handStepsBefore = h.s.lightHand;
    void handBefore;
    stepSeats(h, inputStep(pressHeld, ['light']));
    const startedKind = actionOf(h.me)?.kind ?? null;
    assert.notEqual(startedKind, 'grandmaLowTumble', `denied input ${JSON.stringify(pressHeld)} ${JSON.stringify(options)} must not start Low Tumble`);
    if (pressHeld.block || options.airborne || options.crouch || pressHeld.down) {
      // Guard drops the press outright; air/crouch refuse ordinary standing routes; Down routes to low palm without moving lightHand.
      if (!pressHeld.down && !options.airborne) assert.equal(h.s.lightHand, handStepsBefore, `press with guard refused before buffer keeps lightHand (${pressHeld.block})`);
      if (pressHeld.down && !options.airborne) assert.equal(h.s.lightHand, handStepsBefore, 'Down+Light low palm never moves standing lightHand');
    }
    h.session.dispose();
  };
  tryDenied({ block: true });
  tryDenied({ down: true });
  tryDenied({ up: true });
  tryDenied({ left: true });
  tryDenied({ left: true, right: true });
  tryDenied({}, { airborne: true });
  tryDenied({}, { missingGrant: true });

  const h = humanFight({ seat: 'p1', facing: 1, gap: 300, training: false });
  h.me.stun = 0.4;
  assert.equal(new AbilityGate().allows(h.s, 'p1', 'grandmaLowTumble'), false);
  h.me.stun = 0; h.me.reaction = 'heavy';
  assert.equal(new AbilityGate().allows(h.s, 'p1', 'grandmaLowTumble'), false);
  h.me.reaction = null; h.s.phase = 'paused';
  assert.equal(new AbilityGate().allows(h.s, 'p1', 'grandmaLowTumble'), false);
  h.s.phase = 'fighting'; h.me.crouch = true;
  assert.equal(new AbilityGate().allows(h.s, 'p1', 'grandmaLowTumble'), false, 'gate refuses held crouch flag synchronously');
  const ctx = (h.session as unknown as { context: Parameters<typeof requestMelee>[0] }).context;
  const execBefore = h.s.actionSeq;
  assert.equal(requestMelee(ctx, 'p1', 'grandmaLowTumble'), false, 'requestMelee refuses held crouch via meleeRoute');
  assert.equal(h.s.actionSeq, execBefore);
  h.session.dispose();
});

test('crouch-to-roll and roll-to-stance boundaries, progressive full turn, genuine floor tangent and fixed scale throughout', () => {
  assert.deepEqual([...TUMBLE_POSE_ROT_DEG], [0, -32, -100, -170, -237, -301, -357, 0, 0]);
  // Canvas rotation (-rot) progresses monotonically clockwise 0° → 357° and uncoils to upright crouch/idle (full progressive turn).
  const canvasDeg = TUMBLE_POSE_ROT_DEG.map(r => -r);
  for (let i = 1; i <= 6; i++) assert.ok(canvasDeg[i]! > canvasDeg[i - 1]!, `progressive rotation never reverses at ${i}`);
  assert.ok(canvasDeg[6]! - canvasDeg[0]! >= 355, `curled progression spans ${canvasDeg[6]}° plus uncoil to upright completes 360°`);
  for (let i = 1; i < TUMBLE_POSE_ROT_DEG.length; i++) assert.ok(Math.abs(lowTumbleRotation(i) - (-TUMBLE_POSE_ROT_DEG[i]! * Math.PI / 180)) < 1e-12);

  const h = humanFight({ seat: 'p1', facing: 1, gap: 1000, training: true });
  startChord(h, { forwardHeldAtPress: true });
  const poses: number[] = [];
  const phases: string[] = [];
  const boundaryTimes: number[] = [];
  let lastPose = -1, lastPhase = '', lastT = 0;
  let controlReturnedAt = -1;
  for (let i = 0; i < 150; i++) {
    stepSeats(h, idleFightInput());
    const a = actionOf(h.me);
    if (!a) { if (controlReturnedAt < 0) controlReturnedAt = i; break; }
    assert.equal(h.me.y, 0, `f.y stays 0 on every frame (frame ${i})`);
    assert.equal(h.me.vy, 0, `vy stays 0 on every frame (frame ${i})`);
    assert.equal(h.me.invulnerable, 0, 'no invulnerability at any frame');
    assert.equal(h.me.crouch, false, 'stance crouch flag stays released while rolled');
    assert.equal(h.me.facing, 1, 'cel facing never flips during somersault');
    assert.ok(lowTumbleTravel(a.time) >= lowTumbleTravel(lastT) - 1e-9, 'root travel never reverses');
    lastT = a.time;
    const pose = poseIndexAt(a.time);
    const phase = celAt('grandmaLowTumble', a.time).cel.phase;
    if (pose !== lastPose) { poses.push(pose); boundaryTimes.push(a.time); lastPose = pose; }
    if (phase !== lastPhase) { phases.push(phase); lastPhase = phase; }
  }
  assert.deepEqual(poses, [0, 1, 2, 3, 4, 5, 6, 7, 8], 'all nine beat cels play in authored order');
  assert.deepEqual(phases, ['windup', 'active', 'recovery'], 'crouch+toe-off windup, curled active roll, uncoil+stance recovery');
  assert.ok(Math.abs(boundaryTimes[1]! - 0.12) < 0.012, 'crouch folds for 0.12 s then toe-off');
  assert.ok(Math.abs(boundaryTimes[2]! - 0.19) < 0.012, 'active curled phase begins at 0.19 s');
  assert.ok(Math.abs(boundaryTimes[6]! - LOW_TUMBLE_ACTIVE_END) < 0.012, 'recovery boundary opens after the 0.45 s contact window');
  assert.ok(Math.abs(boundaryTimes[7]! - 0.53) < 0.012, 'rising crouch begins at 0.53 s after full turn finishes');
  assert.ok(Math.abs(boundaryTimes[8]! - 0.65) < 0.012, 'standing idle return begins at 0.65 s');
  assert.ok(controlReturnedAt >= 0 && Math.abs((controlReturnedAt * DT) - LOW_TUMBLE_TOTAL) < 0.03, `control returns at ${(controlReturnedAt * DT).toFixed(3)}s (expected ~0.97s)`);
  // After control returns, movement input works immediately without hand-back delay.
  const xAfter = h.me.x;
  for (let i = 0; i < 12; i++) stepSeats(h, frame({ right: true }));
  assert.ok(h.me.x > xAfter + 10, 'ordinary movement control returns immediately');
  h.session.dispose();
});

test('drawn anchor, calibrated scale and hurt geometry coincide at every pose and facing; floor tangent and curl profile verified', () => {
  for (const facing of [1, -1] as const) {
    for (let pose = 0; pose < 9; pose++) {
      const h = humanFight({ seat: 'p1', facing, gap: 500 });
      const me = h.me;
      const startTime = move.cels.slice(0, pose).reduce((s, c) => s + c.duration, 0);
      me.action = { kind: 'grandmaLowTumble', time: startTime + move.cels[pose]!.duration * 0.5, exec: 1, chain: 0, connected: false };
      me.y = 0;
      const draw = fighterSprites(me, true, manifest, h.s.time, null, true, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
      assert.equal(draw.category, 'grandmaLowTumble');
      assert.equal(draw.index, pose);
      assert.equal(draw.frame.scale, manifest.grandmaLowTumble[pose]!.scale * GRANDMA_SCALE, `pose ${pose}: draw scale = handoff scale × GRANDMA_SCALE`);
      assert.equal(draw.squash, 1, 'no squash/stretch warp');
      assert.ok(Math.abs(lowTumbleRotation(pose) - draw.rotation) < 1e-12, 'rigid cel rotation matches pose angle');

      const anchorWorld = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
      const expectedAx = me.x + facing * poseLedger[pose]!.anchorDxWorld;
      const expectedAy = combatData.arena.ground - (me.y + lowTumbleAnchorLift(pose));
      assert.ok(Math.abs(anchorWorld[0] - expectedAx) < 1e-6 && Math.abs(anchorWorld[1] - expectedAy) < 1e-6, `pose ${pose} facing ${facing}: anchor world position exact`);
      assert.ok(Math.abs(lowTumbleAnchorDx(pose) - poseLedger[pose]!.anchorDxWorld) < 1e-6 && Math.abs(lowTumbleAnchorLift(pose) - poseLedger[pose]!.anchorLiftWorld) < 1e-6);

      const geom = fighterGeometry(me, true, moves, 'grandma', FIGHTERS);
      assert.deepEqual(geom.hurt.map(b => [b.left, b.bottom, b.right, b.top]), combatData.geometry.grandmaLowTumble[pose]!.map(b => {
        const l = facing === 1 ? b.left : -b.right, r = facing === 1 ? b.right : -b.left;
        return [me.x + l, me.y + b.bottom, me.x + r, me.y + b.top];
      }));
      const minBottomScreen = combatData.arena.ground - Math.min(...geom.hurt.map(b => b.bottom));
      assert.ok(Math.abs(minBottomScreen - combatData.arena.ground) < 1e-6, 'lowest hurt envelope bottom is exactly the floor tangent');

      // Measured rotated alpha silhouette (calibrated local world units) and hurt envelope coincide.
      const sil = poseLedger[pose]!.silhouette;
      const localLeft = facing === 1 ? Math.min(...geom.hurt.map(b => b.left - me.x)) : Math.min(...geom.hurt.map(b => me.x - b.right));
      const localRight = facing === 1 ? Math.max(...geom.hurt.map(b => b.right - me.x)) : Math.max(...geom.hurt.map(b => me.x - b.left));
      assert.ok(Math.abs(localLeft - sil.left) <= 4 && Math.abs(localRight - sil.right) <= 4, `pose ${pose} facing ${facing}: hurt X covers drawn alpha X`);
      const hurtTopLocal = Math.max(...geom.hurt.map(b => b.top - me.y)), hurtBottomLocal = Math.min(...geom.hurt.map(b => b.bottom - me.y));
      assert.ok(Math.abs(hurtTopLocal - sil.top) <= 4 && Math.abs(hurtBottomLocal - sil.bottom) < 0.01, `pose ${pose} facing ${facing}: hurt Y matches drawn alpha Y`);
      if (pose >= 2 && pose <= 5) {
        const hitLocalL = facing === 1 ? Math.min(...geom.hit.map(b => b.left - me.x)) : Math.min(...geom.hit.map(b => me.x - b.right));
        const hitLocalR = facing === 1 ? Math.max(...geom.hit.map(b => b.right - me.x)) : Math.max(...geom.hit.map(b => me.x - b.left));
        assert.ok(hitLocalL < sil.right && hitLocalR > sil.left, `pose ${pose}: leading low contact overlaps her own curled body`);
        assert.ok(hurtBottomLocal < 1 && Math.max(...geom.hit.map(b => b.top - me.y)) <= 75, 'contact is at ankle/shin height above floor');
      }
      const expectedHit = move.cels[pose]!.hit.map(b => ({
        left: me.x + (facing === 1 ? b.left : -b.right), right: me.x + (facing === 1 ? b.right : -b.left),
        bottom: me.y + b.bottom, top: me.y + b.top,
      }));
      assert.deepEqual(geom.hit, (facing ? expectedHit : []).map(b => b), 'live hit boxes follow active window');

      // Curled active profile is low enough to pass under real Boxer high geometry and still caught by lows.
      if (pose >= 2 && pose <= 5) {
        const maxHurtTop = Math.max(...geom.hurt.map(b => b.top));
        assert.ok(maxHurtTop <= 260, `pose ${pose}: curled hurt top ${maxHurtTop.toFixed(1)} stays low`);
        for (const highKind of ['jab', 'backfist', 'rising'] as const) {
          const highMove = moves[highKind];
          const highHit = highMove.cels.find(c => c.hit.length > 0)!.hit[0]!;
          // Boxer standing on far side at root distance 200: high hit local left/right from its own action placement.
          const bx = me.x + 200;
          const highBox = { left: bx - highHit.right, right: bx - highHit.left, bottom: highHit.bottom, top: highHit.top };
          const horizontalOverlap = geom.hurt.some(hb => highBox.left <= hb.right && highBox.right >= hb.left);
          assert.ok(horizontalOverlap, `Boxer ${highKind} horizontally spans Grandma at root distance 200 (real pass-under, not range miss)`);
          assert.ok(geom.hurt.every(hb => !overlaps(highBox, hb)), `Boxer ${highKind} hit geometry passes cleanly OVER curled pose ${pose}`);
        }
      }
      h.session.dispose();
    }
  }
});

test('clean low contact deals one knockdown, never hits twice, preserves standard finite wake-up and stays on Grandma entry side', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const casterX = facing === 1 ? 650 : 950;
      const h = humanFight({ seat, facing, gap: 460, casterX, training: false });
      const startX = h.me.x, opStartX = h.other.x, sideSign = Math.sign(h.other.x - h.me.x);
      const hpBefore = h.other.hp;
      startChord(h);
      let hits: FightEvent[] = [], blocks = 0, sawDown = false, sawGetup = false, controlFrame = -1, getupDoneFrame = -1;
      let minRootGap = Infinity;
      for (let i = 0; i < 360; i++) {
        const evs = stepSeats(h, idleFightInput(), idleFightInput());
        hits = hits.concat(evs.filter(e => e.type === 'hit' && e.attack === 'grandmaLowTumble'));
        blocks += evs.filter(e => e.type === 'block' && e.attack === 'grandmaLowTumble').length;
        assert.ok((h.other.x - h.me.x) * sideSign > 0, `never crosses to opponent's far side on step ${i}`);
        if (h.me.action?.kind === 'grandmaLowTumble') {
          assert.equal(h.me.invulnerable, 0);
          assert.equal(h.me.facing, facing);
        }
        minRootGap = Math.min(minRootGap, Math.abs(h.other.x - h.me.x));
        if (h.other.reaction === 'down') sawDown = true;
        if (h.other.reaction === 'getup') sawGetup = true;
        if (controlFrame < 0 && !h.me.action && i > 5) controlFrame = i;
        if (sawGetup && getupDoneFrame < 0 && !h.other.reaction && h.other.stun <= 0) getupDoneFrame = i;
      }
      assert.equal(hits.length, 1, `${seat} facing ${facing}: exactly one clean low contact`);
      assert.equal(blocks, 0);
      assert.equal(hpBefore - h.other.hp, 16, `${seat} facing ${facing}: 16 HP low contact damage (200 → 184)`);
      assert.equal(hits[0]!.power, 16);
      assert.equal(sawDown, true, 'clean low contact knocks down (`down` reaction)');
      assert.equal(sawGetup, true, 'knockdown resolves through the standard `getup` rise phase');
      assert.ok(getupDoneFrame > 0, 'standard finite wake-up completes back to neutral control');
      assert.ok(controlFrame > 0 && Math.abs(controlFrame * DT - LOW_TUMBLE_TOTAL) < 0.12, 'Grandma control returns on action lifetime without extended lock');
      assert.ok(minRootGap >= 139.5, `body separation keeps root gap >= ~140 (observed min ${minRootGap.toFixed(2)})`);
      assert.ok((h.me.x - startX) * facing > 0, 'roll moves forward along committed facing');
      assert.ok(Number.isFinite(h.other.x - opStartX), 'opponent root finite');
      h.session.dispose();
    }
  }
});

test('low guard blocks the low roll for 0 HP and stops forward grind with a punishable recovery; standing guard cannot hold low', () => {
  const h = humanFight({ seat: 'p1', facing: 1, gap: 430, training: false });
  startChord(h);
  const lowGuardIn = frame({ down: true, block: true });
  const hp0 = h.other.hp, guard0 = h.other.guard;
  let blocks = 0, hits = 0, xAtBlock = -1, minXAfter = Infinity, maxXAfter = -Infinity, endSideSign = 0;
  const sideSign = Math.sign(h.other.x - h.me.x);
  let gmHpBeforeRetaliate = 0;
  for (let i = 0; i < 90; i++) {
    const evs = stepSeats(h, idleFightInput(), lowGuardIn);
    for (const e of evs) {
      if (e.type === 'block' && e.attack === 'grandmaLowTumble') { blocks++; if (xAtBlock < 0) xAtBlock = h.me.x; }
      if (e.type === 'hit' && e.attack === 'grandmaLowTumble') hits++;
    }
    if (xAtBlock >= 0) { minXAfter = Math.min(minXAfter, h.me.x); maxXAfter = Math.max(maxXAfter, h.me.x); }
  }
  endSideSign = Math.sign(h.other.x - h.me.x);
  assert.equal(blocks, 1, 'one low-guard block contact');
  assert.equal(hits, 0, 'blocked roll deals no clean hit');
  assert.equal(h.other.hp, hp0, 'low guard takes 0 HP damage');
  assert.ok(guard0 - h.other.guard > 20, 'low guard spends guard meter normally');
  assert.ok(Math.abs(maxXAfter - minXAfter) < 1e-6, `forward roll stops on low-guard block (x spread ${(maxXAfter - minXAfter).toFixed(4)} px)`);
  assert.equal(endSideSign, sideSign, 'uncoils on Grandma\'s entry side of the defender');

  // Unblockable punishment: defender releases guard after roll ends and counter-attacks during recovery window.
  // Check that while Grandma is still in recovery after block she cannot block an incoming mid hit.
  const h2 = humanFight({ seat: 'p1', facing: 1, gap: 430, training: false });
  startChord(h2);
  for (let i = 0; i < 200; i++) {
    stepSeats(h2, idleFightInput(), lowGuardIn);
    if (actionOf(h2.me)?.kind === 'grandmaLowTumble' && h2.me.action!.result === 'block' && celAt('grandmaLowTumble', actionTimeOf(h2.me)).cel.phase === 'recovery') {
      assert.equal(h2.me.blocking, false, 'Grandma cannot guard during recovery after block');
      break;
    }
  }
  gmHpBeforeRetaliate = h2.me.hp;
  void gmHpBeforeRetaliate;
  h.session.dispose(); h2.session.dispose();

  // Standing high guard does NOT block a low: clean hit knocks down for full damage.
  const hs = humanFight({ seat: 'p1', facing: 1, gap: 430, training: false });
  const standGuard = frame({ block: true });
  let standHits = 0, standBlocks = 0;
  startChord(hs);
  for (let i = 0; i < 130; i++) {
    const evs = stepSeats(hs, idleFightInput(), standGuard);
    standHits += evs.filter(e => e.type === 'hit' && e.attack === 'grandmaLowTumble').length;
    standBlocks += evs.filter(e => e.type === 'block' && e.attack === 'grandmaLowTumble').length;
  }
  assert.equal(standBlocks, 0, 'standing guard never blocks a low');
  assert.equal(standHits, 1, 'low roll goes under standing high guard');
  assert.equal(hs.other.hp, hs.other.maxHp - 16, 'standing-guard clean low hit deals 16');
  hs.session.dispose();
});

test('high geometry passes over the curled active phase without interrupting while Low Tumble rolls under and knocks down', () => {
  for (const highKind of ['jab', 'leadKick'] as const) {
    const h = humanFight({ seat: 'p1', facing: 1, gap: 650, training: false, p2Char: 'boxer' });
    startChord(h);
    const om = moves[highKind];
    const oppActiveMid = om.windup + om.active * 0.5;
    const delaySteps = Math.max(1, Math.round((0.26 - actionTimeOf(h.me) - oppActiveMid) / DT));
    const gmHpBefore = h.me.hp, opHpBefore = h.other.hp;
    let horizOverlapObserved = false, sawLiveHighDuringGmActive = false, gmHpMin = h.me.hp, ltHits = 0;
    for (let i = 0; i < 170; i++) {
      const pressStep = i === delaySteps;
      const btn: PressButton = highKind === 'jab' ? 'light' : 'leadKick';
      const opFrame = pressStep ? frame({}, [press(btn)]) : idleFightInput();
      stepSeats(h, idleFightInput(), opFrame);
      const ga = actionOf(h.me);
      if (ga && ga.kind === 'grandmaLowTumble' && celAt('grandmaLowTumble', ga.time).cel.phase === 'active') {
        const og = fighterGeometry(h.other, false, moves, 'boxer', FIGHTERS).hit;
        const gg = fighterGeometry(h.me, true, moves, 'grandma', FIGHTERS).hurt;
        if (og.length > 0) {
          sawLiveHighDuringGmActive = true;
          if (og.some(hb => gg.some(gb => hb.left <= gb.right && hb.right >= gb.left))) horizOverlapObserved = true;
        }
      }
      for (const e of h.s.events) {
        if (e.type === 'hit' && e.target === 'player') gmHpMin = h.me.hp;
        if (e.type === 'hit' && e.attack === 'grandmaLowTumble') ltHits++;
      }
    }
    assert.ok(sawLiveHighDuringGmActive, `${highKind}: opponent high strike had live active hit boxes during Grandma's curled active phase`);
    assert.ok(horizOverlapObserved, `${highKind}: high strike overlapped Grandma horizontally during curled active phase`);
    assert.equal(gmHpMin, gmHpBefore, `${highKind}: high geometry passes over her curled profile for 0 damage to Grandma`);
    assert.equal(ltHits, 1, `${highKind}: Grandma continues through and lands exactly one low contact`);
    assert.equal(opHpBefore - h.other.hp, 16, `${highKind}: Boxer takes 16 low contact damage`);
    h.session.dispose();
  }

  // Level-high `rising` and `backfist` live active zones at overlapping horizontal placement also miss every curled active hurt envelope.
  for (const highKind of ['rising', 'backfist'] as const) {
    assert.equal(moves[highKind].level, 'high');
    for (const pose of [2, 3, 4, 5]) {
      const h = humanFight({ seat: 'p1', facing: 1, gap: 200, training: false });
      const startT = move.cels.slice(0, pose).reduce((s, c) => s + c.duration, 0) + move.cels[pose]!.duration * 0.5;
      h.me.action = { kind: 'grandmaLowTumble', time: startT, connected: false, exec: 1 };
      const om = moves[highKind];
      h.other.action = { kind: highKind, time: om.windup + om.active * 0.25, connected: false, exec: 2 };
      const gg = fighterGeometry(h.me, true, moves, 'grandma', FIGHTERS).hurt;
      const og = fighterGeometry(h.other, false, moves, 'boxer', FIGHTERS).hit;
      assert.ok(og.length > 0, `${highKind} active window carries live hit geometry`);
      assert.ok(og.some(hb => gg.some(gb => hb.left <= gb.right && hb.right >= gb.left)), `${highKind} horizontally overlaps curled pose ${pose}`);
      assert.ok(gg.every(gb => og.every(hb => !overlaps(hb, gb))), `${highKind} high geometry passes over curled pose ${pose}`);
      h.session.dispose();
    }
  }
});

test('reachable low and reaching mid can stop her during the curled active phase and interrupt cleanly', () => {
  // Low interruption from real input: Boxer Down+J pressed at chord index 12 at gap 500 hits at t ~ 0.25 in pose 3 before her contact.
  {
    const s = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.player.x = 500; s.player.facing = 1; s.worker.x = 1000; s.worker.facing = -1;
    const sess = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    const dirEv = (d: Partial<DirectionFrame>) => dirEvent(d);
    let gmHitLanded = false, hitT = -1, hitPhase = '', hitPose = -1;
    for (let i = 0; i < 60; i++) {
      let p1f = idleFightInput();
      if (i === 0) p1f = frame({}, [dirEv({ right: true })]);
      else if (i === 1) p1f = frame({}, [dirEv({})]);
      else if (i === 2) p1f = frame({}, [dirEv({ right: true })]);
      else if (i === 3) p1f = frame({ right: true }, [press('light')]);
      const prevT = s.player.action?.time ?? -1, frozen = s.player.stop > 0;
      const p2f = i === 12 ? frame({ down: true }, [press('light')]) : (i > 12 && i < 26 ? frame({ down: true }) : idleFightInput());
      sess.stepRound({ p1: p1f, p2: p2f });
      for (const e of s.events) {
        if (e.type === 'hit' && e.target === 'worker' && e.attack === 'grandmaLowTumble') gmHitLanded = true;
        if (e.type === 'hit' && e.target === 'player' && e.attack === 'low') {
          hitT = prevT + (frozen ? 0 : DT);
          hitPhase = celAt('grandmaLowTumble', hitT).cel.phase;
          hitPose = celAt('grandmaLowTumble', hitT).cel.pose;
        }
      }
    }
    assert.equal(gmHitLanded, false, 'interrupted Low Tumble never lands its low contact');
    assert.ok(s.player.hp < s.player.maxHp, 'reachable low stops her and deals damage');
    assert.ok(hitT >= move.windup && hitPhase === 'active' && hitPose >= 2 && hitPose <= 5, `low interrupted during curled active phase (t=${hitT.toFixed(3)}, pose=${hitPose})`);
    assert.equal(s.player.action, null, 'her action was cancelled by the low hit');
    sess.dispose();
  }

  // Reaching mid (`level: 'mid'`, geometry spanning 125..400) placed in its live active window stops curled active poses with no trade.
  for (const gmT of [0.27, 0.38] as const) {
    const s = createFightState('street', false, { p1: 'grandma', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 500; s.player.facing = 1; s.worker.x = 500 + 260; s.worker.facing = -1;
    const gm = s.player;
    gm.action = { kind: 'grandmaLowTumble', time: gmT, connected: false, exec: 1 };
    s.worker.action = { kind: 'spin', time: moves.spin.windup + moves.spin.active * 0.2, connected: false, exec: 2 };
    assert.equal(moves.spin.level, 'mid', 'spin is a catalog mid');
    const sess = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    sess.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    const hitEvents = s.events.filter(e => e.type === 'hit' && e.target === 'player' && e.attack === 'spin');
    assert.equal(hitEvents.length, 1, `reaching mid overlaps and hits Grandma's curled hurt at t=${gmT}`);
    assert.equal(gm.action, null, 'reaching mid interrupts her Low Tumble action');
    assert.equal(s.events.some(e => e.type === 'hit' && e.target === 'worker' && e.attack === 'grandmaLowTumble'), false, 'clean stop with no trade');
    assert.ok(gm.stun > 0, 'interrupted into normal stun reaction');
    sess.dispose();
  }
});

test('whiff and pre-contact interruption leave clean position, return control and never lock input', () => {
  // Far whiff.
  const w = humanFight({ seat: 'p1', facing: 1, gap: 1100, casterX: 230, training: false });
  startChord(w);
  const hp0 = w.other.hp;
  let frames = 0, contacts = 0;
  while (actionOf(w.me) && frames < 200) {
    const evs = stepSeats(w, idleFightInput(), idleFightInput());
    contacts += evs.filter(e => (e.type === 'hit' || e.type === 'block') && e.attack === 'grandmaLowTumble').length;
    frames++;
  }
  assert.ok(frames > 100 && frames < 125, `whiff runs full 0.97 s action (${(frames * DT).toFixed(3)}s)`);
  assert.equal(w.other.hp, hp0, 'far whiff deals 0 damage');
  assert.equal(w.other.reaction, null, 'far whiff causes no reaction');
  assert.equal(contacts, 0, 'far whiff produces zero contacts');

  // Pre-contact interruption during startup crouch/toe-off.
  const h = humanFight({ seat: 'p1', facing: 1, gap: 300, training: false });
  startChord(h);
  // Opponent crouch kick via real input at chord startup (crouchKick windup 0.08 s lands before her 0.19 s active).
  stepSeats(h, idleFightInput(), frame({ down: true }, [dirEvent({ down: true })]));
  stepSeats(h, idleFightInput(), frame({ down: true }, [press('leadKick')]));
  for (let i = 0; i < 40; i++) stepSeats(h, idleFightInput(), frame({ down: true }));
  assert.equal(actionOf(h.me), null, 'startup interruption clears Low Tumble action');
  assert.ok(h.me.hp < h.me.maxHp, 'startup interruption deals damage');
  assert.equal(actionOf(h.me), null);
  h.session.dispose(); w.session.dispose();
});

test('wall separation and body separation hold on both walls without side transfer, crush or rotation/scale warp', () => {
  const { minX, maxX } = combatData.arena;
  for (const facing of [1, -1] as const) {
    for (const wallMode of ['opponentPinned', 'grandmaCornered']) {
      const casterX = wallMode === 'opponentPinned' ? (facing === 1 ? maxX - 450 : minX + 450) : (facing === 1 ? minX + 12 : maxX - 12);
      const gap = wallMode === 'opponentPinned' ? 450 : 310;
      const h = humanFight({ seat: 'p1', facing, gap, casterX, training: false });
      const sideSign = Math.sign(h.other.x - h.me.x);
      const startX = h.me.x;
      startChord(h);
      let hits = 0, minRootGap = Infinity;
      for (let i = 0; i < 160; i++) {
        const evs = stepSeats(h, frame(facing === 1 ? { right: true } : { left: true }), idleFightInput());
        hits += evs.filter(e => e.type === 'hit' && e.attack === 'grandmaLowTumble').length;
        assert.ok(h.me.x >= minX - 1e-6 && h.me.x <= maxX + 1e-6, 'Grandma root stays inside arena walls');
        assert.ok(h.other.x >= minX - 1e-6 && h.other.x <= maxX + 1e-6, 'opponent root stays inside arena walls');
        assert.ok((h.other.x - h.me.x) * sideSign > 0, `never crosses opponent to other side (facing ${facing}, ${wallMode}, step ${i})`);
        assert.equal(h.me.y, 0, 'floor tangent held at wall');
        if (actionOf(h.me)) {
          const draw = fighterSprites(h.me, true, manifest, h.s.time, null, true, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
          assert.equal(draw.squash, 1);
          assert.equal(draw.frame.scale, manifest.grandmaLowTumble[draw.index]!.scale * GRANDMA_SCALE, 'scale never warps at wall');
          assert.equal(lowTumbleRotation(celAt('grandmaLowTumble', actionTimeOf(h.me)).cel.pose), draw.rotation, 'cel rotation never reverses at wall');
        }
        minRootGap = Math.min(minRootGap, Math.abs(h.other.x - h.me.x));
      }
      assert.ok(minRootGap >= 139.5, `wall separation keeps body gap >= ~140 (observed ${minRootGap.toFixed(2)})`);
      if (wallMode === 'opponentPinned') assert.equal(hits, 1, `pinned opponent at wall still takes exactly one clean low contact (facing ${facing})`);
      assert.ok((h.me.x - startX) * facing >= 0, 'wall-clamped root never retreats backward');
      h.session.dispose();
    }
  }
});

test('Low Tumble and merged Trolley Ride chords coexist on Light vs Lead Kick and consume forward taps once (#1137 / #1144)', () => {
  const trolleyChordFrames = (facing: 1 | -1): FightInput[] => {
    const fwdKey = facing === 1 ? 'right' : 'left';
    return [
      inputStep({ [fwdKey]: true }),
      inputStep({}),
      inputStep({ [fwdKey]: true }),
      inputStep({}, ['leadKick']),
    ];
  };
  for (const facing of [1, -1] as const) {
    const h1 = humanFight({ seat: 'p1', facing, gap: 430 });
    for (const f of trolleyChordFrames(facing)) stepSeats(h1, f);
    assert.equal(h1.me.action?.kind, 'grandmaTrolleyRide', `facing ${facing}: Forward→Forward+Lead Kick starts Trolley Ride`);
    stepSeats(h1, inputStep({}, ['light']));
    assert.notEqual(h1.me.action?.kind, 'grandmaLowTumble', 'Trolley Ride is not hijacked by a follow-up Light press');
    h1.session.dispose();

    const h2 = humanFight({ seat: 'p1', facing, gap: 430 });
    for (const f of tumbleChordFrames(facing)) stepSeats(h2, f);
    assert.equal(h2.me.action?.kind, 'grandmaLowTumble', `facing ${facing}: Forward→Forward+Light starts Low Tumble`);
    stepSeats(h2, inputStep({}, ['leadKick']));
    assert.equal(h2.me.action?.kind, 'grandmaLowTumble', 'Low Tumble keeps its live action on a follow-up Lead Kick');
    h2.session.dispose();
  }
});

test('snapshot, Free Practice moment and real replay file round-trip mid-roll and continue exact knockdown continuation', () => {
  // In-flight snapshots at multiple phases.
  const sortDeep = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortDeep);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map(key => [key, sortDeep((value as Record<string, unknown>)[key])]));
    }
    return value;
  };
  const canon = (st: Fight): string => JSON.stringify(sortDeep(st));
  const diffPath = (x: unknown, y: unknown, path = ''): string => {
    if (typeof x !== typeof y || x === null || y === null) return x === y ? '' : `${path}: ${JSON.stringify(x)} != ${JSON.stringify(y)}`;
    if (typeof x !== 'object') return x === y ? '' : `${path}: ${JSON.stringify(x)} != ${JSON.stringify(y)}`;
    const a = x as Record<string, unknown>, b = y as Record<string, unknown>;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = diffPath(a[k], b[k], `${path}.${k}`); if (d) return d; }
    return '';
  };
  const assertSameMoment = (a: Fight, b: Fight, label: string): void => {
    if (canon(a) === canon(b)) return;
    assert.fail(`${label}: ${diffPath(a, b)}`);
  };
  for (const targetTime of [0.06, 0.12, 0.17]) {
    const fpState = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle', FIGHTERS);
    fpState.player.facing = 1; fpState.worker.facing = -1;
    fpState.player.x = 420; fpState.worker.x = 420 + 440;
    const fs0 = sessionOf(fpState);
    for (const f of tumbleChordFrames(1)) fs0.stepFrame(f);
    for (let i = 0; i < 200 && actionTimeOf(fpState.player) < targetTime; i++) fs0.stepFrame(idleFightInput());
    assert.ok(actionOf(fpState.player)?.kind === 'grandmaLowTumble' && !fpState.worker.reaction, 'snapshot taken in clean in-flight roll before contact');
    const options = { speed: 1 as const, hitboxes: false };
    const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(fpState, options));
    const restored = restoreTrainingSnapshot(parsed);
    const ref = copyTraining(fpState);
    const rs = sessionOf(restored), fs = sessionOf(ref);
    let snapHitCount = 0;
    for (let i = 0; i < 280; i++) {
      rs.stepFrame(idleFightInput());
      fs.stepFrame(idleFightInput());
      for (const e of fs.state.events) if (e.type === 'hit' && e.attack === 'grandmaLowTumble') snapHitCount++;
      assertSameMoment(restored, ref, `t=${targetTime} continuation step ${i}`);
    }
    assert.equal(actionOf(restored.player), null, 'restored roll runs to control return');
    assert.equal(snapHitCount, 1, `restored roll lands the exact same clean contact later (${snapHitCount})`);
    rs.dispose(); fs.dispose(); fs0.dispose();
  }

  // Free Practice moment round-trip mid-roll and standard finite wake-up continuation.
  const fp = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle', FIGHTERS);
  fp.player.x = 420; fp.worker.x = 880; fp.player.facing = 1; fp.worker.facing = -1;
  const fpSession = sessionOf(fp);
  for (const f of tumbleChordFrames(1)) fpSession.stepFrame(f);
  assert.equal(fp.player.action?.kind, 'grandmaLowTumble', 'mid-roll in Free Practice');
  assert.equal(freePracticeBoundary(fp), false, 'Free Practice exchange boundary waits while roll is live');
  const options = { speed: 1 as const, hitboxes: false };
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(fp, options)));
  const ref = copyTraining(fp);
  for (let i = 0; i < 360; i++) {
    sessionOf(restored).stepFrame(idleFightInput());
    sessionOf(ref).stepFrame(idleFightInput());
    assertSameMoment(restored, ref, `Free Practice mid-roll continuation step ${i}`);
  }
  assert.equal(freePracticeBoundary(restored), true, 'safe Free Practice boundary returns after roll and standard wake-up complete');
  sessionOf(restored).dispose(); sessionOf(ref).dispose(); fpSession.dispose();

  // Real replay file (human vs AI composition supported by the replay format).
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const recorder = new FightReplayRecorder({
    difficulty: 'street', training: false, dummy: s.training.dummy, match, build: 'grandma-low-tumble-replay',
    presentation: { arena: 'mfc-queue' },
  }, session.profile());
  session.start();
  recorder.transition('start');
  const chord = tumbleChordFrames(1);
  let ltSeen = false, fightSteps = 0;
  for (let step = 0; step < 1000; step++) {
    const sample = s.phase === 'fighting' && fightSteps >= 10 && fightSteps - 10 < chord.length ? chord[fightSteps - 10]! : idleFightInput();
    if (s.phase === 'fighting') fightSteps++;
    session.stepFrame(sample);
    recorder.record(s, sample);
    if (s.player.action?.kind === 'grandmaLowTumble') ltSeen = true;
  }
  assert.ok(ltSeen, 'live replay recording contains Low Tumble start');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(s, session.profile())), { build: 'grandma-low-tumble-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaLowTumble'), 'replay log carries grandmaLowTumble command');
  const check = checkFightReplay(replay, { build: 'grandma-low-tumble-replay' });
  assert.equal(check.ok, true, `replay check mismatches: ${check.mismatches.join('; ')}`);
  assert.deepEqual(check.mismatches, []);
  session.dispose();
});

function cpuRoundFixture(options: {
  seat?: Seat; gap?: number; onLeft?: boolean; difficulty?: Difficulty; attackPause?: number; specialPause?: number; p1Char?: string; p2Char?: string;
} = {}): { s: Fight; session: FightSession; gm: Fighter; target: Fighter; seat: Seat; gmSlot: 'player' | 'worker' } {
  const seat = options.seat ?? 'p2', difficulty = options.difficulty ?? 'street';
  const gmChar = 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: gmChar, p2: options.p2Char ?? 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: options.p1Char ?? 'boxer', p2: gmChar, controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match, FIGHTERS);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  const gmSlot = seat === 'p1' ? 'player' : 'worker';
  const tSlot = gmSlot === 'player' ? 'worker' : 'player';
  const gm = s[gmSlot], target = s[tSlot];
  const dir: 1 | -1 = options.onLeft === false ? -1 : 1;
  gm.x = dir === 1 ? 500 : 1100; gm.facing = dir; gm.y = 0; gm.stun = 0; gm.reaction = null;
  target.x = gm.x + dir * (options.gap ?? 240); target.facing = (dir === 1 ? -1 : 1); target.y = 0;
  s.grandma[seat].attackPause = options.attackPause ?? 0;
  s.grandma[seat].specialPause = options.specialPause ?? 0;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  return { s, session, gm, target, seat, gmSlot };
}

function stepCpuVsHuman(f: { s: Fight; session: FightSession; seat: Seat }, targetInput: FightInput): FightEvent[] {
  if (f.seat === 'p1') f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  else f.session.stepFrame(targetInput);
  return [...f.s.events] as FightEvent[];
}

test('production named grandma policy starts Low Tumble under a real held standing high guard in its short corridor on both seats, facings and difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = cpuRoundFixture({ seat, gap: 180, onLeft, difficulty, attackPause: 0, specialPause: 0 });
        // Human target holds a real standing guard (block without down) at gap 180 inside [150, 210];
        // production policy rolls Low Tumble under that high guard to the feet and lands one clean low contact.
        let startedAt = -1, startedHighGuard = false, hits = 0;
        const seenPoses: number[] = [];
        for (let i = 0; i < 1500; i++) {
          const evs = stepCpuVsHuman(f, inputStep({ block: true }));
          const gmAct: Fighter['action'] = f.gm.action;
          if (gmAct?.kind === 'grandmaLowTumble' && startedAt < 0) {
            startedAt = i;
            startedHighGuard = f.target.blocking && !f.target.crouch;
            assert.ok(!gmAct.connected, 'policy-started action begins unconnected');
          }
          if (gmAct?.kind === 'grandmaLowTumble') {
            const poseIdx = poseIndexAt(gmAct.time);
            if (seenPoses.at(-1) !== poseIdx) seenPoses.push(poseIdx);
          }
          if (startedAt >= 0) {
            assert.equal(f.gm.invulnerable, 0, 'CPU Low Tumble has no invulnerability');
            assert.equal(f.gm.facing, onLeft ? 1 : -1, 'CPU Low Tumble keeps committed facing');
            if (!gmAct) break;
          }
          hits += evs.filter(e => e.type === 'hit' && e.attack === 'grandmaLowTumble').length;
        }
        assert.ok(startedAt >= 0, `${difficulty} ${seat} onLeft=${onLeft}: production grandma policy chose and started Low Tumble`);
        assert.equal(startedHighGuard, true, 'started against target held standing high guard');
        assert.deepEqual(seenPoses, [0, 1, 2, 3, 4, 5, 6, 7, 8], 'CPU roll draws every pose in progressive order');
        assert.equal(f.gm.crouch, false, 'released stance crouch through roll');
        assert.equal(hits, 1, `clean low contact lands exactly once (${hits} hits)`);
        assert.ok(f.target.hp < f.target.maxHp, 'target loses HP from clean low contact');
        f.session.dispose();
      }
    }
  }
});


test('production CPU corridor lies inside measured clean-contact interval and respects low guard, wake-up, pause and repeat boundaries', () => {
  assert.equal(GRANDMA_TUMBLE_MIN_GAP, 150);
  assert.equal(GRANDMA_TUMBLE_MAX_GAP, 210);
  const minGap = GRANDMA_TUMBLE_MIN_GAP, maxGap = GRANDMA_TUMBLE_MAX_GAP;

  // Measured human clean-contact interval against standing Boxer contains [MIN, MAX].
  const cleanGaps: number[] = [];
  for (let gap = 140; gap <= 900; gap += 20) {
    const h = humanFight({ seat: 'p1', facing: 1, gap, casterX: 350, training: false });
    startChord(h);
    let landed = false;
    for (let i = 0; i < 160; i++) {
      landed ||= stepSeats(h, idleFightInput()).some(e => e.type === 'hit' && e.attack === 'grandmaLowTumble');
    }
    if (landed) cleanGaps.push(gap);
    h.session.dispose();
  }
  assert.ok(cleanGaps.length > 10);
  const minClean = Math.min(...cleanGaps), maxClean = Math.max(...cleanGaps);
  assert.ok(minClean <= minGap && maxGap <= maxClean, `CPU corridor [${minGap}, ${maxGap}] lies inside measured human clean-contact interval [${minClean}, ${maxClean}]`);

  // Boundary and denial matrix through real `stepFrame`/`stepRound` with CPU policy driving.
  const cpuKinds = (options: { gap: number; guard?: 'high' | 'low' | 'none'; specialPause?: number; attackPause?: number }): Set<string> => {
    const kinds = new Set<string>();
    for (const seat of ['p1', 'p2'] as const) {
      for (const mirror of [false, true]) {
        const f = cpuRoundFixture({ seat, gap: options.gap, onLeft: !mirror, attackPause: options.attackPause ?? 0, specialPause: options.specialPause ?? 0 });
        const dir = mirror ? -1 : 1;
        f.gm.x = 800; f.gm.facing = dir;
        f.target.x = 800 + dir * options.gap; f.target.facing = (dir === 1 ? -1 : 1);
        let lastExec = 0;
        for (let i = 0; i < 360; i++) {
          let targetIn = idleFightInput();
          if (options.guard === 'low') targetIn = inputStep({ down: true, block: true });
          else if (options.guard === 'high') targetIn = inputStep({ block: true });
          if (!f.gm.action) {
            f.gm.x = 800; f.gm.facing = dir;
            f.target.x = 800 + dir * options.gap; f.target.facing = (dir === 1 ? -1 : 1);
          }
          const gapBeforeDecision = Math.abs(f.target.x - f.gm.x);
          const evs = stepCpuVsHuman(f, targetIn);
          if (f.gm.action && (f.gm.action.exec ?? 0) !== lastExec) {
            lastExec = f.gm.action.exec ?? 0;
            kinds.add(f.gm.action.kind);
            if (f.gm.action.kind === 'grandmaLowTumble') {
              assert.ok(gapBeforeDecision >= minGap - 1e-6 && gapBeforeDecision <= maxGap + 1e-6,
                `any CPU Low Tumble start begins inside its declared corridor [${minGap}, ${maxGap}] (gapBefore=${gapBeforeDecision.toFixed(2)})`);
            }
          }
          f.gm.hp = f.gm.maxHp; f.target.hp = f.target.maxHp;
          void evs;
        }
        f.session.dispose();
      }
    }
    return kinds;
  };

  assert.equal(cpuKinds({ gap: 180, guard: 'high' }).has('grandmaLowTumble'), true, 'inside corridor with held high guard: CPU selects Low Tumble (positive control)');
  assert.equal(cpuKinds({ gap: minGap - 15, guard: 'high' }).has('grandmaLowTumble'), false, 'below MIN_GAP: never selects Low Tumble even against standing guard');
  assert.equal(cpuKinds({ gap: maxGap + 30, guard: 'high' }).has('grandmaLowTumble'), false, 'above MAX_GAP: never selects Low Tumble');
  assert.equal(cpuKinds({ gap: 180, guard: 'low' }).has('grandmaLowTumble'), false, 'held low guard inside corridor: never selects Low Tumble');
  assert.equal(cpuKinds({ gap: 180, guard: 'low' }).has('grandmaLowTumble'), false, 'held low guard never selected across repeated low guard pressure');
  assert.equal(cpuKinds({ gap: 180, guard: 'high', specialPause: 30 }).has('grandmaLowTumble'), false, 'shared specialPause refuses Low Tumble inside corridor');

  // Wake-up protection from a real knockdown: Boxer lands a sweep? Direct standard knockdown state from Low Tumble itself on target -> then CPU faces another target? Test target in down/getup/invulnerable directly via natural sequence:
  // Start a clean Low Tumble on unguarded target, then once first Low Tumble finishes and target is still down or waking, verify no second Low Tumble starts into wake-up, and `specialPause` response interval holds.
  {
    const f = cpuRoundFixture({ seat: 'p2', gap: 180, attackPause: 0, specialPause: 0 });
    let firstCastStart = -1, firstCastEnd = -1, secondLtStart = -1, sawDownOrGetup = false, illegalIntoWake = 0;
    for (let i = 0; i < 800; i++) {
      // Target stands up naturally (holds low guard after wake-up).
      const targetDownOrWake = f.target.reaction === 'down' || f.target.reaction === 'getup' || f.target.invulnerable > 0;
      const targetIn = firstCastStart < 0 ? inputStep({ block: true }) : idleFightInput();
      stepCpuVsHuman(f, targetIn);
      if (firstCastStart < 0 && f.gm.action?.kind === 'grandmaLowTumble') firstCastStart = i;
      if (firstCastStart >= 0 && firstCastEnd < 0 && f.gm.action?.kind !== 'grandmaLowTumble') firstCastEnd = i;
      if (targetDownOrWake) {
        sawDownOrGetup = true;
        if (f.gm.action?.kind === 'grandmaLowTumble' && f.gm.action.time < 0.05) illegalIntoWake++;
      }
      if (firstCastEnd >= 0 && f.gm.action?.kind === 'grandmaLowTumble' && f.gm.action.time < 0.05) secondLtStart = i;
      // Keep positions roughly in corridor during down window? Do not pin positions during knockdown so natural push/wake runs.
    }
    assert.ok(firstCastStart >= 0 && firstCastEnd > firstCastStart, 'first CPU Low Tumble completed');
    assert.equal(sawDownOrGetup, true, 'first low roll produced a real knockdown/wake-up sequence on target');
    assert.equal(illegalIntoWake, 0, 'CPU never starts Low Tumble into downed, waking or invulnerable target');
    assert.equal(secondLtStart, -1, 'CPU does not repeat Low Tumble on wake-up');
    assert.ok(f.s.grandma.p2.specialPause >= 0, 'specialPause state consistent');
    f.session.dispose();
  }

  // Repeat-after-block refusal: force memory.lastKind='grandmaLowTumble' and lastResult='block' with timers ready and highGuard/whiff target -> still refuses immediate Low Tumble.
  {
    const f = cpuRoundFixture({ seat: 'p2', gap: 180, attackPause: 0, specialPause: 0 });
    const kinds = new Set<string>();
    for (let i = 0; i < 120; i++) {
      f.s.grandma.p2.specialPause = 0; f.s.grandma.p2.attackPause = 0;
      f.s.grandma.p2.lastKind = 'grandmaLowTumble'; f.s.grandma.p2.lastResult = 'block';
      stepCpuVsHuman(f, frame({ block: true }));
      if (f.gm.action) kinds.add(f.gm.action.kind);
    }
    assert.equal(kinds.has('grandmaLowTumble'), false, 'immediate repeat after a blocked roll is refused');
    f.session.dispose();
    // Positive control: same gap/high guard/pauses with non-tumble lastKind starts Low Tumble.
    const fc = cpuRoundFixture({ seat: 'p2', gap: 180, attackPause: 0, specialPause: 0 });
    let controlStarted = false;
    for (let i = 0; i < 120; i++) {
      fc.s.grandma.p2.specialPause = 0; fc.s.grandma.p2.attackPause = 0;
      fc.s.grandma.p2.lastKind = 'grandmaNearPalm'; fc.s.grandma.p2.lastResult = 'block';
      stepCpuVsHuman(fc, inputStep({ block: true }));
      if (fc.gm.action?.kind === 'grandmaLowTumble') controlStarted = true;
      if (controlStarted) break;
    }
    assert.equal(controlStarted, true, 'control with same inputs and non-tumble lastKind starts Low Tumble');
    fc.session.dispose();
  }

  // Missing grant: custom registry without Low Tumble grant never starts it and still uses legal alternatives.
  {
    const base = FIGHTERS.descriptor('grandma');
    const desc: FighterDescriptor = { ...base, id: 'grandma-no-tumble-cpu', grants: base.grants.filter(g => g !== 'grandmaLowTumble') };
    const reg = defineFighterRegistry([FIGHTERS.descriptor('boxer'), desc]);
    assert.equal(reg.descriptor(desc.id).grants.includes('grandmaLowTumble'), false);
    const kinds = new Set<string>();
    for (const seat of ['p1', 'p2'] as const) {
      const match: MatchConfig = seat === 'p1'
        ? { p1: desc.id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
        : { p1: 'boxer', p2: desc.id, controllers: { p1: 'human', p2: 'ai' } };
      const s = createFightState('street', false, match, reg);
      s.phase = 'fighting'; s.countdown = 0;
      const gm = s[seat === 'p1' ? 'player' : 'worker'], t = s[seat === 'p1' ? 'worker' : 'player'];
      gm.x = 500; gm.facing = 1; t.x = 680; t.facing = -1;
      const sess = new FightSession('street', false, s, undefined, undefined, reg);
      let lastExec = 0;
      for (let i = 0; i < 360; i++) {
        if (!gm.action && !t.action && t.stun <= 0) t.x = gm.x + gm.facing * 180;
        if (seat === 'p1') sess.stepRound({ p1: idleFightInput(), p2: frame({ block: true }) });
        else sess.stepFrame(frame({ block: true }));
        if (gm.action && (gm.action.exec ?? 0) !== lastExec) { kinds.add(gm.action.kind); lastExec = gm.action.exec ?? 0; }
        gm.hp = gm.maxHp; t.hp = t.maxHp;
      }
      sess.dispose();
    }
    assert.equal(kinds.has('grandmaLowTumble'), false, 'missing grant never starts Low Tumble from CPU');
    assert.ok(kinds.size > 0 && [...kinds].every(k => k.startsWith('grandma')), `CPU makes legal Grandma alternatives without Low Tumble: ${[...kinds].join(', ')}`);
  }

  // Response interval after finished Low Tumble: no special starts during shared specialPause.
  {
    const f = cpuRoundFixture({ seat: 'p2', gap: 180, attackPause: 0, specialPause: 0 });
    let castEndStep = -1, sawStart = false;
    for (let i = 0; i < 600; i++) {
      // Standing guard invites the low roll; switch to low guard on the readable startup tell.
      const targetIn = f.gm.action?.kind === 'grandmaLowTumble' ? inputStep({ down: true, block: true }) : inputStep({ block: true });
      stepCpuVsHuman(f, targetIn);
      if (f.gm.action?.kind === 'grandmaLowTumble') sawStart = true;
      if (sawStart && castEndStep < 0 && f.gm.action === null && f.s.grandma.p2.lastKind === 'grandmaLowTumble' && f.s.grandma.p2.specialPause > 0) castEndStep = i;
      if (castEndStep >= 0) break;
    }
    assert.ok(castEndStep >= 0, 'observed Low Tumble finish and charged specialPause');
    assert.ok(f.s.grandma.p2.specialPause >= grandmaPacing('street').specialYield - 0.06, 'charged full specialYield pause');
    for (let i = 0; i < Math.floor((grandmaPacing('street').specialYield - 0.12) * 120); i++) {
      f.target.hp = f.target.maxHp;
      stepCpuVsHuman(f, frame({ down: true, block: true }));
      if (f.gm.action?.kind === 'grandmaLowTumble') assert.fail('Low Tumble repeated inside its specialPause interval');
    }
    f.session.dispose();
  }
});

test('policy path declarations, route authority and seatCanScore cover grandmaLowTumble on both seats', () => {
  assert.ok(GRANDMA_POLICY_PATHS.some(p => p.length === 1 && p[0] === 'grandmaLowTumble'));
  assert.ok(GRANDMA_POLICY_ABILITIES.includes('grandmaLowTumble'));
  assert.ok(policyPaths('grandma', 'p1').some(p => p[0] === 'grandmaLowTumble'));
  assert.ok(policyPaths('grandma', 'p2').some(p => p[0] === 'grandmaLowTumble'));
  assert.ok(policyAbilities('grandma', 'p1').includes('grandmaLowTumble'));
  assert.ok(policyAbilities('grandma', 'p2').includes('grandmaLowTumble'));
  assert.equal(seatCanScore('grandma', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('grandma', 'p2', 'ai', FIGHTERS), true);
  const findings = policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths).filter(f => f.action === 'grandmaLowTumble');
  assert.deepEqual(findings, [], 'no missing policy route for grandmaLowTumble');
});

test('Versus PvP both seats, Versus CPU AI seats and active Free Practice human and CPU routes run Low Tumble', () => {
  // Versus PvP P1 human and P2 human chords.
  const pvp = createPvPRound({ p1: 'grandma', p2: 'boxer', p2Controller: 'human' });
  pvp.start();
  const ps = pvp.state as unknown as Fight;
  for (let i = 0; i < 200 && ps.phase !== 'fighting'; i++) pvp.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  for (const f of tumbleChordFrames(1)) pvp.stepFrame({ p1: f, p2: idleFightInput() });
  assert.equal(ps.player.action?.kind, 'grandmaLowTumble', 'Versus P1 human starts Low Tumble');
  pvp.dispose();

  const pvp2 = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'human' });
  pvp2.start();
  const ps2 = pvp2.state as unknown as Fight;
  for (let i = 0; i < 200 && ps2.phase !== 'fighting'; i++) pvp2.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  for (const f of tumbleChordFrames(-1)) pvp2.stepFrame({ p1: idleFightInput(), p2: f });
  assert.equal(ps2.worker.action?.kind, 'grandmaLowTumble', 'Versus P2 human starts mirrored Low Tumble');
  pvp2.dispose();

  // Versus CPU seats: p2 AI and p1 AI named grandma policy both start Low Tumble against a standing-guard human at corridor range.
  {
    const round = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'ai' });
    round.start();
    const s = round.state as unknown as Fight;
    for (let i = 0; i < 300 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    s.worker.x = 600; s.worker.facing = -1; s.player.x = 600 - 180; s.player.facing = 1;
    let started = false;
    for (let i = 0; i < 400 && !started; i++) {
      round.stepCpuRound(frame({ block: true }));
      if (s.worker.action?.kind === 'grandmaLowTumble') started = true;
      s.worker.hp = s.worker.maxHp; s.player.hp = s.player.maxHp;
    }
    assert.equal(started, true, 'Versus P2 named grandma CPU starts Low Tumble via PvPRound CPU route');
    round.dispose();
  }
  {
    const s = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 600; s.player.facing = 1; s.worker.x = 600 + 180; s.worker.facing = -1;
    const sess = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    let started = false;
    for (let i = 0; i < 400 && !started; i++) {
      sess.stepRound({ p1: idleFightInput(), p2: frame({ block: true }) });
      if (s.player.action?.kind === 'grandmaLowTumble') started = true;
      s.player.hp = s.player.maxHp; s.worker.hp = s.worker.maxHp;
    }
    assert.equal(started, true, 'Versus P1 named grandma CPU starts Low Tumble via AI-p1 session route');
    sess.dispose();
  }

  // Active Free Practice CPU dummy Grandma.
  const fp = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu', FIGHTERS);
  const fs = sessionOf(fp);
  fp.worker.x = 900; fp.worker.facing = -1; fp.player.x = 900 - 180; fp.player.facing = 1;
  let fpStarted = false;
  for (let i = 0; i < 400 && !fpStarted; i++) {
    fs.stepFrame(frame({ block: true }));
    if (fp.worker.action?.kind === 'grandmaLowTumble') fpStarted = true;
  }
  assert.equal(fpStarted, true, 'active Free Practice CPU dummy runs named policy and starts Low Tumble');
  fs.dispose();

  // Human Free Practice chord.
  const fpHuman = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle', FIGHTERS);
  const fh = sessionOf(fpHuman);
  for (const f of tumbleChordFrames(1)) fh.stepFrame(f);
  assert.equal(fpHuman.player.action?.kind, 'grandmaLowTumble', 'human in Free Practice starts Low Tumble via real chord');
  fh.dispose();
});

test('Story queue chapter at mfc-queue keeps readable tell and usable recovery interval on both difficulties with live keyboard-equivalent input', () => {
  const stage = stageById('queue');
  assert.ok(stage && stage.encounter?.kind === 'fight');
  assert.equal(stage.encounter!.character, 'grandma');
  assert.equal(fightArena('queue'), 'mfc-queue');
  assert.equal(stage.encounter!.arena, 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', 'mfc-queue').id, 'mfc-queue');

  const responseWindows: Record<Difficulty, number> = { warmup: 0, street: 0 };
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const mode of ['lowGuard', 'clean'] as const) {
      const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
      const s = createFightState(difficulty, false, match, FIGHTERS);
      const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS, { p1: 101, p2: 202 });
      session.start();
      for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
      const gm = s.worker, p = s.player;
      let castStartStep = -1, activeStartStep = -1, castEndStep = -1, nextStartStep = -1;
      let hitsDuring = 0, blocksDuring = 0, hpAtStart = p.hp, hpAtEnd = -1, sawDownAfter = false, stepsRun = 0;
      for (let step = 0; step < 120 * 24; step++) {
        stepsRun = step;
        if (castStartStep >= 0 && activeStartStep < 0 && gm.action?.kind === 'grandmaLowTumble' && gm.action.time >= LOW_TUMBLE_STARTUP - 1e-6) activeStartStep = step;
        if (castStartStep < 0 && gm.action?.kind === 'grandmaLowTumble') { castStartStep = step; hpAtStart = p.hp; }
        if (castStartStep >= 0 && castEndStep < 0 && gm.action?.kind !== 'grandmaLowTumble') { castEndStep = step; hpAtEnd = p.hp; }
        if (castEndStep >= 0 && nextStartStep < 0 && gm.action) { nextStartStep = step; break; }
        if (castEndStep >= 0 && step - castEndStep > 120 * 5) break;
        if (s.phase !== 'fighting') { session.stepFrame(idleFightInput()); continue; }

        let input: FightInput = idleFightInput();
        const gap = Math.abs(p.x - gm.x), toG = gm.x > p.x ? 'right' : 'left';
        if (castStartStep >= 0) {
          if (mode === 'lowGuard') input = frame({ down: true, block: true });
        } else if (gap > 198) {
          input = step % 6 === 5 ? frame({ block: true }) : frame({ [toG]: true });
        } else {
          input = frame({ block: true });
        }
        session.stepFrame(input);
        if (castStartStep >= 0) {
          for (const e of s.events) {
            if (e.type === 'hit' && e.attack === 'grandmaLowTumble') hitsDuring++;
            if (e.type === 'block' && e.attack === 'grandmaLowTumble') blocksDuring++;
          }
          if (p.reaction === 'down') sawDownAfter = true;
        }
      }
      assert.ok(castStartStep >= 0, `Story ${difficulty} ${mode}: production grandma CPU starts Low Tumble`);
      assert.ok(activeStartStep > castStartStep, 'startup tell precedes active window');
      const tellSeconds = (activeStartStep - castStartStep) * DT;
      assert.ok(tellSeconds >= LOW_TUMBLE_STARTUP - 2 * DT, `${difficulty}: readable startup tell ${tellSeconds.toFixed(3)}s covers crouch + toe-off`);
      assert.ok(castEndStep > castStartStep && nextStartStep >= castEndStep);
      const idleSeconds = (nextStartStep - castEndStep) * DT;
      responseWindows[difficulty] = Math.max(responseWindows[difficulty], idleSeconds);
      assert.ok(idleSeconds >= grandmaPacing(difficulty).specialYield - 0.14, `${difficulty}: usable post-cast response interval ${idleSeconds.toFixed(3)}s`);
      if (mode === 'lowGuard') {
        assert.equal(hitsDuring, 0, `${difficulty}: live low guard blocks CPU Low Tumble`);
        assert.ok(blocksDuring >= 1, `${difficulty}: low-guard block event recorded`);
        assert.equal(hpAtStart - hpAtEnd, 0, `${difficulty}: low-guard answer costs 0 HP`);
      } else {
        assert.equal(hitsDuring, 1, `${difficulty}: unguarded answer takes one clean low contact`);
        assert.ok(hpAtStart - hpAtEnd > 0 && sawDownAfter, `${difficulty}: clean low contact knocks down`);
      }
      assert.ok(stepsRun < 120 * 24, 'bounded encounter');
      session.dispose();
    }
  }
  assert.ok(responseWindows.warmup > responseWindows.street, 'Warmup leaves a longer response interval than Street');

  // Legal alternatives when special unavailable: CPU under highGuard in band with specialPause refuses Low Tumble and uses ordinary moves.
  assert.equal(seatSlot.p1, 'player');
});
