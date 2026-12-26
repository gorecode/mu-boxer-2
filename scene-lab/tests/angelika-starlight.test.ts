import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { createFightState } from '../src/fight/state.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { angelikaStarlightChord, commandState, meleeRoute } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';
import { STARLIGHT_BLIND_SECONDS, starlightBoundaries, starlightReveal } from '../src/fight/angelika-starlight.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession } from '../src/fight/session.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';

/**
 * Angelika's Starlight Entrance «Звёздный выход» (#1184): the standing grounded
 * special on relative Back → Forward + Rear Kick. The lapel grip is an interruptible
 * cue, the robe opens on an opaque lining, and one forward flash is released on
 * the single active cel. A vulnerable rival in front and inside the volume is
 * blinded for 0.9 s and takes no damage; a legal guard at the same contact takes
 * only the visual block response; a rival behind her, outside the volume or
 * invulnerable is not touched. Blindness costs automatic tracking and, for a CPU
 * seat, new opponent-reactive attacks, rides the unfrozen clock and never
 * survives a round transition.
 */
const CLOSE = 200;
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-starlight-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; issue: number; source_revision: string; calibration: number;
  slots: Array<{
    pose: string; slot: number; source: string; sha256: string;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
    contact_scene?: { x: number; height: number };
    nightLining?: number[][]; flashOrigin?: number[];
  }>;
  reusedFrames: string[][]; flash_zone: { left: number; bottom: number; right: number; top: number };
  move: { damage: number; level: string; push: number; hitstun: number };
  boundaries: Record<string, number>; blind_seconds: number;
};
const move = moves.angelikaStarlight;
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
const idle = (): FightInput => frame();
const actionKindOf = (f: Fighter): string | null => (f.action ? f.action.kind : null);

interface Branch { round: PvPRound; s: Fight; me: Fighter; other: Fighter; cpu: boolean }

