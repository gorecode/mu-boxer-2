import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackPose, idleFallbackStatePose, idleFallbackWalkPosition } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterIds, fighterPubliclyPickable, fighterRoster, fighterVitals } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { GRANDMA_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, type TrainingSnapshot } from '../src/fight/snapshot.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { FightSession } from '../src/fight/session.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { GRANDMA_SCALE, scaleGrandmaDistance } from '../src/fight/grandma-scale.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import { stageById } from '../src/game/route.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface Bounds { left: number; right: number; top: number }
interface LedgerRegistration { anchorX: number; anchorY: number; scale: number }
interface LedgerRecord { index: number; bbox: number[]; registration: LedgerRegistration }

interface Fixture {
  session: FightSession;
  s: Fight;
  boxer: Fight['player'];
  grandma: Fight['player'];
}

function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, grandma: s.worker };
}

function humanGrandmaFixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.worker, grandma: s.player };
}

function cpuGrandmaFixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, grandma: s.worker };
}

function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return events;
}

function strikeAtOpening(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  f.grandma.stun = 0.5;
  return strike(f, button, held);
}

function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.grandma.reaction !== null || f.grandma.hurt > 0 || f.grandma.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the released Grandma registers once with the approved kit in the public pickers', () => {
  assert.deepEqual([...fighterIds()].filter(id => id === 'grandma'), ['grandma'], 'Grandma registers once under her single shared identity');
  assert.deepEqual(fighterRoster().filter(id => id === 'grandma'), ['grandma'], 'the released identity joins the player-facing rosters (#1020)');
  assert.equal(VERSUS_ROSTER.includes('grandma'), true, 'the public versus roster offers the released Grandma (#1020)');
  assert.equal(fighterPubliclyPickable('grandma'), true, 'the released declaration joins the pickers (#876, #1020)');
  assert.equal(RULES_IDENTITY_VERSION, 170, 'the staged identity moved the rules identity; the release changes no rule-bearing data');
  const d = FIGHTERS.descriptor('grandma');
  assert.deepEqual(d.publication, { state: 'released' }, 'the release publishes the identity (#1020)');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the palms declare the standing Light and Heavy buttons, the scuff the Lead Kick and the boot the Rear Kick');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'], 'the base grants plus the standing palms, the scuff, the boot, the crouching kit and both specials');  assert.equal(d.policy, 'grandma', 'the released identity names its own CPU policy (#1026, #1020)');
  assert.equal(d.roster, true);
  assert.deepEqual(fighterVitals('grandma'), { hp: combatData.fighters.dummy.hp, walkSpeed: combatData.fighters.dummy.walk },
    'health and speed live in the existing catalog dummy slot');
  assert.equal(d.control, 'worker');
  assert.equal(d.geometry, 'grandma');
  assert.equal(d.art.spriteSet, 'grandma');
  assert.deepEqual(d.art.idle, { poses: [0, 1], durationsMs: [500, 360] }, 'the two idle cels breathe on the pinned timings');
  assert.deepEqual(d.art.walk, { set: 'grandma', poses: [2, 3, 4, 5], stride: scaleGrandmaDistance(160) }, 'the four ordered walking cels play the calibrated 216 px stride');
  assert.deepEqual(d.art.states, { crouch: 6, blockHigh: 7, blockLow: 8, hurt: 9, falling: 10, down: 11 },
    'the crouch, both guards, the hurt and the fall/grounded pair ride the shared states');
  assert.equal(d.art.reactions, 'idle');
  assert.equal(d.art.facesLeft, false, 'the right-facing kit declares its facing');
  assert.equal(d.name.key, 'grandma');
  assert.equal(d.portrait, 'art/fight/grandma-0.webp');
  const profile = humanProfile('grandma');
  assert.equal(profile.block, true, 'the mandatory defense answers');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the three standing palms, the Lead Kick scuff and the Rear Kick boot answer');
  assert.equal(profile.jump, false, 'jump stays unavailable');
  assert.equal(profile.dodge, false, 'dodge stays unavailable');
  assert.ok(profile.walkSpeed > 0, 'ground movement is declared');
  const queue = stageById('queue');
  assert.deepEqual(queue.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' },
    'the public Story queue stages the released Grandma (#1020)');
  assert.equal(queue.next, 'bandit', 'a Queue win still advances to the Bandit chapter');
});

