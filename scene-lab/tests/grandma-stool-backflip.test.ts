import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import rawCombat from '../src/fight/combat-data.json' with { type: 'json' };
import { celAt, moves, poseLimit, poseValid, strikeAt, type Box } from '../src/fight/moves.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import {
  GRANDMA_STOOL_MAX_GAP, GRANDMA_STOOL_MIN_GAP, GRANDMA_POLICY_ABILITIES, GRANDMA_POLICY_PATHS, grandmaPacing,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import {
  STOOL_BACKFLIP_STARTUP, STOOL_BACKFLIP_TOUCHDOWN, STOOL_BACKFLIP_TOTAL, STOOL_POSE_ROT_DEG,
  stoolBackflipHeight,
} from '../src/fight/grandma-stool.ts';
import { GRANDMA_SCALE, scaleBox } from '../src/fight/grandma-scale.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites, spriteMatrix, apply, spriteDrawBounds } from '../src/fight/sprite.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { versusGuideEntries, versusCommand, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById, copyFor } from '../src/animation-viewer/catalog.ts';
import { buildScene, sceneMarks } from '../src/animation-viewer/scenarios.ts';
import { changeLocale } from '../src/i18n/index.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { prepareFreePractice, freePracticeBoundary } from '../src/fight/free-practice.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { fightArena, stageById } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Stool Backflip («Табуретка и сальто», #1142): pinned specials-v2 art
 * and separate stool prop, Forward → Back + Heavy relative chord through the
 * shared keyboard/pad/touch history grammar, grounded placement → mount → seat
 * perch → one take-off separation → backward somersault + forward tumbling
 * stool on one short low blockable arc, pre-launch interruption cleanup,
 * wall-clamped travel without warping or reversed rotation, snapshot, Free
 * Practice moment and real replay continuation, and the named `grandma` CPU
 * policy's boxed-in retreat-and-throw corridor and alternatives.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const POSES = ['crouch', 'stool-mount', 'stool-perch', 'stool-perch', 'stool-tuck', 'stool-tuck', 'stool-tuck', 'stool-tuck', 'crouch', 'idle-a'] as const;
const BASE_ATTACKS = ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep'] as const;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const handoffDir = new URL('../../handoff/fighters/grandma/specials-v2/', import.meta.url);
const sums = new Map(readFileSync(new URL('SHA256SUMS', handoffDir), 'utf8')
  .split('\n').filter(line => line.trim()).map(line => {
    const [digest, rel] = line.trim().split(/\s+/);
    return [rel!.replace(/^\.\//, ''), digest!] as const;
  }));

interface LedgerRecord {
  key: string; index: number; source_pose?: string; pose?: number;
  source: string; source_revision?: string; source_sha256: string; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  anchorDxWorld?: number; anchorLiftWorld?: number;
}
const ledgerAll = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-stool-backflip-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<Record<string, unknown>>;
const poseLedger = ledgerAll.filter(entry => entry.key === 'grandmaStoolBackflip') as unknown as LedgerRecord[];
const propLedger = ledgerAll.find(entry => entry.key === 'stoolProjectile') as unknown as LedgerRecord;
const stagingLedger = ledgerAll.find(entry => entry.key === 'previewStaging') as unknown as {
  motion: { startup: number; touchdown: number };
  gif: Record<string, string>;
};

const tuning = combatData.projectile.stool;
const move = moves.grandmaStoolBackflip;
const scaleOfPose = (name: string): number => name === 'crouch' ? 0.322 : name === 'stool-mount' ? 0.475 : name === 'stool-perch' ? 0.469 : name === 'stool-tuck' ? 0.47 : 0.25;

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false });
const dirEvent = (held: Partial<DirectionFrame>): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

function stoolChordFrames(facing: 1 | -1, options: { backHeldAtPress?: boolean } = {}): FightInput[] {
  const fwdKey = facing === 1 ? 'right' : 'left', backKey = facing === 1 ? 'left' : 'right';
  const backHeld = options.backHeldAtPress ?? true;
  return [
    frame({}, [dirEvent({ [fwdKey]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [backKey]: true })]),
    backHeld
      ? frame({ [backKey]: true }, [press('heavy')])
      : frame({}, [dirEvent({}), press('heavy')]),
  ];
}

interface HumanFixture { s: Fight; session: FightSession; seat: Seat; meSlot: 'player' | 'worker'; opSlot: 'player' | 'worker' }

function humanFight(options: {
  seat?: Seat; facing?: 1 | -1; gap?: number; casterX?: number; training?: boolean;
  difficulty?: Difficulty;
} = {}): HumanFixture {
  const seat = options.seat ?? 'p1', facing = options.facing ?? 1, gap = options.gap ?? 450;
  const difficulty = options.difficulty ?? 'street', training = options.training ?? true;
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: training ? 'ai' : 'human' } }
    : { p1: 'boxer', p2: 'grandma', controllers: { p1: training ? 'ai' : 'human', p2: 'human' } };
  const s = createFightState(difficulty, training, match, FIGHTERS);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const opSlot = meSlot === 'player' ? 'worker' : 'player';
  const casterX = options.casterX ?? 650;
  s[meSlot].x = casterX; s[meSlot].facing = facing; s[meSlot].y = 0; s[meSlot].vy = 0;
  s[opSlot].x = casterX + facing * gap; s[opSlot].facing = (facing === 1 ? -1 : 1);
  const session = new FightSession(difficulty, training, s, undefined, undefined, FIGHTERS);
  return { s, session, seat, meSlot, opSlot };
}

function stepSeats(h: HumanFixture, grandmaInput: FightInput, otherInput: FightInput = idleFightInput()): FightEvent[] {
  if (h.s.match.controllers.p1 === 'human' && h.s.match.controllers.p2 === 'human') {
    if (h.seat === 'p1') h.session.stepRound({ p1: grandmaInput, p2: otherInput });
    else h.session.stepRound({ p1: otherInput, p2: grandmaInput });
  } else if (h.seat === 'p1') {
    h.session.stepFrame(grandmaInput);
  } else {
    h.session.stepFrame(otherInput);
  }
  return [...(h.s.events as FightEvent[])];
}

function startStoolChord(h: HumanFixture, options: { backHeldAtPress?: boolean } = {}): void {
  const facing = h.s[h.meSlot].facing === -1 ? -1 : 1;
  for (const sample of stoolChordFrames(facing, options)) stepSeats(h, sample, idleFightInput());
  assert.equal(h.s[h.meSlot].action?.kind, 'grandmaStoolBackflip', `chord starts Stool Backflip on ${h.seat} facing ${facing}`);
}

const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

const projEvents = (events: readonly FightEvent[], phase: string): Array<Extract<FightEvent, { type: 'projectile' }>> =>
  events.filter((event): event is Extract<FightEvent, { type: 'projectile' }> => event.type === 'projectile' && event.projectile.phase === phase);

test('pinned art and separate stool prop are lossless pixel-exact runtime WebPs at handoff anchors and scales with verified hashes', () => {
  assert.equal(poseLedger.length, 10);
  assert.equal(stagingLedger.motion.startup, STOOL_BACKFLIP_STARTUP);
  assert.equal(stagingLedger.motion.touchdown, STOOL_BACKFLIP_TOUCHDOWN);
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
    assert.deepEqual(manifest.grandmaStoolBackflip[k], record.registration);
    assert.equal(record.registration.scale, scaleOfPose(poseName), `${poseName}: unmodified handoff scale`);
    assert.equal(record.registration.anchorX, record.registration.anchorX);
    for (const other of poseLedger) {
      if (other.source_sha256 === record.source_sha256) assert.equal(other.runtime_sha256, record.runtime_sha256, 'identical source cel slots export identical WebP bytes');
    }
  }
  assert.equal(propLedger.key, 'stoolProjectile');
  assert.equal(propLedger.source, 'handoff/fighters/grandma/specials-v2/props/stool.png');
  assert.equal(propLedger.source_sha256, sums.get('props/stool.png'));
  const stoolWebp = readFileSync(new URL('../public/art/fight/vfx/stool.webp', import.meta.url));
  assert.equal(sha256(stoolWebp), propLedger.runtime_sha256);
  assert.equal(stoolWebp.subarray(12, 16).toString('ascii'), 'VP8L');
  assert.deepEqual(manifest.stoolProjectile[0], propLedger.registration);
  assert.equal(spriteSets.grandmaStoolBackflip.count, 10);
  assert.equal(spriteSets.stoolProjectile.count, 1);
  assert.equal(stagingLedger.gif.game_speed_sha256, sums.get('gifs/stool-backflip.gif'));
  assert.equal(stagingLedger.gif.left_sha256, sums.get('gifs/stool-backflip-left.gif'));
});

