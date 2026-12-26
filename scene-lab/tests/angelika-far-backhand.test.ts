import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterPubliclyPickable } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { celAt, strikeAt } from '../src/fight/moves.ts';
import { registeredClip, registeredClipPose, ANGELIKA_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';

/**
 * Angelika's far-hand backhand «За дверь!» (#1094): the three-cel
 * `angelikaFarBackhand` clip of the pinned normals package answers the plain
 * neutral grounded Light press through the shared hand alternation and the
 * standing melee route. The reused idle-a opens, the light-load preparation
 * stays inactive, the far sleeve crosses the front of the robe through the
 * opposing torso turn with the near hand held back at the waist through one
 * active chest-high contact, and the return replays light-load then idle-a;
 * the root stays planted and both slippers stay grounded. Until the near-hand
 * slap (#1093) is granted, the eligible installed far side repeats and a
 * refused press never advances the side selector. The named CPU witness stays
 * #1091 and public release #1090.
 */
const CLOSE = 170;
const FAR = 420;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  contact_scene?: { x: number; height: number };
  hand_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-far-backhand-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; contact?: number[] }>;
};
const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
  Array<{ id: string; source_sha256: string }>;
const move = moves.angelikaFarBackhand;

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

/** Angelika in either seat against a human-driven standing Boxer, at one gap. */
function branch(seat: 'p1' | 'p2', gap = CLOSE): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'angelika', p2Controller: 'human' });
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
  assert.equal(b.me.action, null, 'the backhand returns Angelika to the idle stance');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the far backhand registers the exact clip, the measured envelopes and the light tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the staged Angelika backhand moves the rules identity');
  assert.equal(spriteSets.angelikaFarBackhand.count, 3, 'the registered set carries the reused idle, the light-load prep and the far-backhand contact');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaFarBackhand');
  assert.equal(clip.set, 'angelikaFarBackhand');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, light-load and the far-backhand contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.angelikaFarBackhand[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaFarBackhand[0], manifest.angelika[0], 'the clip opens with the exact idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: light-load, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.07, 0.09, 0.10], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.equal(move.recovery, 0.26);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the standing light joins the shared light damage row');
  assert.equal(move.level, 'mid', 'the backhand is a mid');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.angelikaFarBackhand, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.angelikaFarBackhand, false, 'no slide travel is declared');
  assert.equal(move.range, 180 * ANGELIKA_X_SCALE + 65, 'the catalog reach follows the active zone');
  assert.deepEqual(move.cels[1]!.hit, scaleAngelikaBoxes(ledger[2]!.hit!, 'stand'), 'the calibrated far-sleeve zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'light-load', 'far-backhand']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-far-backhand-idle-a', 'angelika-far-backhand-light-load', 'angelika-far-backhand-far-backhand']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaFarBackhand');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaFarBackhand[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale) as unknown as number[],
      `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaFarBackhand[entry.index], scaleAngelikaBoxes(entry.hurt, 'stand'), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the slippers on the ground line`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, baseLedger.find(record => record.id === 'angelika-idle-a')!.source_sha256,
    'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(scaleAngelikaBoxes(idle.hurt, 'stand'), combatData.geometry.angelika, 'the reused idle cel keeps the base standing envelope');
  for (const entry of ledger.slice(1)) {
    assert.ok(entry.crown <= idle.crown + 2, `${entry.pose}: the shoulder turn never rises above the standing crown`);
  }
  assert.deepEqual(manifest.angelikaFarBackhand[0], manifest.angelika[0], 'the runtime manifest reuses the base idle frame exactly');
});

test('the active zone follows the visible hand and contact point under the standing crown', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['far-backhand']!.contact!;
  assert.deepEqual(sourceContact, [626, 128], 'the pinned registration names the hand contact point');
  const expectedX = Number(((sourceContact[0]! - 223.937) * 0.386).toFixed(1));
  const expectedHeight = Number(((781 - sourceContact[1]!) * 0.386).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  const zone = contact.hit![0]!;
  assert.deepEqual(zone, { left: 85, bottom: 210, right: 180, top: 283 }, 'the calibrated far-sleeve zone');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(contact.hand_box!.right > expectedX, 'the drawn hand extends past the pinned contact point');
  assert.ok(zone.right > contact.hand_box!.right + 10, 'the active zone carries the forward reach margin');
  assert.ok(zone.right > ledger[0]!.pose_bounds!.facingRight.front + 40, 'the far arm reaches past the standing front edge');
  assert.ok(zone.bottom >= 157 && zone.top <= 313.7, 'the zone stays chest-high under the standing crown');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  // The gathered load stays inside the standing silhouette while the backhand
  // reach extends past it; the slippers stay on the kit's own ground line.
  const idleEnvelope = combatData.geometry.angelika;
  const prepEnvelope = combatData.geometry.angelikaFarBackhand[1]!;
  const strikeEnvelope = combatData.geometry.angelikaFarBackhand[2]!;
  const widestRight = (boxes: typeof idleEnvelope) => Math.max(...boxes.map(box => box.right));
  const width = (boxes: typeof idleEnvelope) => widestRight(boxes) - Math.min(...boxes.map(box => box.left));
  assert.ok(width(prepEnvelope) < width(idleEnvelope), 'the light-load prep gathers inside the standing silhouette');
  assert.ok(width(strikeEnvelope) > width(idleEnvelope) + 4 * ANGELIKA_X_SCALE, 'the far backhand opens the stance through the strike');
  assert.ok(widestRight(strikeEnvelope) > widestRight(idleEnvelope), 'the backhand extends the forward reach past the idle front edge');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the strike cel keeps the grounded envelope');
});

