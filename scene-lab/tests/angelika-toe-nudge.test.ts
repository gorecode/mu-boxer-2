import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { registeredClip, registeredClipPose, ANGELIKA_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Angelika's standing Lead Kick «Подвинься» (#1096): the three-cel
 * `angelikaToeNudge` clip of the pinned normals package answers the plain
 * neutral standing Lead Kick press through the shared standing melee route.
 * The reused idle-a opens, the toe-load preparation stays inactive, the
 * leading slipper meets one blockable low contact at shin height while the
 * rear slipper keeps the weight, the root stays fixed and the upper body
 * recoils subtly, and the return replays toe-load then idle-a. The named
 * `angelika` CPU proof stays #1091, the public release stays #1090 and the
 * human slice is the real DEV controls, the Animation Viewer and the human
 * Versus and Free Practice seats.
 */
const CLOSE = 150;
const FAR = 420;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string; decoded_alpha_sha256: string; decoded_opaque_rgba_sha256: string;
  rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  contact_scene?: { x: number; height: number };
  slipper_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-toe-nudge-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const baseSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/base-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; contact?: number[]; stanceReference?: string; reuse?: string }>;
};
const move = moves.angelikaToeNudge;
const IDLE = combatData.geometry.angelika;
const STANDING_CROWN = 313.7;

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
const standKick = (): FightInput => frame({}, [press('leadKick')]);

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
  me: Fighter;
  other: Fighter;
  seat: 'p1' | 'p2';
}

/** Angelika in either seat against a human-driven standing Boxer, at one gap. */
function branch(seat: 'p1' | 'p2', gap = CLOSE, options: { id?: string; registry?: typeof FIGHTERS } = {}): Branch {
  const id = options.id ?? 'angelika';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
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

/** Steps the clip to its end on idle samples and returns every event it produced. */
function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the toe nudge ends its clip');
  return events;
}