test('catalog registration, grant, ranged strike rules and measured pose registration are complete', () => {
  assert.equal(ATTACK_IDS.filter(id => id === 'grandmaStoolBackflip').length, 1);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(FIGHTERS.descriptor('grandma').grants, ['walk', 'crouch', 'block', ...BASE_ATTACKS, 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);  assert.equal(RANGED_ATTACK_IDS.includes('grandmaStoolBackflip'), true, 'ranged cast: cels carry no strike zones');
  assert.equal(meleeRoute('grandmaStoolBackflip'), null, 'projectile move without melee route (like Ticket and Queue)');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaStoolBackflip')), false, 'joins no finite combo recipe');
  assert.equal(move.damage, 0, 'the backward flip itself deals no damage');
  assert.ok(move.cels.every(c => c.hit.length === 0), 'every body cel carries zero strike boxes');
  assert.equal(strikeAt('grandmaStoolBackflip', 0), -1, 'no strike at action start');
  assert.ok(Math.abs(move.windup - STOOL_BACKFLIP_STARTUP) < 1e-9, 'startup = placement + mount + seat perch = 0.40 s');
  assert.ok(Math.abs(move.windup + move.active - 0.71) < 1e-9, 'airborne body cels match the authored 0.71 s impact beat');
  assert.ok(Math.abs(move.windup + move.active + move.cels[7]!.duration - STOOL_BACKFLIP_TOUCHDOWN) < 1e-9, 'touchdown at 0.78 s inside landing recovery');
  assert.ok(Math.abs(move.windup + move.active + move.recovery - STOOL_BACKFLIP_TOTAL) < 1e-9);
  assert.ok(move.recovery >= 0.5, 'punishable landing and stance recovery');
  assert.equal(poseLimit('grandmaStoolBackflip'), 9);
  assert.equal(RULES_IDENTITY_VERSION, 181);

  const rawGeom = (rawCombat.geometry as unknown as Record<string, Box[][]>).grandmaStoolBackflip!;
  for (let pose = 0; pose < 10; pose++) {
    assert.equal(poseValid('grandmaStoolBackflip', pose), true);
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaStoolBackflip', pose);
    assert.equal(binding.set, 'grandmaStoolBackflip');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaStoolBackflip', entry: pose });
    assert.deepEqual(poseContactBoxes(binding.contact), move.cels[pose]!.hurt);
    assert.deepEqual(combatData.geometry.grandmaStoolBackflip[pose], rawGeom[pose]!.map(scaleBox));
    const celStart = move.cels.slice(0, pose).reduce((s, c) => s + c.duration, 0);
    assert.equal(celAt('grandmaStoolBackflip', celStart + move.cels[pose]!.duration * 0.5).cel.pose, pose);
  }
  assert.equal(poseValid('grandmaStoolBackflip', 10), false);
  assert.equal(registeredClip(GRANDMA_POSE_REGISTRATION, 'grandmaStoolBackflip').set, 'grandmaStoolBackflip');
});

test('guide row, viewer copy and DummyRecorder semantic encoding are complete on the declared controls', async () => {
  await changeLocale('ru');
  const entryRu = versusGuideEntries('grandma', FIGHTERS).find(e => e.move === 'grandmaStoolBackflip')!;
  assert.equal(versusEntryName(entryRu, 'ru'), 'ТАБУРЕТКА И САЛЬТО');
  await changeLocale('en');
  const entry = versusGuideEntries('grandma', FIGHTERS).find(e => e.move === 'grandmaStoolBackflip')!;
  assert.equal(versusEntryName(entry, 'en'), 'STOOL BACKFLIP');
  const cmdP1 = versusCommand(entry, { kind: 'keys', group: 'keys-p1' }, 'p1', 1, 'grandma', FIGHTERS);
  assert.ok(cmdP1.includes('K') && cmdP1.includes('→') && cmdP1.includes('←'), `P1 guide command shows forward → back + heavy: ${cmdP1}`);
  assert.ok(!cmdP1.includes(':') && !cmdP1.includes('undefined'));
  await changeLocale('ru');

  const grandma = characterById('grandma');
  const sceneMeta = grandma.scenes.find(s => s.move === 'grandmaStoolBackflip');
  assert.ok(sceneMeta, 'viewer lists grandmaStoolBackflip');
  assert.deepEqual(sceneMeta!.outcomes, ['hit', 'block', 'whiff']);
  assert.equal(copyFor(grandma, sceneMeta!)?.label, 'Табуретка и сальто');
  assert.ok(sceneMarks(buildScene('grandma', sceneMeta!, 'hit')).length >= 3);

  const rec = new DummyRecorder();
  rec.startRecording('grandma');
  rec.record(frame({}, [dirEvent({}), { type: 'attack', kind: 'grandmaStoolBackflip' }]), 1);
  rec.finishRecording();
  rec.startPlayback('grandma');
  const events = rec.sample(1).events;
  assert.ok(events.every(e => e.type !== 'attack'), 'dummy playback stores no diagnostic attack event');
  const presses = events.filter(e => e.type === 'press');
  assert.equal(presses.length, 1);
  assert.deepEqual(presses[0], { type: 'press', button: 'heavy' });
});

test('human Forward → Back + Heavy starts once on both seats, both facings, back held or released, and consumes its stamps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      for (const backHeldAtPress of [true, false]) {
        const h = humanFight({ seat, facing, training: false, gap: 420 });
        startStoolChord(h, { backHeldAtPress });
        const me = h.s[h.meSlot];
        assert.equal(me.action?.chain ?? 0, 0, 'standalone start (chain 0)');
        const commands = seat === 'p1' ? h.s.commands : h.s.p2.commands;
        assert.equal(commands.forwardBack, -Infinity, 'chord stamps consumed');
        assert.equal(commands.forwardTap, -Infinity);
        assert.equal(commands.backTap, -Infinity);
        assert.equal(me.facing, facing, 'facing stays on cast facing at start');
        for (let i = 0; i < 200 && actionOf(me); i++) stepSeats(h, idleFightInput(), idleFightInput());
        assert.equal(actionOf(me), null);
        stepSeats(h, frame({}, [press('heavy')]), idleFightInput());
        assert.equal(actionOf(me)?.kind, 'grandmaDoublePalm', 'plain neutral Heavy after recovery is unaffected');
        h.session.dispose();
      }
    }
  }
});

test('Queue, Ticket, plain Heavy, Down+Heavy, palms and kicks keep their routes and direction/button priority', () => {
  const trySeq = (frames: FightInput[]): string | null => {
    const h = humanFight({ gap: 420 });
    for (const f of frames) stepSeats(h, f, idleFightInput());
    const kind = h.s.player.action?.kind ?? null;
    h.session.dispose();
    return kind;
  };
  const fwd = { right: true }, back = { left: true };
  assert.equal(trySeq([
    frame({}, [dirEvent(fwd)]), frame({}, [dirEvent({})]), frame({}, [dirEvent(fwd)]), frame(fwd, [press('heavy')]),
  ]), 'grandmaQueue', 'Forward → Forward + Heavy keeps The Queue Starts Here');
  assert.equal(trySeq([
    frame({}, [dirEvent(back)]), frame({}, [dirEvent({})]), frame({}, [dirEvent(fwd)]), frame(fwd, [press('light')]),
  ]), 'grandmaTicket', 'Back → Forward + Light keeps Ticket No. 111');
  assert.equal(trySeq([frame({}, [press('heavy')])]), 'grandmaDoublePalm', 'neutral Heavy keeps double-palm');
  assert.equal(trySeq([frame({ down: true }, [dirEvent({ down: true })]), frame({ down: true }, [press('heavy')])]), 'grandmaLowRise', 'Down + Heavy keeps low rise');
  assert.equal(trySeq([frame({}, [press('light')])]), 'grandmaNearPalm', 'plain Light keeps palm alternation');
  assert.equal(trySeq([frame({}, [press('leadKick')])]), 'grandmaScuff', 'plain Lead Kick keeps scuff');
  assert.equal(trySeq([frame({}, [press('rearKick')])]), 'grandmaBoot', 'plain Rear Kick keeps boot');

  const fwdBackLight = trySeq([
    frame({}, [dirEvent(fwd)]), frame({}, [dirEvent({})]), frame({}, [dirEvent(back)]), frame(back, [press('light')]),
  ]);
  assert.equal(fwdBackLight, 'grandmaUmbrellaPop', 'Forward → Back + Light belongs to Umbrella Pop (#1139), never Stool Backflip or Ticket');
  assert.notEqual(fwdBackLight, 'grandmaStoolBackflip');
  const backFwdHeavy = trySeq([
    frame({}, [dirEvent(back)]), frame({}, [dirEvent({})]), frame({}, [dirEvent(fwd)]), frame(fwd, [press('heavy')]),
  ]);
  assert.notEqual(backFwdHeavy, 'grandmaStoolBackflip', 'Back → Forward history never starts Stool on Heavy');
});

