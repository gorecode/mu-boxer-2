import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { ATTACK_IDS, ANGELIKA_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import {
  ANGELIKA_HOT_SET_MAX_GAP, ANGELIKA_HOT_SET_MIN_GAP, ANGELIKA_POLICY_ABILITIES,
  ANGELIKA_POLICY_PATHS, angelikaPacing,
} from '../src/fight/angelika-brain.ts';
import { hotSetCalibratedSocket, hotSetLoadSocket, hotSetReleaseSocket, hotSetRevealFraction,
  hotSetRevealTracks, hotSetSpikeLength, hotSetSpikeSegment, HOT_SET_PREVIEW_WORLD_TO_PIXELS, HOT_SET_TRACKS } from '../src/fight/hot-set.ts';
import { ANGELIKA_POSE_REGISTRATION, registeredClip } from '../src/fight/pose-registration.ts';
import { FIGHTERS, fighterAttackGrants, fighterSpriteCategories, type FighterRegistry } from '../src/fight/fighters.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { celAt, moves, poseLimit, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute, angelikaHotSetChord, commandState } from '../src/fight/commands.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes, scaleAngelikaHeight } from '../src/fight/fighter-scale.ts';
import { SEQUENCE_CONTACTS } from '../src/fight/sequence.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { stageById } from '../src/game/route.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Angelika's Hot Set special (#1180): the revised curlers-v2 handoff,
 * calibrated reveal/release sockets, twelve independent fixed-size spike
 * projectiles with per-spike collision/hit/block/flight and lifetimes, the
 * shared volley recast gate, snapshot/replay state and the named production
 * `angelika` CPU policy across Story, Versus and Practice.
 */
const SOURCE_REVISION = 'bc7ef7dba7c5f182de6a66cb6d35a2d05ec8116b';
const MANIFEST = validateSpriteManifest(manifestJson as Record<string, unknown>) as SpriteManifest;
const TUNING = combatData.projectile.hotSet;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface Ledger {
  key: string; source_revision: string;
  slots: Array<{ key: string; index: number; pose: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: Record<string, number>;
    hurt: Array<{ left: number; bottom: number; right: number; top: number }>; reuse?: string }>;
  spikes: Array<{ key: string; index: number; pose: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: Record<string, number> }>;
  tracks: Array<{ id: string; load: number[]; release: number[]; length: number; factor: number; slope: number; angle: number; shape: string }>;
  move: unknown; tuning: unknown;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-hot-set-v1/runtime-assets.json', import.meta.url), 'utf8')) as Ledger;
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/curlers-v2/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; sockets?: Record<string, number[]> }>;
  projectile: { tracks: Ledger['tracks'] };
};
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/curlers-v2/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const idle = (): FightInput => frame();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<DirectionFrame>): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const chordSteps = (facing: 1 | -1, options: { forwardHeldAtPress?: boolean } = {}): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
  return [
    frame({}, [dirEvent({ [back]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    options.forwardHeldAtPress ? frame({ [forward]: true }, [press('leadKick')]) : frame({}, [press('leadKick')]),
  ];
};

interface Round { round: PvPRound; s: Fight; me: Fighter; other: Fighter; seat: Seat; meSlot: 'player' | 'worker'; otherSlot: 'player' | 'worker' }
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}
function branch(seat: Seat, gap = 740, options: { onLeft?: boolean; registry?: FighterRegistry; id?: string; guard?: boolean; crouch?: boolean; other?: string } = {}): Round {
  const id = options.id ?? 'angelika';
  const otherId = options.other ?? 'boxer';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: otherId, p2Controller: 'human' }
    : { p1: otherId, p2: id, p2Controller: 'human' }, registry);
  const s = begin(round);
  const onLeft = options.onLeft ?? true;
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = onLeft ? 350 : 1250; other.x = me.x + (onLeft ? gap : -gap);
  me.facing = onLeft ? 1 : -1; other.facing = -me.facing as 1 | -1;
  other.blocking = options.guard === true; other.crouch = options.crouch === true;
  round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  return { round, s, me, other, seat, meSlot, otherSlot };
}
function stepRound(b: Round, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}
function playChord(b: Round, options: { forwardHeldAtPress?: boolean; other?: FightInput } = {}): FightEvent[] {
  const events: FightEvent[] = [];
  for (const sample of chordSteps(b.me.facing, options)) events.push(...stepRound(b, sample, options.other ?? idleFightInput()));
  return events;
}
const projectileEvents = (events: readonly FightEvent[], phase?: 'spawn' | 'contact' | 'expire'): FightEvent[] =>
  events.filter(event => event.type === 'projectile' && (phase === undefined || event.projectile.phase === phase));
const projectileContacts = (events: readonly FightEvent[]): FightEvent[] => projectileEvents(events, 'contact');
const projectileExpires = (events: readonly FightEvent[]): FightEvent[] => projectileEvents(events, 'expire');
const projectileSpawns = (events: readonly FightEvent[]): FightEvent[] => projectileEvents(events, 'spawn');
function runVolley(b: Round, other: FightInput = idleFightInput(), max = 320): { events: FightEvent[]; contacts: FightEvent[]; expires: FightEvent[]; spawns: FightEvent[] } {
  const events: FightEvent[] = [];
  for (let i = 0; i < max; i++) {
    events.push(...stepRound(b, idle(), other));
    if (i > 5 && !b.s.hotSet.groups[b.meSlot] && !b.me.action) break;
  }
  return { events, contacts: projectileContacts(events), expires: projectileExpires(events), spawns: projectileSpawns(events) };
}
function waitGroupCleared(b: Round, max = 320, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < max && (b.s.hotSet.groups[b.meSlot] || b.me.action); i++) events.push(...stepRound(b, idle(), other));
  assert.equal(b.s.hotSet.groups[b.meSlot], null, 'the Hot Set group clears cleanly');
  return events;
}
function assertUniqueTerminals(spawns: FightEvent[], contacts: FightEvent[], expires: FightEvent[]): void {
  const spawnIds = spawns.map(event => event.projectile!.id);
  assert.equal(new Set(spawnIds).size, spawnIds.length, 'every spawned spike has a distinct identity');
  const terminal = [...contacts, ...expires];
  const ids = terminal.map(event => event.projectile!.id);
  assert.equal(new Set(ids).size, ids.length, 'a spike resolves at most once across contact and expiry');
  assert.deepEqual([...ids].sort((a, b) => a - b), [...spawnIds].sort((a, b) => a - b), 'every spike ends by contact or expiry');
}

