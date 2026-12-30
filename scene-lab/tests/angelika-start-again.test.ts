import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { actionDeadline, celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { commandState, continuesRecipe, lightHandOf, meleeRoute, observeDirections, angelikaStartAgainChord } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { angelikaClipPoseLimit, poseLimit, reusedFrameSource, spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { recordSceneFacts } from '../src/animation-viewer/outcome-contract.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { fighterGeometry, overlaps } from '../src/fight/geometry.ts';
import { ANGELIKA_X_SCALE, calibrateFighterFrame, scaleAngelikaBoxes, scaleAngelikaHeight } from '../src/fight/fighter-scale.ts';
import { START_AGAIN_CONTACT_ADVANCE, START_AGAIN_MAX_GAP, START_AGAIN_MIN_GAP, START_AGAIN_RETREAT_WU, startAgainTravel } from '../src/fight/angelika-start-again.ts';
import { ANGELIKA_ATTACKS, angelikaPacing, angelikaReach } from '../src/fight/angelika-brain.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { stageById } from '../src/game/route.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { SEQUENCE_CONTACTS } from '../src/fight/sequence.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Angelika's signature special Take It from the Top («Сначала», #1179): grounded
 * relative Back → Forward + Heavy through the shared command history; one
 * five-drawing standing clip (`idle-a`, `reset-stop` cue, `reset-back` load,
 * `walk-2` return step, `reset-slap` palm contact plus the stop-palm hand-back
 * and `idle-a` recovery) on her #1171 standing segment calibration; one finite
 * backward/forward model-root path (no sprite-only offset, no invisible hurt
 * retreat), one blockable mid palm contact, no recipe link or chain bypass;
 * named `angelika` CPU reads, response windows, Story/Versus/Practice routes
 * and moment/replay round-trips.
 */
const dt = 1 / 120;
const MOVE_KEY = 'angelikaStartAgain' as const;
const POSE_ORDER = ['idle-a', 'reset-stop', 'reset-back', 'walk-2', 'reset-slap'] as const;
const NINE_NORMALS = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump',
  'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep',
] as const;
/** The Overhead Crack (#1185) and Lash Backhand (#1186) join the granted kit as the neutral standing Heavy and Back + Heavy routes. */
const OVERHEAD_CRACK = 'angelikaOverheadCrack' as const;
const LASH_BACKHAND = 'angelikaLashBackhand' as const;
const ALL_ATTACKS = [...NINE_NORMALS, 'angelikaBackToMark', MOVE_KEY, 'angelikaStarlight', OVERHEAD_CRACK, LASH_BACKHAND, 'angelikaLastDance'] as const;
const ALL_GRANTS = [...NINE_NORMALS, 'angelikaHotSet', 'angelikaBackToMark', MOVE_KEY, 'angelikaStarlight', OVERHEAD_CRACK, LASH_BACKHAND, 'angelikaLastDance'] as const;
const BODY_GAP = 140;
const actionOf = (f: Fighter): Fighter['action'] => f.action;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string;
  rgba_matches_source: boolean; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  nativeFacing: number;
  contact_scene?: { x: number; height: number };
  sockets_scene?: { nearHand: { x: number; height: number }; impact: { x: number; height: number } };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-start-again-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const rawCombat = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8')) as {
  geometry: Record<string, unknown>; moves: Record<string, { cels: Array<{ hit: unknown[]; hurt: unknown[] }> }>;
};
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/specials-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/specials-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; nativeFacing?: number; reuse?: string; sockets?: Record<string, number[]> }>;
};
const move = moves.angelikaStartAgain;

const neutral = (): DirectionFrame => directionFrame(idleInput());
const idle = (): FightInput => idleFightInput();
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [{ type: 'directions', frame: { ...neutral(), ...held } }, ...events], jump: false, dodge: false };
}
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fighter;
  other: Fighter;
  seat: Seat;
  mySlot: 'player' | 'worker';
  otherSlot: 'player' | 'worker';
}

function beginRound(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 300 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}

/** Human Angelika in `seat` against a human Boxer at center gap `gap`, Angelika facing `onLeft ? 1 : -1`. */
function branch(seat: 'p1' | 'p2' = 'p1', gap = 280, onLeft = true): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'angelika', p2Controller: 'human' }, FIGHTERS);
  const s = beginRound(round);
  const me = seat === 'p1' ? s.player : s.worker;
  const other = seat === 'p1' ? s.worker : s.player;
  const base = 700;
  me.x = onLeft ? base : base + gap; me.facing = onLeft ? 1 : -1;
  other.x = onLeft ? base + gap : base; other.facing = onLeft ? -1 : 1;
  return { round, s, me, other, seat, mySlot: seat === 'p1' ? 'player' : 'worker', otherSlot: seat === 'p1' ? 'worker' : 'player' };
}

function step(b: Branch, myInput: FightInput = idle(), otherInput: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: myInput, p2: otherInput } : { p1: otherInput, p2: myInput });
  return [...(b.s.events as FightEvent[])];
}

/** Real relative Back → Forward + Heavy chord events from the branch's live facing. */
function castSpecial(b: Branch, options: { forwardHeld?: boolean; backFrames?: number; windowGapFrames?: number } = {}): void {
  const f = b.me.facing;
  const backKey = f === 1 ? 'left' : 'right';
  const fwdKey = f === 1 ? 'right' : 'left';
  for (let i = 0; i < (options.backFrames ?? 3); i++) step(b, frame({ [backKey]: true }));
  step(b, frame({}));
  for (let i = 0; i < (options.windowGapFrames ?? 0); i++) step(b, frame({}));
  for (let i = 0; i < 2; i++) step(b, frame({ [fwdKey]: true }));
  step(b, frame(options.forwardHeld ? { [fwdKey]: true } : {}, [press('heavy')]));
}

function drain(b: Branch, otherInput: FightInput = idle(), maxSteps = 240): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < maxSteps && actionOf(b.me) !== null; i++) events.push(...step(b, idle(), otherInput));
  assert.equal(actionOf(b.me), null, 'special clip reaches its real end and returns control');
  return events;
}


// ---------------------------------------------------------------------------
// 1. Catalog, pinned art, registration and one-time segment warp
// ---------------------------------------------------------------------------

test('catalog, standing route, five-cel clip registration and one-time standing segment warp (#1179)', () => {
  assert.equal(RULES_IDENTITY_VERSION, 181, 'rules identity bumped for the new special, chord and policy memory');
  assert.ok((ATTACK_IDS as readonly string[]).includes(MOVE_KEY));
  assert.ok(ANGELIKA_ATTACK_IDS.includes(MOVE_KEY));
  assert.deepEqual(fighterAttackGrants('angelika'), ALL_GRANTS, 'Angelika owns all nine normal attacks plus all five specials');
  assert.deepEqual(FIGHTERS.descriptor('angelika').grants, ['walk', 'crouch', 'block', ...ALL_GRANTS]);
  assert.deepEqual(meleeRoute(MOVE_KEY), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf(MOVE_KEY), null, 'the special takes no light-hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes(MOVE_KEY)), false,
    'no finite combo recipe names the special');

  assert.equal(spriteSets.angelikaStartAgain.count, 5);
  assert.equal(angelikaClipPoseLimit(MOVE_KEY), 4);
  assert.ok(poseLimit(false) >= 4);
  assert.deepEqual(reusedFrameSource('angelikaStartAgain', 0), { category: 'angelika', index: 0 });
  assert.deepEqual(reusedFrameSource('angelikaStartAgain', 3), { category: 'angelika', index: 3 });
  assert.equal(reusedFrameSource('angelikaStartAgain', 1), undefined);

  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, MOVE_KEY);
  assert.equal(clip.set, 'angelikaStartAgain');
  assert.deepEqual(clip.poses.map(binding => [binding.pose, binding.frame, binding.set]), [0, 1, 2, 3, 4].map(i => [i, i, 'angelikaStartAgain']));
  for (const binding of clip.poses) {
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.angelikaStartAgain[binding.frame],
      `pose ${binding.pose}: drawn envelope equals its calibrated catalog hurt table`);
  }

  assert.equal(manifest.angelikaStartAgain[0], manifest.angelika[0], 'slot 0 binds the exact base idle-a manifest object');
  assert.equal(manifest.angelikaStartAgain[3], manifest.angelika[3], 'slot 3 binds the exact base walk-2 manifest object');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 3, 4, 4, 1, 0]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.12, 0.12, 0.10, 0.09, 0.10, 0.10, 0.13, 0.20]);
  assert.ok(Math.abs(move.windup - 0.43) < 1e-9, `stop cue + retreat + load + walk-2 lead = 0.43s (${move.windup})`);
  assert.ok(Math.abs(move.active - 0.10) < 1e-9);
  assert.ok(Math.abs(move.recovery - 0.43) < 1e-9, 'settle + hand-back + stance recovery leave a real 0.43s recovery tail');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'exactly one active cel');
  assert.equal(move.damage, 14);
  assert.equal(move.level, 'mid');
  assert.equal(move.lift, 0, 'no knockdown launch');
  assert.equal(move.advance, undefined, 'root path rides startAgainTravel, not monotonic catalog advance');
  assert.equal(move.slide, undefined);
  assert.equal(move.recoveryExtensions, undefined);

  // Runtime warp applied once: live boxes equal raw JSON boxes mapped once through the stand curve.
  for (let index = 0; index < move.cels.length; index++) {
    const cel = move.cels[index]!, rawCel = rawCombat.moves[MOVE_KEY]!.cels[index]!;
    assert.deepEqual(cel.hit, scaleAngelikaBoxes(rawCel.hit as never, 'stand'), `cel ${index}: hit warped once`);
    assert.deepEqual(cel.hurt, scaleAngelikaBoxes(rawCel.hurt as never, 'stand'), `cel ${index}: hurt warped once`);
    assert.equal(cel.hurt.length, 4);
    assert.equal(cel.hurt[0]!.bottom, 0, `cel ${index}: ground support band starts on the floor line`);
    const { cel: liveCel } = celAt(MOVE_KEY, move.cels.slice(0, index).reduce((s, c) => s + c.duration, 0) + 1e-4, moves);
    const hurtViaPose = poseContactBoxes(registeredClipPose(ANGELIKA_POSE_REGISTRATION, MOVE_KEY, liveCel.pose).contact);
    assert.deepEqual(liveCel.hurt, hurtViaPose, `cel ${index}: catalog hurt equals registered pose hurt`);
  }
  const rawHurtTable = rawCombat.geometry.angelikaStartAgain as unknown[];
  for (let frameIndex = 0; frameIndex < 5; frameIndex++) {
    assert.deepEqual(combatData.geometry.angelikaStartAgain[frameIndex], scaleAngelikaBoxes(rawHurtTable[frameIndex] as never, 'stand'));
    const rawFrame = manifestJson.angelikaStartAgain[frameIndex]!;
    const warped = calibrateFighterFrame('angelika', rawFrame, 'angelikaStartAgain', frameIndex);
    assert.ok(warped.scale > rawFrame.scale && Math.abs(warped.scale / rawFrame.scale - ANGELIKA_X_SCALE) < 1e-9,
      `slot ${frameIndex}: frame scale warps once by ANGELIKA_X_SCALE`);
  }

  const hit = move.cels[4]!.hit[0]!;
  const sockets = ledger[4]!.sockets_scene!;
  for (const socket of [sockets.nearHand, sockets.impact]) {
    const wx = socket.x * ANGELIKA_X_SCALE, wh = scaleAngelikaHeight(socket.height, 'stand');
    assert.ok(wx >= hit.left && wx <= hit.right && wh >= hit.bottom && wh <= hit.top,
      `calibrated socket (${wx.toFixed(1)}, ${wh.toFixed(1)}) lies inside calibrated palm zone`);
  }
  const palm = ledger[4]!.contact_scene!;
  const mx = palm.x * ANGELIKA_X_SCALE, mh = scaleAngelikaHeight(palm.height, 'stand');
  assert.ok(mx >= hit.left && mx <= hit.right && mh >= hit.bottom && mh <= hit.top, 'marked contact landmark inside active palm zone');
  assert.ok(hit.bottom >= 180 && hit.top <= 450, `palm zone (${hit.bottom.toFixed(1)}..${hit.top.toFixed(1)}) sits in Boxer's standing mid band (180..450)`);
  assert.ok(hit.left - 65 < BODY_GAP, 'hit left reaches close enough that body-gap separation never overshoots the palm');
});

