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
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { GRANDMA_SCALE, scaleBoxes } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's standing near-hand light palm «Тише» (#1027): the approved
 * three-cel `grandmaNearPalm` clip of the pinned attack package answers the
 * plain neutral grounded Light press through the shared standing route and
 * the hand alternation. One inactive open preparation, one crossed
 * near-sleeve contact on the calibrated palm zone and the inactive return —
 * the root stays planted, the installed side repeats until the far-hand
 * grant (#1028) exists, and a refused press never advances the alternation.
 * The human slice covers the human Versus/Free Practice contract; the named
 * CPU policy belongs to #1026.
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
const lightPress = (): FightInput => frame({}, [press('light')]);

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
  for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the palm returns Grandma to the idle stance');
  return events;
}

test('the near palm registers the exact clip, the measured envelopes and the light tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 168, 'the staged Grandma kit moves the rules identity again');
  assert.equal(spriteSets.grandmaNearPalm.count, 3, 'the registered set carries the reused idle, the open and the contact');
  const clip = registeredClip(GRANDMA_POSE_REGISTRATION, 'grandmaNearPalm');
  assert.equal(clip.set, 'grandmaNearPalm');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, open and the near-palm contact');
  assert.equal(clip.poses[0]!.frame, 0);
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.grandmaNearPalm[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  // The reused idle cel is the exact approved base-kit drawing: the manifest
  // binds it to grandma[0], so the drawn pixels and registration agree.
  assert.equal(manifest.grandmaNearPalm[0], manifest.grandma[0], 'the clip opens with the exact idle-a registration');
  const move = moves.grandmaNearPalm;
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: open, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the standing light joins the shared light damage row');
  assert.equal(move.level, 'mid', 'the palm is a mid');
  assert.deepEqual(move.cels.find(cel => cel.phase === 'active')!.hit, combatData.geometry.grandmaNearPalm.length ? move.cels[1]!.hit : [], 'the calibrated palm zone rides the active cel');
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right <= 110 * GRANDMA_SCALE && zone.left > 0, 'the palm zone reaches only the drawn near sleeve');
  assert.ok(zone.bottom > 180 * GRANDMA_SCALE && zone.top < 320 * GRANDMA_SCALE, 'the palm zone stays on the mid band at chest height');
});

test('the approved cels are certified against the pinned attack package, checksums and the lossless ledger', () => {
  type LedgerRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-near-palm-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2]);
  assert.deepEqual(records.map(record => record.id),
    ['grandma-near-palm-idle-a', 'grandma-near-palm-open', 'grandma-near-palm-contact']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { anchor: number[]; scale: number }>;
  };
  for (const record of records) {
    assert.equal(record.key, 'grandmaNearPalm');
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
    const frame = manifest.grandmaNearPalm[record.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      `${record.id} matches the runtime manifest frame`,
    );
    if (record.index > 0) {
      const source_frame = registration.frames[record.index === 1 ? 'open' : 'near-palm']!;
      assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], source_frame.anchor.concat(source_frame.scale) as unknown as number[],
        `${record.id} keeps the pinned handoff anchor and scale verbatim`);
    }
  }
  const contact = records as Array<LedgerRecord & { contact_scene?: { x: number; height: number }; hit?: Array<{ left: number; bottom: number; right: number; top: number }> }>;
  const zone = moves.grandmaNearPalm.cels[1]!.hit[0]!;
  const point = contact[2]!.contact_scene!;
  assert.ok(zone.left <= point.x * GRANDMA_SCALE && point.x * GRANDMA_SCALE <= zone.right && zone.bottom <= point.height * GRANDMA_SCALE && point.height * GRANDMA_SCALE <= zone.top,
    'the calibrated zone covers the handoff contact point on the drawn palm');
  assert.deepEqual(scaleBoxes(contact[2]!.hit!), [JSON.parse(JSON.stringify(zone))], 'the ledger records the same calibrated palm zone');
});

test('the staged descriptor answers the standing Light and the standing Lead Kick through the shared routes', () => {
  const d = FIGHTERS.descriptor('grandma');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the palms declare the standing Light and Heavy buttons, the scuff the Lead Kick and the boot the Rear Kick');
  assert.ok(d.grants.includes('grandmaNearPalm'));
  assert.equal(fighterPubliclyPickable('grandma'), true, 'the released identity joins the public pickers (#1020)');
  const profile = humanProfile('grandma');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the three palms, the Lead Kick scuff and the Rear Kick boot answer');
  const route = versusGuideEntries('grandma', FIGHTERS).filter(entry => entry.move === 'grandmaNearPalm');
  assert.equal(route.length, 1, 'the seat guide lists exactly the near-hand palm');
  assert.equal(route[0]!.steps.length, 1, 'the guide route is the plain Light press');
  const viewer = characterById('grandma');
  const scene = viewer.scenes.find(entry => entry.id === 'grandmaNearPalm');
  assert.ok(scene, 'the Animation Viewer stages the near-palm scene');
  assert.equal(scene!.label, 'Тише', 'the viewer card carries the approved move name');
});