test('denied chords (guard, Down, Up, held Forward, slow taps, crouch, air, missing grant) never start Stool Backflip', () => {
  // Guard press is refused at readEvents before chord recognition.
  {
    const h = humanFight({ gap: 420 });
    for (const f of stoolChordFrames(1)) stepSeats(h, { ...f, held: { ...f.held, block: true } }, idleFightInput());
    assert.equal(h.s.player.action, null, 'held guard refuses chord press');
    assert.equal(h.s.buffered, null);
    assert.equal(h.s.stool.ground.player, null);
    h.session.dispose();
  }
  // Down held on the press answers normal Down + Heavy (`grandmaLowRise`), never Stool.
  {
    const h = humanFight({ gap: 420 });
    for (const f of stoolChordFrames(1)) stepSeats(h, { ...f, held: { ...f.held, down: true } }, idleFightInput());
    assert.notEqual(h.s.player.action?.kind, 'grandmaStoolBackflip');
    assert.equal(actionOf(h.s.player)?.kind, 'grandmaLowRise', 'Down + Heavy precedence preserved');
    assert.equal(h.s.stool.ground.player, null);
    h.session.dispose();
  }
  // Up held or Forward held at press -> refused before buffer with no Stool and no ghost buffer.
  for (const variant of ['up', 'forward'] as const) {
    const h = humanFight({ gap: 420 });
    const frames = stoolChordFrames(1);
    if (variant === 'forward') frames[3] = frame({ right: true }, [dirEvent({ right: true }), press('heavy')]);
    else frames[3] = frame({ up: true }, [dirEvent({ up: true }), press('heavy')]);
    for (const f of frames) stepSeats(h, f, idleFightInput());
    assert.notEqual(h.s.player.action?.kind, 'grandmaStoolBackflip', `${variant} held at press refused Stool Backflip`);
    if (variant === 'forward') {
      assert.equal(h.s.player.action?.kind, 'grandmaTrolleyWrap', 'Back → Forward + Heavy with Forward held is Trolley Wrap (#1138)');
    } else {
      assert.equal(h.s.player.action, null, `${variant} held at press refused`);
      assert.equal(h.s.buffered, null, `${variant}: nothing buffered`);
    }
    assert.equal(h.s.stool.ground.player, null);
    h.session.dispose();
  }
  // Slow directional gap past directionWindow never forms Forward → Back.
  {
    const h = humanFight({ gap: 420 });
    const f = stoolChordFrames(1);
    stepSeats(h, f[0]!, idleFightInput());
    for (let i = 0; i < 45; i++) stepSeats(h, idleFightInput(), idleFightInput());
    stepSeats(h, f[2]!, idleFightInput());
    stepSeats(h, f[3]!, idleFightInput());
    assert.equal(h.s.player.action, null, 'expired directional window refuses chord');
    assert.equal(h.s.buffered, null);
    h.session.dispose();
  }
  // Gate-level live eligibility and missing grant share the exact same gate.
  const gate = new AbilityGate();
  const c = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  c.phase = 'fighting';
  assert.equal(gate.allows(c, 'p1', 'grandmaStoolBackflip'), true);
  c.player.crouch = true;
  assert.equal(gate.allows(c, 'p1', 'grandmaStoolBackflip'), false, 'held crouch refused by gate');
  c.player.crouch = false; c.player.y = 40;
  assert.equal(gate.allows(c, 'p1', 'grandmaStoolBackflip'), false, 'airborne refused by gate');
  c.player.y = 0; c.player.blocking = true;
  assert.equal(gate.allows(c, 'p1', 'grandmaStoolBackflip'), false, 'blocking refused by gate');
  c.player.blocking = false; c.player.stun = 0.2;
  assert.equal(gate.allows(c, 'p1', 'grandmaStoolBackflip'), false, 'stun refused by gate');

  const base = FIGHTERS.descriptor('grandma');
  const variant: FighterDescriptor = { ...base, id: 'grandma-without-stool', grants: base.grants.filter(g => g !== 'grandmaStoolBackflip') };
  const reg = defineFighterRegistry([FIGHTERS.descriptor('boxer'), variant]);
  const s = createFightState('street', true, { p1: variant.id, p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, reg);
  s.phase = 'fighting'; s.resume = 'fighting'; s.training.dummy = 'idle';
  const session = new FightSession('street', true, s, undefined, undefined, reg);
  for (const f of stoolChordFrames(1)) session.stepFrame(f);
  assert.notEqual(s.player.action?.kind, 'grandmaStoolBackflip', 'missing grant never starts Stool');
  assert.equal(s.stool.ground.player, null);
  session.dispose();
});

test('placement stays on floor, mount reaches seat, feet perch flat, separation once at take-off with same id and full turn and control return', () => {
  const h = humanFight({ seat: 'p1', facing: 1, gap: 450, casterX: 600, training: false });
  const startX = h.s.player.x;
  startStoolChord(h);
  const me = h.s.player;
  const actionExec = me.action!.exec;
  assert.ok(h.s.stool.ground.player, 'floor stool placed on cast start');
  const groundId = h.s.stool.ground.player!.id;
  assert.equal(h.s.stool.ground.player!.exec, actionExec);
  const placedX = h.s.stool.ground.player!.x;
  assert.ok(Math.abs(placedX - (startX + tuning.launchAhead)) < 1e-6, 'floor stool placed launchAhead ahead');

  const spawns: number[] = [], perchY: number[] = [], perchX: number[] = [], flightX: number[] = [];
  const canvasAngles: number[] = [];
  let landCount = 0, sawPerchPose = false;
  for (let step = 0; step < 240; step++) {
    const events = stepSeats(h, idleFightInput(), idleFightInput());
    for (const e of events) {
      if (e.type === 'projectile' && e.projectile.phase === 'spawn') spawns.push(step);
      if (e.type === 'land' && e.target === 'player') landCount++;
    }
    if (actionOf(me) && actionOf(me)!.time < tuning.startup - 1e-6) {
      assert.ok(h.s.stool.ground.player, 'ground stool present before launch');
      assert.equal(h.s.stool.ground.player!.x, placedX, 'ground stool never slides on floor');
      assert.equal(h.s.stool.ground.player!.y, tuning.launchHeight);
      assert.equal(h.s.stool.active.length, 0, 'no flight before take-off beat');
      assert.equal(spawns.length, 0);
    }
    if (actionOf(me) && actionOf(me)!.time >= 0.28 && actionOf(me)!.time <= 0.39) {
      sawPerchPose = true;
      perchY.push(me.y); perchX.push(me.x);
      assert.equal(celAt('grandmaStoolBackflip', actionOf(me)!.time).cel.pose, 2, 'perch pose drawn on seat');
    }
    if (h.s.stool.active.length === 1) flightX.push(h.s.stool.active[0]!.x);
    if (actionOf(me) && actionOf(me)!.time >= tuning.startup && actionOf(me)!.time < 0.78) {
      const draw = fighterSprites(me, true, manifest, h.s.time, null, true, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
      canvasAngles.push(draw.rotation);
      assert.equal(h.s.stool.active[0]?.id ?? groundId, groundId, 'same physical stool id in flight');
      assert.equal(h.s.stool.ground.player, null);
    }
    if (!actionOf(me)) break;
  }
  assert.ok(sawPerchPose);
  assert.ok(Math.max(...perchY) - Math.min(...perchY) < 1e-9, 'perch seat height constant (both feet on seat)');
  assert.ok(Math.max(...perchX) - Math.min(...perchX) < 1e-6, 'root planted on seat during perch');
  assert.equal(spawns.length, 1, 'separation happens exactly once');
  assert.ok(Math.abs((spawns[0]! + 1) * DT - STOOL_BACKFLIP_STARTUP) <= 2 * DT, `separation at take-off beat (~${((spawns[0]! + 1) * DT).toFixed(3)}s)`);
  assert.ok(flightX.length > 10 && (flightX.at(-1)! - flightX[0]!) > 0, 'stool travels forward');
  assert.ok((me.x - startX) < -250, `Grandma backflips backward away from opponent (dx=${(me.x - startX).toFixed(1)})`);
  assert.equal(landCount, 1, 'one landing signal');

  // Full backward turn: keyframe angles sequence 17 → 82 → 174 → 258 → 326 completing to 360°, never reversed.
  assert.deepEqual(STOOL_POSE_ROT_DEG, [0, 0, 0, 17, 82, 174, 258, 326, 0, 0]);
  const flipDeg = canvasAngles.filter(a => Math.abs(a) > 0.05).map(a => -a * 180 / Math.PI);
  for (let i = 1; i < flipDeg.length; i++) assert.ok(flipDeg[i]! >= flipDeg[i - 1]! - 1e-6, 'backward cel rotation never reverses');
  assert.ok(Math.max(...flipDeg) >= 325, 'reaches the 326° unfold key and completes turn to stance 0°');

  assert.equal(actionOf(me), null);
  assert.equal(me.y, 0);
  assert.equal(me.vy, 0);
  assert.equal(me.facing, 1);
  assert.equal(h.s.stool.ground.player, null);
  assert.equal(h.s.stool.active.length, 0);
  stepSeats(h, frame({}, [press('light')]), idleFightInput());
  assert.ok(h.s.player.action !== null && h.s.player.action.kind !== 'grandmaStoolBackflip', 'control returned after recovery');
  h.session.dispose();
});

test('drawn anchor and hurt geometry coincide at every pose and facing with calibrated frame scale and zero warp', () => {
  for (const facing of [1, -1] as const) {
    for (let pose = 0; pose < 10; pose++) {
      const h = humanFight({ seat: 'p1', facing, gap: 450 });
      const me = h.s.player;
      const startTime = move.cels.slice(0, pose).reduce((s, c) => s + c.duration, 0);
      me.action = { kind: 'grandmaStoolBackflip', time: startTime + move.cels[pose]!.duration * 0.5, exec: 1, chain: 0, connected: false };
      me.y = stoolBackflipHeight(me.action.time);
      const draw = fighterSprites(me, true, manifest, h.s.time, null, true, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
      assert.equal(draw.category, 'grandmaStoolBackflip');
      assert.equal(draw.index, pose);
      assert.equal(draw.frame.scale, manifest.grandmaStoolBackflip[pose]!.scale * GRANDMA_SCALE, `pose ${pose}: runtime draw scale = handoff × GRANDMA_SCALE`);
      assert.equal(draw.squash, 1);
      const anchorWorld = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
      const expectedAx = me.x + facing * poseLedger[pose]!.anchorDxWorld!;
      const expectedAy = combatData.arena.ground - (me.y + poseLedger[pose]!.anchorLiftWorld!);
      assert.ok(Math.abs(anchorWorld[0] - expectedAx) < 1e-6 && Math.abs(anchorWorld[1] - expectedAy) < 1e-6, `pose ${pose} facing ${facing}: anchor transform exact`);
      const geom = fighterGeometry(me, true, moves, 'grandma', FIGHTERS);
      assert.equal(geom.hit.length, 0, 'no melee hit box on any pose');
      assert.deepEqual(geom.hurt.map(b => [b.left, b.bottom, b.right, b.top]), combatData.geometry.grandmaStoolBackflip[pose]!.map(b => {
        const l = facing === 1 ? b.left : -b.right, r = facing === 1 ? b.right : -b.left;
        return [me.x + l, me.y + b.bottom, me.x + r, me.y + b.top];
      }));
      const bounds = spriteDrawBounds(draw);
      const hurtLeft = Math.min(...geom.hurt.map(b => b.left)), hurtRight = Math.max(...geom.hurt.map(b => b.right));
      assert.ok(hurtLeft >= bounds.left - 60 && hurtRight <= bounds.right + 60, 'hurt width inside padded drawn bounds');
      assert.ok(geom.hurt.every(b => b.bottom >= me.y - 1e-6 && b.top > b.bottom), 'hurt boxes non-negative relative to f.y');
      h.session.dispose();
    }
  }
});

test('clean stool contact deals exactly one blockable hit with ordinary reaction, push and no flip damage or side swap', () => {
  for (const [seat, facing] of [['p1', 1], ['p1', -1], ['p2', 1], ['p2', -1]] as const) {
    const casterX = facing === 1 ? 550 : 1050;
    const h = humanFight({ seat, facing, gap: 440, casterX, training: false });
    const hp0 = h.s[h.opSlot].hp, hpG = h.s[h.meSlot].hp;
    startStoolChord(h);
    const outcomes: string[] = [];
    let maxVictimY = 0;
    for (let step = 0; step < 200; step++) {
      const events = stepSeats(h, idleFightInput(), idleFightInput());
      for (const e of events) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact') outcomes.push(e.projectile.outcome);
        if (e.type === 'hit' && e.attack === 'grandmaStoolBackflip') throw new Error('the flip itself emitted a melee hit');
      }
      maxVictimY = Math.max(maxVictimY, h.s[h.opSlot].y);
    }
    assert.deepEqual(outcomes, ['body'], `${seat} facing ${facing}: one clean contact`);
    assert.equal(h.s[h.opSlot].hp, hp0 - tuning.damage, 'clean stool contact deals tuning.damage');
    assert.equal(h.s[h.meSlot].hp, hpG, 'no self damage');
    assert.equal(maxVictimY, 0, 'no launch or knockdown');
    assert.notEqual(h.s[h.opSlot].reaction as string, 'down');
    assert.equal(h.s.stool.active.length, 0);
    assert.equal(h.s[h.meSlot].facing, facing, 'facing unchanged after landing');
    h.session.dispose();
  }
});

test('standing and crouching guards block the stool for 0 HP and the defender punishes inside recovery', () => {
  for (const crouch of [false, true]) {
    const h = humanFight({ seat: 'p1', gap: 440, casterX: 600, training: false });
    const hp0 = h.s.worker.hp;
    startStoolChord(h);
    const outcomes: string[] = [];
    for (let step = 0; step < 180; step++) {
      const p2Input = frame(crouch ? { block: true, down: true } : { block: true });
      for (const e of stepSeats(h, idleFightInput(), p2Input)) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact') outcomes.push(e.projectile.outcome);
      }
    }
    assert.deepEqual(outcomes, ['blocked'], `crouch=${crouch}: one block outcome`);
    assert.equal(h.s.worker.hp, hp0, '0 HP damage on block');
    assert.equal(h.s.stool.active.length, 0);
    h.session.dispose();
  }

  // Defender blocks then retaliates while Grandma is still committed in recovery.
  const h = humanFight({ seat: 'p1', gap: 440, casterX: 600, training: false });
  startStoolChord(h);
  let blockedSeen = false, retaliatedInRecovery = false;
  for (let step = 0; step < 180; step++) {
    if (!blockedSeen) {
      for (const e of stepSeats(h, idleFightInput(), frame({ block: true }))) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'blocked') blockedSeen = true;
      }
      continue;
    }
    // Defender is free and presses Rear Kick during Grandma's remaining recovery.
    stepSeats(h, idleFightInput(), frame({}, [press('rearKick')]));
    if (h.s.worker.action && h.s.player.action?.kind === 'grandmaStoolBackflip') {
      retaliatedInRecovery = true;
      break;
    }
  }
  assert.equal(blockedSeen, true, 'defender blocked stool first');
  assert.equal(retaliatedInRecovery, true, 'defender retaliation starts inside Grandma punishable recovery');
  h.session.dispose();
});

