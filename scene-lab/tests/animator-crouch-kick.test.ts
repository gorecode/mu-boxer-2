import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData, ANIMATOR_ATTACK_IDS, ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { idleFallbackPose } from '../src/fight/boxer-animation.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { referenceTarget } from '../src/animation-viewer/reference.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** The grounded crouch-kick command: Down + the declared Lead Kick button (#842). */
const kick = (): FightInput => frame({ down: true }, [press('leadKick')]);
const idle = (): FightInput => idleFightInput();
const crouch = (): FightInput => frame({ down: true });

/** Starts the round and steps past the countdown; the returned state is the mutable fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Animator on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 640): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  const s = begin(round);
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    // The mirrored seat anchors near the right wall so even the full kick range keeps both bodies inside the arena.
    s.worker.x = 1100; s.worker.facing = -1;
    s.player.x = 1100 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat, facing };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** Steps until the seat's action clears; returns every collected event. */
function finish(b: Branch, other: FightInput = idle(), hold: FightInput = idle()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 220 && b.me.action !== null; i++) {
    events.push(...step(b, hold, other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the crouch kick completes');
  return { events, steps };
}

/** The Animator's drawn cel through the idle-fallback registration. */
function drawn(b: Branch): number {
  return idleFallbackPose('animator', b.me, b.s.time, FIGHTERS);
}

test('the crouching kick is one approved four-cel clip with one low two-boot contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('animatorCrouchKick'));
  assert.ok(ANIMATOR_ATTACK_IDS.includes('animatorCrouchKick'), 'the Animator kick stays outside the Boxer art families');
  const m = moves.animatorCrouchKick;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.12, 19], ['windup', 0.12, 20], ['windup', 0.10, 21],
    ['active', 0.18, 22],
    ['recovery', 0.09, 21], ['recovery', 0.10, 20], ['recovery', 0.13, 19],
  ], 'lean, load and press build the push, the extend holds the contact, the staged art returns into the crouch');
  assert.ok(Math.abs(m.windup - .34) < 1e-9);
  assert.ok(Math.abs(m.active - .18) < 1e-9);
  assert.ok(Math.abs(m.recovery - .32) < 1e-9);
  // The existing grounded crouch kick's ordinary outcome as the tuning reference.
  assert.equal(m.damage, 13);
  assert.equal(m.level, 'low');
  assert.equal(m.reaction, 'light');
  assert.equal(m.lift, 0);
  assert.equal(m.push, 35);
  assert.equal(m.hitstun, 0.34);
  assert.deepEqual(m.stop, [0.045, 0.07]);
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the push and the return are inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the two-boot extend is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact: both boots resolve together, never twice');
  // The measured boots bound the zone: the drawn tip is 615.7 forward over the
  // 106.6..282.7 boot band, and the zone starts at the boots' base so the
  // torso and the planted mitts never strike.
  const measured = combatData.geometry.animatorCrouchKick;
  assert.deepEqual(Object.keys(measured).sort(), ['19', '20', '21', '22']);
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, 615.7, 'the active zone ends on the measured boot tip');
  assert.ok(hit.bottom <= 106.6 && hit.top >= 282.7, 'the measured boots sit inside the zone');
  assert.equal(hit.left, 450, 'the zone starts at the drawn boots, past the planted mitts');
  // The hurt envelopes are the measured per-pose tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose], `cel pose ${cel.pose} carries its own measured envelope`);
  // The production grant list keeps the ground movement, the guard, the claw
  // swipes (#843) and the one kick.
  assert.deepEqual(FIGHTERS.descriptor('animator').grants,
    ['walk', 'crouch', 'block', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise']);
  assert.deepEqual(fighterAttackGrants('animator'),
    ['animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise']);
  assert.deepEqual(FIGHTERS.descriptor('animator').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Heavy, Lead Kick and Rear Kick buttons are declared beside the claw Light button');
  assert.deepEqual(manifest.animator.slice(19), [
    { width: 721, height: 724, anchorX: 560, anchorY: 685, scale: 0.77 },
    { width: 651, height: 724, anchorX: 399, anchorY: 676, scale: 0.77 },
    { width: 988, height: 724, anchorX: 894, anchorY: 667, scale: 0.62 },
    { width: 1184, height: 724, anchorX: 1030, anchorY: 667, scale: 0.62 },
  ], 'the four approved cels register at their handoff anchors and scales');
  for (const pose of [19, 20, 21, 22]) {
    assert.deepEqual(registeredPose(ANIMATOR_POSE_REGISTRATION, pose), {
      pose, set: 'animator', frame: pose, contact: { table: 'animatorCrouchKick', entry: pose },
    }, `pose ${pose} is registered on the shared root`);
  }
});

test('the runtime assets are certified: four pinned sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type KickRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number }; bbox: number[];
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-crouch-kick-integration/runtime-assets.json', import.meta.url), 'utf8')) as KickRecord[];
  assert.deepEqual(records.map(record => record.index), [19, 20, 21, 22]);
  assert.deepEqual(records.map(record => record.id),
    ['animator-lean', 'animator-load', 'animator-press', 'animator-extend']);
  const sums = new Map(readFileSync(new URL('../../handoff/animator/crouch-kick-b-v2/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/crouch-kick-b-v2/registration.json', import.meta.url), 'utf8')) as {
    sprites: Record<string, { sha256: string; visualAlphaBounds: number[] }>;
  };
  for (const record of records) {
    const name = record.id.replace('animator-', 'kick-b-');
    assert.equal(record.key, 'animator');
    assert.equal(record.source_revision, '63da09036d42861544196ddaeac58fed46765425');
    assert.equal(record.rgba_matches_source, true, `${record.id}: decoded runtime pixels match the approved source`);
    assert.equal(record.sole_above_anchor, 0, `${record.id}: the approved contact sits on its anchor`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, registration.sprites[name]!.sha256, `${name} is the pinned cel`);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/crouch-kick-b-v2/', '')),
      `${record.source} must match the pinned sums`);
    assert.deepEqual(record.bbox, registration.sprites[name]!.visualAlphaBounds, `${name} silhouette drifted`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} stays lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(manifest.animator[record.index], record.registration, `${record.id}: manifest registration`);
    assert.equal(combatData.geometry.animatorCrouchKick[record.index]!.length, 3, `${record.id}: three measured silhouette bands`);
  }
});

