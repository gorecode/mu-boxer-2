import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterPubliclyPickable } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { moves } from '../src/fight/moves.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { celAt, strikeAt } from '../src/fight/moves.ts';
import { registeredClip, GRANDMA_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { lightHandOf } from '../src/fight/commands.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { GRANDMA_SCALE, scaleBox, scaleBoxes, scaleGrandmaDistance } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's standing heavy double-palm «Я занимала» (#1029): the approved
 * three-cel `grandmaDoublePalm` clip of the pinned attack package answers the
 * plain neutral grounded Heavy press through the shared standing route. One
 * inactive open preparation, the one together-opening palm-pair contact on
 * the calibrated zone — both palms belong to one contact, block or hit — the
 * recoil on the same drawing and the inactive return, with the committed
 * small forward body shift. The heavy never touches the Light hand
 * alternation, the reaction stays the shared heavy row and the human slice
 * covers the human Versus/Free Practice contract; the named CPU policy
 * belongs to #1026.
 */
const CLOSE = 150;
const MID = 320;
const FAR = 520;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}
const heavyPress = (): FightInput => frame({}, [press('heavy')]);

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

/** Grandma in either seat against a human-driven standing Boxer, at one gap. */
function branch(seat: 'p1' | 'p2', gap = CLOSE): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'grandma', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'grandma', p2Controller: 'human' });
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

function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 200 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the double palm returns Grandma to the idle stance');
  return events;
}

test('the double palm registers the exact clip, the measured envelopes and the heavy tuning', () => {
  assert.equal(spriteSets.grandmaDoublePalm.count, 3, 'the registered set carries the reused idle, the open and the contact');
  const clip = registeredClip(GRANDMA_POSE_REGISTRATION, 'grandmaDoublePalm');
  assert.equal(clip.set, 'grandmaDoublePalm');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, the open and the both-palms contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.grandmaDoublePalm[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  // The reused idle cel is the exact approved base-kit drawing: the manifest
  // binds it to grandma[0], so the drawn pixels and registration agree.
  assert.equal(manifest.grandmaDoublePalm[0], manifest.grandma[0], 'the clip opens with the exact idle-a registration');
  // The shared open preparation draws the same approved open drawing at the
  // same registration as the light's clip.
  assert.deepEqual(manifest.grandmaDoublePalm[1], manifest.grandmaNearPalm[1], 'the open preparation reuses the approved open drawing');
  const move = moves.grandmaDoublePalm;
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: open, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.cels[1]!.hit.length, 1, 'both palms ride one contact zone');
  assert.equal(move.damage, 14, 'the committed heavy joins the heavy damage rows');
  assert.equal(move.level, 'mid', 'the palm pair is a mid');
  assert.equal(move.reaction, 'heavy', 'the aftermath uses the shared heavy reaction');
  assert.equal(move.hitstun, 0.42, 'the heavy hitstun row');
  assert.deepEqual(move.advance, [6, 6, 6, 6, 6].map(scaleGrandmaDistance), 'the calibrated body shift rides the shared advance');
  const light = moves.grandmaNearPalm;
  assert.ok(move.windup > light.windup, 'the open preparation commits longer than the light palm');
  assert.ok(move.windup + move.active + move.recovery > light.windup + light.active + light.recovery,
    'the whole move commits longer than the light palm');
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right > 140 * GRANDMA_SCALE && zone.right <= 175 * GRANDMA_SCALE, 'the palm pair reaches meaningfully past the light sleeve');
  assert.ok(zone.left >= 0, 'the zone stays in front of the root');
  assert.ok(zone.bottom > 140 * GRANDMA_SCALE && zone.top < 300 * GRANDMA_SCALE, 'the palm pair stays on the mid band at belly-chest height');
  assert.ok(zone.top - zone.bottom >= 40 * GRANDMA_SCALE && zone.right - zone.left >= 60 * GRANDMA_SCALE, 'the one zone is big enough to cover both palms');
});