test('Hot Set registers the revised handoff, four-cel clip, twelve spike tracks and policy path', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'Hot Set moves the shared rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaHotSet'), true);
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance']);
  assert.equal(RANGED_ATTACK_IDS.includes('angelikaHotSet'), true, 'the spike fan owns the contacts');
  assert.deepEqual(fighterAttackGrants('angelika'), [...ANGELIKA_ATTACK_IDS]);
  assert.deepEqual(FIGHTERS.descriptor('angelika').grants, ['walk', 'crouch', 'block', ...ANGELIKA_ATTACK_IDS]);
  assert.ok(ANGELIKA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'angelikaHotSet'));
  assert.ok(ANGELIKA_POLICY_ABILITIES.includes('angelikaHotSet'));
  assert.deepEqual(policyPaths('angelika', 'p1'), ANGELIKA_POLICY_PATHS);
  assert.deepEqual(policyPaths('angelika', 'p2'), ANGELIKA_POLICY_PATHS);
  assert.equal(meleeRoute('angelikaHotSet'), null, 'a ranged chord owns its own activation, like the sibling projectiles');
  const ch = commandState();
  assert.equal(angelikaHotSetChord(ch, { ...idleInput(), right: false, left: false, down: false, up: false, block: false, jump: false, light: false, heavy: false }, 1, 0, false), false, 'airborne refuses the chord');
  assert.equal(meleeRoute('angelikaRehearsalKick')?.stance, 'standing');

  assert.equal(FIGHTERS.descriptor('angelika').art.poses, ANGELIKA_POSE_REGISTRATION);
  assert.equal(poseLimit('angelikaHotSet'), 3);
  assert.deepEqual(moves.angelikaHotSet.cels.map(cel => cel.pose), [1, 1, 1, 2, 2, 3, 3, 0]);
  assert.deepEqual(moves.angelikaHotSet.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'active', 'active', 'recovery', 'recovery', 'recovery']);
  assert.deepEqual(moves.angelikaHotSet.cels.map(cel => cel.duration), [0.14, 0.10, 0.14, 0.06, 0.06, 0.07, 0.07, 0.08]);
  assert.equal(moves.angelikaHotSet.windup, 0.38);
  assert.equal(moves.angelikaHotSet.active, 0.12);
  assert.ok(Math.abs(moves.angelikaHotSet.recovery - 0.22) < 1e-9);
  assert.equal(moves.angelikaHotSet.damage, 0);
  assert.equal(moves.angelikaHotSet.cels.every(cel => cel.hit.length === 0), true, 'reveal and release never carry a melee strike box');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaHotSet')), false, 'no finite recipe extends Hot Set');
  assert.equal(TUNING.release, moves.angelikaHotSet.windup);
  assert.ok(TUNING.revealStart < TUNING.revealFull && TUNING.revealFull < TUNING.release);
  assert.ok(TUNING.ttl > TUNING.release && TUNING.maxActivePerOwner === 1);
  assert.equal(TUNING.damage, 2, 'each spike carries one bounded damage share');
  assert.ok(TUNING.hitstun > 0 && TUNING.hitstun <= 0.12, 'cumulative stun leaves a defensive window');
  assert.ok(TUNING.guardCost > 0 && TUNING.guardCost < 13 + TUNING.damage, 'a held guard absorbs the fan without breaking on a full volley');
  assert.equal(TUNING.level, 'mid');

  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaHotSet');
  assert.equal(clip.set, 'angelikaHotSet');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3]);
  assert.equal(MANIFEST.angelikaHotSet[0], MANIFEST.angelika[0], 'frame 0 reuses base idle-a registration');
  assert.equal(MANIFEST.angelikaHotSetSpikes.length, 3);
  assert.ok(fighterSpriteCategories('angelika').includes('angelikaHotSet'));
  assert.ok(fighterSpriteCategories('angelika').includes('angelikaHotSetSpikes'));
  assert.deepEqual(ledger.tracks.map(track => track.id), ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(HOT_SET_TRACKS.map(track => ({ ...track, load: [...track.load], release: [...track.release] })), ledger.tracks.map(track => ({
    id: track.id, variant: track.shape, load: track.load, release: track.release,
    length: track.length, factor: track.factor, slope: track.slope, angle: track.angle,
  })));
  assert.equal(new Set(HOT_SET_TRACKS.map(track => track.variant)).size, 3);
  assert.equal(new Set(HOT_SET_TRACKS.map(track => `${track.variant}:${track.length}:${track.angle}:${track.factor}:${track.slope}`)).size, 12, 'each spike keeps its own registered dimensions and heading');
  assert.equal(TUNING.forwardSpeed, 1227.72);
  assert.equal(HOT_SET_PREVIEW_WORLD_TO_PIXELS, 0.505);
});

test('the pinned curlers-v2 source, lossless runtime WebPs, manifest registrations and calibrated hurt envelopes match the ledger', () => {
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.key, 'angelikaHotSet');
  assert.equal(ledger.slots.length, 4);
  assert.equal(ledger.spikes.length, 3);
  assert.deepEqual(ledger.slots.map(entry => entry.pose), ['idle-a', 'load', 'release', 'recover']);
  assert.equal(ledger.slots[0]!.reuse, 'angelika[0] idle-a');
  assert.deepEqual(ledger.slots.map(entry => entry.index), [0, 1, 2, 3]);
  assert.equal(ledger.slots[0]!.runtime_sha256, sha256(readFileSync(new URL('../public/art/fight/angelika-0.webp', import.meta.url))));
  for (const entry of ledger.slots.slice(1)) {
    assert.equal(entry.source_revision, SOURCE_REVISION);
    const sourceBytes = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), entry.source_sha256, `${entry.pose}: pinned source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/curlers-v2/', '')), `${entry.pose}: checksum inventory`);
    const runtimeBytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(runtimeBytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(runtimeBytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(runtimeBytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.pose}: lossless runtime sprite`);
    assert.equal(sha256(runtimeBytes), entry.runtime_sha256, `${entry.pose}: runtime hash`);
    const manifestFrame = MANIFEST.angelikaHotSet[entry.index]!;
    assert.deepEqual(
      { width: manifestFrame.width, height: manifestFrame.height, anchorX: manifestFrame.anchorX, anchorY: manifestFrame.anchorY, scale: manifestFrame.scale },
      entry.registration, `${entry.pose}: manifest matches ledger registration`,
    );
    const handoffFrame = registration.frames[entry.pose]!;
    assert.deepEqual([manifestFrame.anchorX, manifestFrame.anchorY, manifestFrame.scale], [...handoffFrame.anchor, handoffFrame.scale], `${entry.pose}: handoff anchor/scale kept verbatim`);
    assert.deepEqual(combatData.geometry.angelikaHotSet[entry.index], scaleAngelikaBoxes(entry.hurt, 'stand'), `${entry.pose}: calibrated hurt envelope`);
    assert.equal(combatData.geometry.angelikaHotSet[entry.index]![0]!.bottom, 0, `${entry.pose}: grounded envelope`);
  }
  assert.deepEqual(combatData.geometry.angelikaHotSet[0], combatData.geometry.angelika);
  for (const prop of ledger.spikes) {
    const runtimeBytes = readFileSync(new URL(`../${prop.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(runtimeBytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(runtimeBytes), prop.runtime_sha256);
    const sourceBytes = readFileSync(new URL(`../../${prop.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), prop.source_sha256);
    assert.equal(prop.source_sha256, pinnedSums.get(prop.source.replace('handoff/fighters/angelika/curlers-v2/', '')));
    assert.deepEqual(MANIFEST.angelikaHotSetSpikes[prop.index], prop.registration);
  }
  for (const track of HOT_SET_TRACKS) {
    const release = registration.frames.release!;
    const expected = hotSetCalibratedSocket('release', track.release);
    assert.deepEqual(hotSetReleaseSocket(track), expected);
    assert.ok(Math.abs(expected.ahead - (track.release[0] - release.anchor[0]!) * release.scale * ANGELIKA_X_SCALE) < 1e-9);
    assert.ok(Math.abs(expected.height - scaleAngelikaHeight((release.anchor[1]! - track.release[1]!) * release.scale, 'stand')) < 1e-9);
    assert.deepEqual(hotSetLoadSocket(track), hotSetCalibratedSocket('load', track.load));
    assert.ok(Math.abs(hotSetSpikeLength(track) - track.length / HOT_SET_PREVIEW_WORLD_TO_PIXELS) < 1e-9);
  }
  assert.equal(hotSetRevealFraction(0), 0);
  assert.ok(hotSetRevealFraction(TUNING.revealStart) > 0);
  assert.ok(hotSetRevealFraction(TUNING.revealFull) > hotSetRevealFraction(TUNING.revealStart));
  assert.equal(hotSetRevealFraction(TUNING.release), hotSetRevealFraction(TUNING.revealFull));
});