test('Down + Lead Kick starts the crouch kick from the held crouch in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, crouch());
    assert.equal(b.me.crouch, true, `${seat}: the held crouch is live`);
    assert.equal(drawn(b), 2, `${seat}: the registered crouch is the live drawing`);
    const start = b.me.x, startFacing = b.me.facing;
    const events = step(b, kick());
    assert.equal(b.me.action?.kind, 'animatorCrouchKick', `${seat}: down + N starts the approved crouch kick`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    // The push draws the staged cels in the approved order, then the return replays them.
    const seen: number[] = [];
    for (let i = 0; i < 220 && b.me.action !== null; i++) {
      step(b, crouch());
      if (b.me.action === null) break;
      if (drawn(b) !== seen.at(-1)) seen.push(drawn(b));
    }
    assert.equal(b.me.action, null, `${seat}: the kick completes`);
    assert.deepEqual(seen, [19, 20, 21, 22, 21, 20, 19], `${seat}: the staged order plays forward and back`);
    assert.equal(b.me.crouch, true, `${seat}: the held crouch resumes after recovery`);
    assert.equal(drawn(b), 2, `${seat}: the registered crouch draws again`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    b.round.dispose();
  }
});

test('the standing and airborne presses are refused, and the move answers only from the grounded crouch', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The standing press: no granted standing kick, so no action starts and no score changes.
    const standing = branch(seat);
    step(standing, frame({}, [press('leadKick')]));
    assert.equal(standing.me.action, null, `${seat}: the standing press starts nothing`);
    assert.equal(standing.other.hp, 200, `${seat}: the refused press never scores`);
    // The airborne press: the grounded route is refused while the body is off the floor.
    const air = branch(seat);
    air.me.y = 40; air.me.vy = 100;
    step(air, kick());
    assert.equal(air.me.action?.kind ?? null, null, `${seat}: the airborne press starts nothing`);
    for (let i = 0; i < 120 && air.me.y > 0; i++) step(air, idle());
    assert.equal(air.me.y, 0, `${seat}: the body settles`);
    step(air, crouch());
    step(air, kick());
    assert.equal(air.me.action?.kind, 'animatorCrouchKick', `${seat}: the same press answers once grounded and crouched`);
    air.round.dispose();
    standing.round.dispose();
  }
});