test('the pose registration binds every approved drawing to its measured envelope', () => {
  for (const pose of [0, 1]) {
    const idle = registeredPose(GRANDMA_POSE_REGISTRATION, pose);
    assert.deepEqual(idle.contact, { table: 'grandma' }, `idle cel ${pose} keeps the shared standing envelope`);
    assert.equal(idle.set, 'grandma');
    assert.equal(idle.frame, pose);
  }
  for (let index = 0; index < 4; index++) {
    const binding = registeredPose(GRANDMA_POSE_REGISTRATION, 2 + index);
    assert.deepEqual(binding.contact, { table: 'grandmaWalk', entry: index }, `walk cel ${index + 1} keeps its own measured envelope`);
    assert.equal(binding.set, 'grandma');
    assert.equal(binding.frame, 2 + index);
  }
  for (const pose of [6, 7, 8, 9, 10, 11]) {
    const binding = registeredPose(GRANDMA_POSE_REGISTRATION, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaStates', entry: pose }, `state pose ${pose} keeps its own measured envelope`);
    assert.equal(binding.set, 'grandma');
    assert.equal(binding.frame, pose, 'the state cels draw their own base-set frames');
  }
});

test('the runtime manifest carries the approved cels at the handoff registration', () => {
  const reg = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/base-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { file: string; anchor: number[]; scale: number }>;
  };
  const names = ['idle-a', 'idle-b', 'walk-1', 'walk-2', 'walk-3', 'walk-4', 'crouch', 'guard-high', 'guard-low', 'hurt', 'fall', 'down'];
  for (const [index, name] of names.entries()) {
    const frame = manifest.grandma[index]!;
    const source = reg.frames[name]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: frame.width, height: frame.height, anchorX: source.anchor[0], anchorY: source.anchor[1], scale: source.scale },
      `${name} registers the pinned handoff anchor and scale`,
    );
  }
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ index: number; bbox: number[] }>;
  assert.deepEqual(manifest.grandma[10]!.visibleBounds, ledger[10]!.bbox, 'the airborne fall cel registers its measured visible bounds');
  assert.deepEqual(manifest.grandma[11]!.visibleBounds, ledger[11]!.bbox, 'the grounded cel registers its measured visible bounds');
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    assert.equal(manifest.grandma[index]!.visibleBounds, undefined, `the upright cel ${index} keeps its exact anchor placement`);
  }
});

test('the approved cels are certified: pinned sources, lossless WebP, SHA-256 and the rgba ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(records.map(record => record.id),
    ['grandma-idle-a', 'grandma-idle-b', 'grandma-walk-1', 'grandma-walk-2', 'grandma-walk-3', 'grandma-walk-4',
      'grandma-crouch', 'grandma-guard-high', 'grandma-guard-low', 'grandma-hurt', 'grandma-fall', 'grandma-down']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/base-v1/checksums.sha256', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'grandma');
    assert.equal(record.source_revision, '293eca0656f9644bb8298990d439b2dc4effdb6e', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(`./${record.source.replace('handoff/fighters/grandma/base-v1/', '')}`),
      `${record.source} must match the pinned sums`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: manifest.grandma[record.index]!.width, height: manifest.grandma[record.index]!.height, anchorX: manifest.grandma[record.index]!.anchorX, anchorY: manifest.grandma[record.index]!.anchorY, scale: manifest.grandma[record.index]!.scale },
      `${record.id} matches the runtime manifest frame`,
    );
  }
});