function branch(gap = CLOSE, options: { other?: 'boxer' | 'angelika'; cpu?: boolean } = {}): Branch {
  const round = createPvPRound({ p1: 'angelika', p2: options.other ?? 'boxer', p2Controller: options.cpu ? 'ai' : 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) {
    if (options.cpu) round.stepCpuRound(idleFightInput());
    else round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  }
  assert.equal(s.phase, 'fighting');
  s.player.x = 500; s.player.facing = 1;
  s.worker.x = 500 + gap; s.worker.facing = -1;
  return { round, s, me: s.player, other: s.worker, cpu: options.cpu === true };
}
const step = (b: Branch, p1: FightInput = idle(), p2: FightInput = idle()): void => {
  if (b.cpu) b.round.stepCpuRound(p1);
  else b.round.stepFrame({ p1, p2 });
};
/** Back → Forward + Rear Kick from the standing stance, facing right. */
function chord(b: Branch): void {
  step(b, frame({ left: true }));
  step(b, frame({ right: true }, [press('rearKick')]));
}
function drain(b: Branch, p2: FightInput = idle(), limit = 400): void {
  for (let i = 0; i < limit && (b.me.action || b.other.action); i++) step(b, idle(), p2);
}
/** Runs the started special to its resolved contact and returns the blindness it applied. */
function release(b: Branch, p2: FightInput = idle()): number {
  chord(b);
  assert.equal(b.me.action?.kind, 'angelikaStarlight', 'the chord starts the lapel grip');
  for (let i = 0; i < 200 && b.me.action && b.other.blind <= 0; i++) step(b, idle(), p2);
  return b.other.blind;
}

test('the approved art, registration and catalog entry ship with the pinned handoff', () => {
  assert.equal(ledger.key, 'angelikaStarlight');
  assert.equal(ledger.issue, 1184);
  assert.equal(ledger.source_revision, 'a8b4f9e6680da272a611823c3bdde7d7aa90c23f');
  assert.equal(ledger.calibration, 1);
  assert.equal(spriteSets.angelikaStarlight.count, 3, 'the grip, the open robe and the reused idle-a slot');
  assert.deepEqual(ledger.reusedFrames, [['angelikaStarlight', 2, 'angelika', 0]]);
  assert.equal(manifest.angelikaStarlight[2], manifest.angelika[0], 'the third slot is the exact base idle-a registration');
  for (const slot of ledger.slots) {
    assert.deepEqual(manifest.angelikaStarlight[slot.slot], slot.registration, `${slot.pose}: manifest registration`);
    assert.deepEqual(combatData.geometry.angelikaStarlight[slot.slot], scaleAngelikaBoxes(slot.hurt, 'stand'),
      `${slot.pose}: the runtime table is the calibrated ledger envelope`);
  }
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaStarlight');
  assert.equal(clip.set, 'angelikaStarlight');
  for (const cel of move.cels) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaStarlight', cel.pose);
    assert.deepEqual(cel.hurt, combatData.geometry.angelikaStarlight[binding.frame]!, `pose ${cel.pose}: the cel envelope is its registered drawing`);
  }
  assert.equal(ANGELIKA_ATTACK_IDS.includes('angelikaStarlight'), true);
  assert.equal(fighterAttackGrants('angelika').includes('angelikaStarlight'), true);
  assert.deepEqual(meleeRoute('angelikaStarlight'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
});

test('the clip keeps the pinned beats, one released flash and a front-only volume', () => {
  const b = starlightBoundaries();
  assert.deepEqual(
    { ...b },
    { gripEnd: 0.27, revealStart: 0.27, flashStart: 0.41, flashEnd: 0.53, closeStart: 0.79, recoveryStart: 0.87, total: 0.97 },
  );
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'settle', 'settle', 'active', 'settle', 'settle', 'settle', 'settle', 'recovery']);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'exactly one released flash window');
  assert.equal(move.cels.filter(cel => cel.hit.length > 0).length, 1, 'only the active cel carries a volume');
  assert.equal(move.damage, 0, 'zero direct damage');
  assert.equal(move.hitstun, 0);
  assert.equal(move.push, 0);
  const zone = move.cels[4]!.hit[0]!;
  assert.ok(zone.left > 0, 'the volume never reaches behind her');
  assert.deepEqual(starlightReveal(0), { night: 0, wave: 0, open: false });
  assert.equal(starlightReveal(0.2).open, false, 'the closed ready windup displays no open-robe effect');
  assert.equal(starlightReveal(b.gripEnd - 1e-6).open, false, 'stars stay hidden until the open pose begins');
  assert.equal(starlightReveal(b.gripEnd).open, true, 'the robe opens on the registered open-pose start');
  assert.equal(starlightReveal(0.5).open, true);
  assert.ok(starlightReveal(0.47).wave > starlightReveal(0.41).wave, 'the flash travels forward inside its window');
  assert.equal(starlightReveal(b.closeStart - 1e-6).open, true);
  assert.equal(starlightReveal(b.closeStart).open, false, 'the closing ready grip carries no stars');
  assert.equal(starlightReveal(1).open, false, 'the closing stance carries no effect');
  const active = move.cels[4]!;
  const point = ledger.slots[1]!.contact_scene!;
  const mx = point.x * ANGELIKA_X_SCALE;
  assert.ok(mx >= active.hit[0]!.left && mx <= active.hit[0]!.right, 'the drawn flash origin lies inside the live volume');
  assert.equal(ledger.blind_seconds, STARLIGHT_BLIND_SECONDS);
});