test('the contact boundary follows the measured boots: the catalog range lands, one pixel further misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, moves.animatorCrouchKick.range);
    step(inside, kick());
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the boots reach the catalog range`);
    inside.round.dispose();

    const outside = branch(seat, moves.animatorCrouchKick.range + 1);
    step(outside, kick());
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the boots stop one pixel short`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never reacts`);
    outside.round.dispose();
  }
  // The reach hit carries the ordinary light reaction at the contact moment.
  const reach = branch('p1', moves.animatorCrouchKick.range);
  step(reach, kick());
  let reaction: string | null = null;
  for (let i = 0; i < 220 && reach.me.action !== null; i++) {
    const events = step(reach, crouch());
    if (events.some(event => event.type === 'hit')) reaction = reach.other.reaction;
  }
  assert.equal(reaction, 'light', 'the reach hit is an ordinary light hit');
  reach.round.dispose();
});

test('the boots pass a point-blank target: the contact band starts at the drawn boots, not the body', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const close = branch(seat, 140);
    step(close, kick());
    const whiffed = finish(close);
    assert.equal(whiffed.events.filter(event => event.type === 'hit').length, 0,
      `${seat}: a body pressed against the mitts sits behind the drawn boots`);
    close.round.dispose();
    // One step further out the boots overlap the body and land once.
    const near = branch(seat, 400);
    step(near, kick());
    const landed = finish(near);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the boots reach the close band`);
    near.round.dispose();
  }
});

test('the existing low guard blocks the two-foot kick; a standing guard does not', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held Down + block is the low guard the low line must not pass.
    const low = branch(seat, 560);
    const lowGuard = frame({ block: true, down: true });
    step(low, kick(), lowGuard);
    const blocked = finish(low, lowGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard keeps the kick out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded kick lands no contact`);
    assert.equal(low.other.hp, 200, `${seat}: the low guard keeps full health`);
    low.round.dispose();

    // A standing guard stops highs only: the low kick passes it.
    const stand = branch(seat, 560);
    const highGuard = frame({ block: true });
    step(stand, kick(), highGuard);
    let reaction: string | null = null;
    for (let i = 0; i < 220 && stand.me.action !== null; i++) {
      const events = step(stand, crouch(), highGuard);
      if (events.some(event => event.type === 'hit')) reaction = stand.other.reaction;
    }
    assert.equal(reaction, 'light', `${seat}: the passed kick is an ordinary light hit`);
    assert.equal(stand.other.hp, 200 - 13, `${seat}: the standing guard cannot stop the low line`);
    assert.equal(stand.other.y, 0, `${seat}: the target stays on the ground`);
    stand.round.dispose();
  }
});

test('the two boots resolve one outcome per use even while both overlap the target the whole active window', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 560);
    step(b, kick());
    const events = finish(b).events;
    const hits = events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: one contact inside the 180 ms two-boot window`);
    assert.equal(b.other.hp, 200 - 13, `${seat}: exactly the one ordinary damage`);
    // The contact frame agrees with the displayed drawing: the strike is live,
    // the zone is the extend cel's, and the shown cel is the extend drawing.
    assert.ok(hits[0]!.attack === 'animatorCrouchKick');
    b.round.dispose();
  }
});

