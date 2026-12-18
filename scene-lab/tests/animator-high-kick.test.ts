import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { moves, poseLimit } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const kick = (): FightInput => frame({}, [{ type: 'press', button: 'rearKick' }]);
const block = (): FightInput => frame({ block: true });
const manifest = validateSpriteManifest(manifestJson);

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
}

function branch(seat: 'p1' | 'p2', gap = 340): Branch {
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

function until(b: Branch, predicate: () => boolean, limit = 160, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !predicate(); i++) events.push(...step(b, sample, other));
  assert.ok(predicate(), 'the fixed-step condition is reached');
  return events;
}

function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 300 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the high kick completes');
  return events;
}

const actionKind = (b: Branch): string => b.me.action?.kind ?? '';
const drawn = (b: Branch): { category: string; index: number } => idleFallbackSprite('animator', b.me, b.s.time);

test('the approved v8 high kick owns one planted clip, measured envelopes and the declared Rear Kick grant', () => {
  assert.ok(ATTACK_IDS.includes('animatorHighKick'));
  assert.ok(ANIMATOR_ATTACK_IDS.includes('animatorHighKick'));
  const m = moves.animatorHighKick;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.09, 0], ['windup', 0.09, 1], ['windup', 0.08, 2], ['windup', 0.08, 3],
    ['active', 0.12, 4],
    ['recovery', 0.07, 3], ['recovery', 0.07, 2], ['recovery', 0.07, 1], ['recovery', 0.09, 0],
  ], 'lean -> load -> press -> rise -> extend, then the staged recovery through the same cels');
  assert.ok(Math.abs(m.windup - 0.34) < 1e-9);
  assert.ok(Math.abs(m.active - 0.12) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.3) < 1e-9);
  assert.equal(m.damage, 18);
  assert.equal(m.level, 'high');
  assert.equal(m.reaction, 'heavy');
  assert.equal(m.lift, 0, 'the high kick is not a launcher');
  assert.equal(m.push, 75);
  assert.equal(m.hitstun, 0.42);
  assert.deepEqual(m.stop, [0.06, 0.085]);
  assert.equal('advance' in m, false);
  assert.equal('slide' in m, false);
  assert.equal('strikes' in m, false);
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1);
  assert.equal(active[0]!.hit.length, 1, 'one high strike zone covers both boots');
  assert.deepEqual(active[0]!.hit, [{ left: 259.6, bottom: 400, right: 456.2, top: 506.5 }]);
  assert.equal(m.range, 456.2 + 65, 'reach follows the measured boot tip');
  assert.equal(poseLimit('animatorHighKick'), 4, 'the clip owns its separate five-cel set');
  for (const cel of m.cels) {
    assert.deepEqual(cel.hurt, combatData.geometry.animatorHighKick[cel.pose], 'every cel hurt envelope follows its own pose');
    assert.equal(cel.hit.length, cel.phase === 'active' ? 1 : 0, 'only the contact cel carries a strike zone');
  }
  for (const pose of [0, 1, 2, 3, 4]) {
    const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, 'animatorHighKick', pose);
    assert.equal(binding.set, 'animatorHighKick');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'animatorHighKick', entry: pose });
  }
  assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes('animatorHighKick')), false);
  assert.deepEqual(FIGHTERS.descriptor('animator').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(fighterAttackGrants('animator'), [
      'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.equal(FIGHTERS.descriptor('animator').policy, 'animator', 'the kit answers the named CPU policy (#857)');
  assert.equal(FIGHTERS.descriptor('animator').picker, undefined);
  assert.equal(FIGHTERS.descriptor('animator').roster, true, 'the release joins the public rosters (#858)');
  assert.ok(fighterTouchInputs('animator').includes('rearKick'));
});

test('the five runtime cels match the pinned v8 sources, registrations, checksums and lossless ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
    hit?: { left: number; bottom: number; right: number; top: number };
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-high-kick-v8/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  const sums = new Map(readFileSync(new URL('../../handoff/animator/high-kick-b-v8/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!, hash!] as const; }));
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(records.map(record => record.id), [
    'animator-high-kick-lean', 'animator-high-kick-load', 'animator-high-kick-press',
    'animator-high-kick-rise', 'animator-high-kick-extend',
  ]);
  for (const record of records) {
    assert.equal(record.key, 'animatorHighKick');
    assert.equal(record.source_revision, 'fb23e2b3881a7f6debb778387a016bb9728b2eae');
    assert.equal(record.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/high-kick-b-v8/', '')));
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.deepEqual(manifest.animatorHighKick[record.index], record.registration);
    assert.equal(record.sole_above_anchor, 0, 'both hands/support stay on the floor line');
    assert.deepEqual(combatData.geometry.animatorHighKick[record.index], record.hurt);
  }
  const extend = records[4]!;
  assert.deepEqual(extend.hit, { left: 259.6, bottom: 400, right: 456.2, top: 506.5 }, 'the measured high boot zone follows the extend silhouette');
  assert.deepEqual(moves.animatorHighKick.cels[4]!.hit, [extend.hit]);
});

test('the Rear Kick command starts the approved high kick from legal standing starts in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const startX = b.me.x;
    step(b, kick());
    assert.equal(actionKind(b), 'animatorHighKick', `${seat}: the declared Rear Kick button starts the high kick`);
    assert.equal(b.me.action?.chain ?? -1, 0);
    assert.equal(b.me.crouch, false, `${seat}: the standing kick leaves the stance standing`);
    assert.equal(b.s.series.length, 0, `${seat}: no landed-series bookkeeping is invented`);
    const events = until(b, () => b.me.action === null, 200, idleFightInput());
    assert.equal(b.me.x, startX, `${seat}: the planted root does not travel`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1);
    assert.equal(events.find(event => event.type === 'hit')?.attack, 'animatorHighKick');
    assert.equal(b.other.hp, 182);
    assert.equal(drawn(b).category, 'animator');
    b.round.dispose();
  }
});

test('crouched, airborne and guarded presses refuse the standing kick before the buffer and reset cleanly', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    // Held crouch: the Down chord answers with the rising hop bite (#917);
    // the standing kick itself stays refused.
    until(b, () => b.me.crouch, 30, frame({ down: true }), idleFightInput());
    step(b, frame({ down: true }, [{ type: 'press', button: 'rearKick' }]));
    for (let i = 0; i < 30; i++) step(b, frame({ down: true }));
    assert.equal(b.me.action?.kind, 'animatorHopRise', `${seat}: a crouched Rear Kick press starts the rising hop bite, never the standing kick`);
    until(b, () => b.me.action === null, 240, frame({ down: true }), idleFightInput());
    for (let i = 0; i < 30; i++) step(b); // release: no stored kick starts later
    assert.equal(b.me.action, null, `${seat}: releasing the crouch starts no stored kick`);

    // Airborne: same refusal, with no delayed start after landing.
    b.me.y = 60;
    step(b, kick());
    for (let i = 0; i < 8; i++) step(b);
    assert.equal(b.me.action, null, `${seat}: an airborne press starts nothing`);
    b.me.y = 0;
    for (let i = 0; i < 30; i++) step(b);
    assert.equal(b.me.action, null, `${seat}: the airborne press was not buffered into a landing start`);

    // Held guard consumes the press and never stores it.
    step(b, frame({ block: true }, [{ type: 'press', button: 'rearKick' }]));
    for (let i = 0; i < 10; i++) step(b, block());
    assert.equal(b.me.action, null, `${seat}: a guarded press is consumed without starting`);
    for (let i = 0; i < 30; i++) step(b);
    assert.equal(b.me.action, null, `${seat}: releasing the guard starts no stored kick`);
    b.round.dispose();
  }
});

test('a fresh legal press still starts after refused inputs and the move recovers through every staged cel to idle', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    // An airborne press refuses the standing kick and is never buffered into a
    // landing start; the held-Down chord now owns the rising hop bite (#917),
    // so the refusal cases here cover only the standing press.
    b.me.y = 40;
    step(b, kick());
    b.me.y = 0;
    for (let i = 0; i < 10; i++) step(b);
    assert.equal(b.me.action, null, `${seat}: refused inputs never start the kick`);
    step(b, kick());
    assert.equal(actionKind(b), 'animatorHighKick', `${seat}: a legal standing press still starts`);
    const seen: number[] = [];
    for (let i = 0; i < 300 && b.me.action !== null; i++) {
      const pose = drawn(b).index;
      if (seen.at(-1) !== pose) seen.push(pose);
      step(b);
    }
    assert.equal(b.me.action, null, `${seat}: recovers to idle`);
    assert.deepEqual(seen, [0, 1, 2, 3, 4, 3, 2, 1, 0], `${seat}: every staged cel draws in order through the recovery`);
    for (let i = 0; i < 8; i++) step(b); // let hitstop/reaction settle if the kick connected
    assert.ok([0, 1].includes(drawn(b).index), `${seat}: idle resumes after the staged recovery`);
    b.round.dispose();
  }
});