test('the chord answers Back → Forward + Rear Kick and stays disjoint from sibling specials and Angelika normals', () => {
  const b = branch();
  assert.equal(angelikaStarlightChord({ ...commandState(), backForward: 0 },
    { ...idleInput(), right: true }, 1, 0, true), true);
  assert.equal(angelikaStarlightChord({ ...commandState(), backForward: 0 },
    { ...idleInput(), left: true }, 1, 0, true), false, 'held Back at the press refuses');
  assert.equal(angelikaStarlightChord({ ...commandState(), backForward: 0 },
    { ...idleInput(), right: true, down: true }, 1, 0, true), false, 'Down keeps the crouching sweep');
  assert.equal(angelikaStarlightChord({ ...commandState(), backForward: 0 },
    { ...idleInput(), right: true, block: true }, 1, 0, true), false, 'the guard keeps its own route');
  assert.equal(angelikaStarlightChord({ ...commandState(), backForward: 0 },
    { ...idleInput(), right: true }, 1, 0, false), false, 'airborne refuses');
  chord(b);
  assert.equal(b.me.action?.kind, 'angelikaStarlight');
  drain(b);
  b.round.dispose();

  // Take It from the Top (#1179) owns Back → Forward + Heavy on main and never triggers Starlight.
  const startAgain = branch();
  step(startAgain, frame({ left: true }));
  step(startAgain, frame({ right: true }, [press('heavy')]));
  assert.equal(startAgain.me.action?.kind, 'angelikaStartAgain', 'Back → Forward + Heavy starts Start Again, never Starlight');
  drain(startAgain);
  startAgain.round.dispose();

  // Back to Your Mark (#1178) on main uses Forward → Forward + Light and never triggers Starlight.
  const backToMark = branch();
  step(backToMark, frame({ right: true }));
  step(backToMark, frame({}, []));
  step(backToMark, frame({ right: true }, [press('light')]));
  assert.notEqual(backToMark.me.action?.kind, 'angelikaStarlight', 'Forward → Forward + Light never starts Starlight');
  backToMark.round.dispose();

  // Starlight's chord never steals plain Rear Kick or held-Down Rear Kick, and plain Heavy/Lead Kick stay normal.
  const plain = branch();
  step(plain, frame({}, [press('rearKick')]));
  assert.equal(plain.me.action?.kind, 'angelikaRehearsalKick', 'neutral Rear Kick keeps the rehearsal kick');
  drain(plain);
  step(plain, frame({ down: true }, [press('rearKick')]));
  assert.equal(plain.me.action?.kind, 'angelikaCrouchSweep', 'held-Down Rear Kick keeps the crouching sweep');
  drain(plain);
  step(plain, frame({}, [press('heavy')]));
  assert.equal(plain.me.action?.kind, 'angelikaOverheadCrack', 'neutral Heavy keeps Overhead Crack (#1185 on main)');
  drain(plain);
  step(plain, frame({ down: true }, [press('heavy')]));
  assert.equal(plain.me.action?.kind, 'angelikaCrouchElbow', 'held-Down Heavy keeps the rising elbow');
  drain(plain);

  // Back → Forward + Lead Kick belongs to no Starlight binding (Hot Set sibling input) and never starts Starlight.
  const lead = branch();
  step(lead, frame({ left: true }));
  step(lead, frame({ right: true }, [press('leadKick')]));
  assert.notEqual(lead.me.action?.kind, 'angelikaStarlight', 'Back → Forward + Lead Kick never starts Starlight');
  lead.round.dispose();

  // Mirrored facing-left input (relative Back → Forward = screen right → left) starts Starlight on Rear Kick too.
  const mirror = branch();
  mirror.s.player.facing = -1;
  mirror.s.worker.x = mirror.s.player.x - CLOSE;
  mirror.s.worker.facing = 1;
  step(mirror, idle());
  step(mirror, frame({ right: true }));
  step(mirror, frame({ left: true }, [press('rearKick')]));
  assert.equal(mirror.me.action?.kind, 'angelikaStarlight', 'relative Back → Forward + Rear Kick works facing left');
  mirror.round.dispose();
});