test('the contact frame, the hit zone and the displayed drawing agree', () => {
  const b = branch('p1', 560);
  step(b, kick());
  let contactTime = -1;
  for (let i = 0; i < 60 && contactTime < 0; i++) {
    const events = step(b, crouch());
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside the active cel');
  assert.equal(strikeAt('animatorCrouchKick', contactTime, moves), 0, 'the strike is live at the contact');
  assert.equal(drawn(b), 22, 'the displayed drawing is the extend cel');
  const sprite = actorSprite(b.me, false, 'animator', b.s.time);
  assert.equal(sprite.category, 'animator', 'the contact drawing comes from the registered base set');
  assert.equal(sprite.index, 22, 'the active cel is the extend drawing');
  const geometry = fighterGeometry(b.me, true, moves, 'animator');
  assert.equal(geometry.hit.length, 1, 'the active contact carries the measured zone');
  assert.equal(geometry.hit[0]!.right, b.me.x + 615.7, 'the live zone ends on the drawn boot tip');
  assert.deepEqual(geometry.hurt, combatData.geometry.animatorCrouchKick['22']!.map(box => ({
    left: b.me.x + box.left, right: b.me.x + box.right, bottom: box.bottom, top: box.top,
  })), 'the live hurt envelope is the extend cel\'s measured silhouette');
  b.round.dispose();
});

test('interrupting the two-boot windup freezes the struck drawing without keeping a live attack', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const lethal of [false, true]) {
      const b = branch(seat, 614);
      if (lethal) b.me.hp = 11;
      step(b, crouch(), crouch());
      step(b, kick(), crouch());
      let before = 0;
      for (let i = 1; i < 50 && !b.me.stop; i++) {
        before = drawn(b);
        step(b, crouch(), i === 13 ? frame({ down: true }, [press('light')]) : crouch());
      }
      assert.equal(before, 21);
      assert.equal(b.me.hp, lethal ? 0 : 229);
      assert.equal(b.me.action, null);
      assert.equal(b.other.hp, 200);
      if (lethal) {
        assert.equal(b.me.interruptedKickPose, undefined);
      } else {
        const stopped = b.me.stun;
        assert.equal(stopped, moves.low.hitstun);
        assert.equal(b.me.stop, moves.low.stop[1]);
        const ordinary = { ...b.me };
        delete ordinary.interruptedKickPose;
        const geometry = fighterGeometry(ordinary, seat === 'p2', moves, 'animator');
        assert.equal(geometry.hit.length, 0);
        let ticks = 0;
        while (b.me.stop && ticks < 20) {
          assert.equal(drawn(b), before);
          assert.equal(b.me.stun, stopped);
          assert.deepEqual(fighterGeometry(b.me, seat === 'p2', moves, 'animator'), geometry);
          step(b, idle());
          ticks++;
        }
        assert.equal(ticks, Math.ceil(moves.low.stop[1] / dt));
        assert.equal(b.me.interruptedKickPose, undefined);
        assert.equal(drawn(b), 14);
        assert.equal(b.me.stun, stopped);
        step(b, idle());
        assert.equal(b.me.stun, stopped - dt);
      }
      b.round.dispose();
    }
  }
});

test('a saved interruption restores the frozen drawing and rejects impossible pose context', () => {
  const state = createFightState('street', true, { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } });
  state.phase = 'fighting'; state.countdown = 0; state.training.dummy = 'cpu';
  const session = new FightSession('street', true, state);
  for (let i = 0; i < 150 && !state.worker.stop; i++) {
    session.stepFrame(frame({ right: true, down: true }, i % 30 ? [] : [press('light')]));
  }
  assert.equal(state.worker.interruptedKickPose, 21);
  session.pause();
  session.stepFrame(idle());
  assert.equal(state.worker.interruptedKickPose, 21);
  session.resume();
  const raw = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(raw));
  assert.equal(idleFallbackPose('animator', restored.worker, restored.time), 21);
  for (const patch of [{ interruptedKickPose: 14 }, { stop: 0 }, { reaction: 'down' }]) {
    const data = JSON.parse(raw);
    Object.assign(data.state.worker, patch);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(data)), /interruptedKickPose/);
  }
  for (let i = 0; i < 9; i++) {
    session.stepFrame(idle());
    stepFight(restored, idleInput(), dt);
    assert.equal(restored.worker.stop, state.worker.stop);
    assert.equal(restored.worker.interruptedKickPose, state.worker.interruptedKickPose);
    assert.equal(restored.worker.stun, state.worker.stun);
  }
  assert.equal(idleFallbackPose('animator', restored.worker, restored.time), 14);
  const retry = restoreTrainingSnapshot(parseTrainingSnapshot(raw));
  const retrySession = sessionOf(retry);
  retrySession.training.stageExchange(614);
  assert.equal(retry.worker.interruptedKickPose, undefined);
  assert.equal(retry.worker.stop, 0);
  retrySession.dispose();
  sessionOf(restored).dispose();
  session.dispose();
});