test('the measured envelopes follow the silhouettes of their own drawings', () => {
  const geometry = combatData.geometry;
  const topOf = (boxes: readonly { top: number }[]): number => Math.max(...boxes.map(box => box.top));
  const flat = geometry.grandma;
  assert.equal(topOf(flat), 339.2 * GRANDMA_SCALE, 'the calibrated idle envelope reaches the drawn silhouette');
  assert.equal(flat[0]!.bottom, 0, 'the envelope starts at the ground line');
  for (let i = 1; i < flat.length; i++) {
    assert.equal(flat[i]!.bottom, flat[i - 1]!.top, `band ${i} continues the envelope`);
  }
  const standingTop = topOf(flat);
  assert.ok(topOf(geometry.grandmaStates[6]!) < standingTop * 0.85, 'the crouch envelope stays clearly low');
  assert.equal(geometry.grandmaStates[6]![0]!.bottom, 0, 'the crouch envelope starts at the ground line');
  assert.ok(topOf(geometry.grandmaStates[7]!) > standingTop * 0.9, 'the standing guard keeps the full standing height');
  assert.ok(topOf(geometry.grandmaStates[8]!) < standingTop * 0.85, 'the low guard stays clearly low');
  assert.ok(topOf(geometry.grandmaStates[9]!) > standingTop * 0.9, 'the hurt pose keeps a standing reach');
  assert.ok(topOf(geometry.grandmaStates[11]!) < 160 * GRANDMA_SCALE, 'the grounded silhouette lies low');
  const groundedWidth = geometry.grandmaStates[11]!.reduce((width, box) => Math.max(width, box.right - box.left), 0);
  assert.ok(groundedWidth > 300 * GRANDMA_SCALE, 'the grounded body spans its drawn width');
  for (let index = 0; index < 4; index++) {
    const boxes = geometry.grandmaWalk[index]!;
    assert.equal(boxes[0]!.bottom, 0, `walk cel ${index + 1} keeps the ground line`);
    assert.ok(topOf(boxes) > 320 * GRANDMA_SCALE, `walk cel ${index + 1} keeps the standing height`);
  }
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const world = (record: LedgerRecord): Bounds => ({
    left: (record.bbox[0]! - record.registration.anchorX) * record.registration.scale * GRANDMA_SCALE,
    right: (record.bbox[2]! - record.registration.anchorX) * record.registration.scale * GRANDMA_SCALE,
    top: (record.registration.anchorY - record.bbox[1]!) * record.registration.scale * GRANDMA_SCALE,
  });
  const allTables: ReadonlyArray<ReadonlyArray<{ left: number; right: number; top: number }>> =
    [flat, ...Object.values(geometry.grandmaStates).map(entry => entry!), ...geometry.grandmaWalk];
  const poseRecord = (boxes: ReadonlyArray<{ left: number; right: number; top: number }>): LedgerRecord => {
    const key = boxes === flat ? 0
      : boxes === geometry.grandmaStates[6] ? 6
      : boxes === geometry.grandmaStates[7] ? 7
      : boxes === geometry.grandmaStates[8] ? 8
      : boxes === geometry.grandmaStates[9] ? 9
      : boxes === geometry.grandmaStates[10] ? 10
      : boxes === geometry.grandmaStates[11] ? 11
      : 2 + geometry.grandmaWalk.indexOf(boxes as never);
    return ledger[key]!;
  };
  for (const boxes of allTables) {
    const bounds = world(poseRecord(boxes));
    for (const box of boxes) {
      assert.ok(box.left >= bounds.left - 0.2 && box.right <= bounds.right + 0.2 && box.top <= bounds.top + 0.2,
        'the measured envelope stays inside its own drawing');
    }
  }
});

test('the staged Grandma holds its six base states through the shared controls', () => {
  const f = humanGrandmaFixture('street', 500);
  const idle = idleFallbackPose('grandma', f.grandma, f.s.time, FIGHTERS);
  assert.ok(idle === 0 || idle === 1, 'the idle draws one of the two breathing cels');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'no declared state pose while standing free');

  const forwardCels: number[] = [];
  for (let i = 0; i < 90 && forwardCels.length < 4; i++) {
    step(f, frame({ right: true }));
    const cel = idleFallbackWalkPosition('grandma', f.grandma, FIGHTERS);
    if (cel !== null && !forwardCels.includes(cel)) forwardCels.push(cel);
  }
  assert.deepEqual(forwardCels, [0, 1, 2, 3], 'the sustained advance walks through all four ordered cels');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the walk keeps its own clip, not a state pose');
  step(f, idleFightInput());
  assert.equal(idleFallbackWalkPosition('grandma', f.grandma, FIGHTERS), null, 'stopping keeps the idle stance');

  const rewindCels: number[] = [];
  let last = 3;
  for (let i = 0; i < 60 && rewindCels.length < 2; i++) {
    step(f, frame({ left: true }));
    const cel = idleFallbackWalkPosition('grandma', f.grandma, FIGHTERS);
    if (cel !== null && cel < last) { rewindCels.push(cel); last = cel; }
  }
  assert.ok(rewindCels.length >= 2 && rewindCels[0]! > rewindCels[1]!, 'the retreat rewinds through the same cels in reverse order');
  step(f, idleFightInput());

  for (let i = 0; i < 12; i++) step(f, frame({ down: true }));
  assert.equal(f.grandma.crouch, true, 'the declared crouch grant enters the held stance');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), 6, 'the crouch is the live state pose');
  const low = fighterGeometry(f.grandma, false, undefined, 'grandma');
  const standingTop = Math.max(...combatData.geometry.grandma.map(box => box.top));
  assert.ok(Math.max(...low.hurt.map(box => box.top)) < standingTop * 0.85, 'the live low envelope hugs the crouched silhouette');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.grandma.crouch, false, 'the crouch releases with the held direction');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the release returns to the idle stance');

  for (let i = 0; i < 12; i++) step(f, frame({ block: true }));
  assert.equal(f.grandma.blocking, true, 'the declared block grant guards');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), 7, 'the standing guard pose is live');
  for (let i = 0; i < 12; i++) step(f, frame({ block: true, down: true }));
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), 8, 'the low guard pose is live under held down');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.grandma.blocking, false, 'the guard releases');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the release returns to the idle stance');
  f.session.dispose();
});