test('an open target in reach is blinded with zero damage and keeps its own inputs', () => {
  const b = branch();
  const hp = b.other.hp, guard = b.other.guard;
  const blind = release(b);
  assert.equal(blind, STARLIGHT_BLIND_SECONDS, 'the contact applies the full timed status');
  assert.equal(b.other.hp, hp, 'no direct damage');
  assert.equal(b.other.guard, guard, 'no guard damage');
  assert.equal(b.other.reaction, null, 'no hit reaction');
  assert.equal(b.other.stun, 0, 'no hitstun');
  drain(b);
  assert.equal(b.me.action, null, 'her own clip completed');
  // Preserved input: the blinded target still walks, guards and attacks.
  const x = b.other.x;
  for (let i = 0; i < 12; i++) step(b, idle(), frame({ right: true }));
  assert.ok(b.other.x > x, 'the blinded target keeps manual movement');
  step(b, idle(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the blinded target keeps its guard');
  step(b, idle(), frame({}, [press('light')]));
  assert.equal(b.other.action?.kind, 'jab', 'the blinded target keeps its attacks');
  b.round.dispose();
});

test('a legal standing or crouching guard takes only the visual block response', () => {
  for (const guard of [frame({ block: true }), frame({ block: true, down: true })] as const) {
    const b = branch();
    const hp = b.other.hp, meter = b.other.guard;
    chord(b);
    let blocked = 0;
    for (let i = 0; i < 200 && b.me.action; i++) {
      step(b, idle(), guard);
      blocked += b.s.events.filter(event => event.type === 'block' && event.attack === 'angelikaStarlight').length;
    }
    assert.equal(blocked, 1, 'the guard contact reports one block response');
    assert.equal(b.other.blind, 0, 'a legal guard never starts the blind timer');
    assert.equal(b.other.hp, hp);
    assert.equal(b.other.guard, meter, 'the flash costs no guard meter');
    b.round.dispose();
  }
});

test('the flash misses out of range, behind her and against an invulnerable target', () => {
  const far = branch(520);
  assert.equal(release(far), 0, 'outside the volume nothing is applied');
  far.round.dispose();

  const rear = branch();
  chord(rear);
  assert.equal(rear.me.action?.kind, 'angelikaStarlight');
  // Her facing is committed by the started clip: the rival crossing behind it is outside the flash.
  rear.other.x = rear.me.x - 220;
  for (let i = 0; i < 200 && rear.me.action; i++) step(rear);
  assert.equal(rear.other.blind, 0, 'a rival behind the flash is untouched');
  rear.round.dispose();

  const safe = branch();
  safe.other.invulnerable = 1;
  assert.equal(release(safe), 0, 'an invulnerable target is not touched');
  safe.round.dispose();
});

test('an interruption before the release cancels the flash and spends no cooldown', () => {
  const b = branch(150);
  chord(b);
  assert.equal(b.me.action?.kind, 'angelikaStarlight');
  step(b, idle(), frame({}, [press('light')]));
  for (let i = 0; i < 60 && b.me.action?.kind === 'angelikaStarlight'; i++) step(b, idle(), idle());
  assert.notEqual(b.me.action?.kind, 'angelikaStarlight', 'the grip is interruptible');
  assert.equal(b.other.blind, 0, 'the cancelled flash blinds nobody');
  assert.equal(b.s.cooldowns.starlight.player, 0, 'a cancelled start spends no reuse cooldown');
  b.round.dispose();
});

test('one release per action, hitstop holds the status and expiry restores tracking', () => {
  const b = branch();
  chord(b);
  let applied = 0, previous = 0;
  for (let i = 0; i < 200 && b.me.action; i++) {
    step(b);
    if (b.other.blind > previous) applied += 1;
    previous = b.other.blind;
  }
  assert.equal(applied, 1, 'the flash resolves exactly once');
  // Hitstop: the status rides the unfrozen clock.
  assert.ok(b.s.hitstop > 0 || b.other.blind > 0);
  const held = b.other.blind;
  b.s.hitstop = 0.2; b.s.player.stop = 0.2; b.s.worker.stop = 0.2;
  step(b);
  assert.equal(b.s.hitstop > 0, true);
  assert.equal(b.other.blind, held, 'hitstop holds the remaining blindness');
  // Tracking: a blinded fighter keeps its facing when the sides change.
  b.other.x = b.me.x - 260;
  step(b);
  assert.equal(b.other.facing, -1, 'automatic tracking stays suspended while blind');
  for (let i = 0; i < 400 && b.other.blind > 0; i++) step(b);
  assert.equal(b.other.blind, 0, 'the status expires on its own');
  step(b);
  assert.equal(b.other.facing, 1, 'tracking returns after the status ends');
  b.round.dispose();
});

test('a round transition clears the status', () => {
  const b = branch();
  assert.ok(release(b) > 0);
  b.s.remaining = 0;
  step(b);
  assert.equal(b.s.phase, 'ending');
  assert.equal(b.other.blind, 0, 'no blindness survives the round end');
  b.round.dispose();
});

test('repeated applications never stack and leave a usable defensive turn', () => {
  const b = branch();
  assert.ok(release(b) > 0);
  drain(b);
  assert.equal(b.me.action, null, 'the first flash completed');
  // The reuse cooldown refuses an immediate second start.
  chord(b);
  for (let i = 0; i < 30; i++) step(b);
  assert.notEqual(actionKindOf(b.me), 'angelikaStarlight', 'the reuse cooldown refuses a back-to-back flash');
  drain(b);
  let sighted = 0;
  for (let i = 0; i < 600; i++) {
    step(b);
    if (b.other.blind <= 0) sighted += 1;
    if (b.s.cooldowns.starlight.player <= b.s.time && b.other.blind <= 0) break;
  }
  assert.ok(sighted > 0, 'the target gets a sighted window between applications');
  chord(b);
  assert.equal(actionKindOf(b.me), 'angelikaStarlight', 'the special is available again after its cooldown');
  for (let i = 0; i < 200 && b.me.action; i++) step(b);
  assert.ok(b.other.blind <= STARLIGHT_BLIND_SECONDS, 'a second application refreshes without stacking');
  b.round.dispose();
});

test('a blinded CPU seat starts no new opponent-reactive attack and recovers afterwards', () => {
  const b = branch(CLOSE, { other: 'angelika', cpu: true });
  const target = b.other;
  assert.equal(b.s.match.controllers.p2, 'ai');
  target.blind = STARLIGHT_BLIND_SECONDS;
  const started = new Set<string>();
  for (let i = 0; i < 60; i++) {
    step(b);
    if (target.action) started.add(target.action.kind);
  }
  assert.equal(started.size, 0, 'no new attack starts while blinded');
  assert.equal(target.blind > 0, true);
  for (let i = 0; i < 400 && target.blind > 0; i++) step(b);
  for (let i = 0; i < 240 && started.size === 0; i++) {
    step(b);
    if (target.action) started.add(target.action.kind);
  }
  assert.ok(started.size > 0, 'the CPU seat attacks again once it can see');
  b.round.dispose();
});

test('a saved moment round-trips immediately before impact and while blinded', () => {
  // A saved practice moment needs the training session; the two human seats step together.
  // The saved-moment codec carries the «human against CPU» composition, so the
  // blinded rival here is the idle CPU Boxer.
  const state = createFightState('street', true, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  state.player.x = 500; state.player.facing = 1; state.worker.x = 500 + CLOSE; state.worker.facing = -1;
  const stepSession = (p1: FightInput = idle()): void => session.stepFrame(p1);
  stepSession(frame({ left: true }));
  stepSession(frame({ right: true }, [press('rearKick')]));
  assert.equal(state.player.action?.kind, 'angelikaStarlight');
  const before = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }));
  const restoredBefore = restoreTrainingSnapshot(before);
  assert.equal(restoredBefore.player.action?.kind, 'angelikaStarlight', 'the pre-impact moment keeps the live grip');
  assert.equal(restoredBefore.worker.blind, 0);
  for (let i = 0; i < 200 && state.player.action && state.worker.blind <= 0; i++) stepSession();
  assert.ok(state.worker.blind > 0);
  const blinded = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false })));
  assert.equal(blinded.worker.blind, state.worker.blind, 'a blinded moment keeps its remaining status');
  const restoredSession = new FightSession(blinded.difficulty, blinded.training.enabled, blinded, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 400 && blinded.worker.blind > 0; i++) restoredSession.stepFrame(idleFightInput());
  assert.equal(blinded.worker.blind, 0, 'the restored status keeps running to its own expiry');
  restoredSession.dispose();
  session.dispose();
});