test('hitstop holds the contact drawing, and released versus held Down choose the landing stance', () => {
  const b = branch('p1', 560);
  step(b, kick());
  let contactTime = -1;
  for (let i = 0; i < 60 && contactTime < 0; i++) {
    const events = step(b, crouch());
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, crouch());
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the extend pose');
  assert.equal(drawn(b), 22, 'the hitstop keeps the contact drawing');
  b.round.dispose();

  // Held Down: the kick finishes into the crouch.
  const held = branch('p1', 560);
  step(held, kick());
  const heldDone = finish(held, idle(), crouch());
  assert.equal(heldDone.events.filter(event => event.type === 'hit').length, 1, 'the held Down kick lands once');
  assert.equal(held.me.crouch, true, 'holding Down keeps the crouch after the kick');
  assert.equal(drawn(held), 2, 'the registered crouch draws again');
  held.round.dispose();

  // Released Down after the start: the kick still completes and the next step stands back up.
  const released = branch('p1', 560);
  step(released, kick());
  for (let i = 0; i < 8 && released.me.action; i++) step(released, idle());
  assert.ok(released.me.action, 'releasing Down does not cancel the running kick');
  const releasedDone = finish(released);
  assert.equal(releasedDone.events.filter(event => event.type === 'hit').length, 1, 'the released kick lands once');
  step(released, idle());
  assert.equal(released.me.crouch, false, 'the released Down stands the Animator back up');
  assert.ok([0, 1].includes(drawn(released)), 'the breathing idle resumes');
  released.round.dispose();
});

test('a whiff plays the whole staged clip and ordinary damage and pushback apply to a hit', () => {
  const b = branch('p1', moves.animatorCrouchKick.range + 40);
  const whiffX = b.other.x;
  step(b, kick());
  const done = finish(b);
  assert.equal(done.events.filter(event => event.type === 'miss').length, 1, 'the whiff resolves once');
  assert.equal(b.other.x, whiffX, 'a whiff pushes nobody');
  b.round.dispose();

  const hitRun = branch('p1', 560);
  const xBefore = hitRun.other.x;
  step(hitRun, kick());
  let reaction: string | null = null, pushed = false;
  for (let i = 0; i < 220 && hitRun.me.action !== null; i++) {
    const events = step(hitRun, crouch());
    if (events.some(event => event.type === 'hit')) reaction = hitRun.other.reaction;
    if (events.some(event => event.type === 'hit') || reaction !== null) pushed = pushed || hitRun.other.x > xBefore;
  }
  assert.equal(reaction, 'light', 'an ordinary light reaction, never a launcher');
  assert.ok(pushed, 'the clean hit pushes the target back with the ordinary rule');
  assert.equal(hitRun.other.y, 0, 'the hit never lifts the target');
  hitRun.round.dispose();
});