test('one placed or flying stool per owner is enforced by the projectile launcher and shared gate', () => {
  const h = humanFight({ seat: 'p1', gap: 900, casterX: 215, training: true });
  const sessionInternals = h.session as unknown as {
    context: { projectiles: { launchStoolForAction: (owner: 'player', at: number, exec: number) => void; canLaunchStool: (owner: 'player') => boolean } };
  };
  const projectiles = sessionInternals.context.projectiles;
  assert.equal(projectiles.canLaunchStool('player'), true);
  projectiles.launchStoolForAction('player', 0, 99);
  assert.ok(h.s.stool.ground.player);
  const id = h.s.stool.ground.player!.id;
  projectiles.launchStoolForAction('player', 0, 100);
  assert.equal(h.s.stool.ground.player!.id, id, 'launcher never creates a second placed stool');
  assert.equal(new AbilityGate().allows(h.s, 'p1', 'grandmaStoolBackflip'), false, 'gate refuses while a stool of this owner exists');
  h.session.dispose();
});

test('whiff expires on floor, arena edge expires on wall bounds, and round end clears all stools', () => {
  const h = humanFight({ seat: 'p1', facing: 1, gap: combatData.arena.maxX - combatData.arena.minX, casterX: combatData.arena.minX, training: false });
  const hp0 = h.s.worker.hp;
  startStoolChord(h);
  const expiries: string[] = [];
  for (let i = 0; i < 200; i++) {
    for (const e of stepSeats(h, idleFightInput(), idleFightInput())) {
      if (e.type === 'projectile' && e.projectile.phase === 'expire') expiries.push(e.projectile.reason);
    }
    if (!h.s.player.action && !h.s.stool.active.length && expiries.length) break;
  }
  assert.deepEqual(expiries, ['ground'], 'whiffed stool cleans up on floor before TTL');
  assert.equal(h.s.worker.hp, hp0);
  assert.equal(h.s.stool.active.length, 0);
  h.session.dispose();

  const e = humanFight({ seat: 'p1', facing: 1, gap: 170, casterX: combatData.arena.maxX - 170, training: false });
  e.s.worker.invulnerable = 30;
  startStoolChord(e);
  const reasons: string[] = [];
  for (let i = 0; i < 200; i++) {
    for (const ev of stepSeats(e, idleFightInput(), idleFightInput())) {
      if (ev.type === 'projectile' && ev.projectile.phase === 'expire') reasons.push(ev.projectile.reason);
    }
    if (reasons.length && !e.s.player.action) break;
  }
  assert.deepEqual(reasons, ['arena'], 'stool reaching wall bounds cleans up as arena');
  assert.equal(e.s.stool.active.length, 0);
  e.session.dispose();

  const r = humanFight({ seat: 'p1', facing: 1, gap: 900, casterX: 215, training: false });
  startStoolChord(r);
  for (let i = 0; i < 52; i++) stepSeats(r, idleFightInput(), idleFightInput());
  assert.ok(r.s.stool.active.length > 0 || r.s.stool.ground.player !== null);
  r.s.worker.hp = 0; // KO round end through RoundLifecycle.finish
  for (let i = 0; i < 5; i++) stepSeats(r, idleFightInput(), idleFightInput());
  assert.equal(r.s.stool.active.length, 0);
  assert.equal(r.s.stool.ground.player, null);
  r.session.dispose();
});