test('the chord starts Hot Set from grounded standing in both seats and facings and preserves plain and crouching Lead Kick', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 740, { onLeft });
      for (const sample of chordSteps(b.me.facing)) {
        const events = stepRound(b, sample);
        assert.equal(events.some(event => event.type === 'hit'), false, 'the reveal and release never score a melee hit');
      }
      assert.equal(b.me.action?.kind, 'angelikaHotSet', `${seat} ${onLeft}: chord starts Hot Set`);
      assert.equal(b.me.action?.time, 0, 'starts on its first step');
      assert.equal(strikeAt('angelikaHotSet', 0), -1);
      assert.equal(strikeAt('angelikaHotSet', TUNING.release - 1 / 120), -1);
      assert.equal(strikeAt('angelikaHotSet', TUNING.release), 0);
      assert.equal(celAt('angelikaHotSet', 0, moves).cel.pose, 1);
      assert.equal(celAt('angelikaHotSet', 0.15, moves).cel.pose, 1, 'reveal begins on the load cel');
      assert.equal(celAt('angelikaHotSet', 0.25, moves).cel.pose, 1, 'armed spikes hold on the load cel');
      assert.equal(celAt('angelikaHotSet', TUNING.release + 0.01, moves).cel.pose, 2, 'release head flick');
      assert.equal(celAt('angelikaHotSet', TUNING.release + 0.13, moves).cel.pose, 3, 'recovery cel');
      assert.equal(celAt('angelikaHotSet', TUNING.release + 0.12 + 0.15, moves).cel.pose, 0, 'idle settle');
      for (let i = 0; i < 24 && (b.me.action?.time ?? 0) < TUNING.revealFull + 0.02; i++) stepRound(b, idle());
      assert.equal(hotSetRevealTracks(b.me).length, 12, 'all twelve reveal spikes are staged on the load sockets');
      b.round.dispose();

      const plain = branch(seat, 280, { onLeft });
      stepRound(plain, frame({}, [press('leadKick')]));
      assert.equal(plain.me.action?.kind, 'angelikaToeNudge', `${seat} ${onLeft}: plain Lead Kick keeps its normal`);
      plain.round.dispose();

      const crouch = branch(seat, 280, { onLeft });
      stepRound(crouch, frame({ down: true }, [press('leadKick')]));
      assert.equal(crouch.me.action?.kind, 'angelikaCrouchSlipNudge', `${seat} ${onLeft}: crouching Lead Kick keeps its normal`);
      crouch.round.dispose();

      for (const [label, held] of [
        ['crouched standing chord', { down: true }],
        ['blocked chord', { block: true }],
        ['up chord', { up: true }],
        ['back-held chord', { [b.me.facing === 1 ? 'left' : 'right']: true }],
      ] as Array<[string, Partial<DirectionFrame>]>) {
        const r = branch(seat, 740, { onLeft });
        const steps = chordSteps(r.me.facing);
        const last = steps[steps.length - 1]!;
        const heldLast = frame({ ...last.held, ...held }, [...(last.events ?? [])]);
        for (const sample of steps.slice(0, -1)) stepRound(r, sample);
        stepRound(r, heldLast);
        assert.notEqual(r.me.action?.kind, 'angelikaHotSet', `${label}: refused`);
        assert.equal(r.s.hotSet.groups[r.meSlot], null, `${label}: spawns nothing`);
        r.round.dispose();
      }
    }
  }
});

test('one release spawns twelve independent spikes from calibrated sockets with registered trajectories in both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 740, { onLeft });
      const hp0 = b.other.hp;
      playChord(b);
      assert.equal(b.me.action?.kind, 'angelikaHotSet');
      let firstGroup: NonNullable<Fight['hotSet']['groups']['player']> | null = null;
      let finalFacing: 1 | -1 = b.me.facing;
      const spawns: FightEvent[] = [], contacts: FightEvent[] = [], expires: FightEvent[] = [];
      const origin = new Map<number, { trackId: string; x: number; y: number; vx: number; vy: number; angle: number; length: number }>();
      let firstContactRemaining = -1, laterContactAfterActive = false, sawExpireAfterContact = false;
      for (let i = 0; i < 300; i++) {
        const events = stepRound(b, idle());
        spawns.push(...projectileSpawns(events));
        const stepContacts = projectileContacts(events);
        const stepExpires = projectileExpires(events);
        contacts.push(...stepContacts); expires.push(...stepExpires);
        const group = b.s.hotSet.groups[b.meSlot];
        if (group && !firstGroup) {
          firstGroup = structuredClone(group);
          finalFacing = group.facing;
          for (const spike of group.spikes) origin.set(spike.id, { trackId: spike.trackId, x: spike.x, y: spike.y, vx: spike.vx, vy: spike.vy, angle: spike.angle, length: spike.length });
        }
        if (group && contacts.length > 0) {
          laterContactAfterActive ||= contacts.some(contact => contact.projectile!.id !== contacts[0]!.projectile!.id)
            && group.spikes.length > 0;
        }
        if (stepContacts.length && firstContactRemaining < 0) firstContactRemaining = group?.spikes.length ?? 0;
        if (stepContacts.length && group && contacts.length > 0) {
          laterContactAfterActive ||= group.spikes.some(spike => origin.has(spike.id) && spike.id !== contacts[0]!.projectile!.id);
        }
        if (stepExpires.length && contacts.length > 0) sawExpireAfterContact = true;
        if (group) {
          for (const spike of group.spikes) {
            const start = origin.get(spike.id)!;
            assert.ok(start, `${spike.trackId}: live spike came from this release`);
            assert.equal(spike.trackId, start.trackId);
            assert.equal(spike.angle, start.angle);
            assert.ok(Math.abs(spike.length - start.length) < 1e-9);
            assert.ok(Math.abs(spike.x - (start.x + start.vx * spike.age)) < 1e-6, `${spike.trackId}: fixed horizontal trajectory`);
            assert.ok(Math.abs(spike.y - (start.y + start.vy * spike.age)) < 1e-6, `${spike.trackId}: fixed vertical trajectory`);
          }
        }
        if (firstGroup && !group && !b.me.action) break;
      }
      assert.ok(firstGroup, `${seat} ${onLeft}: release spawns one volley`);
      assert.equal(spawns.length, 12, 'one spawn event per individual spike');
      assert.equal(firstGroup!.spikes.length, 12, 'twelve individual spikes leave the sockets');
      assert.equal(new Set(spawns.map(event => event.projectile!.id)).size, 12, 'twelve distinct projectile identities');
      assert.deepEqual(spawns.map(event => event.projectile!.trackId), HOT_SET_TRACKS.map(track => track.id));
      assert.deepEqual(new Set(firstGroup!.spikes.map(spike => spike.trackId)), new Set(HOT_SET_TRACKS.map(track => track.id)));
      for (const spike of firstGroup!.spikes) {
        const track = HOT_SET_TRACKS.find(entry => entry.id === spike.trackId)!;
        const expected = hotSetReleaseSocket(track);
        const segment = hotSetSpikeSegment(spike, finalFacing);
        const rad = track.angle * Math.PI / 180;
        const baseX = b.me.x + finalFacing * expected.ahead;
        const baseY = expected.height;
        const expectedCenterX = baseX + finalFacing * Math.cos(rad) * hotSetSpikeLength(track) / 2;
        const expectedCenterY = baseY + Math.sin(rad) * hotSetSpikeLength(track) / 2;
        assert.ok(Math.abs((segment.ax + segment.bx) / 2 - expectedCenterX) < 1e-5, `${spike.trackId}: calibrated socket center`);
        assert.ok(Math.abs((segment.ay + segment.by) / 2 - expectedCenterY) < 1e-5, `${spike.trackId}: calibrated socket height`);
        assert.equal(spike.variant, track.variant);
        assert.ok(Math.abs(spike.vx - finalFacing * track.factor * TUNING.forwardSpeed) < 1e-6, `${spike.trackId}: registered horizontal heading`);
        assert.ok(Math.abs(spike.vy - -track.slope * TUNING.forwardSpeed) < 1e-6, `${spike.trackId}: registered vertical heading`);
      }
      assert.ok(contacts.length >= 2, `${seat} ${onLeft}: several spikes in one volley connect (${contacts.length})`);
      assert.ok(contacts.length <= 12);
      assertUniqueTerminals(spawns, contacts, expires);
      assert.ok(firstContactRemaining > 0, 'other spikes remain active when the first one resolves');
      assert.equal(laterContactAfterActive, true, 'a still-active spike connects after another resolved');
      assert.ok(expires.length > 0, 'other spikes miss or expire independently');
      assert.equal(sawExpireAfterContact || expires.length > 0, true);
      assert.equal(contacts.every(contact => contact.projectile!.outcome === 'body'), true);
      assert.equal(contacts.every(contact => contact.projectile!.trackId && HOT_SET_TRACKS.some(track => track.id === contact.projectile!.trackId)), true);
      assert.equal(contacts.every(contact => Number.isFinite(contact.x) && Number.isFinite(contact.y) && contact.power === TUNING.damage), true, 'each contact carries its own point and damage');
      assert.equal(b.other.maxHp - b.other.hp, contacts.length * TUNING.damage, 'cumulative damage equals the independent contacts');
      assert.deepEqual(b.s.hotSet.lastResult[b.meSlot], { exec: b.s.hotSet.lastResult[b.meSlot]!.exec, result: 'hit', hits: contacts.length, blocks: 0, suppressed: 0 });
      assert.equal(b.s.hotSet.groups[b.meSlot], null, 'the volley cleans up when its last spike ends');
      assert.equal(b.me.action, null, 'recovery ends and control returns');
      assert.ok(hp0 - b.other.hp <= 12 * TUNING.damage, 'the whole volley stays inside its cumulative budget');
      b.round.dispose();
    }
  }
});