test('the shared commands keep their own routes and a fresh round answers the same kick', () => {
  // The Boxer's Down + N stays its own crouch kick; the Worker's N stays the
  // sweep; the Officer's Down + N stays the approved crouch kick.
  const boxerState = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxerState.phase = 'fighting'; boxerState.countdown = 0;
  const boxerSession = new FightSession('street', false, boxerState, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(crouch());
  boxerSession.stepFrame(kick());
  assert.equal(boxerState.player.action?.kind, 'crouchKick', 'the Boxer keeps its own crouch kick');
  boxerSession.dispose();

  const workerState = createFightState('street', false, legacyMatch(), FIGHTERS);
  workerState.phase = 'fighting'; workerState.countdown = 0;
  workerState.match.p1 = 'worker';
  const workerSession = new FightSession('street', false, workerState, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({}, [press('leadKick')]));
  assert.equal(workerState.player.action?.kind, 'sweep', 'the Worker keeps its own Lead Kick route');
  workerSession.dispose();

  const officerState = createFightState('street', false, legacyMatch(), FIGHTERS);
  officerState.phase = 'fighting'; officerState.countdown = 0;
  officerState.match.p1 = 'officer';
  const officerSession = new FightSession('street', false, officerState, undefined, undefined, FIGHTERS);
  officerSession.stepFrame(crouch());
  officerSession.stepFrame(kick());
  assert.equal(officerState.player.action?.kind, 'officerCrouchKick', 'the Officer keeps its own crouch kick');
  officerSession.dispose();

  // A fresh round: the same press answers again from the crouch.
  const b = branch('p1', 560);
  step(b, crouch());
  step(b, kick());
  assert.equal(b.me.action?.kind, 'animatorCrouchKick', 'a fresh round answers the same command');
  b.round.dispose();
});

test('a moment saved inside the crouch kick restores the same action and lands once', () => {
  const state = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 560; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouch());
  session.stepFrame(kick());
  for (let i = 0; i < 4; i++) session.stepFrame(crouch());
  assert.equal(state.player.action?.kind, 'animatorCrouchKick', 'the saved moment sits inside the kick windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'animatorCrouchKick', 'the file carries the live crouch kick');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'animatorCrouchKick', 'the restored moment keeps the same kick');
  let hits = 0, reaction: string | null = null;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    const events = restored.events as FightEvent[];
    if (events.some(event => event.type === 'hit')) {
      hits++;
      reaction = restored.worker.reaction;
    }
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored kick lands exactly once');
  assert.equal(restored.worker.hp, 200 - 13, 'the restored contact keeps the 13 damage');
  assert.equal(reaction, 'light', 'the restored contact never knocks down');
  assert.equal(restored.worker.y, 0, 'the restored contact keeps the body grounded');
  session.dispose();
});

test('the stand guide, the shared touch panel and the DEV viewer expose the crouch kick', () => {
  // The versus/practice guide keeps one Animator row with the Down + Lead Kick recipe.
  const guide = versusGuideEntries('animator', FIGHTERS);
  const row = guide.find(entry => entry.move === 'animatorCrouchKick');
  assert.ok(row, 'the pause guide lists the Animator crouch kick');
  assert.deepEqual(row!.steps, [{ hold: ['down'], button: 'leadKick' }]);
  for (const character of ['worker', 'boxer', 'officer'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'animatorCrouchKick'),
      `${character} keeps no Animator crouch-kick row`);
  }
  // The shared touch panel reaches the declared Lead Kick button on the Animator row.
  const panel = fighterTouchInputs('animator');
  assert.ok(panel.includes('leadKick') && panel.includes('down'), 'the shared panel prints the crouch and Lead Kick buttons');
  // The DEV viewer card carries the approved copy and the real scene.
  const card = referenceTarget('animator', 'animatorCrouchKick');
  assert.equal(card?.scene.move, 'animatorCrouchKick');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the staged cels at their real times.
  for (const [time, pose] of [[0, 19], [0.119, 19], [0.12, 20], [0.239, 20], [0.24, 21], [0.339, 21],
    [0.34, 22], [0.519, 22], [0.52, 21], [0.609, 21], [0.61, 20], [0.709, 20], [0.71, 19], [0.839, 19]] as const) {
    assert.equal(celAt('animatorCrouchKick', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('animatorCrouchKick', 0.33, moves), -1, 'the push windup has no contact');
  assert.equal(strikeAt('animatorCrouchKick', 0.35, moves), 0, 'the extend cel is the one contact window');
  assert.equal(strikeAt('animatorCrouchKick', 0.53, moves), -1, 'the staged return is inactive');
  // The route contract: the kick is a grounded crouched standalone start.
  const b = branch('p1');
  assert.ok(FIGHTERS.descriptor('animator').grants.includes('animatorCrouchKick'));
  assert.equal(b.me.action, null);
  b.round.dispose();
});

test('the crouch kick integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 183, 'the current rules identity version is pinned');
});