test('the approved cels are certified against the pinned attack package, checksums and the lossless ledger', () => {
  type LedgerRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-double-palm-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2]);
  assert.deepEqual(records.map(record => record.id),
    ['grandma-double-palm-idle-a', 'grandma-double-palm-open', 'grandma-double-palm-contact']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { anchor: number[]; scale: number; contact?: number[] }>;
  };
  for (const record of records) {
    assert.equal(record.key, 'grandmaDoublePalm');
    assert.equal(record.source_revision, 'bc6fa9cd40412de6399416dc78620cad6d9c4939', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const relative = record.source.replace('handoff/fighters/grandma/attacks-v1/', '');
    assert.equal(record.source_sha256, sums.get(`./${relative}`), `${record.source} must match the pinned sums`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const frame = manifest.grandmaDoublePalm[record.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      `${record.id} matches the runtime manifest frame`,
    );
    if (record.index > 0) {
      const source_frame = registration.frames[record.index === 1 ? 'open' : 'double-palm']!;
      assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], source_frame.anchor.concat(source_frame.scale) as unknown as number[],
        `${record.id} keeps the pinned handoff anchor and scale verbatim`);
    }
  }
  // The handoff's designated contact point sits inside the calibrated zone.
  const typed = records as Array<LedgerRecord & { contact_scene?: { x: number; height: number }; palm_regions?: Array<{ left: number; bottom: number; right: number; top: number }>; hit?: Array<{ left: number; bottom: number; right: number; top: number }> }>;
  const contact = typed[2]!.contact_scene!;
  const zone = moves.grandmaDoublePalm.cels[1]!.hit[0]!;
  assert.ok(zone.left <= contact.x * GRANDMA_SCALE && contact.x * GRANDMA_SCALE <= zone.right && zone.bottom <= contact.height * GRANDMA_SCALE && contact.height * GRANDMA_SCALE <= zone.top,
    'the calibrated zone covers the handoff contact point on the together-opening palms');
  // Both measured palm regions live inside the same one zone: one contact.
  for (const palm of (typed[2]!.palm_regions ?? []).map(scaleBox)) {
    assert.ok(zone.left <= palm.left && palm.right <= zone.right && zone.bottom <= palm.bottom && palm.top <= zone.top,
      'the measured palm region rides the shared contact zone');
  }
  assert.deepEqual(scaleBoxes(typed[2]!.hit!), [JSON.parse(JSON.stringify(zone))], 'the ledger records the same calibrated palm-pair zone');
});

test('the staged descriptor answers the standing Heavy through the shared route', () => {
  const d = FIGHTERS.descriptor('grandma');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the palms declare the Light and Heavy buttons, the scuff the Lead Kick and the boot the Rear Kick');
  assert.ok(d.grants.includes('grandmaDoublePalm'));
  assert.equal(fighterPubliclyPickable('grandma'), true, 'the released identity joins the public pickers (#1020)');
  const profile = humanProfile('grandma');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick']);
  const route = versusGuideEntries('grandma', FIGHTERS).filter(entry => entry.move === 'grandmaDoublePalm');
  assert.equal(route.length, 1, 'the seat guide lists exactly the double palm');
  assert.deepEqual(route[0]!.steps, [{ button: 'heavy' }], 'the guide route is the plain Heavy press');
  const viewer = characterById('grandma');
  const scene = viewer.scenes.find(entry => entry.id === 'grandmaDoublePalm');
  assert.ok(scene, 'the Animation Viewer stages the double-palm scene');
  assert.equal(scene!.label, 'Я занимала', 'the viewer card carries the approved move name');
});

test('the plain standing Heavy starts the double palm in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, heavyPress());
    assert.equal(b.me.action?.kind, 'grandmaDoublePalm', `${seat}: the double palm starts`);
    assert.equal(b.me.action?.chain, 0);
    const events = drain(b);
    assert.ok(events.every(event => !['launch'].includes(String((event as { type: string }).type))), `${seat}: the mid never launches`);
    b.round.dispose();
  }
});

test('every reserved stance and held direction stays refused, and a refused press never reaches the buffer', () => {
  // The guard and a held sideways or up direction refuse the neutral press;
  // the held crouch is no longer one: the Down + Heavy press hands off to the
  // registered crouching heavy palm (#1033), covered by its own contract.
  // Each variant starts with fresh directional history: a prior Back then
  // Forward + Heavy is the separate Trolley Wrap chord (#1138).
  for (const held of [{ block: true }, { left: true }, { right: true }, { up: true }] as const) {
    const b = branch('p1', MID);
    step(b, frame(held, [press('heavy')]));
    assert.equal(b.me.action, null, `${JSON.stringify(held)}: the standing press answers nothing`);
    assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
    drain(b);
    b.round.dispose();
  }
});