test('moving targets, simultaneous opposing fans and staggered opposing fans resolve independently and stay bounded', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 740);
    playChord(b);
    const spawns: FightEvent[] = [], contacts: FightEvent[] = [], expires: FightEvent[] = [];
    for (let i = 0; i < 300; i++) {
      const away = seat === 'p1' ? { right: true } : { left: true };
      const events = stepRound(b, idle(), i < 20 ? frame(away) : frame());
      spawns.push(...projectileSpawns(events)); contacts.push(...projectileContacts(events)); expires.push(...projectileExpires(events));
      if (i > 10 && !b.s.hotSet.groups[b.meSlot] && !b.me.action) break;
    }
    assert.ok(contacts.length >= 2, `${seat}: a moving target is met by independent spikes (${contacts.length})`);
    assertUniqueTerminals(spawns, contacts, expires);
    assert.equal(b.other.maxHp - b.other.hp, contacts.length * TUNING.damage);
    assert.equal(b.s.hotSet.lastResult[b.meSlot]?.result, 'hit');
    b.round.dispose();
  }

  // Both seats fire in the same step: each owner's spikes remain independent and bounded.
  {
    const round = createPvPRound({ p1: 'angelika', p2: 'angelika', p2Controller: 'human' });
    const s = begin(round);
    const p1Steps = chordSteps(1), p2Steps = chordSteps(-1);
    for (let i = 0; i < p1Steps.length; i++) round.stepFrame({ p1: p1Steps[i]!, p2: p2Steps[i]! });
    assert.equal(s.player.action?.kind, 'angelikaHotSet');
    assert.equal(s.worker.action?.kind, 'angelikaHotSet');
    const spawns: FightEvent[] = [], contacts: FightEvent[] = [], expires: FightEvent[] = [];
    for (let i = 0; i < 300; i++) {
      round.stepFrame({ p1: idle(), p2: idle() });
      const events = s.events as FightEvent[];
      spawns.push(...projectileSpawns(events)); contacts.push(...projectileContacts(events)); expires.push(...projectileExpires(events));
      if (i > 10 && !s.hotSet.groups.player && !s.hotSet.groups.worker && !s.player.action && !s.worker.action) break;
    }
    assertUniqueTerminals(spawns, contacts, expires);
    for (const owner of ['player', 'worker'] as const) {
      const mine = contacts.filter(contact => contact.projectile!.owner === owner);
      assert.ok(mine.length >= 2, `${owner}: simultaneous opposing fan lands several independent spikes (${mine.length})`);
      const target = owner === 'player' ? s.worker : s.player;
      assert.equal(target.maxHp - target.hp, mine.reduce((sum, contact) => sum + contact.power, 0));
      assert.equal(s.hotSet.lastResult[owner]?.result, 'hit');
      assert.equal(s.hotSet.groups[owner], null);
    }
    round.dispose();
  }

  // Staggered opposing fans overlap in flight; every spike still resolves at most once.
  {
    const round = createPvPRound({ p1: 'angelika', p2: 'angelika', p2Controller: 'human' });
    const s = begin(round);
    const spawns: FightEvent[] = [], contacts: FightEvent[] = [], expires: FightEvent[] = [];
    const p1Steps = chordSteps(1), p2Steps = chordSteps(-1);
    let p2StartedAt = -1;
    for (let i = 0; i < 320; i++) {
      const p1 = i < p1Steps.length ? p1Steps[i]! : idle();
      if (i === 2) p2StartedAt = i;
      const j = p2StartedAt < 0 ? -1 : i - p2StartedAt;
      const p2 = j >= 0 && j < p2Steps.length ? p2Steps[j]! : idle();
      round.stepFrame({ p1, p2 });
      const events = s.events as FightEvent[];
      spawns.push(...projectileSpawns(events)); contacts.push(...projectileContacts(events)); expires.push(...projectileExpires(events));
      if (i > 20 && !s.hotSet.groups.player && !s.hotSet.groups.worker && !s.player.action && !s.worker.action) break;
    }
    assert.equal(spawns.length, 24, 'both staggered volleys spawn twelve separate spikes');
    assertUniqueTerminals(spawns, contacts, expires);
    assert.ok(contacts.some(contact => contact.projectile!.owner === 'player'));
    assert.ok(contacts.some(contact => contact.projectile!.owner === 'worker'));
    assert.equal(s.hotSet.lastResult.player?.result, 'hit');
    assert.equal(s.hotSet.lastResult.worker?.result, 'hit');
    round.dispose();
  }
});