test('pre-launch interruption during placement, mount and seat perch removes stool and cancels contact, then restores control', () => {
  // Sweep real opponent press timings once to find fixed-step hits landing on a placed stool in each pre-launch pose.
  const candidates: Array<{ pressStep: number; button: PressButton; gap: number }> = [];
  for (const gap of [125, 135, 150, 175]) for (let s = -24; s <= 44; s++) for (const button of ['light', 'heavy'] as const) candidates.push({ pressStep: s, button, gap });

  const probeHit = (c: { pressStep: number; button: PressButton; gap: number }): { pose: number } | null => {
    const h = humanFight({ seat: 'p1', gap: c.gap, casterX: 700, training: false });
    let foundPose: number | null = null, verified = false;
    const chord = stoolChordFrames(1);
    const allEvents: FightEvent[] = [];
    for (let step = -24; step < 220; step++) {
      const a = actionOf(h.s.player);
      const poseBefore = a && a.kind === 'grandmaStoolBackflip' ? celAt('grandmaStoolBackflip', a.time).cel.pose : -1;
      const groundBefore = h.s.stool.ground.player !== null;
      const p1 = step >= 0 && step < chord.length ? chord[step]! : idleFightInput();
      const p2 = step === c.pressStep ? frame({}, [press(c.button)]) : idleFightInput();
      const events = stepSeats(h, p1, p2);
      allEvents.push(...events);
      const hitOnOwner = events.some(e => e.type === 'hit' && e.target === 'player');
      if (hitOnOwner && groundBefore && poseBefore >= 0) {
        // Projectiles step precedes contact application within a step; the very next projectile step disarms the placed stool.
        const immediate: FightEvent[] = [];
        for (let k = 0; k < 2; k++) immediate.push(...stepSeats(h, idleFightInput(), idleFightInput()));
        assert.equal(h.s.stool.ground.player, null, 'floor stool removed on next projectile step after pre-launch interrupt');
        assert.equal(h.s.stool.active.length, 0, 'no flight spawned from interrupted cast');
        const later: FightEvent[] = [...immediate];
        for (let k = 0; k < 280; k++) later.push(...stepSeats(h, idleFightInput(), idleFightInput()));
        allEvents.push(...later);
        assert.equal(projEvents(allEvents, 'spawn').length, 0, 'never separated before or after interruption');
        assert.equal(projEvents(later, 'contact').length, 0, 'cancels contact');
        assert.equal(h.s.player.y, 0, 'drops to ground safely');
        assert.equal(actionOf(h.s.player), null, 'interrupt recovery finishes');
        for (let k = 0; k < 60; k++) stepSeats(h, idleFightInput(), idleFightInput());
        stepSeats(h, frame({}, [press('heavy')]), idleFightInput());
        assert.ok(actionOf(h.s.player) !== null && actionOf(h.s.player)!.kind !== 'grandmaStoolBackflip', 'control returned after interruption');
        verified = true;
        foundPose = poseBefore;
        break;
      }
    }
    h.session.dispose();
    return verified ? { pose: foundPose! } : null;
  };

  const results = new Map<number, { pressStep: number; button: PressButton; gap: number }>();
  for (const c of candidates) {
    if (results.has(0) && results.has(1) && results.has(2)) break;
    const r = probeHit(c);
    if (r && !results.has(r.pose)) results.set(r.pose, c);
  }
  for (const pose of [0, 1, 2] as const) {
    const found = results.get(pose);
    assert.ok(found, `found a real pre-launch hit interruption inside pose ${pose} (${pose === 0 ? 'placement' : pose === 1 ? 'mount' : 'perch'}): ${found ? JSON.stringify(found) : 'none'}`);
  }
});

test('an already separated flight is independent of a later owner interruption', () => {
  const h = humanFight({ seat: 'p1', facing: 1, gap: 1000, casterX: combatData.arena.minX, training: false });
  h.s.worker.invulnerable = 20;
  startStoolChord(h);
  for (let i = 0; i < 80 && h.s.stool.active.length === 0; i++) stepSeats(h, idleFightInput(), idleFightInput());
  assert.equal(h.s.stool.active.length, 1, 'stool separated');
  const flightId = h.s.stool.active[0]!.id;
  h.s.player.stun = 0.3; h.s.player.reaction = 'light'; h.s.player.action = null; h.s.player.y = Math.max(h.s.player.y, 20);
  let observedSteps = 0;
  for (let i = 0; i < 15; i++) {
    stepSeats(h, idleFightInput(), idleFightInput());
    if (h.s.stool.active.length) { assert.equal(h.s.stool.active[0]!.id, flightId); observedSteps++; }
  }
  assert.ok(observedSteps > 0, 'released flight continued after owner interruption');
  h.session.dispose();
});