test('the Heavy never moves the Light hand alternation', () => {
  assert.equal(lightHandOf('grandmaDoublePalm'), null, 'the heavy is no light hand');
  const b = branch('p1', CLOSE);
  const handBefore = b.s.lightHand;
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  drain(b);
  assert.equal(b.s.lightHand, handBefore, 'the heavy start leaves the shared light hand alone');
  // The next Light still resolves to the installed near palm through the same
  // alternation, and the far slot keeps refusing into the same grant (#1028).
  step(b, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'grandmaNearPalm', 'the light after the heavy starts the near palm');
  drain(b);
  b.round.dispose();
});

test('the contact lives exactly inside the active window and scores once', () => {
  const b = branch('p1', CLOSE);
  const move = moves.grandmaDoublePalm;
  const windup = move.windup, active = move.active;
  assert.equal(move.cels[1]!.phase, 'active', 'the single contact cel opens the active window');
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  const otherHp0 = b.other.hp;
  let sawHit = false;
  for (let i = 0; i < 160 && b.me.action !== null; i++) {
    const events = step(b, idleFightInput());
    const time = b.me.action ? b.me.action.time : windup + active + move.recovery + 1;
    const inWindow = b.me.action !== null && time > windup && time <= windup + active;
    for (const event of events) {
      if (event.type !== 'hit') continue;
      assert.ok(!sawHit, 'both palms score one contact');
      sawHit = true;
      assert.ok(inWindow, `the contact lands inside the active window (t=${time.toFixed(4)})`);
      assert.equal(b.other.hp, otherHp0 - move.damage, 'the heavy scores its own damage exactly once');
    }
    if (!inWindow && b.me.action !== null) {
      assert.equal(b.other.hp, sawHit ? b.other.hp : otherHp0, 'no damage outside the active window');
    }
  }
  assert.ok(sawHit, 'the close palm pair connects');
  assert.equal(b.me.action, null, 'the move ends after its recovery');
  b.round.dispose();
});

test('the committed shift advances the root once and respects the wall', () => {
  // In the open the root moves forward by about the staged advance.
  const b = branch('p1', CLOSE);
  const rootBefore = b.me.x;
  const facing = b.me.facing;
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  let reached = 0;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    step(b, idleFightInput());
    reached = Math.max(reached, (b.me.x - rootBefore) * facing);
  }
  assert.ok(reached > 0 && reached <= 6.5 * GRANDMA_SCALE, `the body shift commits about the calibrated advance (got ${reached.toFixed(2)})`);
  b.round.dispose();
  // Pinned against the wall the shift clamps: no travel past the arena edge,
  // and the move still plays through its whole clock.
  const wallX = combatData.arena.maxX;
  const walled = branch('p1', FAR);
  walled.me.x = wallX;
  step(walled, heavyPress());
  assert.equal(walled.me.action?.kind, 'grandmaDoublePalm', 'the wall keeps the start');
  let maxX = walled.me.x;
  for (let i = 0; i < 200 && walled.me.action !== null; i++) {
    step(walled, idleFightInput());
    maxX = Math.max(maxX, walled.me.x);
  }
  assert.ok(maxX <= wallX + 1e-9, 'the shift never pushes through the wall');
  assert.equal(walled.me.action, null, 'the walled palm still ends');
  walled.round.dispose();
});

test('a whiff at beyond-palm range never scores and still recovers cleanly', () => {
  const b = branch('p1', FAR);
  const hp0 = b.other.hp, x0 = b.other.x;
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm', 'the double palm starts on the whiff too');
  const events = drain(b);
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'no contact out of reach');
  assert.equal(b.other.hp, hp0);
  assert.equal(b.other.x, x0, 'a whiff displaces nobody');
  assert.equal(b.me.action, null);
  for (let i = 0; i < 30; i++) step(b, idleFightInput());
  assert.equal(b.me.reaction, null, 'no residue after the whiff');
  b.round.dispose();
});