test('standing block, complete crouch pass, protection, interruption, facing change and wall/TTL cleanup follow the shared contract', () => {
  // Standing guard blocks the individual spikes, drains guard and takes no HP damage.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 740);
    const hp0 = b.other.hp, guard0 = b.other.guard;
    playChord(b);
    const events: FightEvent[] = [];
    for (let i = 0; i < 320 && (b.s.hotSet.groups[b.meSlot] || b.me.action); i++) events.push(...stepRound(b, idle(), frame({ block: true })));
    const contacts = projectileContacts(events), spawns = projectileSpawns(events), expires = projectileExpires(events);
    assert.ok(contacts.length >= 2, `${seat}: held guard meets several independent spikes (${contacts.length})`);
    assert.equal(contacts.every(contact => contact.projectile!.outcome === 'blocked'), true, `${seat}: every reached spike resolves as one block`);
    assertUniqueTerminals(spawns, contacts, expires);
    assert.equal(b.other.hp, hp0, 'blocked spikes deal no health damage');
    assert.ok(b.other.guard < guard0, 'blocked spikes spend guard meter');
    assert.ok(b.other.guard > 0, 'a full held guard survives the fan at medium spacing');
    assert.equal(b.s.hotSet.lastResult[b.meSlot]?.result, 'block');
    b.round.dispose();
  }

  // Complete crouch below the high fan at near and medium spacing takes no contact at all.
  for (const gap of [420, 740]) {
    for (const seat of ['p1', 'p2'] as const) {
      const b = branch(seat, gap, { crouch: true });
      const hp0 = b.other.hp;
      playChord(b);
      const { contacts, expires, spawns } = runVolley(b, frame({ down: true }));
      assert.equal(contacts.length, 0, `${seat} @${gap}: a crouching target passes below the complete fan`);
      assertUniqueTerminals(spawns, contacts, expires);
      assert.equal(expires.length, 12);
      assert.equal(b.other.hp, hp0);
      assert.equal(b.s.hotSet.lastResult[b.meSlot]?.result, 'whiff');
      b.round.dispose();
    }
  }

  // Protection hand-back suppresses every colliding spike without damage or control loss.
  {
    const b = branch('p1', 740);
    const hp0 = b.other.hp;
    playChord(b);
    const events: FightEvent[] = [];
    for (let i = 0; i < 320 && (b.s.hotSet.groups.player || b.me.action); i++) {
      seatRuntime(b.s, 'p2').sequence = { total: 0, airborne: 0, handback: true };
      events.push(...stepRound(b, idle()));
    }
    const contacts = projectileContacts(events), spawns = projectileSpawns(events), expires = projectileExpires(events);
    assert.ok(contacts.length >= 2, 'hand-back protection suppresses each reaching spike');
    assert.equal(contacts.every(contact => contact.projectile!.outcome === 'suppressed'), true);
    assertUniqueTerminals(spawns, contacts, expires);
    assert.equal(b.other.hp, hp0, 'protected spikes deal zero damage');
    assert.equal(b.other.reaction, null, 'protected spikes change no control');
    assert.equal(b.other.stun, 0);
    assert.deepEqual(b.s.hotSet.lastResult.player, { exec: b.s.hotSet.lastResult.player!.exec, result: 'whiff', hits: 0, blocks: 0, suppressed: contacts.length });
    b.round.dispose();
  }

  // A contact filling the defender sequence budget ends in the shared terminal hand-back.
  {
    const b = branch('p1', 740);
    playChord(b);
    let sawTerminal = false;
    for (let i = 0; i < 220 && !sawTerminal; i++) {
      if (b.s.hotSet.groups.player && b.s.hotSet.groups.player.hits === 0) {
        seatRuntime(b.s, 'p2').sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
      }
      stepRound(b, idle());
      if (seatRuntime(b.s, 'p2').sequence.handback || b.other.reaction === 'down') sawTerminal = true;
    }
    assert.equal(sawTerminal, true, 'a spike contact filling the sequence budget resolves into terminal hand-back');
    waitGroupCleared(b);
    b.round.dispose();
  }

  // Interrupting the readable startup before release cancels the volley.
  {
    const b = branch('p1', 150);
    const hp0 = b.me.hp;
    const steps = chordSteps(b.me.facing);
    const events: FightEvent[] = [];
    for (let i = 0; i < steps.length; i++) {
      const other = frame({}, i === 0 ? [press('light')] : []);
      events.push(...stepRound(b, steps[i]!, other));
    }
    for (let i = 0; i < 60; i++) events.push(...stepRound(b, idle()));
    assert.ok(b.me.hp < hp0, 'the real close Boxer light interrupts the startup');
    assert.equal(projectileSpawns(events).length, 0, 'an interrupted startup spawns no spike');
    assert.equal(b.s.hotSet.groups.player, null, 'an interrupted startup leaves no live volley');
    assert.equal(b.me.action, null, 'the interrupted action is gone');
    b.round.dispose();
  }

  // A post-release hit cancels the actor action while every launched spike keeps flying.
  {
    const b = branch('p1', 300);
    playChord(b);
    const events: FightEvent[] = [];
    // Let the startup reach its final readable beat, then start Boxer's close light so
    // its active fist lands just after the release key while spikes are still in flight.
    for (let i = 0; i < 120 && (b.me.action?.time ?? 0) < 0.30; i++) events.push(...stepRound(b, idle()));
    assert.ok((b.me.action?.time ?? 0) >= 0.30 && (b.me.action?.time ?? 1) < 0.38);
    events.push(...stepRound(b, idle(), frame({}, [press('light')])));
    for (let i = 0; i < 60 && !b.s.hotSet.groups.player; i++) events.push(...stepRound(b, idle()));
    assert.ok(b.s.hotSet.groups.player, 'the release launched the fan');
    for (let i = 0; i < 300 && (b.s.hotSet.groups.player || b.me.action); i++) events.push(...stepRound(b, idle()));
    assert.equal(b.me.action, null, 'the post-release hit interrupts the actor clip');
    assert.ok(b.me.hp < b.me.maxHp || b.me.stun > 0 || b.me.reaction !== null || b.me.hurt > 0, 'the close Boxer light landed after release');
    const contacts = projectileContacts(events);
    assert.ok(contacts.length >= 1, 'the launched spikes continue their active collision after the actor is interrupted');
    assert.equal(b.other.hp, b.other.maxHp - contacts.reduce((sum, contact) => sum + contact.power, 0));
    assert.equal(b.s.hotSet.groups.player, null);
    b.round.dispose();
  }

  // A non-attacking facing change after release never re-aims any launched spike.
  {
    const b = branch('p1', 740);
    const hp0 = b.other.hp;
    playChord(b);
    for (let i = 0; i < 120 && !b.s.hotSet.groups.player; i++) stepRound(b, idle());
    const group = b.s.hotSet.groups.player!;
    assert.ok(group, 'volley live in flight');
    const origins = new Map(group.spikes.map(spike => [spike.id, { x: spike.x, y: spike.y, vx: spike.vx, vy: spike.vy }]));
    b.me.facing = -1;
    const events: FightEvent[] = [];
    for (let i = 0; i < 300 && (b.s.hotSet.groups.player || b.me.action); i++) {
      events.push(...stepRound(b, idle()));
      const live = b.s.hotSet.groups.player;
      if (live) {
        assert.equal(live.facing, 1, 'the volley keeps its committed facing');
        for (const spike of live.spikes) {
          const origin = origins.get(spike.id)!;
          assert.ok(Math.abs(spike.x - (origin.x + origin.vx * spike.age)) < 1e-6, 'turning the owner never re-aims the spike');
          assert.ok(Math.abs(spike.y - (origin.y + origin.vy * spike.age)) < 1e-6);
        }
      }
    }
    const contacts = projectileContacts(events);
    assert.ok(contacts.length >= 2, 'the committed fan still reaches the original target after the owner turns away');
    assert.equal(b.other.maxHp - b.other.hp, contacts.length * TUNING.damage);
    assert.ok(hp0 - b.other.hp > 0);
    b.round.dispose();
  }

  // Wall cleanup: a crouching rival near the far wall lets each spike leave at the edge independently.
  {
    const b = branch('p1', 140, { onLeft: true, crouch: true });
    b.me.x = combatData.arena.maxX - 140; b.other.x = combatData.arena.maxX;
    b.me.facing = 1; b.other.facing = -1;
    playChord(b, { other: frame({ down: true }) });
    assert.equal(b.me.action?.kind, 'angelikaHotSet');
    const events: FightEvent[] = [];
    for (let i = 0; i < 260 && (b.s.hotSet.groups.player || b.me.action); i++) events.push(...stepRound(b, idle(), frame({ down: true })));
    const spawns = projectileSpawns(events), contacts = projectileContacts(events), expires = projectileExpires(events);
    assert.equal(spawns.length, 12, 'wall-facing cast still launches every spike inside the arena');
    assertUniqueTerminals(spawns, contacts, expires);
    assert.ok(expires.some(event => event.projectile!.reason === 'arena'), 'spikes clear independently at the wall with arena expiry');
    assert.equal(b.s.hotSet.groups.player, null);
    b.round.dispose();
  }

  // TTL backstop: slow spikes expire by their own finite lifetime across the arena.
  {
    const b = branch('p1', 500, { onLeft: true, crouch: true });
    b.me.x = combatData.arena.minX + 35; b.other.x = b.me.x + 500; b.me.facing = 1; b.other.facing = -1;
    playChord(b, { other: frame({ down: true }) });
    assert.equal(b.me.action?.kind, 'angelikaHotSet');
    const events: FightEvent[] = [];
    for (let i = 0; i < 320 && (b.s.hotSet.groups.player || b.me.action); i++) events.push(...stepRound(b, idle(), frame({ down: true })));
    const spawns = projectileSpawns(events), contacts = projectileContacts(events), expires = projectileExpires(events);
    assertUniqueTerminals(spawns, contacts, expires);
    assert.ok(expires.some(event => event.projectile!.reason === 'ttl'), 'the slowest spike expires by its own TTL');
    assert.equal(b.s.hotSet.groups.player, null);
    b.round.dispose();
  }
});