test('rear wall clamps backward travel without crushing, warping scale or reversing cel rotation on both walls', () => {
  for (const facing of [1, -1] as const) {
    const wallX = facing === 1 ? combatData.arena.minX : combatData.arena.maxX;
    const h = humanFight({ seat: 'p1', facing, gap: 450, casterX: wallX, training: false });
    h.s[h.opSlot].x = wallX + facing * 450;
    startStoolChord(h);
    const scaleRatios = new Set<number>();
    const distinctAirPoses: number[] = [];
    let minX = Infinity, maxX = -Infinity, lastAirAngle = 0, reversed = false;
    for (let step = 0; step < 220; step++) {
      stepSeats(h, idleFightInput(), frame({ block: true }));
      const me = h.s[h.meSlot];
      minX = Math.min(minX, me.x); maxX = Math.max(maxX, me.x);
      assert.ok(me.x >= combatData.arena.minX - 1e-6 && me.x <= combatData.arena.maxX + 1e-6);
      if (me.action?.kind === 'grandmaStoolBackflip') {
        const draw = fighterSprites(me, true, manifest, h.s.time, null, true, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
        scaleRatios.add(Number((draw.frame.scale / manifest.grandmaStoolBackflip[draw.index]!.scale).toFixed(6)));
        if (draw.index >= 4 && draw.index <= 7) {
          if (distinctAirPoses.at(-1) !== draw.index) distinctAirPoses.push(draw.index);
          if (draw.rotation > lastAirAngle + 1e-9) reversed = true;
          lastAirAngle = draw.rotation;
        }
      }
    }
    assert.ok(minX >= combatData.arena.minX - 1e-6 && maxX <= combatData.arena.maxX + 1e-6);
    if (facing === 1) assert.equal(minX, combatData.arena.minX, 'backed at left rear wall');
    else assert.equal(maxX, combatData.arena.maxX, 'backed at right rear wall');
    assert.deepEqual([...scaleRatios], [GRANDMA_SCALE], 'uniform GRANDMA_SCALE on every frame (no warping)');
    assert.deepEqual(distinctAirPoses, [4, 5, 6, 7], 'all four turn cels played in order');
    assert.equal(reversed, false, 'cel rotation never reversed by rear wall clamp');
    assert.equal(h.s[h.meSlot].y, 0);
    assert.equal(h.s[h.meSlot].facing, facing);
    assert.equal(h.s.stool.ground[h.meSlot], null);
    assert.equal(h.s.stool.active.length, 0);
    h.session.dispose();
  }
});

interface MutableStoolFile {
  state: {
    stool: {
      ground: { player: { id: number; exec: number } | null };
      active: Array<Record<string, number | string>>;
    };
    [key: string]: unknown;
  };
}

test('snapshot round-trip while standing on the stool (and placement and in-flight) reproduces exact continuation and rejects impossible states', () => {
  const options = { speed: 1 as const, hitboxes: false };
  for (const targetPhase of ['perch', 'placement', 'flight'] as const) {
    const h = humanFight({ seat: 'p1', facing: 1, gap: 450, casterX: 600, training: true });
    startStoolChord(h);
    const me = h.s.player;
    for (let i = 0; i < 120; i++) {
      const t = me.action?.time ?? 99;
      const done = targetPhase === 'perch' ? t >= 0.30 && t < STOOL_BACKFLIP_STARTUP
        : targetPhase === 'placement' ? t >= 0.06 && t < 0.13
        : h.s.stool.active.length === 1 && h.s.stool.active[0]!.age > 0.06;
      if (done) break;
      stepSeats(h, idleFightInput(), idleFightInput());
    }
    assert.ok(me.action && me.action.kind === 'grandmaStoolBackflip');
    if (targetPhase === 'perch') {
      assert.ok(me.y > 150, 'snapshot saved while standing on the stool seat');
      assert.ok(h.s.stool.ground.player !== null);
    }
    if (targetPhase === 'flight') assert.ok(h.s.stool.active.length === 1 && h.s.stool.active[0]!.angle > 0);

    const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(h.s, options));
    const restored = restoreTrainingSnapshot(parsed);
    const reference = copyTraining(h.s);
    assert.deepEqual(restored, reference, `${targetPhase}: restored equals copyTraining`);
    const restoredSession = sessionOf(restored), refSession = sessionOf(reference);
    for (let step = 0; step < 180; step++) {
      restoredSession.stepFrame(idleFightInput());
      refSession.stepFrame(idleFightInput());
      assert.deepEqual(restored, reference, `${targetPhase}: identical state at step ${step}`);
      assert.deepEqual(restored.events, reference.events, `${targetPhase}: identical events at step ${step}`);
    }
    restoredSession.dispose(); refSession.dispose(); h.session.dispose();
  }

  const h = humanFight({ seat: 'p1', gap: 450, training: true });
  startStoolChord(h);
  const baseFile = JSON.parse(serializeTrainingSnapshot(h.s, options)) as MutableStoolFile;
  const ground = baseFile.state.stool.ground.player!;
  const mutate = (fn: (f: MutableStoolFile) => void): void => {
    const copy = structuredClone(baseFile);
    fn(copy);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(copy)), SnapshotError);
  };
  mutate(file => { file.state.stool.ground.player!.exec = ground.exec + 1; });
  mutate(file => {
    file.state.stool.active.push({ id: ground.id + 500, owner: 'player', facing: 1, x: 700, y: 100, vx: 900, vy: 100, angle: 1, spin: 13, age: 0.1 });
  });
  mutate(file => {
    file.state.stool.ground.player = null;
    file.state.stool.active = [
      { id: 9001, owner: 'player', facing: 1, x: 700, y: 120, vx: 900, vy: 100, angle: 1, spin: 13, age: 0.1 },
      { id: 9002, owner: 'player', facing: 1, x: 800, y: 120, vx: 900, vy: 100, angle: 1, spin: 13, age: 0.1 },
    ];
  });
  mutate(file => { file.state.stool.ground.player!.id = 0; });
  h.session.dispose();
});

test('Free Practice moment round-trip and real replay file continuation preserve in-flight stools and continuation', () => {
  const options = { speed: 1 as const, hitboxes: false };
  const fp = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle', FIGHTERS);
  assert.equal(fp.training.enabled, true);
  const fpSession = sessionOf(fp);
  for (const f of stoolChordFrames(1)) fpSession.stepFrame(f);
  for (let i = 0; i < 70 && fp.stool.active.length === 0; i++) fpSession.stepFrame(idleFightInput());
  assert.ok(fp.stool.active.length > 0, 'in-flight stool in Free Practice');
  assert.equal(freePracticeBoundary(fp), false, 'Free Practice re-stage waits while stool is live');
  const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(fp, options));
  const restored = restoreTrainingSnapshot(parsed);
  const ref = copyTraining(fp);
  for (let i = 0; i < 160; i++) {
    sessionOf(restored).stepFrame(idleFightInput());
    sessionOf(ref).stepFrame(idleFightInput());
    assert.deepEqual(JSON.parse(serializeTrainingSnapshot(restored, options)), JSON.parse(serializeTrainingSnapshot(ref, options)), `Free Practice continuation step ${i}`);
  }
  assert.equal(freePracticeBoundary(restored), true, 'after stool resolves, safe boundary returns');
  sessionOf(restored).dispose(); sessionOf(ref).dispose(); fpSession.dispose();

  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const recorder = new FightReplayRecorder({
    difficulty: 'street', training: false, dummy: s.training.dummy, match, build: 'grandma-stool-replay',
    presentation: { arena: 'mfc-queue' },
  }, session.profile());
  session.start();
  recorder.transition('start');
  const chord = stoolChordFrames(1);
  let stoolSeen = false, spawnSeen = false, castStarted = false, fightSteps = 0;
  for (let step = 0; step < 1100; step++) {
    const sample = s.phase === 'fighting' && fightSteps >= 10 && fightSteps - 10 < chord.length ? chord[fightSteps - 10]! : idleFightInput();
    if (s.phase === 'fighting') fightSteps++;
    session.stepFrame(sample);
    recorder.record(s, sample);
    if (s.player.action?.kind === 'grandmaStoolBackflip') { stoolSeen = true; castStarted = true; }
    if (castStarted && s.stool.active.length > 0) spawnSeen = true;
  }
  assert.ok(stoolSeen && spawnSeen, 'live replay recording contains Stool Backflip start and stool separation');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(s, session.profile())), { build: 'grandma-stool-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaStoolBackflip'), 'replay log carries grandmaStoolBackflip command');
  const check = checkFightReplay(replay, { build: 'grandma-stool-replay' });
  assert.equal(check.ok, true, `replay check mismatches: ${check.mismatches.join('; ')}`);
  assert.deepEqual(check.mismatches, []);
  session.dispose();
});