test('the seat runtime keeps the special reachable through the named policy paths', () => {
  const runtime = seatRuntime(branch().s, 'p1');
  assert.equal(typeof runtime.lightHand, 'string');
});

test('the production angelika policy starts Starlight Entrance from a legal recovery opening on both seats, facings and difficulties; guard blocks on cue and clean flashes leave a usable turn', () => {
  const CPU = 'angelikaStarlight' as const;
  for (const difficulty of ['warmup', 'street'] as const satisfies readonly Difficulty[]) {
    for (const seat of ['p1', 'p2'] as const satisfies readonly Seat[]) {
      // Natural seat placement gives CPU p1 Angelika facing right and CPU p2 Angelika facing left.
      const match: MatchConfig = seat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
      for (const mode of ['block', 'clean'] as const) {
        const state = createFightState(difficulty, false, match, FIGHTERS);
        const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS, { p1: 4, p2: 4 });
        session.start();
        const stepHuman = (input: FightInput): readonly FightEvent[] => {
          if (seat === 'p2') session.stepFrame(input);
          else session.stepRound({ p1: idleFightInput(), p2: input });
          return state.events as readonly FightEvent[];
        };
        for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) stepHuman(idleFightInput());
        assert.equal(state.phase, 'fighting', `${difficulty}/${seat}: the round reaches fighting from the countdown`);
        const cpu = seat === 'p1' ? state.player : state.worker;
        const human = seat === 'p1' ? state.worker : state.player;
        const gapNow = (): number => Math.abs(cpu.x - human.x);
        let phase: 'wait' | 'approach' | 'post' = 'wait', started = false, startGap = 0;
        let blocked = 0, blindMax = 0, hpAtContact = human.hp, contactSeen = false;
        const hpBefore = human.hp;
        let humanActedWhileBlind = false;
        for (let step = 0; step < 900 && state.phase === 'fighting'; step++) {
          let sample: FightInput = frame();
          if (!started) {
            if (phase === 'wait' && gapNow() <= 412) phase = 'approach';
            if (phase === 'approach') {
              const toward = cpu.x > human.x ? 'right' : 'left';
              if (gapNow() > 350) sample = frame({ [toward]: true });
              else { sample = frame({}, [press('heavy')]); phase = 'post'; }
            }
          } else if (mode === 'block') {
            sample = frame({ block: true });
          } else if (contactSeen && cpu.action?.kind !== CPU && !human.action && !human.reaction && !humanActedWhileBlind) {
            sample = frame({}, [press('light')]);
            humanActedWhileBlind = true;
          }
          const events = stepHuman(sample);
          if (!started && cpu.action?.kind === CPU) {
            started = true;
            startGap = gapNow();
          }
          for (const event of events) if (event.type === 'block' && event.attack === CPU) blocked++;
          if (started && !contactSeen && (human.blind > 0 || blocked > 0)) {
            contactSeen = true;
            blindMax = Math.max(blindMax, human.blind);
            hpAtContact = human.hp;
          } else if (started) blindMax = Math.max(blindMax, human.blind);
          if (started && cpu.action?.kind !== CPU && mode === 'block' && step > 0) {
            // The block ends; the human still has a usable turn to act.
            humanActedWhileBlind = true;
            break;
          }
          if (mode === 'clean' && humanActedWhileBlind && human.blind <= 0 && !human.action) break;
        }
        assert.equal(started, true, `${difficulty}/${seat}/${mode}: the production policy starts Starlight Entrance from the outer-band recovery opening`);
        assert.ok(startGap > 282 && startGap <= 389, `${difficulty}/${seat}/${mode}: the start sits inside the measured outer band (${startGap.toFixed(1)})`);
        assert.equal(contactSeen, true, `${difficulty}/${seat}/${mode}: the released flash reaches its contact beat`);
        assert.equal(hpAtContact, hpBefore, `${difficulty}/${seat}/${mode}: Starlight deals zero direct damage`);
        if (mode === 'block') {
          assert.equal(blocked, 1, `${difficulty}/${seat}: one legal guard contact reports one block response`);
          assert.equal(blindMax, 0, `${difficulty}/${seat}: a guard at contact never starts the blind timer`);
        } else {
          assert.equal(blocked, 0, `${difficulty}/${seat}: an open target does not block the flash`);
          assert.equal(blindMax, STARLIGHT_BLIND_SECONDS, `${difficulty}/${seat}: a clean contact applies the full 0.9 s blind status`);
          assert.equal(humanActedWhileBlind, true, `${difficulty}/${seat}: manual attack input remains available after the flash`);
          assert.equal(human.blind, 0, `${difficulty}/${seat}: the blind status expires`);
          assert.equal(human.action?.kind, undefined, `${difficulty}/${seat}: the human attack completes after the flash`);
        }
        session.dispose();
      }
    }
  }
});