test('the gate allows one live volley per owner, refuses crouch and preserves training, snapshot and replay state', () => {
  // One live volley per owner: a second chord while any spike remains is refused without a new action or group.
  {
    const b = branch('p1', 740);
    playChord(b);
    for (let i = 0; i < 160 && !b.s.hotSet.groups.player; i++) stepRound(b, idle());
    assert.ok(b.s.hotSet.groups.player, 'first volley live');
    const gate = new AbilityGate();
    assert.equal(gate.allows(b.s, 'p1', 'angelikaHotSet'), false, 'live spikes refuse a second start');
    let refused = false;
    for (let i = 0; i < 160 && b.s.hotSet.groups.player; i++) {
      stepRound(b, chordSteps(1)[i % 5]!);
      assert.equal(b.s.hotSet.lastExec.player, 1, 'no second volley starts while the first is live');
      refused = true;
    }
    assert.equal(refused, true);
    waitGroupCleared(b);
    assert.equal(gate.allows(b.s, 'p1', 'angelikaHotSet'), true, 'the gate reopens once the last spike has left');
    b.round.dispose();
  }

  // Training resets clear live volleys, results and pending state.
  {
    const s = createFightState('street', true, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 400; s.player.facing = 1; s.worker.x = 1140; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
    for (const sample of chordSteps(1)) session.stepFrame(sample);
    assert.equal(s.player.action?.kind, 'angelikaHotSet');
    for (let i = 0; i < 160 && !s.hotSet.groups.player; i++) session.stepFrame(idle());
    assert.ok(s.hotSet.groups.player?.spikes.length, 'live spikes present before reset');
    s.hotSet.lastResult.player = { exec: 99, result: 'hit', hits: 1, blocks: 0, suppressed: 0 };
    session.training.restoreVitals();
    assert.equal(s.hotSet.groups.player, null, 'restoreVitals clears the live fan');
    assert.equal(s.hotSet.lastResult.player, null, 'restoreVitals clears the learned result');
    for (const sample of chordSteps(1)) session.stepFrame(sample);
    for (let i = 0; i < 160 && !s.hotSet.groups.player; i++) session.stepFrame(idle());
    session.training.stageFreePractice(false);
    assert.equal(s.hotSet.groups.player, null, 'stageFreePractice clears the live fan');
    session.dispose();
  }

  // Snapshot round-trip before release, mid-flight and again in a partially resolved volley.
  for (const point of ['before-release', 'in-flight', 'partially-resolved'] as const) {
    const s = createFightState('street', true, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 400; s.player.facing = 1; s.worker.x = 1140; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
    for (const sample of chordSteps(1)) session.stepFrame(sample);
    assert.equal(s.player.action?.kind, 'angelikaHotSet');
    if (point === 'before-release') {
      for (let i = 0; i < 120 && s.player.action && s.player.action.time < 0.2; i++) session.stepFrame(idle());
      assert.equal(s.hotSet.groups.player, null, 'before release no spikes are live');
    } else if (point === 'in-flight') {
      for (let i = 0; i < 180 && !s.hotSet.groups.player; i++) session.stepFrame(idle());
      assert.equal(s.hotSet.groups.player?.spikes.length, 12, 'mid-flight volley carries all twelve spikes');
    } else {
      for (let i = 0; i < 220; i++) {
        session.stepFrame(idle());
        const group = s.hotSet.groups.player;
        if (group && group.hits >= 1 && group.spikes.length > 0 && group.spikes.length < 12) break;
      }
      const group = s.hotSet.groups.player;
      assert.ok(group && group.hits >= 1 && group.spikes.length > 0 && group.spikes.length < 12, 'partially resolved volley has resolved contacts and remaining active spikes');
      assert.equal(s.hotSet.lastResult.player, null, 'unfinished volley has not recorded its final result yet');
    }
    const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.hotSet, s.hotSet, `${point}: snapshot round-trips the full Hot Set state verbatim`);
    const restored = restoreTrainingSnapshot(parsed);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const liveLog: string[] = [], restoredLog: string[] = [];
    const fmt = (state: Fight, events: readonly FightEvent[]): string => JSON.stringify({
      hotSet: state.hotSet, hp: [state.player.hp, state.worker.hp],
      action: state.player.action ? { kind: state.player.action.kind, time: state.player.action.time } : null,
      reactions: [state.player.reaction, state.worker.reaction], stun: [state.player.stun, state.worker.stun],
      events: events.filter(event => event.type === 'projectile').map(event => ({ phase: event.projectile!.phase, id: event.projectile!.id, trackId: event.projectile!.trackId, outcome: event.projectile!.outcome, reason: event.projectile!.reason, x: event.x, y: event.y, power: event.power })),
    });
    for (let i = 0; i < 220; i++) {
      session.stepFrame(idle());
      restoredSession.stepFrame(idle());
      liveLog.push(fmt(s, s.events as FightEvent[]));
      restoredLog.push(fmt(restored, restored.events as FightEvent[]));
    }
    assert.deepEqual(restoredLog, liveLog, `${point}: restored practice reproduces per-spike paths and contacts across the same steps`);
    if (point !== 'before-release') assert.ok(s.worker.hp < s.worker.maxHp);
    session.dispose(); restoredSession.dispose();
  }

  // Live replay round-trip records the chord and flying fan and reproduces the resolved contacts.
  {
    const match = { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } } as const;
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'angelika-hot-set-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    const chord = chordSteps(1);
    let chordIndex = 0, inFight = false, hotStarted = false;
    const contactIds = new Set<number>();
    for (let i = 0; i < 480; i++) {
      if (session.state.phase === 'fighting') inFight = true;
      const sample = inFight && chordIndex < chord.length ? chord[chordIndex++]! : idle();
      session.stepFrame(sample);
      for (const event of session.state.events as FightEvent[]) {
        if (event.type === 'projectile' && event.projectile.phase === 'contact') contactIds.add(event.projectile.id);
      }
      recorder.record(session.state, sample);
      if (session.state.player.action?.kind === 'angelikaHotSet') hotStarted = true;
    }
    assert.equal(hotStarted, true, 'recorded live session starts Hot Set on the chord');
    assert.ok(contactIds.size >= 2, `the recorded volley resolves multiple independent spikes (${contactIds.size})`);
    assert.equal(session.state.hotSet.groups.player, null, 'the recorded flight resolved and cleaned up');
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'angelika-hot-set-replay' });
    assert.ok(replay.commands.some(command => command.actor === 'player' && command.kind === 'angelikaHotSet'));
    const check = checkFightReplay(replay, { build: 'angelika-hot-set-replay' });
    assert.equal(check.ok, true, `live replay reproduces the Hot Set lifecycle (${check.mismatches.join('; ')})`);
    session.dispose();
  }
});

interface AiFixture { state: Fight; session: FightSession; angelika: Fighter; target: Fighter; seat: Seat; aSlot: 'player' | 'worker'; tSlot: 'player' | 'worker' }
function aiFixture(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean; training?: boolean; match?: Fight['match'] } = {}): AiFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'angelika';
  const match = options.match ?? (seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } });
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const aSlot = seat === 'p1' ? 'player' : 'worker', tSlot = seat === 'p1' ? 'worker' : 'player';
  const angelika = state[aSlot], target = state[tSlot];
  const onLeft = options.onLeft ?? true;
  angelika.x = onLeft ? 420 : 1180; target.x = angelika.x + (onLeft ? gap : -gap);
  angelika.facing = onLeft ? 1 : -1; target.facing = -angelika.facing as 1 | -1;
  state.angelika[seat].seed = 0; state.angelika[seat].rngState = 0;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, angelika, target, seat, aSlot, tSlot };
}
function aiStep(f: AiFixture, targetInput: FightInput = idleFightInput()): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
const closingInput = (f: AiFixture): FightInput => {
  const toward = f.target.x < f.angelika.x ? 'right' : 'left';
  return { ...idleFightInput(), held: { ...idleFightInput().held, [toward]: true }, events: [{ type: 'directions', frame: { ...idleFightInput().held, [toward]: true } }] };
};