test('the hit resolves once during the active extend cel only, with ordinary hitstop and no strike outside it', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const startX = b.me.x;
    step(b, kick());
    const events: FightEvent[] = [];
    let contactTime = -1;
    let reactionY = -1;
    let reaction = '';
    for (let i = 0; i < 300 && b.me.action !== null; i++) {
      const time = b.me.action.time;
      if (time < 0.34 - 1e-6) {
        assert.equal(actionKind(b), 'animatorHighKick');
        assert.deepEqual(fighterGeometry(b.me, false, undefined, 'animator').hit, [], `${seat}: windup has no strike zone`);
        assert.ok(drawn(b).index < 4, `${seat}: windup draws only the brace cels`);
      }
      const beforeHit = events.some(event => event.type === 'hit');
      const stepEvents = step(b);
      const crossedContact = !beforeHit && stepEvents.some(event => event.type === 'hit');
      events.push(...stepEvents);
      if (crossedContact) {
        contactTime = b.me.action!.time;
        assert.ok(contactTime >= 0.34 - 1e-9 && contactTime < 0.46, `${seat}: the hit lands inside the extend window`);
        assert.equal(events.find(event => event.type === 'hit')?.attack, 'animatorHighKick');
        assert.equal(events.find(event => event.type === 'hit')?.power, 18);
        assert.equal(drawn(b).index, 4, `${seat}: contact draws the extend cel`);
        assert.equal(fighterGeometry(b.me, false, undefined, 'animator').hit.length, 1, `${seat}: the extend cel carries the live high zone`);
        assert.ok(b.me.stop > 0, `${seat}: clean contact applies hitstop`);
        reaction = b.other.reaction ?? '';
        reactionY = b.other.y;
        const frozen = b.me.action!.time;
        const frozenEvents = step(b);
        assert.equal(b.me.action!.time, frozen, `${seat}: hitstop freezes the contact pose and clock`);
        assert.equal(drawn(b).index, 4, `${seat}: hitstop keeps the extend drawing`);
        events.push(...frozenEvents);
      }
    }
    assert.ok(contactTime >= 0, `${seat}: the kick connected`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one clean hit event`);
    assert.equal(events.filter(event => event.type === 'block').length, 0);
    assert.equal(reaction, 'heavy');
    assert.equal(reactionY, 0, `${seat}: the high kick does not launch`);
    assert.equal(b.other.hp, 182, `${seat}: damage lands once`);
    assert.equal(b.me.x, startX, `${seat}: the planted root stays fixed through hitstop and recovery`);
    b.round.dispose();
  }

  const timing = branch('p1');
  step(timing, kick());
  timing.me.action!.time = 0.34 - 1e-4;
  assert.deepEqual(fighterGeometry(timing.me, false, undefined, 'animator').hit, [], 'preparation has no strike zone');
  timing.me.action!.time = 0.34 + 1e-4;
  assert.equal(fighterGeometry(timing.me, false, undefined, 'animator').hit.length, 1, 'the extend contact carries the high zone');
  timing.me.action!.time = 0.46 + 1e-4;
  assert.deepEqual(fighterGeometry(timing.me, false, undefined, 'animator').hit, [], 'staged recovery has no strike zone');
  timing.round.dispose();
});

test('the high zone accepts a legal standing guard, ducks under an unguarded crouch and whiffs at range', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const guarded = branch(seat);
    step(guarded, kick(), block());
    const blockEvents = finish(guarded, block());
    assert.equal(blockEvents.filter(event => event.type === 'block').length, 1, `${seat}: the standing guard blocks the high kick`);
    assert.equal(blockEvents.filter(event => event.type === 'hit').length, 0);
    assert.equal(guarded.other.hp, 200);
    assert.ok(guarded.other.guard < 100, `${seat}: the block spends the shared guard meter`);
    guarded.round.dispose();

    const crouched = branch(seat);
    step(crouched, kick(), frame({ down: true }));
    const crouchEvents = finish(crouched, frame({ down: true }));
    assert.equal(crouchEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: a crouched opponent is under the high zone`);
    assert.equal(crouchEvents.filter(event => event.type === 'miss').length, 1, `${seat}: the ducked high kick whiffs`);
    assert.equal(crouched.other.hp, 200);
    crouched.round.dispose();

    const far = branch(seat, 700);
    step(far, kick());
    const farEvents = finish(far);
    assert.equal(farEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: far target is out of range`);
    assert.equal(farEvents.filter(event => event.type === 'miss').length, 1, `${seat}: an out-of-range kick whiffs once`);
    assert.equal(far.other.hp, 200);
    far.round.dispose();
  }
});

test('other fighters keep their shared Rear Kick bindings', () => {
  const other = (seat: 'p1' | 'p2', left: 'boxer' | 'worker' | 'officer', right: 'boxer' | 'worker' | 'officer') => {
    const round = createPvPRound(seat === 'p1'
      ? { p1: left, p2: right, p2Controller: 'human' }
      : { p1: right, p2: left, p2Controller: 'human' });
    round.start();
    const s = round.state as unknown as Fight;
    for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    const sample = kick();
    round.stepFrame(seat === 'p1' ? { p1: sample, p2: idleFightInput() } : { p1: idleFightInput(), p2: sample });
    const kind = (seat === 'p1' ? s.player : s.worker).action?.kind;
    round.dispose();
    return kind;
  };
  assert.equal(other('p1', 'boxer', 'worker'), 'rearKick', 'the Boxer keeps its rear-leg kick');
  assert.equal(other('p1', 'worker', 'boxer'), 'overhead', 'the Worker keeps its Rear Kick overhead');
  assert.equal(other('p1', 'officer', 'boxer'), 'officerRearKick', 'the Officer keeps the rear-leg straight');
  assert.deepEqual(FIGHTERS.descriptor('boxer').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(FIGHTERS.descriptor('worker').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
});