test('the standing guard blocks the palm pair: no health, the guard pays and nobody turns', () => {
  const b = branch('p1', CLOSE);
  const facingBefore = b.other.facing;
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp;
  const guard0 = b.other.guard;
  step(b, heavyPress(), frame({ block: true }));
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  const events = drain(b, frame({ block: true }));
  assert.ok(events.some(event => event.type === 'block'), 'the palm pair is blocked as one contact');
  assert.equal(events.filter(event => event.type === 'block').length, 1, 'the block resolves once for both palms');
  assert.equal(b.other.hp, hp0, 'a blocked palm pair scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facingBefore, 'the block never swaps sides');
  for (let i = 0; i < 40; i++) step(b, idleFightInput());
  assert.equal(b.me.action, null, 'the blocked palm still ends');
  b.round.dispose();
});

test('the landed palm pair keeps the heavy aftermath: hurt, push, unchanged sides', () => {
  const b = branch('p1', CLOSE);
  const facingMe = b.me.facing, facingOther = b.other.facing;
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  const events = drain(b);
  const hit = events.find(event => event.type === 'hit');
  assert.ok(hit, 'the palm pair connects');
  assert.equal(b.me.facing, facingMe, 'the sides stay');
  assert.equal(b.other.facing, facingOther);
  assert.ok(b.other.hp < b.other.maxHp);
  assert.equal(b.other.y, 0, 'the target stays grounded');
  for (let i = 0; i < 80; i++) step(b, idleFightInput());
  assert.equal(b.other.reaction, null, 'the heavy hurt clears back');
  b.round.dispose();
});

test('Retry relaunches the same lineup with no stale action and no duplicate damage', () => {
  const b = branch('p1', CLOSE);
  step(b, heavyPress());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm');
  drain(b);
  assert.ok(b.other.hp < b.other.maxHp, 'the exchange landed first');
  // The shared reset boundary a Retry uses: a fresh round of the same lineup.
  b.round.dispose();
  const fresh = branch('p1', CLOSE);
  assert.equal(fresh.me.action === null, true, 'the relaunched seat starts idle');
  assert.equal(fresh.other.hp, fresh.other.maxHp, 'the relaunched target owns full health');
  const events = step(fresh, heavyPress());
  assert.equal(fresh.me.action?.kind, 'grandmaDoublePalm', 'the double palm answers again after the retry');
  const hits = events.filter(event => event.type === 'hit').length;
  const drained = drain(fresh);
  assert.equal(drained.filter(event => event.type === 'hit').length + hits, 1, 'the retried round scores exactly one contact');
  fresh.round.dispose();
});

test('the cel clock replays the pinned GIF rhythm on the real frames', () => {
  const move = moves.grandmaDoublePalm;
  const windows: Array<[string, number]> = [];
  let t = 0;
  for (const cel of move.cels) {
    windows.push([`${cel.phase}@${cel.pose}`, t]);
    t += cel.duration;
  }
  assert.deepEqual(windows.map(([name]) => name),
    ['windup@1', 'active@2', 'settle@2', 'recovery@1', 'recovery@0'], 'the pose sequence: open, contact, recoil, return, idle');
  const read = (time: number): string => {
    const { cel } = celAt('grandmaDoublePalm', time, moves);
    return `${cel.phase}@${cel.pose}`;
  };
  assert.equal(read(0), 'windup@1');
  assert.equal(read(move.windup + 0.001), 'active@2', 'the contact cel draws the together-opening palms');
  assert.equal(strikeAt('grandmaDoublePalm', move.windup + 0.001, moves) >= 0, true, 'the strike zone is live in the active cel');
  assert.equal(strikeAt('grandmaDoublePalm', move.windup - 0.01, moves) >= 0, false, 'the preparation stays inactive');
  assert.equal(read(move.windup + move.active + 0.001), 'settle@2', 'the recoil holds the contact drawing');
  assert.equal(strikeAt('grandmaDoublePalm', move.windup + move.active + 0.001, moves) >= 0, false, 'the recoil stays inactive');
  assert.equal(read(move.windup + move.active + move.cels[2]!.duration + 0.01), 'recovery@1', 'the return replays the open');
  assert.equal(read(move.windup + move.active + move.cels[2]!.duration + move.cels[3]!.duration + 0.01), 'recovery@0', 'the settle replays the idle');
});