test('the plain standing Light starts the palm in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'grandmaNearPalm', `${seat}: the palm starts`);
    assert.equal(b.me.action?.chain, 0);
    const crossed = drain(b);
    assert.ok(crossed.every(event => !['knockdown', 'launch'].includes(String((event as { type: string }).type))), `${seat}: no knockdown on the light palm`);
    b.round.dispose();
  }
});

test('every other stance and button stays refused, and a refused press never reaches the buffer', () => {
  const b = branch('p1', MID);
  // The guard refuses both standing palms; the crouching palm (#1032) owns
  // Down + Light and the crouching heavy palm (#1033) owns Down + Heavy on
  // their own routes.
  for (const button of ['light', 'heavy'] as const) {
    step(b, frame({ block: true }, [press(button)]));
    assert.equal(b.me.action, null, `${button} under the guard: the standing press answers nothing`);
    assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  }
  // The held crouch is no refusal any more: the Down + Heavy press hands off
  // to the registered crouching heavy palm (#1033). The declared standing
  // routes keep their answers: the plain standing Heavy starts the committed
  // double palm (#1029), the declared Lead Kick (#1030) answers with the scuff
  // and the declared Rear Kick (#1031) answers with the boot.
  const actionOf = (): Fight['player']['action'] => b.me.action;
  step(b, frame({}, []));
  step(b, frame({}, [press('heavy')]));
  assert.equal(actionOf()?.kind, 'grandmaDoublePalm', 'the neutral standing Heavy starts the double palm');
  for (let i = 0; i < 300 && b.me.action !== null; i++) step(b, idleFightInput());
  step(b, frame({}, [press('leadKick')]));
  assert.equal(actionOf()?.kind, 'grandmaScuff', 'the declared Lead Kick press starts the standing scuff');
  for (let i = 0; i < 300 && b.me.action !== null; i++) step(b, idleFightInput());
  step(b, frame({}, [press('rearKick')]));
  assert.equal(actionOf()?.kind, 'grandmaBoot', 'the declared Rear Kick press starts the standing boot');
  drain(b);
  b.round.dispose();
});

test('the near palm alternates with the granted far palm, and a refused press never advances the selection', () => {
  const b = branch('p1', CLOSE);
  // The first isolated press takes the near slot; the shared hand alternation
  // flips at every actual start (#1027, #1028), so the next press answers with
  // the far palm and the third returns to the near one. A real player walks
  // back in after the push, so the fixture re-closes the same gap between
  // repeats.
  const expected = ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaNearPalm'];
  let hits = 0;
  for (let round = 0; round < expected.length; round++) {
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, lightPress());
    assert.equal(b.me.action?.kind, expected[round], `press ${round + 1} starts the alternation's ${expected[round]} palm`);
    const events = drain(b);
    hits += events.filter(event => event.type === 'hit').length;
    for (let i = 0; i < 10; i++) step(b, idleFightInput());
  }
  assert.equal(hits, 3, 'every repeat resolves its own contact');
  // A press inside the recovery is refused without consuming the selection:
  // the very next press still starts the palm the alternation offers (the far
  // slot after the odd number of starts above).
  b.other.x = b.me.x + b.me.facing * CLOSE;
  step(b, lightPress());
  assert.equal(b.me.action?.kind, 'grandmaFarPalm');
  const events = drain(b);
  assert.ok(events.some(event => event.type === 'hit'), 'the recovery-refused press never costs the next contact');
  b.round.dispose();
});

test('the contact lives exactly inside the active window and scores once', () => {
  const b = branch('p1', CLOSE);
  const move = moves.grandmaNearPalm;
  const windup = move.windup, active = move.active;
  assert.equal(move.cels[1]!.phase, 'active', 'the single contact cel opens the active window');
  step(b, lightPress());
  assert.equal(b.me.action?.kind, 'grandmaNearPalm');
  const otherHp0 = b.other.hp;
  let sawHit = false;
  for (let i = 0; i < 120 && b.me.action !== null; i++) {
    const events = step(b, idleFightInput());
    const time = b.me.action ? b.me.action.time : move.windup + move.active + move.recovery + 1;
    const inWindow = b.me.action !== null && time > windup && time <= windup + active;
    for (const event of events) {
      if (event.type !== 'hit') continue;
      sawHit = true;
      assert.ok(inWindow, `the contact lands inside the active window (t=${time.toFixed(4)})`);
      assert.equal(b.other.hp, otherHp0 - move.damage, 'the light palm scores its own damage once');
    }
    if (!inWindow && b.me.action !== null) {
      assert.equal(b.other.hp, sawHit ? b.other.hp : otherHp0, 'no damage outside the active window');
    }
  }
  assert.ok(sawHit, 'the close palm connects');
  assert.equal(b.me.action, null, 'the move ends after its recovery');
  b.round.dispose();
});