test('the named production angelika policy selects Hot Set at medium range for a closing or recovering standing rival on both difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        for (const gap of [500, 740]) {
          const f = aiFixture(seat, gap, { difficulty, onLeft });
          const input = closingInput(f);
          let started = false;
          for (let i = 0; i < 90 && !started; i++) { aiStep(f, input); started = f.angelika.action?.kind === 'angelikaHotSet'; }
          assert.equal(started, true, `${difficulty} ${seat} ${onLeft} gap ${gap}: policy starts Hot Set for a closing standing opponent`);
          const events: FightEvent[] = [];
          for (let i = 0; i < 300 && (f.state.hotSet.groups[f.aSlot] || f.angelika.action); i++) events.push(...aiStep(f));
          const contacts = projectileContacts(events);
          assert.ok(contacts.length >= 2, `${difficulty} ${seat}: one volley resolves several independent contacts (${contacts.length})`);
          assert.equal(contacts.every(contact => contact.projectile!.outcome === 'body'), true);
          const expected = contacts.reduce((sum, contact) => sum + contact.power, 0);
          assert.equal(f.target.maxHp - f.target.hp, expected, `${difficulty}: each spike applies its scaled damage once`);
          assert.equal(f.state.hotSet.lastResult[f.aSlot]?.result, 'hit');
          f.session.dispose();
        }
      }
    }
  }
  // Recovering opponent also opens the corridor; wrong range, crouch, guard and live-volley states do not.
  for (const difficulty of ['warmup', 'street'] as const) {
    const recovering = aiFixture('p2', 700, { difficulty });
    const m = moves.leadKick;
    recovering.target.action = { kind: 'leadKick', time: m.windup + m.active + 0.05, connected: false, exec: 0, chain: 0 };
    let started = false;
    for (let i = 0; i < 90 && !started; i++) { aiStep(recovering, idleFightInput()); started = recovering.angelika.action?.kind === 'angelikaHotSet'; }
    assert.equal(started, true, `${difficulty}: recovering standing rival opens the policy corridor`);
    recovering.session.dispose();

    for (const mode of ['crouch', 'guard', 'close', 'far'] as const) {
      const gap = mode === 'close' ? 180 : mode === 'far' ? 900 : 600;
      const f = aiFixture('p1', gap, { difficulty });
      const input = mode === 'crouch' ? frame({ down: true }) : closingInput(f);
      let hot = false;
      for (let i = 0; i < (mode === 'far' ? 10 : 180); i++) {
        if (mode === 'crouch') f.target.crouch = true;
        if (mode === 'guard') f.target.blocking = true;
        aiStep(f, input);
        if (f.angelika.action?.kind === 'angelikaHotSet') { hot = true; break; }
      }
      assert.equal(hot, false, `${difficulty}: ${mode} target/range does not trigger Hot Set`);
      f.session.dispose();
    }

    // A live own volley keeps the gate closed and sends the policy back to ordinary movement/guard/normals.
    const live = aiFixture('p2', 600, { difficulty });
    const input = closingInput(live);
    for (let i = 0; i < 90 && live.angelika.action?.kind !== 'angelikaHotSet'; i++) aiStep(live, input);
    assert.equal(live.angelika.action?.kind, 'angelikaHotSet');
    for (let i = 0; i < 180 && !live.state.hotSet.groups.worker; i++) aiStep(live, input);
    assert.ok(live.state.hotSet.groups.worker?.spikes.length, 'CPU volley live');
    let secondHot = false;
    for (let i = 0; i < 120; i++) {
      aiStep(live, input);
      if (live.angelika.action?.kind === 'angelikaHotSet' && live.state.hotSet.groups.worker?.exec !== live.angelika.action?.exec) secondHot = true;
    }
    assert.equal(secondHot, false, 'a live own volley never starts a second Hot Set');
    live.session.dispose();
  }
});

test('Warmup leaves larger gaps between turns, Street reuses openings sooner, and failed/crouched/guarded volleys teach the policy to fall back', () => {
  assert.ok(angelikaPacing('warmup').hotSetCooldown > angelikaPacing('street').hotSetCooldown, 'Warmup waits longer before reusing Hot Set');
  assert.ok(angelikaPacing('warmup').hotSetYield > angelikaPacing('street').hotSetYield, 'Warmup leaves a longer readable yield');
  assert.ok(ANGELIKA_HOT_SET_MIN_GAP < ANGELIKA_HOT_SET_MAX_GAP);

  // Warmup vs Street observed start count in a controlled medium-range closing setup.
  const countStarts = (difficulty: Difficulty): number => {
    const f = aiFixture('p2', 600, { difficulty });
    let starts = 0, lastExec = 0;
    for (let i = 0; i < 120 * 16; i++) {
      // Pin the human target at the medium band while holding a closing walk toward Angelika.
      f.target.x = f.angelika.x + f.angelika.facing * 600;
      f.target.facing = -f.angelika.facing as 1 | -1;
      const input = closingInput(f);
      aiStep(f, input);
      f.target.hp = f.target.maxHp; f.angelika.hp = f.angelika.maxHp;
      if (f.angelika.action?.kind === 'angelikaHotSet' && f.angelika.action.exec !== lastExec) { starts += 1; lastExec = f.angelika.action.exec ?? 0; }
    }
    f.session.dispose();
    return starts;
  };
  const warmupStarts = countStarts('warmup');
  const streetStarts = countStarts('street');
  assert.ok(warmupStarts >= 1, 'Warmup introduces the tell at least once');
  assert.ok(streetStarts > warmupStarts, `Street uses established openings more often than Warmup (${streetStarts} vs ${warmupStarts})`);

  // Two blocked/guarded volleys teach the policy to leave Hot Set in favour of ordinary tools.
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = aiFixture('p1', 600, { difficulty });
    let starts = 0, lastExec = 0, defeats = 0, blocking = false;
    for (let i = 0; i < 120 * 18; i++) {
      f.target.x = f.angelika.x + f.angelika.facing * 600; f.target.facing = -f.angelika.facing as 1 | -1;
      const live = f.angelika.action?.kind === 'angelikaHotSet' || !!f.state.hotSet.groups.player;
      if (live) blocking = true;
      else if (blocking && !f.angelika.action && !f.state.hotSet.groups.player) blocking = false;
      const input = blocking ? frame({ block: true }) : closingInput(f);
      if (blocking) f.target.blocking = true;
      aiStep(f, input);
      f.target.hp = f.target.maxHp; f.angelika.hp = f.angelika.maxHp;
      f.target.guard = 100;
      if (f.angelika.action?.kind === 'angelikaHotSet' && f.angelika.action.exec !== lastExec) { starts += 1; lastExec = f.angelika.action.exec ?? 0; }
      defeats = Math.max(defeats, f.state.angelika.p1.hotSetDefeats);
    }
    assert.ok(starts >= 1, `${difficulty}: policy tried Hot Set before learning the guard`);
    assert.ok(defeats >= 1, `${difficulty}: blocked volleys increment the learned defeat count`);
    assert.ok(defeats <= angelikaPacing(difficulty).hotSetDefeatLimit, `${difficulty}: repeated defense sends the policy back to ordinary tools`);
    f.session.dispose();
  }

  // A repeated crouch below the fan teaches the same fallback after the configured number of misses.
  for (const difficulty of ['warmup', 'street'] as const) {
    const limit = angelikaPacing(difficulty).hotSetDefeatLimit;
    const f = aiFixture('p1', 600, { difficulty });
    let crouching = false, starts = 0, lastExec = 0, defeats = 0, fallbackStarts = 0;
    const fallbackFrom = 120 * 22;
    for (let i = 0; i < 120 * 28; i++) {
      f.target.x = f.angelika.x + f.angelika.facing * 600; f.target.facing = -f.angelika.facing as 1 | -1;
      if (defeats < limit && f.angelika.action?.kind === 'angelikaHotSet') crouching = true;
      if (!f.state.hotSet.groups.player && !f.angelika.action) crouching = false;
      if (crouching) f.target.crouch = true;
      const input = crouching ? frame({ down: true }) : closingInput(f);
      aiStep(f, input);
      f.target.hp = f.target.maxHp; f.angelika.hp = f.angelika.maxHp;
      if (f.angelika.action?.kind === 'angelikaHotSet' && f.angelika.action.exec !== lastExec) {
        starts += 1; lastExec = f.angelika.action.exec ?? 0;
        if (i >= fallbackFrom) fallbackStarts += 1;
      }
      defeats = Math.max(defeats, f.state.angelika.p1.hotSetDefeats);
    }
    assert.equal(starts, limit + fallbackStarts, `${difficulty}: repeated duck volleys behave deterministically`);
    assert.ok(starts <= limit, `${difficulty}: repeated crouches stop Hot Set starts (${starts} vs limit ${limit})`);
    assert.ok(defeats >= 1 && defeats <= limit, `${difficulty}: crouch misses charge the defeat memory without overflowing`);
    assert.equal(fallbackStarts, 0, `${difficulty}: the policy falls back to ordinary tools after repeated duck misses`);
    f.session.dispose();
  }
});