test('the staged descriptor answers the standing Light and the Animation Viewer lists the backhand', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy and Lead Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the base controls and all sixteen staged attacks are granted');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy and Lead Kick buttons are the attack commands');
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaFarBackhand');
  assert.equal(route.length, 1, 'the seat guide lists exactly the far-hand backhand');
  assert.equal(route[0]!.steps.length, 1, 'the guide route is the plain Light press');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaFarBackhand');
  assert.ok(scene, 'the Animation Viewer stages the far-backhand scene');
  assert.equal(scene!.label, 'За дверь!', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
});

test('the shared alternation offers the near slap and the far backhand in turn', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaNearPalm', `${seat}: the installed near slap takes the first slot`);
    const nearEvents = drain(b);
    assert.equal(nearEvents.filter(event => event.type === 'hit' && event.attack === 'angelikaNearPalm').length, 1, `${seat}: the near slap lands once`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the near slap scores its own light damage once`);
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaFarBackhand', `${seat}: the backhand takes the next slot`);
    assert.equal(b.me.action?.chain, 0);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaFarBackhand', `${seat}: the registered clip draws while the backhand is live`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the light-load preparation`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaFarBackhand').length, 1, `${seat}: one contact`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 18, `${seat}: the backhand scores its own light damage once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the idle stance`);
    b.round.dispose();
  }
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    b.other.x = b.me.x + b.me.facing * FAR;
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaNearPalm', `${seat}: the slap still starts at range`);
    const nearWhiff = drain(b);
    assert.equal(nearWhiff.filter(event => event.type === 'hit').length, 0, `${seat}: a far press whiffs`);
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaFarBackhand', `${seat}: the backhand still starts at range`);
    const whiffEvents = drain(b);
    assert.equal(whiffEvents.filter(event => event.type === 'hit').length, 0, `${seat}: a far press whiffs`);
    assert.equal(b.other.hp, combatData.fighters.player.hp, `${seat}: a whiff scores nothing`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window and the root stays planted', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    // The installed near slap takes the first standing slot; spending it
    // brings the far backhand up on the shared alternation.
    step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaNearPalm');
    drain(b);
    const rootX = b.me.x, otherX = b.other.x;
    const hpBefore = b.other.hp;
    const events = step(b, lightPress());
    assert.equal(b.me.action?.kind, 'angelikaFarBackhand');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let time = 0;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup && time <= windup + active;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      events.push(...step(b, idleFightInput()));
      assert.equal(b.me.x, rootX, `${seat}: the fixed root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the close backhand connects`);
    assert.equal(hpBefore - b.other.hp, 9, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the light mid keeps the target grounded`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0 && away < 40, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaFarBackhand', 0), -1);
  assert.equal(strikeAt('angelikaFarBackhand', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaFarBackhand', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaFarBackhand', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaFarBackhand', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('angelikaFarBackhand', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('angelikaFarBackhand', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws light-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the far backhand');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.09).pose, 1, 'the return replays light-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the standing guard holds the backhand and a whiff leaves an ordinary recovery', () => {
  const b = branch('p1');
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp, guard0 = b.other.guard, facing = b.other.facing;
  // The installed near slap spends the first slot against the guard; the
  // alternation then brings the far backhand up to the held guard too.
  step(b, lightPress(), frame({ block: true }));
  assert.equal(b.me.action?.kind, 'angelikaNearPalm');
  const nearEvents = drain(b, frame({ block: true }));
  assert.equal(nearEvents.filter(event => event.type === 'block' && event.attack === 'angelikaNearPalm').length, 1,
    'the held standing guard resolves the near slap once');
  step(b, lightPress(), frame({ block: true }));
  assert.equal(b.me.action?.kind, 'angelikaFarBackhand');
  const events = drain(b, frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block' && event.attack === 'angelikaFarBackhand').length, 1,
    'the held standing guard resolves the mid backhand once');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, hp0, 'a blocked backhand scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facing, 'the block never swaps sides');
  b.round.dispose();

  const far = branch('p1', FAR);
  step(far, lightPress());
  assert.equal(far.me.action?.kind, 'angelikaNearPalm', 'the whiff press still starts the near slap');
  const nearWhiff = drain(far);
  assert.equal(nearWhiff.filter(event => event.type === 'miss').length, 1, 'the near spent window resolves as one miss');
  step(far, lightPress());
  assert.equal(far.me.action?.kind, 'angelikaFarBackhand', 'the whiff press still starts the backhand');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the backhand cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  // A fresh press after the recovery answers with the near slap again: the
  // shared alternation has cycled back to the near slot.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, lightPress());
  assert.equal(actionKind(far), 'angelikaNearPalm', 'the recovered seat answers with the near slap again');
  assert.equal(drain(far).filter(event => event.type === 'hit').length, 1, 'the second press lands');
  far.round.dispose();
});

test('every refused stance or button leaves the buffer and the side selector untouched', () => {
  const b = branch('p1');
  const hand0 = handOf(b);
  for (const [label, sample] of [
    ['held guard', frame({ block: true }, [press('light')])],
    ['held down+guard', frame({ down: true, block: true }, [press('light')])],
    ['heavy under guard', frame({ block: true }, [press('heavy')])],
    ['lead kick under guard', frame({ block: true }, [press('leadKick')])],
    ['rear kick under guard', frame({ block: true }, [press('rearKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    step(b, idleFightInput());
  }
  // The held Down + Light press belongs to the #1098 crouching palm shove
  // now: it starts that clip on the crouched route and never spends the
  // standing hand selection, so the standing backhand keeps its refusal.
  step(b, frame({ down: true }, [press('light')]));
  assert.equal(actionKind(b), 'angelikaCrouchShoo', 'the held crouch press takes the crouching shove route');
  assert.equal(handOf(b), hand0, 'the crouched press never advances the side selector');
  assert.equal(drain(b).filter(event => event.type === 'hit' && event.attack === 'angelikaFarBackhand').length, 0,
    'the crouched press never starts the standing backhand');
  for (let i = 0; i < 20; i++) step(b, frame({ down: true }));
  step(b, idleFightInput());
  // A grounded press is refused while the body is airborne too.
  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('light')]));
  assert.equal(air.state.player.action, null, 'an airborne Light press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
  b.round.dispose();
});

test('the shared alternation advances the selector and a refused press never advances it', () => {
  const b = branch('p1');
  const hand0 = handOf(b);
  assert.equal(hand0, 'jab', 'the shared alternation starts on the near slot');
  // A guard press before any start is refused and leaves the selector untouched.
  step(b, frame({ block: true }, [press('light')]));
  assert.equal(b.me.action, null, 'the guard refuses the backhand before the buffer');
  assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  assert.equal(handOf(b), 'jab', 'the refused press never advances the side selector');
  step(b, idleFightInput());
  // With both sides installed the shared alternation answers near then far
  // then near, each real start storing the opposite slot as the next hand.
  const expected = ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaNearPalm'];
  const hands = ['cross', 'jab', 'cross'];
  for (let round = 0; round < 3; round++) {
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, lightPress());
    assert.equal(actionKind(b), expected[round], `repeat ${round + 1}: the alternation offers ${expected[round]}`);
    assert.equal(handOf(b), hands[round], `repeat ${round + 1}: an actual start stores the next hand exactly once`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `repeat ${round + 1}: one contact`);
    for (let i = 0; i < 12; i++) step(b, idleFightInput());
  }
  // An invalid press between real starts never moves that selector.
  step(b, frame({ block: true }, [press('light')]));
  assert.equal(b.me.action, null);
  assert.equal(handOf(b), 'cross', 'the refused press leaves the selector where the actual start left it');
  // A press during the windup does not queue a second execution or a chain.
  b.other.x = b.me.x + b.me.facing * CLOSE;
  step(b, lightPress());
  assert.equal(actionKind(b), 'angelikaFarBackhand', 'the cross slot resolves the far backhand');
  const during = step(b, lightPress());
  assert.equal(during.every(event => event.type !== 'hit'), true);
  const rest = drain(b);
  assert.equal(rest.filter(event => event.type === 'hit').length, 1, 'the single execution lands once');
  assert.equal(b.me.action, null, 'no second backhand follows the queued press');
  assert.equal(handOf(b), 'jab', 'the single far start flips the shared hand back to the near slot');
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, lightPress());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaNearPalm').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 9, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.other.hp, retry.other.maxHp, 'the rebuilt round restores health');
  step(retry, lightPress());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaNearPalm').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the recoil envelope of the same drawing', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaFarBackhand', pose);
    assert.equal(binding.set, 'angelikaFarBackhand');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaFarBackhand', entry: pose });
  }
});