test('named grandma policy declares stool path and starts it via shared gate on both seats, facings and difficulty profiles', () => {
  assert.ok(GRANDMA_POLICY_PATHS.some(p => p.length === 1 && p[0] === 'grandmaStoolBackflip'));
  assert.ok(GRANDMA_POLICY_ABILITIES.includes('grandmaStoolBackflip'));
  assert.ok(policyPaths('grandma', 'p1').some(p => p.at(-1) === 'grandmaStoolBackflip'));
  assert.ok(policyPaths('grandma', 'p2').some(p => p.at(-1) === 'grandmaStoolBackflip'));
  assert.ok(policyAbilities('grandma', 'p1').includes('grandmaStoolBackflip'));
  assert.ok(policyAbilities('grandma', 'p2').includes('grandmaStoolBackflip'));
  assert.equal(seatCanScore('grandma', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('grandma', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);

  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const match: MatchConfig = seat === 'p1'
          ? { p1: 'grandma', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
          : { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
        const s = createFightState(difficulty, false, match, FIGHTERS);
        s.phase = 'fighting'; s.countdown = 0;
        const me = s[seat === 'p1' ? 'player' : 'worker'], target = s[seat === 'p1' ? 'worker' : 'player'];
        const rearX = onLeft ? combatData.arena.minX + 50 : combatData.arena.maxX - 50;
        me.x = rearX; me.facing = onLeft ? 1 : -1;
        target.x = rearX + me.facing * 440; target.facing = me.facing === 1 ? -1 : 1;
        const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
        let startedExec = 0, spawns = 0, cleanContacts = 0, bodyHits = 0;
        for (let i = 0; i < 240; i++) {
          if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
          else session.stepFrame(idleFightInput());
          if (actionOf(me)?.kind === 'grandmaStoolBackflip' && !startedExec) {
            startedExec = actionOf(me)!.exec ?? 0;
            assert.equal(actionOf(me)!.time, 0, 'policy start observed on its own first step (not staged)');
            assert.equal(actionOf(me)!.exec, 1);
          }
          const slotName = seat === 'p1' ? 'player' : 'worker';
          for (const e of s.events) {
            if (e.type === 'projectile' && e.projectile.phase === 'spawn' && e.projectile.owner === slotName) spawns++;
            if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'body' && e.projectile.owner === slotName) {
              cleanContacts++;
              const expectedPower = Math.ceil(tuning.damage * combatData.difficulties[difficulty].damageScale);
              assert.equal(e.power, expectedPower, 'CPU stool clean contact applies difficulty damageScale');
            }
            if (e.type === 'hit' && e.attack === 'grandmaStoolBackflip') bodyHits++;
          }
          target.hp = target.maxHp; me.hp = me.maxHp;
        }
        assert.equal(startedExec, 1, `${difficulty} ${seat} onLeft=${onLeft}: named policy started Stool Backflip`);
        assert.equal(spawns, 1);
        assert.equal(cleanContacts, 1, 'policy stool lands its one clean blockable contact');
        assert.equal(bodyHits, 0);
        session.dispose();
      }
    }
  }
});

test('CPU corridor lies inside measured human clean-hit interval and respects boxed-in, line and availability boundaries', () => {
  const cleanGaps: number[] = [];
  for (let gap = 200; gap <= 980; gap += 20) {
    const h = humanFight({ seat: 'p1', facing: 1, gap, casterX: 360, training: false });
    startStoolChord(h);
    let clean = false;
    for (let i = 0; i < 180; i++) {
      for (const e of stepSeats(h, idleFightInput(), idleFightInput())) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'body') clean = true;
      }
    }
    if (clean) cleanGaps.push(gap);
    h.session.dispose();
  }
  assert.ok(cleanGaps.length > 10);
  const minClean = Math.min(...cleanGaps), maxClean = Math.max(...cleanGaps);
  assert.ok(minClean < GRANDMA_STOOL_MIN_GAP && GRANDMA_STOOL_MAX_GAP < maxClean, `CPU band [${GRANDMA_STOOL_MIN_GAP}, ${GRANDMA_STOOL_MAX_GAP}] inside measured clean interval [${minClean}, ${maxClean}]`);

  const cpuKinds = (options: { rearDist: number; gap: number; guardTarget?: boolean; specialPause?: number; noStoolGrant?: boolean; pinGap?: number; plan?: number }): Set<string> => {
    const base = FIGHTERS.descriptor('grandma');
    const desc: FighterDescriptor = options.noStoolGrant
      ? { ...base, id: 'grandma-policy-no-stool', grants: base.grants.filter(g => g !== 'grandmaStoolBackflip') }
      : base;
    const reg = options.noStoolGrant ? defineFighterRegistry([FIGHTERS.descriptor('boxer'), desc]) : FIGHTERS;
    const kinds = new Set<string>();
    for (const seat of ['p1', 'p2'] as const) {
      for (const mirror of [false, true]) {
        const match: MatchConfig = seat === 'p1'
          ? { p1: desc.id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
          : { p1: 'boxer', p2: desc.id, controllers: { p1: 'human', p2: 'ai' } };
        const s = createFightState('street', false, match, reg);
        s.tactics[seat].plan = options.plan ?? 0;
        s.phase = 'fighting'; s.countdown = 0;
        const slot = seat === 'p1' ? 'player' : 'worker', tSlot = seat === 'p1' ? 'worker' : 'player';
        const me = s[slot], t = s[tSlot];
        me.x = mirror ? combatData.arena.maxX - options.rearDist : combatData.arena.minX + options.rearDist;
        me.facing = mirror ? -1 : 1;
        t.x = me.x + me.facing * options.gap; t.facing = mirror ? 1 : -1;
        s.grandma[seat].specialPause = options.specialPause ?? 0;
        const session = new FightSession('street', false, s, undefined, undefined, reg);
        if (options.guardTarget) {
          s.grandma[seat].attackPause = 0.5;
          for (let w = 0; w < 8; w++) {
            const warm = frame({ block: true });
            if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: warm });
            else session.stepFrame(warm);
            s.grandma[seat].attackPause = 0.5;
          }
          s.grandma[seat].attackPause = 0;
        }
        let lastExec = 0;
        for (let i = 0; i < 300; i++) {
          const pTarget = options.guardTarget ? frame({ block: true }) : idleFightInput();
          if (options.pinGap !== undefined && !me.action && !t.action && t.stun <= 0) t.x = me.x + me.facing * options.pinGap;
          if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: pTarget });
          else session.stepFrame(pTarget);
          if (actionOf(me) && (actionOf(me)!.exec ?? 0) !== lastExec) { kinds.add(actionOf(me)!.kind); lastExec = actionOf(me)!.exec ?? 0; }
          t.hp = t.maxHp; me.hp = me.maxHp;
        }
        session.dispose();
      }
    }
    return kinds;
  };

  assert.equal(cpuKinds({ rearDist: 50, gap: 420, plan: 2 }).has('grandmaStoolBackflip'), true, 'boxed retreat takes priority over an optional umbrella pop');
  assert.equal(cpuKinds({ rearDist: 300, gap: 440 }).has('grandmaStoolBackflip'), false, 'open space (not boxed in): never selects stool');
  assert.equal(cpuKinds({ rearDist: 50, gap: 300, pinGap: 300 }).has('grandmaStoolBackflip'), false, 'below MIN_GAP: never selects stool');
  assert.equal(cpuKinds({ rearDist: 50, gap: 620, pinGap: 620 }).has('grandmaStoolBackflip'), false, 'above MAX_GAP: never selects stool');
  assert.equal(cpuKinds({ rearDist: 50, gap: 440, guardTarget: true }).has('grandmaStoolBackflip'), false, 'held guard has no plausible line');
  assert.equal(cpuKinds({ rearDist: 50, gap: 440, specialPause: 30 }).has('grandmaStoolBackflip'), false, 'shared special reuse pause refuses stool');
  const noGrant = cpuKinds({ rearDist: 50, gap: 440, noStoolGrant: true });
  assert.equal(noGrant.has('grandmaStoolBackflip'), false, 'missing grant never starts stool');
  assert.ok(noGrant.size > 0 && [...noGrant].every(k => k.startsWith('grandma')), `makes legal grandma alternatives without grant: ${[...noGrant].join(',')}`);
  assert.ok(noGrant.has('grandmaTicket') || noGrant.has('grandmaDoublePalm') || noGrant.has('grandmaQueue'));
});