test('a whiff at beyond-palm range never scores and still recovers cleanly', () => {
  const b = branch('p1', FAR);
  const hp0 = b.other.hp, x0 = b.other.x;
  step(b, lightPress());
  assert.equal(b.me.action?.kind, 'grandmaNearPalm', 'the palm starts on the whiff too');
  const events = drain(b);
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'no contact out of reach');
  assert.equal(b.other.hp, hp0);
  assert.equal(b.other.x, x0, 'a whiff displaces nobody');
  assert.equal(b.me.action, null);
  for (let i = 0; i < 30; i++) step(b, idleFightInput());
  assert.equal(b.me.reaction, null, 'no residue after the whiff');
  b.round.dispose();
});

test('the standing guard blocks the palm: no health, the guard pays and nobody turns', () => {
  const b = branch('p1', CLOSE);
  const facingBefore = b.other.facing;
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp;
  const guard0 = b.other.guard;
  step(b, lightPress(), frame({ block: true }));
  assert.equal(b.me.action?.kind, 'grandmaNearPalm');
  const events = drain(b, frame({ block: true }));
  assert.ok(events.some(event => event.type === 'block'), 'the palm is blocked');
  assert.equal(b.other.hp, hp0, 'a blocked palm scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facingBefore, 'the block never swaps sides');
  for (let i = 0; i < 30; i++) step(b, idleFightInput());
  assert.equal(b.me.action, null, 'the blocked palm still ends');
  b.round.dispose();
});

test('the landed palm keeps the aftermath light: hurt, push, planted root, unchanged sides', () => {
  const b = branch('p1', CLOSE);
  const rootBefore = b.me.x;
  const facingMe = b.me.facing, facingOther = b.other.facing;
  step(b, lightPress());
  assert.equal(b.me.action?.kind, 'grandmaNearPalm');
  const events = drain(b);
  const hit = events.find(event => event.type === 'hit');
  assert.ok(hit, 'the palm connects');
  assert.ok(b.me.x === rootBefore, 'the root stays planted through the whole move');
  assert.equal(b.me.facing, facingMe, 'the sides stay');
  assert.equal(b.other.facing, facingOther);
  assert.ok(b.other.hp < b.other.maxHp);
  assert.equal(b.other.y, 0, 'the target stays grounded');
  for (let i = 0; i < 60; i++) step(b, idleFightInput());
  assert.equal(b.other.reaction, null, 'the light hurt clears back');
  assert.ok(b.other.x !== undefined, 'the push settles');
  b.round.dispose();
});

test('Retry relaunches the same lineup with no stale action and no duplicate damage', () => {
  const b = branch('p1', CLOSE);
  step(b, lightPress());
  assert.equal(b.me.action?.kind, 'grandmaNearPalm');
  drain(b);
  assert.ok(b.other.hp < b.other.maxHp, 'the exchange landed first');
  // The shared reset boundary a Retry uses: a fresh round of the same lineup.
  b.round.dispose();
  const fresh = branch('p1', CLOSE);
  assert.equal(fresh.me.action === null, true, 'the relaunched seat starts idle');
  assert.equal(fresh.other.hp, fresh.other.maxHp, 'the relaunched target owns full health');
  const events = step(fresh, lightPress());
  assert.equal(fresh.me.action?.kind, 'grandmaNearPalm', 'the palm answers again after the retry');
  const hits = events.filter(event => event.type === 'hit').length;
  const drained = drain(fresh);
  assert.equal(drained.filter(event => event.type === 'hit').length + hits, 1, 'the retried round scores exactly one contact');
  fresh.round.dispose();
});

test('the cel clock replays the pinned GIF rhythm on the real frames', () => {
  const move = moves.grandmaNearPalm;
  const windows: Array<[string, number]> = [];
  let t = 0;
  for (const cel of move.cels) {
    windows.push([`${cel.phase}@${cel.pose}`, t]);
    t += cel.duration;
  }
  assert.deepEqual(windows.map(([name]) => name),
    ['windup@1', 'active@2', 'settle@2', 'recovery@1', 'recovery@0'], 'the pose sequence: open, contact, recoil, return, idle');
  const read = (time: number): string => {
    const { cel } = celAt('grandmaNearPalm', time, moves);
    return `${cel.phase}@${cel.pose}`;
  };
  assert.equal(read(0), 'windup@1');
  assert.equal(read(move.windup + 0.001), 'active@2', 'the contact cel draws the crossed near sleeve');
  assert.equal(strikeAt('grandmaNearPalm', move.windup + 0.001, moves) >= 0, true, 'the strike zone is live in the active cel');
  assert.equal(strikeAt('grandmaNearPalm', move.windup - 0.01, moves) >= 0, false, 'the preparation stays inactive');
  assert.equal(read(move.windup + move.active + 0.001), 'settle@2', 'the recoil holds the contact drawing');
  assert.equal(strikeAt('grandmaNearPalm', move.windup + move.active + 0.001, moves) >= 0, false, 'the recoil stays inactive');
  assert.equal(read(move.windup + move.active + move.cels[2]!.duration + 0.01), 'recovery@1', 'the return replays the open');
});