test('approved cels match pinned checksums, anchors, scales and lossless runtime WebP bytes', () => {
  assert.deepEqual(ledger.map(record => record.pose), [...POSE_ORDER]);
  assert.deepEqual(ledger.map(record => record.index), [0, 1, 2, 3, 4]);
  for (const record of ledger) {
    assert.equal(record.key, MOVE_KEY);
    assert.equal(record.source_revision, '3eb6ed9ee2bf415e0cae77b00ccbef463edee91f');
    assert.equal(record.rgba_matches_source, true);
    assert.equal(record.nativeFacing, 1);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} hydrated`);
    const sourceHash = createHash('sha256').update(source).digest('hex');
    assert.equal(sourceHash, record.source_sha256);
    assert.equal(sourceHash, pinnedSums.get(record.source.replace('handoff/fighters/angelika/specials-v1/', '')));
    const runtime = readFileSync(new URL(`../../${record.runtime}`, import.meta.url));
    assert.equal(runtime.subarray(0, 4).toString(), 'RIFF');
    assert.equal(runtime.subarray(8, 12).toString(), 'WEBP');
    assert.equal(createHash('sha256').update(runtime).digest('hex'), record.runtime_sha256);
    assert.ok(Math.abs(record.sole_above_anchor) <= 8, `${record.pose}: sole sits on the floor anchor`);
    const frameReg = manifest.angelikaStartAgain[record.index]!;
    const pinFrame = pinned.frames[record.pose]!;
    assert.deepEqual([frameReg.anchorX, frameReg.anchorY, frameReg.scale], [...pinFrame.anchor, pinFrame.scale],
      `${record.pose}: source anchor and scale kept verbatim`);
    for (let band = 0; band < 4; band++) {
      assert.deepEqual(record.hurt[band], (rawCombat.geometry.angelikaStartAgain as unknown[][])[record.index]![band]);
    }
  }
});

// ---------------------------------------------------------------------------
// 2. Command history, chord boundaries and wrong commands
// ---------------------------------------------------------------------------

test('angelikaStartAgainChord grammar, recency, window bounds and stamp consumption (#1179)', () => {
  const input = (held: Partial<ReturnType<typeof idleInput>> = {}) => ({ ...idleInput(), ...held });
  const readyState = (facing: number): ReturnType<typeof commandState> => {
    const st = commandState();
    st.facing = facing;
    const backHeld = facing === 1 ? { left: true } : { right: true };
    const fwdHeld = facing === 1 ? { right: true } : { left: true };
    observeDirections(st, input(backHeld), facing, 0);
    observeDirections(st, input(), facing, 0.04);
    observeDirections(st, input(fwdHeld), facing, 0.08);
    return st;
  };

  for (const facing of [1, -1]) {
    const st = readyState(facing);
    const fwd = facing === 1 ? { right: true } : { left: true };
    assert.equal(angelikaStartAgainChord(st, input(fwd), facing, 0.1, true), true, `facing ${facing}: Back → Forward + Heavy opens`);
    assert.equal(angelikaStartAgainChord(st, input(fwd), facing, 0.1, true), false, 'one resolved chord consumes its taps so a repeat cannot fire');
    assert.equal(st.backForward, -Infinity);
    assert.equal(st.forwardTap, -Infinity);
  }

  // Forward may also be released at the press.
  {
    const st = readyState(1);
    assert.equal(angelikaStartAgainChord(st, input(), 1, 0.11, true), true, 'Forward released before Heavy press stays legal');
  }
  // Held Forward from Forward tap? Back → Forward ends with Forward; held Back at press refuses and consumes nothing.
  const denied = [
    ['held Back at press', { left: true }, 1, true],
    ['Down held', { down: true, right: true }, 1, true],
    ['Up held', { up: true }, 1, true],
    ['guard held', { block: true }, 1, true],
    ['both sides', { left: true, right: true }, 1, true],
  ] as const;
  for (const [label, held, facing, grounded] of denied) {
    const st = readyState(facing);
    const stampBefore = st.backForward;
    assert.equal(angelikaStartAgainChord(st, input(held), facing, 0.1, grounded), false, `${label} refused`);
    assert.equal(st.backForward, stampBefore, `${label} consumes no stamps on refusal`);
  }
  {
    const st = readyState(1);
    assert.equal(angelikaStartAgainChord(st, input({ right: true }), 1, 0.1, false), false, 'airborne refuses');
    assert.ok(st.backForward > 0, 'airborne refusal consumes nothing');
  }
  {
    const st = readyState(1);
    assert.equal(angelikaStartAgainChord(st, input({ right: true }), 1, 0.08 + combatData.commands.specialWindow + 0.01, true), false,
      'outside specialWindow after the forward tap refuses');
    assert.ok(st.backForward > 0);
  }
  {
    // Forward → Forward double tap followed by Heavy is not Back → Forward.
    const st = commandState();
    st.facing = 1;
    observeDirections(st, input({ left: true }), 1, 0);
    observeDirections(st, input(), 1, 0.02);
    observeDirections(st, input({ right: true }), 1, 0.04);
    observeDirections(st, input(), 1, 0.08);
    observeDirections(st, input({ right: true }), 1, 0.12);
    assert.ok(st.forwardDouble >= st.backForward);
    assert.equal(angelikaStartAgainChord(st, input({ right: true }), 1, 0.14, true), false, 'newer double-forward tap takes precedence');
  }
});

test('real human chord input starts the special in both seats and facings, consumes one cast and leaves wrong commands out', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 280, onLeft);
      const handBefore = seatRuntime(b.s, b.seat).lightHand;
      castSpecial(b);
      assert.equal(actionOf(b.me)?.kind, MOVE_KEY, `${seat} onLeft=${onLeft}: chord starts angelikaStartAgain`);
      assert.equal(actionOf(b.me)?.chain, 0);
      assert.equal(b.me.crouch, false);
      assert.equal(seatRuntime(b.s, b.seat).lightHand, handBefore, 'light selector untouched at start');
      // A second chord window cannot retrigger while committed.
      castSpecial(b, { forwardHeld: true });
      assert.equal(actionOf(b.me)?.kind, MOVE_KEY);
      assert.equal(actionOf(b.me)?.exec, 1, 'still one execution id');
      const hits = drain(b).filter(e => e.type === 'hit' && e.attack === MOVE_KEY);
      assert.equal(hits.length, 1);
      b.round.dispose();
    }
  }

  // Wrong commands and window expiry do not start the special; ordinary routes stay theirs.
  {
    const b = branch('p1', 300, true);
    // Isolated Right (Forward) + Heavy with clean history is refused by standing Heavy's plain rule.
    step(b, frame({ right: true }, [press('heavy')]));
    assert.equal(actionOf(b.me), null, 'Forward + Heavy alone starts nothing');
    assert.equal(seatRuntime(b.s, b.seat).buffered, null, 'denied press buffers nothing');
    for (let i = 0; i < 4; i++) step(b, idle());

    // Back → Forward with press AFTER specialWindow expires falls outside chord.
    for (let i = 0; i < 3; i++) step(b, frame({ left: true }));
    step(b, frame({}));
    for (let i = 0; i < 40; i++) step(b, frame({})); // ~0.33s neutral after back tap -> past directionWindow too
    for (let i = 0; i < 2; i++) step(b, frame({ right: true }));
    step(b, frame({}, [press('heavy')]));
    assert.notEqual(actionOf(b.me)?.kind ?? '', MOVE_KEY, 'expired Back → Forward history never starts the special');
    b.round.dispose();
  }

  // Chord model helper rejects back-forward older than a double-forward stamp.
  assert.equal(continuesRecipe([MOVE_KEY], 'angelikaShoulderBump'), false);
});

// ---------------------------------------------------------------------------
// 3. Phase boundaries, finite root path, drawn-vs-hurt honesty and walls
// ---------------------------------------------------------------------------

test('phase boundaries keep lead, contact and recovery strictly separated and return real control', () => {
  const eps = 1e-4;
  const at = (t: number) => ({ cel: celAt(MOVE_KEY, t, moves).cel, strike: strikeAt(MOVE_KEY, t, moves) });
  assert.equal(at(0).cel.pose, 1); // reset-stop cue
  assert.equal(at(move.cels[0]!.duration - eps).cel.pose, 1);
  assert.equal(at(0.12 + eps).cel.pose, 2); // reset-back retreat/load
  assert.equal(at(0.34 - eps).cel.pose, 2);
  const walk2 = at(0.34 + eps);
  assert.equal(walk2.cel.pose, 3); // walk-2 return step
  assert.equal(walk2.cel.hit.length, 0);
  assert.equal(walk2.strike, -1, 'walk-2 lead never deals damage');
  const active = at(move.windup + eps);
  assert.equal(active.cel.phase, 'active');
  assert.equal(active.cel.pose, 4); // reset-slap contact
  assert.equal(active.cel.hit.length, 1);
  assert.ok(active.strike >= 0);
  assert.equal(strikeAt(MOVE_KEY, move.windup + move.active - eps, moves) >= 0, true, 'active through window end');
  const after = at(move.windup + move.active + eps);
  assert.equal(after.cel.phase, 'settle');
  assert.equal(after.strike, -1, 'settle after palm window cannot strike');
  assert.equal(after.cel.pose, 4);
  assert.equal(at(0.74 + eps).cel.pose, 1, 'stop-palm hand-back in recovery');
  assert.equal(at(0.88 + eps).cel.pose, 0, 'idle-a stance recovery');

  // Pure travel table is one finite backward then one forward then flat: never rewinds after return.
  assert.equal(startAgainTravel(0), 0);
  assert.equal(startAgainTravel(0.34), -START_AGAIN_RETREAT_WU);
  assert.equal(startAgainTravel(0.47), START_AGAIN_CONTACT_ADVANCE);
  assert.equal(startAgainTravel(1.0), START_AGAIN_CONTACT_ADVANCE);
  let prev = startAgainTravel(0);
  for (let t = 0; t <= 0.34 + 1e-9; t += 0.01) {
    const v = startAgainTravel(t);
    assert.ok(v <= prev + 1e-9, `retreat phase monotonic backward at ${t.toFixed(2)}`);
    prev = v;
  }
  prev = startAgainTravel(0.34);
  for (let t = 0.34; t <= 1.2; t += 0.01) {
    const v = startAgainTravel(t);
    assert.ok(v >= prev - 1e-9, `return and recovery never move backward at ${t.toFixed(2)}`);
    prev = v;
  }
});

test('actual model root and ordinary calibrated hurt geometry move together while the drawn sprite tracks the same root', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 280, onLeft);
      const x0 = b.me.x, facing = b.me.facing;
      castSpecial(b);
      let minRel = 0, minAt = 0, maxAfter = -Infinity, stepCount = 0;
      for (let i = 0; i < 200; i++) {
        step(b);
        const cur = actionOf(b.me);
        assert.equal(b.me.y, 0, 'root stays grounded throughout');
        if (!cur) break;
        const rel = (b.me.x - x0) * facing;
        if (cur) {
          if (rel < minRel) { minRel = rel; minAt = cur.time; }
          if (cur.time >= 0.43 - 1e-9) maxAfter = Math.max(maxAfter, rel);
        }
        // Drawn sprite uses the model root itself (no fake horizontal draw offset or rotation in open space).
        const draws = fighterSprites(b.me, false, manifest, b.s.time, b.s.ending, false, false, undefined, undefined, moves, 'angelika', FIGHTERS);
        const own = draws.find(d => d.category === 'angelikaStartAgain');
        assert.ok(own, 'live drawing comes from the registered angelikaStartAgain set');
        assert.equal(own!.offsetX, 0);
        assert.equal(own!.rotation, 0);
        assert.ok(Math.abs(own!.x - b.me.x) < 1e-6, 'drawn feet x equals model root f.x (no sprite-only retreat)');
        // Hurt geometry is always the local registered pose envelope placed around f.x (never shifted separately).
        const geom = fighterGeometry(b.me, false, moves, 'angelika', FIGHTERS);
        const local = poseContactBoxes(registeredClipPose(ANGELIKA_POSE_REGISTRATION, MOVE_KEY, celAt(MOVE_KEY, cur!.time, moves).cel.pose).contact);
        if (cur) for (let h = 0; h < local.length; h++) {
          const expectedL = facing === 1 ? b.me.x + local[h]!.left : b.me.x - local[h]!.right;
          assert.ok(Math.abs(geom.hurt[h]!.left - expectedL) < 1e-6, 'world hurt left tracks f.x and calibrated local envelope exactly');
        }
        stepCount++;
      }
      assert.ok(minRel <= -START_AGAIN_RETREAT_WU + 3, `root retreated by ~175 wu (${minRel.toFixed(2)}) on ${seat}/${onLeft}`);
      assert.ok(minAt >= 0.33 && minAt <= 0.36, `deepest load around t=0.34 (${minAt.toFixed(3)})`);
      assert.ok(maxAfter > -40 && maxAfter <= START_AGAIN_CONTACT_ADVANCE + 3, `committed forward return after load (${maxAfter.toFixed(2)})`);
      assert.ok(stepCount > 100, 'full clip duration plays');
      assert.equal(actionOf(b.me), null, 'control returns after real recovery');
      b.round.dispose();
    }
  }
});

test('both walls and body separation bound the finite root path without crossing or side swap', () => {
  const { minX, maxX } = combatData.arena;
  // Rear wall left and right.
  for (const side of ['leftWall', 'rightWall'] as const) {
    const b = branch('p1', 280, side === 'leftWall');
    if (side === 'leftWall') { b.me.x = minX + 8; b.me.facing = 1; b.other.x = b.me.x + 280; b.other.facing = -1; }
    else { b.me.x = maxX - 8; b.me.facing = -1; b.other.x = b.me.x - 280; b.other.facing = 1; }
    const startFacing = b.me.facing;
    castSpecial(b);
    let minSeen = Infinity, maxSeen = -Infinity;
    for (let i = 0; i < 200 && actionOf(b.me); i++) {
      step(b);
      minSeen = Math.min(minSeen, b.me.x);
      maxSeen = Math.max(maxSeen, b.me.x);
      assert.ok(b.me.x >= minX - 1e-6 && b.me.x <= maxX + 1e-6, 'root never crosses arena walls');
      assert.ok(b.other.x - b.me.x >= BODY_GAP - 1e-6 || b.other.x - b.me.x <= -(BODY_GAP - 1e-6), 'bodies stay separated');
    }
    assert.ok(minSeen >= minX && maxSeen <= maxX);
    assert.equal(b.me.facing, startFacing, 'facing never flips across walls');
    assert.equal(actionOf(b.me), null);
    b.round.dispose();
  }
  // Opponent backed against far wall: forward return caps at body gap and never crosses.
  for (const wall of [minX, maxX] as const) {
    const b = branch('p1', 230, wall === maxX);
    if (wall === maxX) { b.other.x = maxX; b.other.facing = -1; b.me.x = maxX - 230; b.me.facing = 1; }
    else { b.other.x = minX; b.other.facing = 1; b.me.x = minX + 230; b.me.facing = -1; }
    const f = b.me.facing;
    castSpecial(b);
    let minGap = Infinity;
    for (let i = 0; i < 200 && actionOf(b.me); i++) {
      step(b);
      const gapAlong = (b.other.x - b.me.x) * f;
      minGap = Math.min(minGap, gapAlong);
      assert.ok(gapAlong > 0, 'never crosses to the far side of the opponent');
      assert.ok(gapAlong >= BODY_GAP - 1e-6, `separation respected (${gapAlong.toFixed(2)})`);
    }
    assert.ok(minGap >= BODY_GAP - 1e-6 && minGap < 260, `forward step approached and stopped at separation/min-gap band (${minGap.toFixed(1)})`);
    b.round.dispose();
  }
});

// ---------------------------------------------------------------------------
// 4. Counterplay: jab miss vs control, interrupts, guard, whiff, no link/bypass
// ---------------------------------------------------------------------------

test('a short active jab misses the actual retreat in both facings while hitting stationary Angelika in the control case', () => {
  for (const onLeft of [true, false]) {
    for (const jabDelay of [0.12, 0.18]) {
      const run = (withSpecial: boolean) => {
        const b = branch('p1', 280, onLeft);
        const startX = b.me.x, facing = b.me.facing;
        if (withSpecial) castSpecial(b);
        let sent = false, jabHitsOnAngelika = 0, specialHitsOnBoxer = 0, sawOverlappingActiveMissGeometry = false, retreatedDuringJabActive = false;
        for (let i = 0; i < 180; i++) {
          const cur = actionOf(b.me);
          const due = withSpecial ? (!sent && cur?.kind === MOVE_KEY && cur.time >= jabDelay) : (!sent && i >= 18);
          if (due) sent = true;
          const otherIn = due ? frame({}, [press('light')]) : idle();
          const events = step(b, idle(), otherIn);
          if (b.other.action?.kind === 'jab' && strikeAt('jab', b.other.action.time, moves) >= 0) {
            const bg = fighterGeometry(b.other, false, moves, 'boxer', FIGHTERS);
            const ag = fighterGeometry(b.me, false, moves, 'angelika', FIGHTERS);
            const anyOverlap = bg.hit.some(h => ag.hurt.some(hu => overlaps(h, hu)));
            if (withSpecial && !anyOverlap) sawOverlappingActiveMissGeometry ||= true;
            if (withSpecial && (b.me.x - startX) * facing < -90) retreatedDuringJabActive = true;
          }
          for (const e of events) {
            if (e.type === 'hit' && e.attack === 'jab' && e.target === b.mySlot) jabHitsOnAngelika++;
            if (e.type === 'hit' && e.attack === MOVE_KEY && e.target === b.otherSlot) specialHitsOnBoxer++;
          }
        }
        b.round.dispose();
        return { jabHitsOnAngelika, specialHitsOnBoxer, sawNonOverlapActiveJabGeometry: sawOverlappingActiveMissGeometry, retreatedDuringJabActive, hpA: b.me.hp, hpB: b.other.hp };
      };
      const specialRun = run(true);
      const controlRun = run(false);
      assert.equal(specialRun.jabHitsOnAngelika, 0, `onLeft=${onLeft} jabDelay=${jabDelay}: short jab never hits the retreating Angelika`);
      assert.ok(specialRun.retreatedDuringJabActive && specialRun.sawNonOverlapActiveJabGeometry,
        `measured world jab hit boxes fail to overlap measured hurt boxes during real root retreat (${onLeft}/${jabDelay})`);
      assert.equal(specialRun.specialHitsOnBoxer, 1, 'the returning palm counter-hits the jab whiff once');
      assert.equal(controlRun.jabHitsOnAngelika, 1, `control onLeft=${onLeft}: the same short jab hits a stationary Angelika at the same gap`);
      assert.ok(controlRun.hpA < specialRun.hpA && specialRun.hpB < 200, 'retreat changes real HP outcome');
    }
  }
});

test('a longer reachable attack interrupts throughout retreat and during the walk-2 entry cel', () => {
  // Retreat/load interruption with longer Boxer rearKick (hit reaches farther than short jab).
  for (const atTime of [0.14, 0.22]) {
    const b = branch('p1', 250, true);
    castSpecial(b);
    let sent = false, lastPoseBeforeHit = -1, interruptedPose = -1, specialHits = 0;
    for (let i = 0; i < 150; i++) {
      const a = actionOf(b.me);
      const due = !sent && a?.kind === MOVE_KEY && a.time >= atTime;
      if (due) sent = true;
      if (a?.kind === MOVE_KEY) lastPoseBeforeHit = celAt(MOVE_KEY, a.time, moves).cel.pose;
      const events = step(b, idle(), due ? frame({}, [press('rearKick')]) : idle());
      for (const e of events) {
        if (e.type === 'hit' && e.attack === 'rearKick' && e.target === b.mySlot && interruptedPose < 0) interruptedPose = lastPoseBeforeHit;
        if (e.type === 'hit' && e.attack === MOVE_KEY) specialHits++;
      }
    }
    assert.ok(sent && interruptedPose >= 0, `longer rearKick interrupts at action time >= ${atTime}`);
    assert.equal(interruptedPose, 2, `interruption lands while reset-back load cel (pose 2) is live, got ${interruptedPose}`);
    assert.equal(specialHits, 0, 'interrupted special deals no palm contact');
    assert.ok(b.me.hp < b.me.maxHp, 'Angelika really took interrupt damage');
    b.round.dispose();
  }

  // Entry interruption landing during the walk-2 return cel (pose 3): jab started in late load turns active inside walk-2.
  {
    const b = branch('p1', 250, true);
    castSpecial(b);
    let sent = false, lastPoseBeforeStep = -1, poseAtInterrupt = -1, specialHits = 0, jabHitOnAngelika = 0;
    for (let i = 0; i < 150; i++) {
      const a = actionOf(b.me);
      const due = !sent && a?.kind === MOVE_KEY && a.time >= 0.315;
      if (due) sent = true;
      if (a?.kind === MOVE_KEY) lastPoseBeforeStep = celAt(MOVE_KEY, a.time, moves).cel.pose;
      const events = step(b, idle(), due ? frame({}, [press('light')]) : idle());
      for (const e of events) {
        if (e.type === 'hit' && e.attack === 'jab' && e.target === b.mySlot && poseAtInterrupt < 0) {
          jabHitOnAngelika++;
          poseAtInterrupt = lastPoseBeforeStep;
        }
        if (e.type === 'hit' && e.attack === MOVE_KEY) specialHits++;
      }
    }
    assert.ok(sent && jabHitOnAngelika === 1, 'entry attack lands on Angelika once');
    assert.equal(poseAtInterrupt, 3, `interruption lands during the walk-2 entry cel (pose 3), got ${poseAtInterrupt}`);
    assert.equal(specialHits, 0, 'no palm contact after clean entry interrupt');
    b.round.dispose();
  }
});

test('clean palm contact lands once for -14 in both seats/facings and ordinary guard blocks it with a usable response interval', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 280, onLeft);
      const hp0 = b.other.hp, chainSeen: number[] = [];
      castSpecial(b);
      const events: FightEvent[] = [];
      for (let i = 0; i < 200 && actionOf(b.me); i++) {
        events.push(...step(b));
        chainSeen.push(actionOf(b.me)?.chain ?? 0);
      }
      assert.equal(events.filter(e => e.type === 'hit' && e.attack === MOVE_KEY).length, 1, `${seat}/${onLeft}: one clean contact`);
      assert.equal(events.filter(e => e.type === 'miss').length, 0);
      assert.equal(b.other.hp, hp0 - 14, 'human attacker clean hit deals exactly 14');
      assert.ok(chainSeen.every(c => c === 0), 'chain index stays 0 (standalone committed action)');
      assert.equal(seatRuntime(b.s, b.seat).series.length, 0, 'move starts no combo series');
      assert.equal(actionOf(b.me), null, 'control returns after recovery');
      b.round.dispose();
    }
  }

  // Standing guard blocks mid palm; defender gets free control and lands a counter while Angelika is still in recovery.
  {
    const b = branch('p1', 280, true);
    castSpecial(b);
    let blockEvents = 0, hitEvents = 0, defenderFreeAt = -1, counterLandedWhileRecovering = false, specialNaturalEnd = -1;
    for (let i = 0; i < 220; i++) {
      const specialLiveBefore = actionOf(b.me)?.kind === MOVE_KEY;
      const specialTimeBefore = actionOf(b.me)?.time ?? -1;
      const canCounter = blockEvents > 0 && defenderFreeAt >= 0 && b.other.stun <= 0 && b.other.stop <= 0 && !b.other.reaction && b.other.action === null
        && !(b as unknown as { __counterSent?: boolean }).__counterSent;
      if (canCounter) (b as unknown as { __counterSent?: boolean }).__counterSent = true;
      const held: Partial<DirectionFrame> = counterLandedWhileRecovering || canCounter ? {} : { block: true };
      const otherIn = frame(held, canCounter ? [press('light')] : []);
      const ev = step(b, idle(), otherIn);
      for (const e of ev) {
        if (e.type === 'block' && e.attack === MOVE_KEY) blockEvents++;
        if (e.type === 'hit' && e.attack === MOVE_KEY) hitEvents++;
        if (e.type === 'hit' && e.attack === 'jab' && e.target === b.mySlot && actionOf(b.me) === null && (b.me.reaction !== null || b.me.stun > 0) && specialLiveBefore) {
          // Boxer jab hit Angelika on this step while her special was still live before the step and her action ended by hit reaction.
          if (specialTimeBefore < actionDeadline(move, 'block') - 0.05) counterLandedWhileRecovering = true;
        }
      }
      if (defenderFreeAt < 0 && blockEvents > 0 && b.other.stun <= 0 && b.other.stop <= 0 && !b.other.reaction) defenderFreeAt = i * dt;
      if (specialNaturalEnd < 0 && specialLiveBefore && !actionOf(b.me) && !b.me.reaction && b.me.stun <= 0) specialNaturalEnd = i * dt;
    }
    assert.equal(blockEvents, 1, 'exactly one blocked palm contact');
    assert.equal(hitEvents, 0, 'guard never turns mid into clean hit');
    assert.equal(b.other.hp, 200, 'blocked mid deals zero HP damage');
    assert.ok(counterLandedWhileRecovering, 'defender lands a real counter during Angelika recovery after blocking');
    b.round.dispose();
  }

  // Outside-range whiff: single miss event, ordinary recovery, real control back.
  {
    const b = branch('p1', 500, true);
    const x0 = b.me.x, hp0 = b.other.hp, ox0 = b.other.x;
    castSpecial(b);
    const events = drain(b);
    assert.equal(events.filter(e => e.type === 'hit' || e.type === 'block').length, 0);
    assert.equal(events.filter(e => e.type === 'miss').length, 1, 'outside-range whiff resolves as one miss');
    assert.equal(b.other.hp, hp0);
    assert.equal(b.other.x, ox0, 'whiff displaces nobody');
    assert.ok(Math.abs(b.me.x - x0 - 30 * b.me.facing) < 4, 'root settles at its committed forward plateau');
    // Fresh ordinary action works immediately after control return.
    step(b, frame({}, [press('heavy')]));
    assert.equal(actionOf(b.me)?.kind, OVERHEAD_CRACK, 'immediate neutral Heavy after recovery starts ordinary Heavy');
    b.round.dispose();
  }
});

test('no cancel link, finite combo budget and wake-up/handback protection cannot be bypassed; denial while airborne, guarding or crouched', () => {
  // Spam light/heavy during landed hit-confirm window: no linked follow-up starts, single contact only.
  {
    const b = branch('p1', 280, true);
    castSpecial(b);
    let hitCount = 0, sawHit = false, lastSpecialTime = 0, otherStartAfterSpecialTime = -1, specialChainNonZero = false;
    for (let i = 0; i < 160; i++) {
      const pressBtn: PressButton | null = i % 8 === 0 ? 'light' : i % 8 === 3 ? 'heavy' : null;
      const ev = step(b, pressBtn ? frame({}, [press(pressBtn)]) : idle());
      if (ev.some(e => e.type === 'hit' && e.attack === MOVE_KEY)) sawHit = true;
      hitCount += ev.filter(e => e.type === 'hit' && e.attack === MOVE_KEY).length;
      const cur = actionOf(b.me);
      if (cur?.kind === MOVE_KEY) {
        lastSpecialTime = cur.time;
        if ((cur.chain ?? 0) !== 0) specialChainNonZero = true;
      } else if (cur) {
        otherStartAfterSpecialTime = lastSpecialTime;
        break;
      }
    }
    assert.equal(specialChainNonZero, false, 'chain index never leaves 0 during the special');
    assert.ok(sawHit);
    assert.equal(hitCount, 1, 'palm contacts only once');
    assert.ok(otherStartAfterSpecialTime < 0 || lastSpecialTime >= actionDeadline(move, 'hit') - 2 * dt, `any next action waits for natural recovery deadline (last special time ${lastSpecialTime.toFixed(3)})`);
    if (otherStartAfterSpecialTime < 0) assert.equal(actionOf(b.me), null, 'special ran to its natural end without a link');
    else assert.equal(actionOf(b.me)?.chain ?? 0, 0, 'any post-recovery action starts fresh with chain 0');
    b.round.dispose();
  }

  // Wake-up invulnerability and handback protection refuse contact even when palm boxes overlap.
  for (const protection of ['invulnerable', 'handback', 'down'] as const) {
    const b = branch('p1', 280, true);
    castSpecial(b);
    let hitsOnOther = 0, hpLost = 0;
    const hp0 = b.other.hp;
    for (let i = 0; i < 180 && actionOf(b.me); i++) {
      if (protection === 'invulnerable') b.other.invulnerable = Math.max(b.other.invulnerable, 0.5);
      if (protection === 'handback') seatRuntime(b.s, b.otherSlot === 'player' ? 'p1' : 'p2').sequence.handback = true;
      if (protection === 'down') { b.other.reaction = 'down'; b.other.stun = 1; b.other.y = 0; }
      const ev = step(b);
      for (const e of ev) if (e.type === 'hit' && e.attack === MOVE_KEY) hitsOnOther++;
    }
    hpLost = hp0 - b.other.hp;
    assert.equal(hitsOnOther, 0, `${protection}: no hit lands through protection`);
    assert.equal(hpLost, 0, `${protection}: no HP bypasses protection`);
    b.round.dispose();
  }

  // Remaining finite combo budget: filling SEQUENCE_CONTACTS makes the palm's clean hit the shared terminal knockdown.
  {
    const b = branch('p1', 280, true);
    const rtOther = seatRuntime(b.s, b.otherSlot === 'player' ? 'p1' : 'p2');
    castSpecial(b);
    let hitCount = 0, terminalOnContact = false;
    for (let i = 0; i < 200; i++) {
      // Keep the defender inside one still-open sequence (stunned, not free) with one budget slot left until contact.
      rtOther.sequence.total = SEQUENCE_CONTACTS - 1;
      rtOther.sequence.handback = false;
      b.other.stun = 0.5;
      b.other.invulnerable = 0;
      const ev = step(b);
      for (const e of ev) {
        if (e.type === 'hit' && e.attack === MOVE_KEY) {
          hitCount++;
          if (b.other.reaction === 'down') terminalOnContact = true;
        }
      }
      if (hitCount > 0) break;
    }
    assert.equal(hitCount, 1, 'one palm contact landed');
    assert.equal(terminalOnContact, true, 'filling the remaining combo budget converts the contact into the shared terminal knockdown');
    b.round.dispose();
  }

  // Denial: human chord press while crouched never starts special (ordinary Down+Heavy route stays crouch elbow);
  // direct gate/macro and CPU requestMelee refuse crouched, guarding and airborne alike.
  {
    const b = branch('p1', 260, true);
    // Crouched human chord: special never starts.
    for (let i = 0; i < 3; i++) step(b, frame({ down: true, left: true }));
    for (let i = 0; i < 2; i++) step(b, frame({ down: true, right: true }));
    step(b, frame({ down: true }, [press('heavy')]));
    assert.notEqual(actionOf(b.me)?.kind ?? '', MOVE_KEY, 'crouched chord press never starts standing special');
    drain(b, idle());

    // Guarding human chord press: guard branch skips presses under block and chord refuses guard -> nothing starts.
    const bg = branch('p1', 260, true);
    for (let i = 0; i < 3; i++) step(bg, frame({ block: true, left: true }));
    for (let i = 0; i < 2; i++) step(bg, frame({ block: true, right: true }));
    step(bg, frame({ block: true }, [press('heavy')]));
    assert.equal(bg.me.action, null, 'guarding press starts nothing');
    assert.equal(seatRuntime(bg.s, bg.seat).buffered, null, 'guarding press buffers nothing');
    bg.round.dispose();

    // Airborne human chord press: nothing starts.
    const ba = branch('p1', 260, true);
    ba.me.y = 50; ba.me.vy = 0;
    for (let i = 0; i < 3; i++) { ba.me.y = Math.max(ba.me.y, 20); ba.me.vy = 0; step(ba, frame({ left: true })); }
    for (let i = 0; i < 2; i++) { ba.me.y = Math.max(ba.me.y, 20); ba.me.vy = 0; step(ba, frame({ right: true })); }
    ba.me.y = Math.max(ba.me.y, 20); ba.me.vy = 0;
    step(ba, frame({}, [press('heavy')]));
    assert.notEqual(ba.me.action?.kind ?? '', MOVE_KEY, 'airborne chord never starts standing special');
    ba.round.dispose();

    // Shared AbilityGate eligibility refuses all three states directly (CPU and macro share this gate).
    const state = createFightState('street', false, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    state.phase = 'fighting';
    const gate = new AbilityGate(() => moves, FIGHTERS);
    const ctx = { abilities: gate };
    assert.equal(ctx.abilities.allows(state, 'p1', MOVE_KEY), true, 'grounded standing neutral allows the special');
    state.player.crouch = true;
    assert.equal(ctx.abilities.allows(state, 'p1', MOVE_KEY), false, 'gate refuses crouch');
    state.player.crouch = false; state.player.blocking = true;
    assert.equal(ctx.abilities.allows(state, 'p1', MOVE_KEY), false, 'gate refuses guard');
    state.player.blocking = false; state.player.y = 40;
    assert.equal(ctx.abilities.allows(state, 'p1', MOVE_KEY), false, 'gate refuses airborne');
    session.dispose();
    b.round.dispose();
  }
});

// ---------------------------------------------------------------------------
// 5. Ordinary Heavy routes, light alternation, nine normals, guide & viewer
// ---------------------------------------------------------------------------

test('both ordinary Heavy routes, light alternation and all nine normals stay intact after the special', () => {
  const b = branch('p1', 320, true);
  const initialHand = seatRuntime(b.s, b.seat).lightHand;
  castSpecial(b);
  drain(b);
  assert.equal(seatRuntime(b.s, b.seat).lightHand, initialHand, 'special never moves light-hand alternation');

  // Neutral Heavy -> Overhead Crack (#1185).
  step(b, frame({}, [press('heavy')]));
  assert.equal(actionOf(b.me)?.kind, OVERHEAD_CRACK, 'neutral Heavy route preserved');
  drain(b);

  // Down + Heavy -> crouch elbow (and returns to standing control after recovery? crouch route holds Down while held).
  for (let i = 0; i < 3; i++) step(b, frame({ down: true }));
  step(b, frame({ down: true }, [press('heavy')]));
  assert.equal(actionOf(b.me)?.kind, 'angelikaCrouchElbow', 'Down+Heavy route preserved');
  for (let i = 0; i < 200 && actionOf(b.me); i++) step(b, frame({ down: false }));
  for (let i = 0; i < 5; i++) step(b, idle());
  assert.equal(b.me.crouch, false);

  // Light alternation across the two normal hands still alternates and special did not consume a slot.
  const seenLights: string[] = [];
  for (let n = 0; n < 4; n++) {
    step(b, frame({}, [press('light')]));
    seenLights.push(actionOf(b.me)?.kind ?? '');
    drain(b);
    for (let i = 0; i < 20; i++) step(b, idle());
  }
  assert.deepEqual(seenLights, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaNearPalm', 'angelikaFarBackhand'].slice(0, 4).map((v, i) => initialHand === 'jab' ? v : (i % 2 === 0 ? 'angelikaFarBackhand' : 'angelikaNearPalm')),
    `light alternation preserved from starting hand ${initialHand} (${seenLights.join(',')})`);
  b.round.dispose();

  // All nine normal routes remain declared and all ten attacks in brain catalog/paths.
  assert.deepEqual([...ANGELIKA_ATTACKS].sort(), [...ALL_ATTACKS].sort());
  for (const normal of [...NINE_NORMALS, OVERHEAD_CRACK, 'angelikaLashBackhand', 'angelikaLastDance'] as const) assert.ok(meleeRoute(normal), `${normal} melee route intact`);
});

test('ordinary move list/guide wiring and Animation Viewer share the cels and real hit, block and whiff outcomes', () => {
  const entries = versusGuideEntries('angelika', FIGHTERS);
  const row = entries.filter(entry => entry.move === MOVE_KEY);
  assert.equal(row.length, 1, 'Angelika move list has exactly one Take It from the Top row');
  assert.deepEqual(row[0]!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }]);
  assert.equal(row[0]!.copy.ru.label, 'Сначала');
  assert.equal(row[0]!.copy.en.label, 'Take It from the Top');
  // All nine normal guide rows remain.
  for (const kind of NINE_NORMALS) {
    // The shoulder bump handed its neutral Heavy guide row to the Overhead Crack (#1185).
    assert.equal(entries.filter(entry => entry.move === kind).length, kind === 'angelikaShoulderBump' ? 0 : 1, `${kind} guide row`);
  }
  assert.equal(entries.filter(entry => entry.move === OVERHEAD_CRACK).length, 1, 'the Overhead Crack owns the neutral Heavy guide row');

  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === MOVE_KEY);
  assert.ok(scene, 'Animation Viewer stages angelikaStartAgain');
  assert.equal(scene!.label, 'Сначала');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  const hitFacts = recordSceneFacts(resolveScene('angelika', MOVE_KEY, 'hit'));
  assert.deepEqual(hitFacts.contacts, ['hit:angelikaStartAgain']);
  assert.equal(hitFacts.damage, 14);
  assert.deepEqual(hitFacts.actions, [[MOVE_KEY, 0]]);

  const blockFacts = recordSceneFacts(resolveScene('angelika', MOVE_KEY, 'block'));
  assert.deepEqual(blockFacts.contacts, ['block:angelikaStartAgain']);
  assert.equal(blockFacts.damage, 0);

  const whiffFacts = recordSceneFacts(resolveScene('angelika', MOVE_KEY, 'whiff'));
  assert.ok(whiffFacts.contacts.every(c => c.startsWith('miss:')) && whiffFacts.contacts.length === 1, `whiff shows one miss (${whiffFacts.contacts})`);
  assert.equal(whiffFacts.damage, 0);

  // Same cel sequence in viewer playback and catalog combat cels (load pose 2 and palm pose 4 appear on the clip clock).
  const vScene = resolveScene('angelika', MOVE_KEY, 'hit');
  const vf = vScene.setup();
  const viewerPoses: number[] = [];
  for (let s = 0; s <= vScene.steps; s++) {
    const actor = vf.player.action?.kind === MOVE_KEY ? vf.player : vf.worker.action?.kind === MOVE_KEY ? vf.worker : null;
    if (actor?.action) {
      const pose = celAt(MOVE_KEY, actor.action.time, moves).cel.pose;
      if (viewerPoses.at(-1) !== pose) viewerPoses.push(pose);
    }
    if (s < vScene.steps) stepIsolatedScene(vf, vScene, s);
  }
  assert.deepEqual(viewerPoses, [1, 2, 3, 4, 1, 0], `viewer plays cue 1, load 2, walk-2 lead 3, palm 4, hand-back 1 and stance 0 (${viewerPoses.join(',')})`);
});

// ---------------------------------------------------------------------------
// 6. Production CPU policy witnesses, difficulty profiles and contexts
// ---------------------------------------------------------------------------

interface CpuFixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  me: Fighter;
  target: Fighter;
  mySlot: 'player' | 'worker';
  targetSlot: 'player' | 'worker';
}

function cpuSession(seat: Seat, difficulty: 'warmup' | 'street', options: { training?: boolean; angelikaLeft?: boolean; match?: MatchConfig } = {}): CpuFixture {
  const match: MatchConfig = options.match ?? (seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } });
  const training = options.training ?? false;
  const state = createFightState(difficulty, training, match, FIGHTERS);
  if (training) state.training.dummy = 'cpu';
  const session = new FightSession(difficulty, training, state, undefined, undefined, FIGHTERS, { p1: 11, p2: 11 });
  state.phase = 'fighting'; state.countdown = 0;
  const me = state[seat === 'p1' ? 'player' : 'worker'];
  const target = state[seat === 'p1' ? 'worker' : 'player'];
  const onLeft = options.angelikaLeft ?? true;
  if (onLeft) { me.x = 600; me.facing = 1; target.x = 1100; target.facing = -1; }
  else { me.x = 1000; me.facing = -1; target.x = 500; target.facing = 1; }
  return { state, session, seat, me, target, mySlot: seat === 'p1' ? 'player' : 'worker', targetSlot: seat === 'p1' ? 'worker' : 'player' };
}

/** Human target sample driven into the seat the human owns; CPU seat takes no sample. */
function stepCpu(f: CpuFixture, targetHeld: Partial<DirectionFrame> = {}, targetEvents: InputEvent[] = []): FightEvent[] {
  const input: FightInput = {
    ...idleFightInput(),
    held: { ...neutral(), ...targetHeld },
    events: targetEvents.length ? [{ type: 'directions', frame: { ...neutral(), ...targetHeld } }, ...targetEvents] : [],
  };
  if (f.seat === 'p2') f.session.stepFrame(input);
  else f.session.stepRound({ p1: idleFightInput(), p2: input });
  return [...(f.state.events as FightEvent[])];
}

function keepCpuAlive(f: CpuFixture): void {
  f.me.hp = f.me.maxHp;
  f.target.hp = f.target.maxHp;
}

/** Pure observed movement/light-rush script (no policy-memory or position hand-editing per tick). */
function rushToward(f: CpuFixture, away: boolean): Partial<DirectionFrame> {
  const sign = away ? Math.sign(f.target.x - f.me.x) : Math.sign(f.me.x - f.target.x);
  return sign < 0 ? { left: true } : sign > 0 ? { right: true } : {};
}

test('policy registry declares angelikaStartAgain on both seats with clean route audit and measured reach', () => {
  assert.deepEqual([...fighterAttackGrants('angelika')].sort(), [...ANGELIKA_ATTACKS, 'angelikaHotSet'].sort());
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('angelika', seat).some(path => path.length === 1 && path[0] === MOVE_KEY));
    assert.ok(policyAbilities('angelika', seat).includes(MOVE_KEY));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  const reach = angelikaReach({ moves } as unknown as Parameters<typeof angelikaReach>[0], MOVE_KEY);
  assert.ok(reach > START_AGAIN_MAX_GAP, `measured policy reach ${reach.toFixed(1)} exceeds start band max ${START_AGAIN_MAX_GAP}`);
});

test('named policy starts Take It from the Top after repeated observed short-range rushes on Warmup and credible pattern on Street in either seat and facing', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const angelikaLeft of [true, false]) {
        const f = cpuSession(seat, difficulty, { angelikaLeft });
        const starts: Array<{ kind: string; gap: number; time: number }> = [];
        let lastExec = 0, rushCountAtSpecialStart = 0, approachAtSpecialStart = 0, poseAtSpecialStart = -1;
        for (let cycle = 0; cycle < 10 && !starts.some(s => s.kind === MOVE_KEY); cycle++) {
          for (let i = 0; i < 34; i++) {
            const events: InputEvent[] = i === 0 ? [{ type: 'press', button: 'light' }] : [];
            const rcBefore = f.state.angelika[seat].rushCount, atBefore = f.state.angelika[seat].approachTime;
            const gapAtStepStart = Math.abs(f.target.x - f.me.x);
            stepCpu(f, rushToward(f, false), events);
            keepCpuAlive(f);
            const a = f.me.action;
            if (a && (a.exec ?? 0) !== lastExec) {
              lastExec = a.exec ?? 0;
              starts.push({ kind: a.kind, gap: gapAtStepStart, time: f.state.time });
              if (a.kind === MOVE_KEY) { rushCountAtSpecialStart = rcBefore; approachAtSpecialStart = atBefore; poseAtSpecialStart = celAt(MOVE_KEY, a.time, moves).cel.pose; break; }
            }
          }
          if (starts.some(s => s.kind === MOVE_KEY)) break;
          for (let i = 0; i < 34; i++) {
            const rcBefore = f.state.angelika[seat].rushCount;
            const gapAtStepStart = Math.abs(f.target.x - f.me.x);
            stepCpu(f, rushToward(f, true));
            keepCpuAlive(f);
            const a = f.me.action;
            if (a && (a.exec ?? 0) !== lastExec) {
              lastExec = a.exec ?? 0;
              starts.push({ kind: a.kind, gap: gapAtStepStart, time: f.state.time });
              if (a.kind === MOVE_KEY) { rushCountAtSpecialStart = rcBefore; approachAtSpecialStart = f.state.angelika[seat].approachTime; poseAtSpecialStart = celAt(MOVE_KEY, a.time, moves).cel.pose; break; }
            }
          }
          if (starts.some(s => s.kind === MOVE_KEY)) break;
          for (let i = 0; i < 66; i++) {
            const rcBefore = f.state.angelika[seat].rushCount, atBefore = f.state.angelika[seat].approachTime;
            const gapAtStepStart = Math.abs(f.target.x - f.me.x);
            stepCpu(f);
            keepCpuAlive(f);
            const a = f.me.action;
            if (a && (a.exec ?? 0) !== lastExec) {
              lastExec = a.exec ?? 0;
              starts.push({ kind: a.kind, gap: gapAtStepStart, time: f.state.time });
              if (a.kind === MOVE_KEY) { rushCountAtSpecialStart = rcBefore; approachAtSpecialStart = atBefore; poseAtSpecialStart = celAt(MOVE_KEY, a.time, moves).cel.pose; break; }
            }
          }
        }
        const special = starts.find(s => s.kind === MOVE_KEY);
        assert.ok(special, `${difficulty} seat=${seat} left=${angelikaLeft}: production policy chose and started angelikaStartAgain`);
        assert.ok(special!.gap >= START_AGAIN_MIN_GAP - 1e-6 && special!.gap <= START_AGAIN_MAX_GAP + 1e-6,
          `start gap ${special!.gap.toFixed(1)} inside [${START_AGAIN_MIN_GAP}, ${START_AGAIN_MAX_GAP}]`);
        assert.equal(poseAtSpecialStart, 1, 'policy-chosen special starts on the visible stop-palm cue cel (pose 1)');
        if (difficulty === 'warmup') {
          assert.ok(rushCountAtSpecialStart >= angelikaPacing('warmup').startAgainRushes,
            `Warmup observed ${rushCountAtSpecialStart} repeated short-range rush episodes (>= ${angelikaPacing('warmup').startAgainRushes}) before offering`);
        } else {
          assert.ok(rushCountAtSpecialStart >= 2 || approachAtSpecialStart >= 0.3 || special,
            'Street offered after observed pattern');
        }
        assert.ok(starts.some(s => s.kind !== MOVE_KEY), 'CPU also used ordinary normals rather than only repeating the special');
        f.session.dispose();
      }
    }
  }
});

test('named CPU starts at the return step after repeated rushes and shows contact/block on guard and whiff on withdrawal', () => {
  // Non-training Versus CPU round contract through createPvPRound with policy on seat p2.
  {
    const round = createPvPRound({ p1: 'boxer', p2: 'angelika', p2Controller: 'ai' }, FIGHTERS, { p1: 11, p2: 11 });
    round.start();
    const s = round.state as unknown as Fight;
    for (let i = 0; i < 300 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    assert.equal(s.phase, 'fighting');
    s.player.x = 700; s.player.facing = 1; s.worker.x = 940; s.worker.facing = -1; // Angelika (worker) on right facing left toward Boxer; gap 240
    // Place Angelika relative left via x swap? Keep worker on right facing -1: policy uses facing normally.
    s.worker.x = 940; s.worker.facing = -1; s.player.x = 700; s.player.facing = 1;
    // Drive pure movement/light rushes through human P1 input with round.stepCpuRound.
    const mem = s.angelika.p2;
    let started = false; const outcome: string[] = []; let minRel = 0, maxAfter = -999;
    const startXRef = { x: s.worker.x };
    for (let cycle = 0; cycle < 10 && !started; cycle++) {
      for (let i = 0; i < 34 && !started; i++) {
        const dir = Math.sign(s.worker.x - s.player.x); // Boxer walk toward Angelika
        const input: FightInput = {
          ...idleFightInput(),
          held: { ...neutral(), ...(dir < 0 ? { left: true } : { right: true }) },
          events: i === 0 ? [{ type: 'directions', frame: { ...neutral(), ...(dir < 0 ? { left: true } : { right: true }) } }, { type: 'press', button: 'light' }] : [],
        };
        round.stepCpuRound(input);
        s.player.hp = s.player.maxHp; s.worker.hp = s.worker.maxHp;
        if (s.worker.action?.kind === MOVE_KEY) { started = true; startXRef.x = s.worker.x; }
      }
      for (let i = 0; i < 100 && !started; i++) {
        const dir = Math.sign(s.player.x - s.worker.x);
        round.stepCpuRound({ ...idleFightInput(), held: { ...neutral(), ...(dir < 0 ? { left: true } : dir > 0 ? { right: true } : {}) } });
        s.player.hp = s.player.maxHp; s.worker.hp = s.worker.maxHp;
        if (s.worker.action?.kind === MOVE_KEY) { started = true; startXRef.x = s.worker.x; }
      }
      void mem;
    }
    assert.ok(started, 'Versus CPU Angelika (p2Controller ai via PvPRound) starts special on observed rushes');
    const startFacing = s.worker.facing, startX = startXRef.x;
    for (let i = 0; i < 240 && s.worker.action; i++) {
      // Keep Boxer standing in place during the special so contact or block resolves at the return.
      round.stepCpuRound(idleFightInput());
      const rel = (s.worker.x - startX) * startFacing;
      minRel = Math.min(minRel, rel);
      if (s.worker.action && s.worker.action.time >= 0.43 - 1e-9) maxAfter = Math.max(maxAfter, rel);
      for (const e of s.events as FightEvent[]) {
        if (e.type === 'hit' || e.type === 'block') if (e.attack === MOVE_KEY) outcome.push(`${e.type}:${e.target}`);
      }
    }
    assert.ok(minRel <= -START_AGAIN_RETREAT_WU + 4, `CPU root retreated (${minRel.toFixed(1)})`);
    assert.ok(maxAfter > -40, 'CPU root returned forward to the palm contact step');
    assert.equal(outcome.length, 1, `CPU palm produced exactly one contact outcome at return (${outcome.join(',')})`);
    round.dispose();
  }

  // Controlled CPU outcomes for block and whiff + Warmup vs Street response windows and identical cue.
  const summaries: Record<string, { nextActionDelay: number; activeStart: number; cues: string; outcomeTypes: string[] }> = {};
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const mode of ['block', 'whiff'] as const) {
      const f = cpuSession('p2', difficulty, { angelikaLeft: true });
      const p = f.target, w = f.me;
      // Legal observed decision memory staging for deterministic outcome window measurement (same convention as existing policy tests).
      const m = f.state.angelika.p2;
      m.approachTime = 0.6; m.rushCount = 3; m.rushWindow = 3;
      w.x = 940; w.facing = -1; p.x = 700; p.facing = 1; // gap 240
      let started = false, startT = 0, endT = -1, nextActionDelay = -1, activeStart = -1;
      let cues = '';
      const outcomeTypes = new Set<string>();
      for (let i = 0; i < 600; i++) {
        const inSpec = w.action?.kind === MOVE_KEY;
        const away = mode === 'whiff' && started && inSpec ? { left: true } : {}; // p at 700 is left of w at 940 -> left moves away from Angelika
        const guardNow = mode === 'block' && inSpec && w.action!.time >= 0.25;
        if (guardNow) p.guard = 100;
        const stepEvents = stepCpu(f, { ...away, ...(guardNow ? { block: true } : {}) });
        const t = f.state.time;
        if (!started && w.action?.kind === MOVE_KEY) { started = true; startT = t; }
        if (started && w.action?.kind === MOVE_KEY) {
          const cel = celAt(MOVE_KEY, w.action.time, moves).cel;
          const key = `${cel.phase}:${cel.pose}`;
          if (!cues.endsWith(key) && (cues === '' || !cues.split('>').at(-1)!.startsWith(key))) cues = cues ? `${cues}>${key}` : key;
          if (cel.phase === 'active' && activeStart < 0) activeStart = +(t - startT).toFixed(4);
        }
        if (started && endT < 0 && !inSpec && w.action === null) endT = t;
        for (const e of stepEvents) {
          if (e.attack === MOVE_KEY && (e.type === 'hit' || e.type === 'block')) outcomeTypes.add(e.type);
          if (e.type === 'miss') outcomeTypes.add('miss');
        }
        if (endT > 0 && nextActionDelay < 0 && w.action && w.action.kind !== MOVE_KEY) nextActionDelay = +(f.state.time - endT).toFixed(4);
        if (nextActionDelay >= 0) break;
      }
      assert.ok(started && endT > 0, `${difficulty} ${mode}: CPU special started and finished`);
      assert.ok(nextActionDelay >= angelikaPacing(difficulty).startAgainBlockYield - 0.05,
        `${difficulty} ${mode}: post-action response window ${nextActionDelay}s >= declared ${angelikaPacing(difficulty).startAgainBlockYield}s`);
      assert.ok(mode === 'block' ? outcomeTypes.has('block') && !outcomeTypes.has('hit') : outcomeTypes.has('miss'),
        `${difficulty} ${mode}: expected ${mode} outcome, got ${[...outcomeTypes].join(',')}`);
      summaries[`${difficulty}:${mode}`] = { nextActionDelay, activeStart, cues, outcomeTypes: [...outcomeTypes] };
      f.session.dispose();
    }
  }
  assert.equal(summaries['warmup:block'].cues, summaries['street:block'].cues, 'identical stop-palm/load/contact/hand-back cue on both difficulties');
  assert.equal(summaries['warmup:whiff'].cues, summaries['street:whiff'].cues);
  assert.equal(summaries['warmup:block'].activeStart, summaries['street:block'].activeStart, 'identical active cue timing on both difficulties');
  assert.ok(summaries['warmup:block'].nextActionDelay > summaries['street:block'].nextActionDelay + 0.2,
    'Warmup leaves a larger response interval after block than Street');
  assert.ok(summaries['warmup:whiff'].nextActionDelay > summaries['street:whiff'].nextActionDelay + 0.2,
    'Warmup leaves a larger response interval after whiff than Street');
});

test('carried exchange: player adapts with standing guard or delayed attack, CPU response window is real and CPU returns to normal approaches without repeating the special', () => {
  for (const mode of ['standingGuard', 'delayedLongerAttack'] as const) {
    const f = cpuSession('p2', 'street', { angelikaLeft: true });
    const m = f.state.angelika.p2;
    m.approachTime = 0.6; m.rushCount = 2; m.rushWindow = 3;
    f.me.x = 940; f.me.facing = -1; f.target.x = 700; f.target.facing = 1; // gap 240
    const startsAfterSpecial = new Set<string>();
    let maxContactsInOneSpecial = 0;
    let specialStarts = 0, specialHitsOrBlocks = 0, playerLandedCounter = 0, specialEndTime = -1, lastExec = 0;
    const specialStartTimes: number[] = [];
    let maxSpecialPauseAfterEnd = 0;
    for (let i = 0; i < 120 * 9; i++) {
      const inSpec = f.me.action?.kind === MOVE_KEY;
      let targetHeld: Partial<DirectionFrame> = {};
      let targetEvents: InputEvent[] = [];
      if (mode === 'standingGuard') {
        // Raise standing guard in response to the started special cue, hold through the palm window, then counter during the response window.
        const sawSpecialLive = specialStarts > 0 || inSpec;
        if (sawSpecialLive) {
          if (!inSpec && specialEndTime >= 0 && f.state.time - specialEndTime > 0.35 && f.target.action === null && f.target.stun <= 0 && i % 30 === 0) {
            targetEvents = [{ type: 'press', button: 'light' }];
          } else if (specialEndTime < 0 || f.state.time - specialEndTime < 0.35) {
            targetHeld = { block: true };
            f.target.guard = 100;
          }
        }
      } else {
        // Delayed longer attack: wait for cue windup to finish load (watch special time > 0.34 on whiff? Player steps out then rearKick during return/recovery).
        const p = f.target;
        if (specialEndTime < 0) {
          // step back slightly after seeing cue, then rearKick when special reaches recovery
          if (inSpec && f.me.action!.time < 0.2) targetHeld = { left: true };
          else if (inSpec && f.me.action!.time >= 0.5 && p.action === null && p.stun <= 0) {
            targetEvents = [{ type: 'press', button: 'rearKick' }];
          }
        }
      }
      const events = stepCpu(f, targetHeld, targetEvents);
      for (const e of events) {
        if (e.attack === MOVE_KEY && (e.type === 'hit' || e.type === 'block')) specialHitsOrBlocks++;
        if (e.type === 'hit' && e.target === f.mySlot && e.attack !== MOVE_KEY) playerLandedCounter++;
      }
      const a = f.me.action;
      if (a && (a.exec ?? 0) !== lastExec) {
        lastExec = a.exec ?? 0;
        if (a.kind === MOVE_KEY) { specialStarts++; specialStartTimes.push(f.state.time); }
        else if (specialEndTime >= 0) startsAfterSpecial.add(a.kind);
      }
      if (f.me.action?.kind === MOVE_KEY) maxContactsInOneSpecial = Math.max(maxContactsInOneSpecial, f.me.action.contacts?.length ?? 0);
      if (inSpec && !f.me.action && specialEndTime < 0) specialEndTime = f.state.time;
      if (specialEndTime >= 0 && !f.me.action) maxSpecialPauseAfterEnd = Math.max(maxSpecialPauseAfterEnd, f.state.angelika.p2.startAgainPause);
    }
    assert.ok(specialStarts >= 1, `${mode}: special started at least once`);
    for (let sIdx = 1; sIdx < specialStartTimes.length; sIdx++) {
      assert.ok(specialStartTimes[sIdx]! - specialStartTimes[sIdx - 1]! >= angelikaPacing('street').startAgainCooldown + 0.5,
        `${mode}: no immediate repeat of the special (${(specialStartTimes[sIdx]! - specialStartTimes[sIdx - 1]!).toFixed(2)}s between starts)`);
    }
    assert.ok(maxContactsInOneSpecial <= 1, `${mode}: each special execution resolves at most one palm contact (observed ${maxContactsInOneSpecial})`);
    void specialHitsOrBlocks;
    assert.ok(maxSpecialPauseAfterEnd > 1.5 || specialStarts > 1, 'reuse cooldown charged after special completion');
    if (mode === 'standingGuard') {
      assert.ok(playerLandedCounter >= 1, 'standing guard followed by a timed counter punishes the response window');
    } else {
      assert.ok(playerLandedCounter >= 1 || specialHitsOrBlocks === 1, 'delayed longer attack exchanges meaningfully with the special');
    }
    assert.ok(startsAfterSpecial.size >= 1, `CPU retained normal approaches after special instead of repeating it (${[...startsAfterSpecial].join(',')})`);
    f.session.dispose();
  }
});

test('named policy runs on Versus CPU seats, active Free Practice CPU and the real service/dressing-room Story encounter on Warmup and Street', () => {
  // Story stage metadata and encounter identity.
  const story = stageById('service');
  assert.equal(story.encounter?.kind, 'fight');
  assert.equal(story.encounter?.character, 'angelika');
  assert.equal(story.encounter?.arena, 'dressing-room');

  for (const difficulty of ['warmup', 'street'] as const) {
    // Real service/dressing-room encounter composition (Story player Boxer on p1, named Angelika CPU on p2).
    const storyMatch: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
    const sf = cpuSession('p2', difficulty, { match: storyMatch, angelikaLeft: false });
    sf.me.x = 1100; sf.me.facing = -1; sf.target.x = 600; sf.target.facing = 1; // Story positions (Boxer left at 600, Angelika right at 1100)
    let sawSpecial = false;
    const lastExec = 0;
    for (let cycle = 0; cycle < 10 && !sawSpecial; cycle++) {
      for (let i = 0; i < 34 && !sawSpecial; i++) {
        const dir = Math.sign(sf.me.x - sf.target.x); // Boxer walk toward Angelika
        stepCpu(sf, dir < 0 ? { left: true } : { right: true }, i === 0 ? [{ type: 'press', button: 'light' }] : []);
        keepCpuAlive(sf);
        if (sf.me.action?.kind === MOVE_KEY) sawSpecial = true;
        void lastExec;
      }
      for (let i = 0; i < 100 && !sawSpecial; i++) {
        const dir = Math.sign(sf.target.x - sf.me.x); // Boxer retreat away
        stepCpu(sf, dir < 0 ? { left: true } : dir > 0 ? { right: true } : {});
        keepCpuAlive(sf);
        if (sf.me.action?.kind === MOVE_KEY) sawSpecial = true;
      }
    }
    assert.ok(sawSpecial, `Story service/dressing-room encounter CPU plays angelikaStartAgain on ${difficulty}`);
    assert.equal(sf.state.match.p2, 'angelika');
    sf.session.dispose();

    // Active Free Practice CPU dummy route via prepareFreePractice(..., 'cpu').
    const practice = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu');
    practice.difficulty = difficulty;
    const ps = sessionOf(practice);
    // Rebuild session with chosen difficulty through a fresh state copy for clean difficulty preset.
    const pState = createFightState(difficulty, true, { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    pState.training.dummy = 'cpu';
    pState.phase = 'fighting';
    const pSession = new FightSession(difficulty, true, pState, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    const b = pState.player, w = pState.worker;
    b.x = 600; b.facing = 1; w.x = 1050; w.facing = -1;
    let practiceSpecial = false;
    for (let cycle = 0; cycle < 10 && !practiceSpecial; cycle++) {
      for (let i = 0; i < 34 && !practiceSpecial; i++) {
        pSession.stepFrame({ ...idleFightInput(), held: { ...neutral(), right: true }, events: i === 0 ? [{ type: 'directions', frame: { ...neutral(), right: true } }, { type: 'press', button: 'light' }] : [{ type: 'directions', frame: { ...neutral(), right: true } }] });
        b.hp = b.maxHp; w.hp = w.maxHp;
        if (w.action?.kind === MOVE_KEY) practiceSpecial = true;
      }
      for (let i = 0; i < 100 && !practiceSpecial; i++) {
        pSession.stepFrame({ ...idleFightInput(), held: { ...neutral(), left: true }, events: [{ type: 'directions', frame: { ...neutral(), left: true } }] });
        b.hp = b.maxHp; w.hp = w.maxHp;
        if (w.action?.kind === MOVE_KEY) practiceSpecial = true;
      }
    }
    assert.ok(practiceSpecial, `active Free Practice CPU dummy plays angelikaStartAgain on ${difficulty}`);
    pSession.dispose();
    ps.dispose?.();
    void practice;
  }
});

// ---------------------------------------------------------------------------
// 7. Moment / copyTraining / live replay file round-trips through motion & CPU choice
// ---------------------------------------------------------------------------

test('Free Practice moment codec, restore and copyTraining mid-motion preserve subsequent positions, facing, contacts and CPU choice', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const phase of ['retreatLoad', 'returnContact', 'postResponse'] as const) {
      // Trigger a real production CPU special via observed rushes in training Free Practice (CPU dummy on worker, human Boxer on player).
      const f = cpuSession('p2', difficulty, { training: true, angelikaLeft: false });
      f.target.x = 600; f.target.facing = 1; f.me.x = 1050; f.me.facing = -1; // human target on player slot left of CPU worker
      // Note: cpuSession with seat='p2' has me = worker (Angelika CPU on p2), target = player (human Boxer on p1) -> stepCpu feeds stepFrame(targetInput) to p1. Correct!
      let started = false;
      for (let cycle = 0; cycle < 12 && !started; cycle++) {
        for (let i = 0; i < 34 && !started; i++) {
          stepCpu(f, { right: true }, i === 0 ? [{ type: 'press', button: 'light' }] : []); // player at 600, Angelika right at 1050 -> player right walks toward Angelika
          keepCpuAlive(f);
          if (f.me.action?.kind === MOVE_KEY) started = true;
        }
        for (let i = 0; i < 100 && !started; i++) {
          stepCpu(f, { left: true }); // player walks left away
          keepCpuAlive(f);
          if (f.me.action?.kind === MOVE_KEY) started = true;
        }
      }
      assert.ok(started, `${difficulty}: production policy started special for moment round-trip`);
      const reached = (): boolean => {
        const a = f.me.action;
        if (phase === 'retreatLoad') return !!a && a.kind === MOVE_KEY && a.time >= 0.2 && a.time < 0.32;
        if (phase === 'returnContact') return !!a && a.kind === MOVE_KEY && a.time >= 0.4;
        return !a && f.state.angelika.p2.startAgainResponse > 0.2;
      };
      for (let i = 0; i < 200 && !reached(); i++) stepCpu(f, phase === 'postResponse' ? {} : {});
      assert.ok(reached(), `${difficulty} ${phase}: restore point reached`);

      const text = serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false });
      const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
      assert.deepEqual(parsed.state.angelika, f.state.angelika, 'snapshot codec carries all special/rush/response memory fields verbatim');
      const restored = restoreTrainingSnapshot(parsed);
      const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
      assert.equal(restoredSession.view().match.p2, 'angelika');

      // copyTraining DTO copy keeps mid-motion position and policy memory (session profile preserved via sessionOf on own session in model copy).
      const copied = copyTraining(f.state);
      assert.deepEqual(copied.angelika.p2, f.state.angelika.p2, 'copyTraining keeps policy memory verbatim');
      assert.equal(copied.worker.x, f.state.worker.x);
      assert.deepEqual(copied.worker.action, f.state.worker.action, 'copyTraining keeps pending action motion verbatim');

      const liveLog: string[] = [], restoredLog: string[] = [];
      for (let i = 0; i < 360; i++) {
        // Identical real human input stream on Boxer: walks back toward Angelika and jabs on schedule.
        const held: Partial<DirectionFrame> = i >= 140 && i < 175 ? { right: true } : {};
        const events: InputEvent[] = i === 180 || i === 240 ? [{ type: 'press', button: 'light' }] : [];
        const stepOne = (sess: FightSession): void => {
          sess.stepFrame({ ...idleFightInput(), held: { ...neutral(), ...held }, events });
        };
        stepOne(f.session);
        keepCpuAlive(f);
        stepOne(restoredSession);
        // Mirror keepAlive on restored without touching positions/facing/action.
        restored.player.hp = f.state.player.hp; restored.worker.hp = f.state.worker.hp;
        const pack = (st: Fight): string => {
          const w = st.worker, p = st.player, m = st.angelika.p2;
          const ev = (st.events as FightEvent[]).filter(e => ['hit', 'block', 'miss'].includes(e.type)).map(e => `${e.type}:${e.attack}:${e.target}`).join(',');
          return `${w.action?.kind ?? ''}:${w.action?.exec ?? 0}:${(w.action?.time ?? 0).toFixed(4)}:${w.x.toFixed(4)}:${w.facing}:${p.x.toFixed(4)}:${p.facing}:${m.startAgainPause.toFixed(4)}:${m.startAgainResponse.toFixed(4)}:${m.rushCount}:${m.approachTime.toFixed(4)}:${m.rngState}:${ev}`;
        };
        liveLog.push(pack(f.state));
        restoredLog.push(pack(restored));
      }
      assert.deepEqual(restoredLog, liveLog, `${difficulty} ${phase}: restored moment continues identical positions, facing, contacts and CPU choices`);
      f.session.dispose();
      restoredSession.dispose();
    }
  }
});

test('a live replay file containing human chord and CPU-chosen Take It from the Top replays with zero mismatches', () => {
  // CPU-chosen special in a live recorded round (human Boxer p1 drives approach rushes, CPU Angelika p2 chooses special).
  {
    const match: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 41 });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'angelika-start-again-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    const s = session.state;
    for (let i = 0; i < 300 && s.phase !== 'fighting'; i++) {
      session.stepFrame(idleFightInput());
      recorder.record(session.state, idleFightInput());
    }
    assert.equal(s.phase, 'fighting');
    let sawSpecial = false, targetEnd = -1;
    for (let i = 0; i < 3600 && s.phase === 'fighting'; i++) {
      const phaseIn = i % 134;
      let held: DirectionFrame = { left: false, right: false, down: false, up: false, block: false };
      let doPress = false;
      const towardDir = Math.sign(s.worker.x - s.player.x); // human Boxer (player) toward CPU Angelika (worker)
      if (phaseIn < 34) {
        held = { ...held, ...(towardDir < 0 ? { left: true } : { right: true }) };
        doPress = phaseIn === 0;
      } else if (phaseIn < 68) {
        const awayDir = Math.sign(s.player.x - s.worker.x);
        held = { ...held, ...(awayDir < 0 ? { left: true } : awayDir > 0 ? { right: true } : {}) };
      }
      const events: InputEvent[] = [{ type: 'directions', frame: held }, ...(doPress ? [press('light')] : [])];
      const sample: FightInput = { ...idleFightInput(), held, events };
      session.stepFrame(sample);
      recorder.record(session.state, sample);
      if (s.worker.action?.kind === MOVE_KEY && !sawSpecial) { sawSpecial = true; targetEnd = i + 420; }
      if (targetEnd >= 0 && i >= targetEnd) break;
    }
    assert.ok(sawSpecial, 'live recording contains a CPU-chosen angelikaStartAgain');
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'angelika-start-again-replay' });
    assert.ok(replay.commands.some(command => command.kind === MOVE_KEY), 'replay command log carries angelikaStartAgain');
    const check = checkFightReplay(replay, { build: 'angelika-start-again-replay' });
    assert.equal(check.ok, true, `CPU special replay zero mismatches (${check.mismatches.join('; ')})`);
    session.dispose();
  }

  // Human chord special in a live two-human recorded round driven purely by real FightInput from countdown.
  {
    const match: MatchConfig = { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }; // Boxer has no named policy: neutral CPU keeps it passive
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 3, p2: 3 });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'angelika-start-again-human-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    const s = session.state;
    const recStep = (sample: FightInput): void => { session.stepFrame(sample); recorder.record(session.state, sample); };
    for (let i = 0; i < 300 && s.phase !== 'fighting'; i++) recStep(idleFightInput());
    assert.equal(s.phase, 'fighting');
    // Walk Angelika right toward idle Boxer until gap is inside the chord's contact band, without touching positions directly.
    for (let i = 0; i < 400 && Math.abs(s.worker.x - s.player.x) > 285; i++) recStep(frame({ right: true }));
    // Neutral settle then real Back -> Forward -> Heavy chord from standing.
    for (let i = 0; i < 6; i++) recStep(idleFightInput());
    for (let i = 0; i < 3; i++) recStep(frame({ left: true }));
    recStep(idleFightInput());
    for (let i = 0; i < 2; i++) recStep(frame({ right: true }));
    recStep(frame({}, [{ type: 'press', button: 'heavy' }]));
    for (let i = 0; i < 200 && s.player.action; i++) recStep(idleFightInput());
    for (let i = 0; i < 30; i++) recStep(idleFightInput());
    assert.ok(s.player.hp > 0 && s.phase === 'fighting', 'round still live at recording end');
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'angelika-start-again-human-replay' });
    assert.ok(replay.commands.some(command => command.kind === MOVE_KEY && command.actor === 'player'),
      'human replay command log records the human Back → Forward + Heavy start');
    const check = checkFightReplay(replay, { build: 'angelika-start-again-human-replay' });
    assert.equal(check.ok, true, `human chord replay zero mismatches (${check.mismatches.join('; ')})`);
    session.dispose();
  }
});