test('buttons outside the staged kit stay refused on the human seat', () => {
  const refused = humanGrandmaFixture('street', 300);
  const boxerHp = refused.boxer.hp;
  step(refused, frame({}, [press('light')]));
  assert.equal(refused.grandma.action?.kind, 'grandmaNearPalm', 'the declared Light starts the near-hand palm');
  for (let i = 0; i < 240 && refused.grandma.action !== null; i++) step(refused);
  step(refused, frame({}, [press('heavy')]));
  assert.equal(refused.grandma.action?.kind, 'grandmaDoublePalm', 'the declared Heavy starts the double palm');
  for (let i = 0; i < 240 && refused.grandma.action !== null; i++) step(refused);
  step(refused, frame({}, [press('leadKick')]));
  assert.equal(refused.grandma.action?.kind, 'grandmaScuff', 'the declared Lead Kick starts the standing scuff');
  for (let i = 0; i < 240 && refused.grandma.action !== null; i++) step(refused);
  step(refused, frame({}, [press('rearKick')]));
  assert.equal(refused.grandma.action?.kind, 'grandmaBoot', 'the declared Rear Kick starts the standing boot');
  for (let i = 0; i < 240 && refused.grandma.action !== null; i++) step(refused);
  step(refused, { ...frame(), jump: true });
  step(refused, { ...frame(), dodge: true });
  for (let i = 0; i < 60; i++) step(refused, idleFightInput());
  assert.equal(refused.grandma.y, 0, 'no airborne state appears');
  assert.equal(refused.grandma.action, null, 'no action appears');
  assert.equal(refused.boxer.hp, boxerHp, 'the refused buttons score nothing');
  refused.session.dispose();
});

test('a CPU Grandma seat runs its named policy and opens with the ranged ticket', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = cpuGrandmaFixture(difficulty, 420);
    let started: string | null = null, spawned = false;
    for (let i = 0; i < 600; i++) {
      const events = step(f);
      if (started === null && f.grandma.action) started = f.grandma.action.kind;
      spawned ||= events.some(event => event.type === 'projectile' && event.projectile.owner === 'worker' && event.projectile.phase === 'spawn');
    }
    assert.equal(started, 'grandmaTicket', `${difficulty}: the named CPU Grandma starts its ranged ticket`);
    assert.equal(spawned, true, `${difficulty}: the ticket leaves the cast`);
    f.session.dispose();
  }
});

test('the ordinary hit takes the dedicated hurt pose and clears back to the idle', () => {
  const f = fixture('street', 170);
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the low strike lands');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), 9, 'the dedicated hurt pose answers the standing hit');
  settle(f);
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the hurt clears back to the idle stance');
  assert.ok(f.grandma.hp > 0, 'the staged fighter survives the light contact');
  f.session.dispose();
});