const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the standing Lead Kick joins the catalog on the shared standing route with the measured low tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 149, 'the standing Lead Kick moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaToeNudge'), true, 'the toe nudge is a catalog attack');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'the staged kit names all six staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'Angelika owns all six staged attacks');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'the staged kit names the three staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'Angelika owns the three staged attacks');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'the staged kit names all four staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'Angelika owns all four staged attacks');
  assert.deepEqual(meleeRoute('angelikaToeNudge'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the toe nudge is one standalone standing route that holds its stance');
  assert.equal(lightHandOf('angelikaToeNudge'), null, 'the toe nudge takes no standing Light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaToeNudge')), false,
    'the toe nudge joins no recipe');
  assert.equal(spriteSets.angelikaToeNudge.count, 3, 'the registered set carries the reused idle, toe-load and the toe-nudge contact');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaToeNudge');
  assert.equal(clip.set, 'angelikaToeNudge');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, toe-load and the toe-nudge contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length === 4, `cel ${binding.frame}: the measured standing envelope has four bands`);
    assert.deepEqual(boxes, combatData.geometry.angelikaToeNudge[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaToeNudge[0], manifest.angelika[0], 'the clip opens with the exact base idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 1, 0], 'the rhythm: toe-load, contact, toe-load return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.09, 0.10], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.ok(Math.abs(move.recovery - 0.19) < 1e-9, `the return sums to the pinned recovery (${move.recovery})`);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the toe nudge joins the shared light damage row');
  assert.equal(move.level, 'low', 'the toe nudge is one blockable low');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.angelikaToeNudge, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.angelikaToeNudge, false, 'no slide travel is declared');
  assert.equal(move.range, move.cels[1]!.hit[0]!.right + 65, 'the catalog reach follows the active low zone');
  assert.deepEqual(move.cels[1]!.hit, ledger[2]!.hit, 'the calibrated slipper low zone rides the active cel');
  for (const index of [0, 2, 3]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation and returns carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'toe-load', 'toe-nudge']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-toe-nudge-idle-a', 'angelika-toe-nudge-toe-load', 'angelika-toe-nudge-toe-nudge']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaToeNudge');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaToeNudge[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale) as unknown as number[],
      `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    if (entry.pose === 'idle-a') {
      assert.equal(sourceFrame.reuse, 'idle-a');
      assert.equal(entry.source_sha256, baseSums.get('poses/idle-a.png'), 'the opening cel is the base-kit idle-a drawing');
    } else {
      assert.equal(sourceFrame.stanceReference, 'idle-a', `${entry.id}: the kit standing stance reference`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaToeNudge[entry.index], entry.hurt, `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the slippers on the ground line`);
    assert.ok(Math.abs(entry.crown - STANDING_CROWN) <= 1.5, `${entry.id}: the standing silhouette keeps the kit height`);
    assert.ok(entry.pose_bounds.facingRight.back > 60, `${entry.id}: the figure keeps its back extent, the root stays planted`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, 'dbb78e822916319a14e0ba14ec393bde9686b86b979d49eec3b0aebdfdd5856e', 'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(idle.hurt, IDLE, 'the reused idle cel keeps the base standing envelope');
  assert.deepEqual(manifest.angelikaToeNudge[0], manifest.angelika[0], 'the runtime manifest reuses the base idle frame exactly');
  assert.equal(ledger[2]!.source_sha256, pinnedSums.get('poses/toe-nudge.png'), 'the contact drawing is the pinned toe-nudge cel');
});

test('the active zone follows the visible leading slipper at shin height and keeps the support planted', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['toe-nudge']!.contact!;
  assert.deepEqual(sourceContact, [652, 683], 'the pinned registration names the leading-slipper contact point');
  const expectedX = Number(((sourceContact[0]! - 346.258) * 0.403).toFixed(1));
  const expectedHeight = Number(((788 - sourceContact[1]!) * 0.403).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.ok(expectedX > 100, 'the toe nudge reaches measurably forward of the root');
  assert.ok(expectedHeight < 60, 'the contact sits at shin height near the floor');
  const zone = contact.hit![0]!;
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.deepEqual(zone, contact.slipper_box, 'the active zone is the measured slipper at the contact window');
  assert.ok(zone.bottom >= 5, 'the low zone stays above the floor');
  assert.ok(zone.top <= ledger[1]!.hurt[0]!.top, 'the low zone stays under the first standing band edge');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const strikeEnvelope = combatData.geometry.angelikaToeNudge[2]!;
  const widestRight = (boxes: typeof IDLE) => Math.max(...boxes.map(box => box.right));
  assert.ok(widestRight(strikeEnvelope) > widestRight(IDLE) + 25, 'the leading slipper projects past the idle silhouette');
  const prep = ledger[1]!;
  assert.ok(prep.crown <= ledger[0]!.crown, 'the toe-load preparation stays at or below the kit standing height');
});

test('the staged descriptor answers the Lead Kick and the viewer and guide list the toe nudge', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep'], 'the base controls and the staged attacks are granted');
  assert.equal(fighterPubliclyPickable('angelika'), false, 'the staged identity stays out of the public pickers until #1090');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy, Lead Kick and Rear Kick buttons are the attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaToeNudge');
  assert.equal(route.length, 1, 'the seat guide lists exactly one toe nudge');
  assert.deepEqual(route[0]!.steps, [{ button: 'leadKick' }], 'the guide route is the plain neutral Lead Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Подвинься');
  assert.equal(route[0]!.copy.en.label, 'Toe Nudge');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaToeNudge');
  assert.ok(scene, 'the Animation Viewer stages the toe-nudge scene');
  assert.equal(scene!.label, 'Подвинься', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
  assert.deepEqual(viewer.scenes.map(entry => entry.id),
    ['angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the viewer exposes all staged attacks and the base states');
});

test('the plain Lead Kick press starts the toe nudge in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, standKick());
    assert.equal(actionKind(b), 'angelikaToeNudge', `${seat}: the plain Lead Kick press starts the toe nudge`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, false, `${seat}: the kick plays from the standing stance`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaToeNudge', `${seat}: the clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the toe-load preparation`);
    const events: FightEvent[] = [];
    for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, idleFightInput()));
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaToeNudge').length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'angelikaToeNudge')!.power, 9, `${seat}: the nudge keeps its light damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the stance`);
    assert.equal(b.me.crouch, false, `${seat}: the stance stays standing after the move`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, the root stays planted and the target stays grounded', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x;
    const events = step(b, standKick());
    assert.equal(actionKind(b), 'angelikaToeNudge');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let time = 0;
    let targetAirborne = false;
    let sawDown = false;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup && time <= windup + active;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      if (b.other.y > 0) targetAirborne = true;
      if (b.other.reaction === 'down') sawDown = true;
      events.push(...step(b, idleFightInput()));
      assert.equal(b.me.x, rootX, `${seat}: the fixed root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the toe nudge connects`);
    assert.equal(b.other.maxHp - b.other.hp, 9, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the low light keeps the target grounded`);
    assert.equal(targetAirborne, false, `${seat}: the nudge never lifts the target`);
    assert.equal(sawDown, false, `${seat}: the light nudge is no knockdown`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0 && away < 40, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaToeNudge', 0), -1);
  assert.equal(strikeAt('angelikaToeNudge', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaToeNudge', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaToeNudge', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaToeNudge', move.windup + move.active), -1, 'the return strikes nothing');
  assert.equal(strikeAt('angelikaToeNudge', move.windup + move.active + move.recovery - 1 / 120), -1, 'the finish strikes nothing');
  const cel = (time: number) => celAt('angelikaToeNudge', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws toe-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the toe-nudge');
  assert.equal(cel(move.windup + move.active + 0.01).pose, 1, 'the return replays toe-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into the idle');
});

test('the low strike rule resolves both guard heights and a whiff leaves a usable recovery', () => {
  const lowGuard = frame({ block: true, down: true });
  const crouched = branch('p1');
  step(crouched, standKick(), lowGuard);
  assert.equal(actionKind(crouched), 'angelikaToeNudge');
  const held = drain(crouched, lowGuard);
  assert.equal(held.filter(event => event.type === 'block' && event.attack === 'angelikaToeNudge').length, 1,
    'the held crouching guard holds the low nudge');
  assert.equal(held.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked nudge scores no damage');
  crouched.round.dispose();

  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, standKick(), standGuard);
  assert.equal(actionKind(standing), 'angelikaToeNudge');
  const standEvents = drain(standing, standGuard);
  assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'angelikaToeNudge').length, 1,
    'the held standing guard cannot hold the low nudge');
  assert.equal(standEvents.filter(event => event.type === 'block').length, 0, 'the standing guard blocks no low contact');
  assert.equal(standing.other.hp, combatData.fighters.player.hp - 9, 'the nudge scores through the standing guard');
  standing.round.dispose();

  const far = branch('p1', FAR);
  step(far, standKick());
  assert.equal(actionKind(far), 'angelikaToeNudge', 'the whiff press still starts the toe nudge');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the nudge cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  // The recovery is usable: a fresh plain Lead Kick press lands after the whiff.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, standKick());
  assert.equal(actionKind(far), 'angelikaToeNudge', 'the recovered seat can start the toe nudge again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'angelikaToeNudge').length, 1, 'the second press lands');
  far.round.dispose();
});

test('a held Lead Kick across the recovery never starts a second toe nudge', () => {
  const b = branch('p1');
  step(b, standKick());
  assert.equal(actionKind(b), 'angelikaToeNudge', 'the toe nudge starts');
  const events: FightEvent[] = [];
  for (let i = 0; i < 160 && b.me.action !== null; i++) {
    // No new press events after the opening Lead Kick edge: holding the button never repeats.
    events.push(...step(b, idleFightInput()));
  }
  assert.equal(b.me.action, null, 'no second execution follows the held button');
  assert.equal(events.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  // After the clip ends, a held Lead Kick without a fresh press still starts nothing.
  for (let i = 0; i < 30; i++) step(b, idleFightInput());
  assert.equal(b.me.action, null, 'holding the Lead Kick button without a fresh press never restarts');
  b.round.dispose();
});

test('refused stances and commands leave the buffer untouched', () => {
  const b = branch('p1');
  for (const [label, sample] of [
    ['held guard with Down', frame({ block: true, down: true }, [press('leadKick')])],
    ['held guard', frame({ block: true }, [press('leadKick')])],
    ['Up + Lead Kick', frame({ up: true }, [press('leadKick')])],
    ['Left + Lead Kick', frame({ left: true }, [press('leadKick')])],
    ['Right + Lead Kick', frame({ right: true }, [press('leadKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    step(b, idleFightInput());
  }
  // The held-Down press belongs to the separate crouching slipper nudge
  // (#1100): the standing toe nudge keeps its plain neutral route.
  step(b, frame({ down: true }, [press('leadKick')]));
  assert.equal(actionKind(b), 'angelikaCrouchSlipNudge', 'the held crouch Lead Kick takes the crouching nudge route');
  drain(b);
  step(b, idleFightInput());
  // Releasing the crouch and pressing Lead Kick on the same transition still
  // refuses until the held stance has released on a later step.
  step(b, frame({ down: true }));
  assert.equal(b.me.crouch, true, 'the held Down enters the declared crouch');
  step(b, standKick());
  assert.equal(b.me.action, null, 'the standing press on the release transition answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the release-transition press buffers nothing');
  step(b, idleFightInput());
  assert.equal(b.me.crouch, false, 'the released Down leaves the crouch');
  step(b, standKick());
  assert.equal(actionKind(b), 'angelikaToeNudge', 'the plain press answers the toe nudge on the next step');
  drain(b);
  b.round.dispose();

  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(standKick());
  assert.equal(air.state.player.action, null, 'an airborne Lead Kick press starts nothing');
  air.dispose();
});

test('a partial installation keeps the kit self-contained', () => {
  const base = FIGHTERS.descriptor('angelika');
  const noKick = { ...base, id: 'angelika-no-toe-nudge', grants: base.grants.filter(grant => grant !== 'angelikaToeNudge') as readonly VoluntaryAbility[] };
  const noKickRegistry = defineFighterRegistry([noKick, FIGHTERS.descriptor('boxer')]);
  const a = branch('p1', CLOSE, { id: noKick.id, registry: noKickRegistry });
  const hp0 = a.other.hp;
  step(a, standKick());
  assert.equal(a.me.action, null, 'the plain press starts nothing without the grant');
  drain(a);
  assert.equal(a.other.hp, hp0, 'the refused press scores nothing');
  a.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, standKick());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaToeNudge').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 9, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.me.crouch, false, 'the rebuilt round starts upright');
  step(retry, standKick());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaToeNudge').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the contact/return envelopes', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaToeNudge', pose);
    assert.equal(binding.set, 'angelikaToeNudge');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaToeNudge', entry: pose });
  }
  assert.throws(() => registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaToeNudge', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const returnCel = celAt('angelikaToeNudge', move.windup + move.active + 0.001, moves).cel;
  assert.equal(returnCel.pose, 1, 'the return redraws toe-load');
  assert.deepEqual(returnCel.hurt, combatData.geometry.angelikaToeNudge[1], 'the return collides with the preparation envelope');
  const idleCel = celAt('angelikaToeNudge', move.windup + move.active + move.recovery - 0.01, moves).cel;
  assert.equal(idleCel.pose, 0, 'the last recovery step returns to the reused idle');
  assert.deepEqual(idleCel.hurt, IDLE, 'the final cel collides with the base standing envelope');
});