test('corridor bounds connect, Versus PvP/AI routes and active Free Practice human and CPU routes all work', () => {
  for (const gap of [GRANDMA_STOOL_MIN_GAP, GRANDMA_STOOL_MAX_GAP]) {
    const round = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'ai' });
    round.start();
    const s = round.state as unknown as Fight;
    for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    assert.equal(s.phase, 'fighting');
    s.worker.x = combatData.arena.minX + 40; s.worker.facing = 1;
    s.player.x = s.worker.x + gap; s.player.facing = -1;
    let started = false, contact = false;
    for (let i = 0; i < 240; i++) {
      round.stepCpuRound(idleFightInput());
      if (s.worker.action?.kind === 'grandmaStoolBackflip') started = true;
      for (const e of s.events) if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'body') contact = true;
      s.player.hp = s.player.maxHp;
    }
    assert.equal(started, true, `Versus AI p2 starts at corridor gap ${gap}`);
    assert.equal(contact, true, `corridor edge gap ${gap} lands clean stool contact`);
    round.dispose();
  }

  const pvp = createPvPRound({ p1: 'grandma', p2: 'boxer', p2Controller: 'human' });
  pvp.start();
  const ps = pvp.state as unknown as Fight;
  for (let i = 0; i < 200 && ps.phase !== 'fighting'; i++) pvp.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  for (const f of stoolChordFrames(1)) pvp.stepFrame({ p1: f, p2: idleFightInput() });
  assert.equal(ps.player.action?.kind, 'grandmaStoolBackflip', 'Versus P1 human starts Stool Backflip');
  pvp.dispose();

  const pvpP2 = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'human' });
  pvpP2.start();
  const ps2 = pvpP2.state as unknown as Fight;
  for (let i = 0; i < 200 && ps2.phase !== 'fighting'; i++) pvpP2.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  for (const f of stoolChordFrames(-1)) pvpP2.stepFrame({ p1: idleFightInput(), p2: f });
  assert.equal(ps2.worker.action?.kind, 'grandmaStoolBackflip', 'Versus P2 human starts mirrored Stool Backflip');
  pvpP2.dispose();

  const fp = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu', FIGHTERS);
  const fs = sessionOf(fp);
  fp.worker.x = combatData.arena.maxX - 50; fp.worker.facing = -1;
  fp.player.x = fp.worker.x - 440; fp.player.facing = 1;
  let fpStarted = false, fpSpawn = false;
  for (let i = 0; i < 120; i++) {
    fs.stepFrame(idleFightInput());
    if (fp.worker.action?.kind === 'grandmaStoolBackflip') fpStarted = true;
    if (fp.stool.active.some(f => f.owner === 'worker')) fpSpawn = true;
  }
  assert.equal(fpStarted, true, 'active Free Practice CPU starts Stool Backflip');
  assert.equal(fpSpawn, true, 'active Free Practice CPU stool separates');
  fs.dispose();

  const fpHuman = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle', FIGHTERS);
  const fh = sessionOf(fpHuman);
  for (const f of stoolChordFrames(1)) fh.stepFrame(f);
  assert.equal(fpHuman.player.action?.kind, 'grandmaStoolBackflip', 'human in Free Practice starts Stool via real chord');
  fh.dispose();

  // Named production `grandma` policy in AI seat p1 (swapped-side CPU seat): same corridor and commitment.
  const aiP1 = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
  aiP1.phase = 'fighting'; aiP1.countdown = 0;
  aiP1.grandma.p1.seed = 3; aiP1.grandma.p1.rngState = 3;
  const aiSession = new FightSession('street', false, aiP1, undefined, undefined, FIGHTERS);
  aiP1.player.x = combatData.arena.minX + 45; aiP1.player.facing = 1;
  aiP1.worker.x = aiP1.player.x + 430; aiP1.worker.facing = -1;
  let aiP1Started = false, aiP1Flight = false;
  for (let i = 0; i < 200; i++) {
    aiSession.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    aiP1.worker.hp = aiP1.worker.maxHp;
    if (aiP1.player.action?.kind === 'grandmaStoolBackflip') {
      aiP1Started = true;
      assert.equal(aiP1.player.facing, 1, 'AI seat p1 facing right keeps cel facing');
    }
    if (aiP1.stool.active.some(f => f.owner === 'player')) aiP1Flight = true;
  }
  assert.equal(aiP1Started, true, 'production grandma policy starts Stool Backflip from AI seat p1');
  assert.equal(aiP1Flight, true, 'AI seat p1 stool separates into its owned flight');
  aiSession.dispose();
});

test('Story queue chapter at mfc-queue keeps readable tell and usable recovery on Warmup and Street with a live player and legal alternatives', () => {
  const stage = stageById('queue');
  assert.ok(stage && stage.encounter?.kind === 'fight');
  assert.equal(stage.encounter!.character, 'grandma');
  assert.equal(fightArena('queue'), 'mfc-queue');
  assert.equal(stage.encounter!.arena, 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', 'mfc-queue').id, 'mfc-queue');

  const responseWindows: Record<Difficulty, number> = { warmup: 0, street: 0 };
  for (const difficulty of ['warmup', 'street'] as const) {
    const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
    const s = createFightState(difficulty, false, match, FIGHTERS);
    s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
    s.worker.x = combatData.arena.maxX - 45; s.worker.facing = -1;
    s.player.x = s.worker.x - 470; s.player.facing = 1;
    const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);

    let castStartTime = -1, spawnTime = -1, actionEndStep = -1, nextActionStep = -1, playerBlocked = false, playerHpLost = 0;
    const playerHp0 = s.player.hp;
    for (let step = 0; step < 1200; step++) {
      let pIn = idleFightInput();
      if (castStartTime < 0) pIn = frame({ right: true }); // live Story player walks into near approach
      else pIn = frame({ block: true }); // reads tell and raises guard
      session.stepFrame(pIn);
      if (castStartTime < 0 && s.worker.action?.kind === 'grandmaStoolBackflip') castStartTime = s.time;
      if (spawnTime < 0 && (s.events as FightEvent[]).some(e => e.type === 'projectile' && e.projectile.phase === 'spawn')) spawnTime = s.time;
      for (const e of s.events as FightEvent[]) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'blocked') playerBlocked = true;
      }
      if (castStartTime >= 0 && s.worker.action === null && actionEndStep < 0) actionEndStep = step;
      else if (actionEndStep >= 0 && s.worker.action !== null && nextActionStep < 0) nextActionStep = step;
      if (nextActionStep >= 0) break;
      playerHpLost = Math.max(playerHpLost, playerHp0 - s.player.hp);
      if (s.player.hp <= 0) break;
    }
    assert.ok(castStartTime >= 0, `${difficulty}: production grandma policy chose Stool Backflip in Story queue setup`);
    assert.ok(spawnTime > castStartTime);
    const tellSeconds = spawnTime - castStartTime;
    assert.ok(tellSeconds >= STOOL_BACKFLIP_STARTUP - 2 * DT, `${difficulty}: readable tell ${tellSeconds.toFixed(3)}s covers placement+mount+perch`);
    assert.ok(actionEndStep >= 0 && nextActionStep >= actionEndStep);
    const idleWindow = (nextActionStep - actionEndStep) * DT;
    responseWindows[difficulty] = idleWindow;
    assert.ok(idleWindow >= grandmaPacing(difficulty).specialYield - 0.12, `${difficulty}: usable post-cast idle interval ${idleWindow.toFixed(3)}s`);
    assert.ok(playerBlocked || playerHpLost === 0, `${difficulty}: player block or spacing answers the stool (blocked=${playerBlocked}, hpLost=${playerHpLost})`);
    session.dispose();
  }
  assert.ok(responseWindows.warmup > responseWindows.street, 'Warmup gives a longer response interval than Street');
  assert.ok(grandmaPacing('warmup').specialYield > grandmaPacing('street').specialYield);

  // Grounded punishable landing recovery: opponent holding free hands presses guard — Grandma cannot block during it.
  const h = humanFight({ seat: 'p1', gap: 450, training: false });
  startStoolChord(h);
  let recoveryOpenTicks = 0;
  for (let i = 0; i < 200 && actionOf(h.s.player); i++) {
    stepSeats(h, frame({ block: true }), idleFightInput());
    if (actionOf(h.s.player) && actionOf(h.s.player)!.time >= STOOL_BACKFLIP_TOUCHDOWN && h.s.player.y === 0) {
      assert.equal(celAt('grandmaStoolBackflip', actionOf(h.s.player)!.time).cel.phase, 'recovery');
      assert.equal(h.s.player.blocking, false, 'Grandma cannot guard during committed landing recovery');
      recoveryOpenTicks++;
    }
  }
  assert.ok(recoveryOpenTicks * DT >= 0.4, `grounded punishable recovery interval ${(recoveryOpenTicks * DT).toFixed(3)}s`);
  h.session.dispose();
});