test('the ordinary knockdown settles the grounded pose and rises naturally', () => {
  const f = fixture('street', 240);
  f.grandma.stun = 0.5;
  const events = strike(f, 'leadKick', { down: true, left: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the sweep lands');
  assert.equal(f.grandma.reaction, 'down', 'the shared knockdown reaction applies');
  let grounded = false;
  for (let i = 0; i < 400 && f.s.phase === 'fighting'; i++) {
    const pose = idleFallbackStatePose('grandma', f.grandma, FIGHTERS);
    if (f.grandma.y === 0 && pose === 11) grounded = true;
    step(f);
    if (grounded && f.grandma.reaction !== 'down' && f.grandma.hurt <= 0 && f.grandma.stun <= 0) break;
  }
  assert.ok(grounded, 'the grounded pose settles exactly on the floor');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the natural rise returns to the idle stance');
  assert.ok(f.grandma.hp > 0, 'the staged fighter gets up');
  f.session.dispose();
});

test('the KO rides the fall and holds the grounded pose through the ending', () => {
  const f = fixture('street', 200);
  f.grandma.hp = 8;
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the finishing jab lands');
  assert.equal(f.grandma.hp, 0, 'the short catalog path reaches zero');
  let airborne = false, grounded = false;
  for (let i = 0; i < 900 && f.s.phase !== 'win'; i++) {
    const pose = idleFallbackStatePose('grandma', f.grandma, FIGHTERS);
    if (f.grandma.y > 0 && pose === 10) airborne = true;
    if (f.grandma.y === 0 && pose === 11) grounded = true;
    step(f);
  }
  assert.ok(airborne, 'the KO launch leaves the ground with the falling cel');
  assert.ok(grounded, 'the grounded KO pose settles on the floor');
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  f.session.dispose();
});

test('the same registered artwork mirrors across both seats and facings', () => {
  const p2 = fixture('street', 500);
  const [rightSeat] = fighterSprites(p2.grandma, true, manifest, p2.s.time, null, false, false, undefined, undefined, undefined, 'grandma', FIGHTERS);
  assert.equal(rightSeat!.facing, -1, 'the p2 seat mirrors the right-facing kit to face the opponent');
  assert.equal(rightSeat!.category, 'grandma');
  assert.ok(rightSeat!.index === 0 || rightSeat!.index === 1, 'an idle cel draws in either seat');
  const worldIdle = fighterGeometry(p2.grandma, true, undefined, 'grandma');
  assert.ok(Math.abs(worldIdle.hurt[0]!.bottom - p2.grandma.y) < 1e-9, 'the envelope maps to the ground line');
  const width = Math.abs(worldIdle.hurt[0]!.right - worldIdle.hurt[0]!.left);
  assert.ok(Math.abs(width - (combatData.geometry.grandma[0]!.right - combatData.geometry.grandma[0]!.left)) < 0.2, 'the measured width survives the world mapping');
  p2.session.dispose();
  const p1 = humanGrandmaFixture('street', 500);
  const [leftSeat] = fighterSprites(p1.grandma, false, manifest, p1.s.time, null, false, false, undefined, undefined, undefined, 'grandma', FIGHTERS);
  assert.equal(leftSeat!.facing, 1, 'the p1 seat draws the right-facing kit unmirrored');
  const worldMirrored = fighterGeometry(p1.grandma, false, undefined, 'grandma');
  assert.ok(Math.abs(Math.abs(worldMirrored.hurt[0]!.right - worldMirrored.hurt[0]!.left) - width) < 0.2,
    'the mirrored facing keeps the same measured width');
  p1.session.dispose();
});

test('the registered identity round-trips through the training-moment codec', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match);
  state.training.dummy = 'idle';
  state.player.x = 430;
  state.worker.x = 600;
  state.player.facing = 1;
  state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  const f: Fixture = { session, s: state, boxer: state.player, grandma: state.worker };
  strikeAtOpening(f, 'light', { down: true });
  for (let i = 0; i < 200; i++) step(f);
  assert.equal(state.player.action, null, 'the Boxer action clears before the capture');
  assert.equal(state.series.length, 0, 'the combo series clears before the capture');
  assert.equal(idleFallbackStatePose('grandma', f.grandma, FIGHTERS), null, 'the exchange settles before the capture');
  const snapshot: TrainingSnapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false }));
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.match.p2, 'grandma', 'the restored moment keeps the staged seat');
  assert.equal(restored.worker.hp, f.grandma.hp);
  assert.equal(idleFallbackStatePose('grandma', restored.worker, FIGHTERS), null, 'the restored body resolves the same registered idle stance');
  const restoredSession = new FightSession(restored.difficulty, restored.training.enabled, restored, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 30; i++) f.session.stepFrame(idleFightInput());
  for (let i = 0; i < 30; i++) restoredSession.stepFrame(idleFightInput());
  assert.equal(restored.worker.hp, f.grandma.hp, 'the restored moment keeps the contacted health');
  assert.ok(Math.abs(restored.worker.x - f.grandma.x) < 30, 'the restored body keeps the shared knockback drift');
  f.session.dispose();
  restoredSession.dispose();
});