test('a standing player can defend on cue, carries the exchange, and gets a usable turn after the volley on both difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    // Standing player sees the startup and raises guard before release: every reaching spike blocks.
    {
      const f = aiFixture('p2', 600, { difficulty });
      const input = closingInput(f);
      let started = false;
      for (let i = 0; i < 90 && !started; i++) { aiStep(f, input); started = f.angelika.action?.kind === 'angelikaHotSet'; }
      assert.equal(started, true, `${difficulty}: CPU starts Hot Set`);
      const hp0 = f.target.hp, guard0 = f.target.guard;
      const contacts: FightEvent[] = [];
      let guarding = false;
      for (let i = 0; i < 300 && (f.state.hotSet.groups.worker || f.angelika.action); i++) {
        guarding ||= (f.angelika.action?.time ?? 0) >= 0.18;
        contacts.push(...projectileContacts(aiStep(f, guarding ? frame({ block: true }) : input)));
      }
      assert.ok(contacts.length >= 2, `${difficulty}: the guarded fan meets several spikes`);
      assert.equal(contacts.every(contact => contact.projectile!.outcome === 'blocked'), true, `${difficulty}: defending on the cue blocks the fan`);
      assert.equal(f.target.hp, hp0, `${difficulty}: on-cue defense takes no damage`);
      assert.ok(f.target.guard < guard0, `${difficulty}: on-cue defense spends guard`);
      assert.equal(f.state.hotSet.lastResult.worker?.result, 'block');
      for (let i = 0; i < 12 && f.state.angelika.p2.hotSetDefeats === 0; i++) aiStep(f, frame());
      assert.equal(f.state.angelika.p2.hotSetDefeats, 1, `${difficulty}: a blocked volley charges one learned defeat`);
      f.session.dispose();
    }

    // After a clean hit volley the defender's stun clears while the CPU is yielding; the defender starts a real move.
    {
      const f = aiFixture('p2', 600, { difficulty });
      const input = closingInput(f);
      let started = false;
      for (let i = 0; i < 90 && !started; i++) { aiStep(f, input); started = f.angelika.action?.kind === 'angelikaHotSet'; }
      assert.equal(started, true, `${difficulty}: CPU starts Hot Set`);
      let sawHit = false;
      for (let i = 0; i < 300 && (f.state.hotSet.groups.worker || f.angelika.action); i++) {
        const events = aiStep(f, frame());
        if (projectileContacts(events).some(contact => contact.projectile!.outcome === 'body')) sawHit = true;
      }
      assert.equal(sawHit, true, `${difficulty}: idle defender takes at least one spike hit`);
      assert.ok(f.target.hp < f.target.maxHp, `${difficulty}: clean spikes score damage`);
      // Wait for the policy to observe the result and the defender's stun to clear.
      let free = false;
      for (let i = 0; i < 180 && !(free && f.state.angelika.p2.hotSetResponse > 0); i++) {
        aiStep(f, frame());
        free = f.target.stun <= 0 && f.target.reaction === null && f.target.action === null && f.state.hotSet.groups.worker === null;
      }
      assert.equal(free, true, `${difficulty}: the defender regains control after the volley`);
      assert.ok(f.angelika.action === null || f.angelika.action.kind !== 'angelikaHotSet', `${difficulty}: the CPU is not attacking with Hot Set during its yield`);
      assert.ok(f.state.angelika.p2.hotSetResponse > 0, `${difficulty}: the CPU yields a defensive turn after its volley`);
      const targetHp = f.target.hp, cpuHp = f.angelika.hp;
      aiStep(f, frame({}, [press('heavy')]));
      assert.equal(f.target.action?.kind, 'heavy', `${difficulty}: the defender can start a real move on the yielded turn`);
      // The defender's turn is usable: the CPU does not interrupt it with a new Hot Set start.
      let interruptedByHotSet = false;
      for (let i = 0; i < 24; i++) {
        aiStep(f, frame({}, [press('heavy')]));
        interruptedByHotSet ||= f.angelika.action?.kind === 'angelikaHotSet';
      }
      assert.equal(interruptedByHotSet, false, `${difficulty}: the defensive turn is real and not immediately re-pinned`);
      assert.ok(f.angelika.hp <= cpuHp || f.target.hp <= targetHp);
      f.session.dispose();
    }
  }
});

test('Story service dressing-room, either Versus CPU seat and active Free Practice CPU use the named Hot Set policy; human DEV/Practice/Versus routes work', () => {
  // Story service chapter uses the released Angelika in the dressing room and can select Hot Set.
  const story = stageById('service');
  assert.equal(story.encounter?.character, 'angelika');
  assert.equal(story.encounter?.arena, 'dressing-room');
  const storyFight = createFightState('street', false, { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyFight.phase = 'fighting'; storyFight.countdown = 0;
  storyFight.player.x = 400; storyFight.player.facing = 1; storyFight.worker.x = 1000; storyFight.worker.facing = -1;
  const storySession = new FightSession('street', false, storyFight, undefined, undefined, FIGHTERS);
  const storyInput: FightInput = { ...idleFightInput(), held: { ...idleFightInput().held, right: true }, events: [{ type: 'directions', frame: { ...idleFightInput().held, right: true } }] };
  let storyStarted = false;
  for (let i = 0; i < 90 && !storyStarted; i++) { storySession.stepFrame(storyInput); storyStarted = storyFight.worker.action?.kind === 'angelikaHotSet'; }
  assert.equal(storyStarted, true, 'Story service dressing-room CPU starts Hot Set');
  storySession.dispose();

  // Either Versus CPU seat: the shared versus round contract runs Angelika's named policy in either seat.
  for (const seat of ['p1', 'p2'] as const) {
    const f = aiFixture(seat, 600, { match: seat === 'p1'
      ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
      : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } } });
    const input = closingInput(f);
    let started = false;
    for (let i = 0; i < 120 && !started; i++) { aiStep(f, input); started = f.angelika.action?.kind === 'angelikaHotSet'; }
    assert.equal(started, true, `Versus CPU ${seat} starts Hot Set`);
    f.session.dispose();
  }

  // Active Free Practice CPU dummy uses the named policy; human Angelika Free Practice uses the chord.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu') as unknown as Fight;
  practice.player.x = 400; practice.player.facing = 1; practice.worker.x = 1000; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  const practiceInput: FightInput = { ...idleFightInput(), held: { ...idleFightInput().held, right: true }, events: [{ type: 'directions', frame: { ...idleFightInput().held, right: true } }] };
  let practiceStarted = false;
  for (let i = 0; i < 120 && !practiceStarted; i++) { practiceSession.stepFrame(practiceInput); practiceStarted = practice.worker.action?.kind === 'angelikaHotSet'; }
  assert.equal(practiceStarted, true, 'active Free Practice CPU dummy starts Hot Set');
  practiceSession.dispose();

  const humanPractice = prepareFreePractice({ player: 'angelika', dummy: 'boxer' }, 'idle') as unknown as Fight;
  humanPractice.player.x = 400; humanPractice.player.facing = 1; humanPractice.worker.x = 1140; humanPractice.worker.facing = -1;
  const humanSession = sessionOf(humanPractice);
  for (const sample of chordSteps(1)) humanSession.stepFrame(sample);
  assert.equal(humanPractice.player.action?.kind, 'angelikaHotSet', 'human Free Practice Angelika starts Hot Set on the chord');
  humanPractice.player.hp = humanPractice.player.maxHp;
  const events: FightEvent[] = [];
  for (let i = 0; i < 300 && (humanPractice.hotSet.groups.player || humanPractice.player.action); i++) {
    humanSession.stepFrame(idle()); events.push(...(humanPractice.events as FightEvent[]));
  }
  const contacts = projectileContacts(events);
  assert.ok(contacts.length >= 2, 'human Free Practice fan resolves several independent spikes');
  assert.equal(contacts.reduce((sum, contact) => sum + contact.power, 0), humanPractice.worker.maxHp - humanPractice.worker.hp);
  humanSession.dispose();

  // Guide and Animation Viewer register the move and its command.
  const guide = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaHotSet');
  assert.equal(guide.length, 1);
  assert.deepEqual(guide[0]!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }]);
  assert.equal(guide[0]!.copy.ru.label, 'Горячая укладка');
  assert.equal(guide[0]!.copy.en.label, 'Hot Set');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaHotSet');
  assert.ok(scene);
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);
});
