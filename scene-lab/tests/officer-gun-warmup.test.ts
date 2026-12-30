import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFallbackPose } from '../src/fight/boxer-animation.ts';
import { combatData, CombatDataError, validateCombatData, type CombatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { resetCooldownState } from '../src/fight/cooldowns.ts';
import { dogGunGap, difficultyProfiles, shotPressure } from '../src/fight/difficulty.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { shotAimPoseStart } from '../src/fight/moves.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { shotHitDamage } from '../src/fight/shot.ts';
import { createFightState } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();
const guard = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const STORY: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
const TICK = 1 / combatData.simulationHz;

/**
 * Chosen on the fixed-step story spacing (Boxer 430, Officer 1170, idle or guard):
 * the aimed cel holds 0.25 s, the shared wait after either release is 2.5 s
 * instead of Street's 2.2 s, and the story shepherd keeps either aim waiting
 * through its attack plus a 0.6 s leaving tail (#825). The aimed pose is the
 * existing shot key. A passive Warmup round ends later than Street's.
 */
const AIM_HOLD = 0.25;
const RECOVER = 2.5;
const AFTER_DOG = 0.6;

interface Mark { step: number; phase: 'release' | 'contact'; kind: string; outcome: string | null }
interface DogMarks { call?: number; whistle?: number; enter?: number; contact?: number; release?: number; leave?: number }
interface StoryRun { marks: Mark[]; aim: number | null; dog: DogMarks; ko: number | null; hp: number; moved: boolean }

function stage(s: Fight): void {
  s.player.x = 430; s.worker.x = 1170;
  s.player.facing = 1; s.worker.facing = -1;
  s.player.knockback = 0; s.worker.knockback = 0; s.player.velocity = 0; s.worker.velocity = 0;
}

function story(difficulty: Difficulty, input: (step: number, s: Fight) => FightInput, ticks = 1500): StoryRun {
  const session = new FightSession(difficulty, false, createFightState(difficulty, false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  stage(s);
  const marks: Mark[] = [];
  const dog: DogMarks = {};
  let aim: number | null = null;
  let ko: number | null = null;
  let seenFree = false;
  let xAtFree = s.worker.x;
  for (let step = 0; step < ticks && s.phase === 'fighting'; step++) {
    session.stepFrame(input(step, s));
    const aiming = s.worker.action?.kind === 'shot' || s.worker.action?.kind === 'shotDown';
    if (aiming && aim === null) aim = step;
    if (!aiming && marks.some(mark => mark.phase === 'release') && !marks.some((mark, index) => index > 0 && mark.phase === 'release')) {
      if (!seenFree) { seenFree = true; xAtFree = s.worker.x; }
    }
    for (const event of s.events as FightEvent[]) {
      if (event.type === 'dog' && event.dog) {
        const phase = event.dog.phase as keyof DogMarks;
        if (phase === 'call' || phase === 'whistle' || phase === 'enter' || phase === 'contact' || phase === 'release' || phase === 'leave') dog[phase] ??= step;
      }
      if (event.type !== 'shot' || !event.shot || event.shot.owner !== 'worker') continue;
      if (event.shot.phase === 'release' || event.shot.phase === 'contact') {
        marks.push({ step, phase: event.shot.phase, kind: event.shot.kind, outcome: event.shot.outcome ?? null });
      }
    }
    if (s.player.hp <= 0 && ko === null) ko = step;
  }
  const moved = seenFree && Math.abs(s.worker.x - xAtFree) > 1;
  const hp = s.player.hp;
  session.dispose();
  return { marks, aim, dog, ko, hp, moved };
}

const releases = (run: StoryRun): number[] => run.marks.filter(mark => mark.phase === 'release').map(mark => mark.step);
const contacts = (run: StoryRun): Mark[] => run.marks.filter(mark => mark.phase === 'contact');

test('Street keeps the post-projectile gun timeline and Warmup opens a larger window on both aims', () => {
  assert.deepEqual(shotPressure('warmup', true), { aimHold: AIM_HOLD, recover: RECOVER });
  assert.deepEqual(shotPressure('street', true), { aimHold: 0, recover: combatData.cooldowns.shot });
  assert.deepEqual(shotPressure('warmup', false), { aimHold: 0, recover: combatData.cooldowns.shot });
  assert.equal(combatData.cooldowns.shot, 2.2);
  assert.ok(RECOVER > combatData.cooldowns.shot);
  assert.equal(difficultyProfiles.warmup.shot!.afterDog, AFTER_DOG);
  assert.equal(dogGunGap('warmup', true), AFTER_DOG);
  assert.equal(dogGunGap('street', true), 0);
  assert.equal(dogGunGap('warmup', false), 0, 'a human seat never waits for its shepherd');

  const street = story('street', () => idle());
  const warmup = story('warmup', () => idle(), 1700);
  assert.deepEqual(releases(street), [64, 362, 682], 'Street releases stay on the measured projectile cadence');
  assert.deepEqual(contacts(street).map(mark => mark.step), [101, 383, 700]);
  assert.equal(street.ko, 700);
  // Street's aim opens as soon as the call releases him (41 ticks) and releases
  // while the dog is already running — the shipped overlap the story spacing
  // removes on Warmup. That shepherd waits out the whole attack on Warmup: the
  // call (101 ticks), the run, the bite hold to step 403, the 0.6 s leaving tail
  // and the aimed hold put the first release at step 529.
  assert.equal(street.aim, 41);
  assert.ok(releases(street)[0]! < street.dog.contact!, 'the Street release still precedes the dog contact');
  assert.deepEqual(releases(warmup), [529, 915], 'Warmup releases after the shepherd spacing and repeats more slowly');
  assert.deepEqual(contacts(warmup).map(mark => mark.step), [550, 933]);
  assert.equal(warmup.ko, 1520);
  assert.ok(warmup.aim! > warmup.dog.contact!, 'no Warmup aim during the shepherd attack');
  assert.ok(warmup.aim! - warmup.dog.release! >= Math.round(AFTER_DOG / TICK), 'no aim inside the 0.6 s leaving tail');
  assert.ok(warmup.aim! < warmup.dog.leave!, 'the aim opens while the dog is still leaving');
  const spaced = Math.round((AFTER_DOG + combatData.shot.release + AIM_HOLD) / TICK);
  assert.ok(Math.abs((releases(warmup)[0]! - warmup.dog.release!) - spaced) <= 2,
    'the leaving tail plus the aim hold separate the leave start from the first release');
  assert.equal(releases(warmup)[0]! - releases(street)[0]!, 465);
  assert.ok(releases(warmup)[1]! - releases(warmup)[0]! > releases(street)[1]! - releases(street)[0]! + Math.round((RECOVER - combatData.cooldowns.shot) / TICK));
  assert.equal(contacts(street)[0]!.outcome, 'hit');
  assert.equal(contacts(warmup)[0]!.outcome, 'hit');
  assert.equal(warmup.moved, true, 'between Warmup shots the Officer is free to move');

  const streetDown = story('street', () => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: false } }));
  const warmupDown = story('warmup', () => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: false } }), 1700);
  assert.ok(streetDown.marks.every(mark => mark.kind === 'shotDown'));
  assert.ok(warmupDown.marks.every(mark => mark.kind === 'shotDown'));
  assert.deepEqual(releases(streetDown).slice(0, 3), [114, 412, 709]);
  assert.deepEqual(releases(warmupDown).slice(0, 3), [529, 892, 1580]);
  assert.ok(warmupDown.aim! > warmupDown.dog.contact!, 'no downward aim during the shepherd attack');
  assert.ok(warmupDown.aim! - warmupDown.dog.release! >= Math.round(AFTER_DOG / TICK));
  const streetGap = releases(streetDown)[1]! - releases(streetDown)[0]!;
  const downGap = releases(warmupDown)[1]! - releases(warmupDown)[0]!;
  assert.ok(downGap >= Math.round(RECOVER / TICK), 'a downward repeat cannot skip the shared Warmup wait');
  assert.ok(downGap > streetGap, 'Warmup downward pressure stays slower than Street');
});

test('a facing guard and a walk-in answer see the larger Warmup opening', () => {
  const rearm = (_tick: number, s: Fight) => s.player.guard > 0 ? guard() : idle();
  const street = story('street', rearm, 1400);
  const warmup = story('warmup', rearm, 1400);
  assert.equal(contacts(street)[0]!.outcome, 'blocked');
  assert.equal(contacts(warmup)[0]!.outcome, 'blocked');
  assert.equal(contacts(street)[0]!.step, 101);
  assert.equal(contacts(warmup)[0]!.step, 498);
  // A blocking Boxer stays a legal standing target the whole time: the blocked
  // snap still holds the Warmup gun through the shepherd attack plus the leaving
  // tail, and the aim then opens while the dog is still leaving.
  assert.ok(warmup.aim! > warmup.dog.release! + Math.round(AFTER_DOG / TICK) - 1);
  assert.ok(warmup.aim! < warmup.dog.leave!);
  assert.ok(warmup.hp > street.hp, 'the same guard soaks fewer Warmup arrivals in the same span');
  assert.equal(street.ko, null);
  assert.equal(warmup.ko, null);

  const respond = (difficulty: Difficulty): { hit: number | null; next: number | null; hpAtAnswer: number } => {
    const session = new FightSession(difficulty, false, createFightState(difficulty, false, STORY));
    session.start();
    const s = session.state as unknown as Fight;
    for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
    stage(s);
    let blockedAt: number | null = null, hit: number | null = null, next: number | null = null, hpAtAnswer = s.player.hp;
    for (let step = 0; step < 1600 && s.phase === 'fighting' && hit === null; step++) {
      const input: FightInput = blockedAt !== null
        ? { ...idle(), held: { left: false, right: true, down: false, up: false, block: false }, events: step % 18 === 0 ? [{ type: 'press', button: 'light' }] : [] }
        : guard();
      session.stepFrame(input);
      for (const event of s.events as FightEvent[]) {
        if (blockedAt === null && event.type === 'shot' && event.shot?.phase === 'contact' && event.shot.outcome === 'blocked') blockedAt = step;
        if (blockedAt !== null && step > blockedAt && next === null && event.type === 'shot' && event.shot?.phase === 'release') next = step;
        if (blockedAt !== null && hit === null && (event.type === 'hit' || event.type === 'block') && event.target === 'worker') {
          // The walk-in jab's landing step is its own health clock for this run.
          hit = step; hpAtAnswer = s.player.hp;
        }
      }
    }
    session.dispose();
    return { hit, next, hpAtAnswer };
  };
  const streetAnswer = respond('street');
  const warmupAnswer = respond('warmup');
  assert.equal(streetAnswer.hit, 497);
  assert.equal(streetAnswer.next, 357, 'Street fires again before the walk-in jab lands');
  assert.ok(streetAnswer.next! < streetAnswer.hit!);
  assert.notEqual(warmupAnswer.hit, null, 'the Boxer can land the Warmup walk-in jab');
  assert.equal(warmupAnswer.next, null);
  const warmupApproach = warmupAnswer.hit! - contacts(warmup)[0]!.step;
  const streetApproach = streetAnswer.hit! - contacts(street)[0]!.step;
  assert.ok(warmupApproach < streetApproach, 'Warmup leaves a shorter successful approach after the block');
  assert.ok(warmupAnswer.hpAtAnswer > streetAnswer.hpAtAnswer, 'the Warmup walk-in lands with more health');
});

test('a missed Warmup shot, an interrupted aim, pause, hitstop and a new round keep the one gun clock', () => {
  const session = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  stage(s);
  let release = -1;
  for (let step = 0; step < 700 && release < 0; step++) {
    session.stepFrame(idle());
    if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) release = step;
  }
  assert.equal(release, 529);
  const ammo = s.shot.ammo.worker;
  const armed = s.cooldowns.shot.worker - s.time;
  assert.ok(Math.abs(armed - RECOVER) < 0.05, 'the release itself arms the long shared wait, hit or miss');
  // Pull the Boxer off the flight so the committed bullet expires as a miss.
  s.player.x = 1400;
  let missed = false;
  for (let i = 0; i < 200 && !missed; i++) {
    session.stepFrame(idle());
    missed = (s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'expire' && event.shot.outcome === 'miss');
  }
  assert.equal(missed, true, 'a committed Warmup shot can miss');
  assert.equal(s.shot.ammo.worker, ammo, 'the miss already paid the cartridge at release');
  const deadline = s.cooldowns.shot.worker;
  let next = -1;
  for (let step = 0; step < 900 && next < 0; step++) {
    session.stepFrame(idle());
    if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) next = step;
  }
  assert.ok(next > Math.round((RECOVER - AIM_HOLD) / TICK), 'the next release does not skip the miss recovery');
  assert.ok(s.time + 1e-6 >= deadline, 'the follow-up waited out the miss recovery');
  session.dispose();

  const held = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  held.start();
  const hs = held.state as unknown as Fight;
  for (let i = 0; i < 240 && hs.phase !== 'fighting'; i++) held.stepFrame(idle());
  stage(hs);
  // The aim hold's own clock runs without the shepherd: this segment pins the
  // hold, pause, hitstop and the interrupted spend, while the spacing has its
  // own coverage, so the seat's call wait is pinned off here (#825).
  hs.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  let aiming = false;
  for (let i = 0; i < 200 && !aiming; i++) {
    held.stepFrame(idle());
    aiming = hs.worker.action?.kind === 'shot' && (hs.worker.action.aimHold ?? 0) > 0 && hs.worker.action.time >= shotAimPoseStart('shot') - 1e-9;
  }
  assert.equal(idleFallbackPose('officer', hs.worker, hs.time), 10, 'the hold shows the aimed shot key');
  const poseTime = hs.worker.action!.time;
  const left = hs.worker.action!.aimHold!;
  held.pause();
  for (let i = 0; i < 40; i++) held.stepFrame(idle());
  assert.equal(hs.worker.action?.aimHold, left, 'pause does not spend the aim');
  assert.equal(hs.worker.action?.time, poseTime);
  held.resume();
  hs.worker.stop = 0.2; hs.hitstop = 0.2;
  const before = hs.worker.action!.aimHold!;
  held.stepFrame(idle());
  assert.equal(hs.worker.action?.aimHold, before, 'hitstop does not spend the aim');
  // A landed hit clears the action before the release.
  hs.worker.action = null; hs.worker.stun = 0.3; hs.worker.reaction = 'light'; hs.shot.pending.worker = { ...hs.shot.pending.worker! };
  const ammoBefore = hs.shot.ammo.worker;
  for (let i = 0; i < 80; i++) held.stepFrame(idle());
  assert.equal(hs.shot.ammo.worker, ammoBefore, 'an interrupted Warmup aim spends nothing');
  assert.equal((hs.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release'), false);
  held.dispose();

  const again = story('warmup', () => idle());
  assert.equal(releases(again)[0], 529, 'a new round starts the same Warmup clock');
  const fresh = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  fresh.start();
  const fs = fresh.state as unknown as Fight;
  for (let i = 0; i < 240 && fs.phase !== 'fighting'; i++) fresh.stepFrame(idle());
  stage(fs);
  for (let i = 0; i < 600; i++) fresh.stepFrame(idle());
  assert.ok(fs.cooldowns.shot.worker > fs.time);
  resetCooldownState(fs);
  assert.ok(fs.cooldowns.shot.worker <= fs.time, 'a round reset clears the Warmup gun wait');
  fresh.dispose();
});

test('the aimed pose holds, then the muzzle still releases on the catalog boundary', () => {
  const session = new FightSession('warmup', true, createFightState('warmup', true, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  stage(s);
  s.shot.ammo.worker = combatData.shot.magazine;
  assert.equal(session.requestShot('p2'), true);
  assert.equal(s.worker.action?.aimHold, AIM_HOLD);
  let heldPose = 0, releaseStep = -1;
  for (let step = 0; step < 120 && releaseStep < 0; step++) {
    session.stepFrame(idle());
    const action = s.worker.action;
    if (action?.kind === 'shot' && action.time >= shotAimPoseStart('shot') - 1e-9 && (action.aimHold ?? 0) > 0) {
      assert.equal(idleFallbackPose('officer', s.worker, s.time), 10);
      assert.ok(Math.abs(action.time - shotAimPoseStart('shot')) < 1e-6, 'the pose clock waits on the aimed cel');
      heldPose++;
    }
    if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) {
      releaseStep = step;
      assert.equal(idleFallbackPose('officer', s.worker, s.time), 10, 'the release is still the aimed key');
      assert.equal(s.worker.action?.aimHold, undefined);
      assert.ok(Math.abs((s.worker.action?.time ?? 0) - combatData.shot.release) < TICK, 'the bullet leaves on the catalog release');
    }
  }
  assert.ok(heldPose >= Math.round(AIM_HOLD / TICK) - 2, 'the aimed key stays up for the hold');
  assert.equal(releaseStep, Math.round((AIM_HOLD + combatData.shot.release) / TICK) - 1);
  const human = new FightSession('warmup', true, createFightState('warmup', true, { ...STORY, controllers: { p1: 'human', p2: 'human' } }));
  human.start();
  const h = human.state as unknown as Fight;
  for (let i = 0; i < 240 && h.phase !== 'fighting'; i++) human.stepFrame(idle());
  assert.equal(human.requestShot('p2'), true);
  assert.equal(h.worker.action?.aimHold, undefined, 'a human Warmup shot keeps the catalog aim');
  let humanRelease = -1;
  for (let step = 0; step < 40 && humanRelease < 0; step++) {
    human.stepFrame(idle());
    if ((h.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) humanRelease = step;
  }
  assert.equal(humanRelease, Math.round(combatData.shot.release / TICK) - 1);
  session.dispose(); human.dispose();
});

test('a Warmup aim moment restores the remaining hold and releases once', () => {
  const session = new FightSession('warmup', true, createFightState('warmup', true, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  stage(s);
  assert.equal(session.requestShot('p2'), true);
  for (let i = 0; i < 40; i++) session.stepFrame(idle());
  assert.ok((s.worker.action?.aimHold ?? 0) > 0 && (s.worker.action?.aimHold ?? 1) < AIM_HOLD);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  assert.equal(snapshot.state.worker.action?.aimHold, s.worker.action?.aimHold);
  const restored = restoreTrainingSnapshot(snapshot) as unknown as Fight;
  let original = -1, copy = -1;
  for (let step = 0; step < 80 && (original < 0 || copy < 0); step++) {
    session.stepFrame(idle()); sessionOf(restored).stepFrame(idle());
    if (original < 0 && (s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) original = step;
    if (copy < 0 && (restored.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) copy = step;
  }
  assert.equal(copy, original, 'the restored hold releases on the same step');
  for (let step = 0; step < 120 && s.player.hp === s.player.maxHp; step++) {
    session.stepFrame(idle()); sessionOf(restored).stepFrame(idle());
  }
  assert.equal(restored.player.hp, s.player.hp);
  assert.equal(s.player.hp, s.player.maxHp - shotHitDamage(s.player.maxHp));
  const street = new FightSession('street', true, createFightState('street', true, STORY));
  street.start();
  const st = street.state as unknown as Fight;
  for (let i = 0; i < 240 && st.phase !== 'fighting'; i++) street.stepFrame(idle());
  stage(st);
  assert.equal(street.requestShot('p2'), true);
  for (let i = 0; i < 8; i++) street.stepFrame(idle());
  const file = JSON.parse(serializeTrainingSnapshot(st, { speed: 1, hitboxes: false })) as { state: { worker: { action: Record<string, unknown> } } };
  file.state.worker.action.aimHold = 0.2;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), /aimHold/);
  session.dispose(); street.dispose(); sessionOf(restored).dispose();
});

test('swapping aims cannot repeat faster than the shared Warmup wait, and a delayed gun still leaves melee', () => {
  const gunner: FighterDescriptor = {
    id: 'gunOfficer',
    vitals: 'worker',
    control: 'worker',
    geometry: 'officer',
    art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [730, 590] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, reactions: 'idle' },
    commands: [],
    grants: ['shot', 'shotDown', 'walk', 'lightLeft', 'crouch'],
    policy: 'officer',
    getup: 'natural',
    publication: { state: 'released' },
    roster: false,
    name: { key: 'officer' },
    portrait: 'art/fight/officer-0.webp',
  };
  const registry = (): FighterRegistry => defineFighterRegistry([gunner, FIGHTERS.descriptor('boxer') as FighterDescriptor]);
  const gaps = (crouchAfter: boolean): number => {
    const match: MatchConfig = { p1: 'boxer', p2: 'gunOfficer', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('warmup', false, createFightState('warmup', false, match, registry()), undefined, undefined, registry());
    session.start();
    const s = session.state as unknown as Fight;
    for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
    stage(s);
    const fired: number[] = [];
    for (let step = 0; step < 900 && fired.length < 2; step++) {
      if (crouchAfter && fired.length === 1) s.player.crouch = true;
      session.stepFrame(idle());
      if (crouchAfter && fired.length === 1) s.player.crouch = true;
      if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot?.phase === 'release')) fired.push(step);
    }
    session.dispose();
    assert.equal(fired.length, 2);
    return fired[1]! - fired[0]!;
  };
  const standing = gaps(false);
  const swapped = gaps(true);
  assert.ok(standing >= Math.round(RECOVER / TICK));
  assert.ok(swapped >= Math.round(RECOVER / TICK));
  assert.ok(Math.abs(standing - swapped) < 20, `swapping aims stays on one wait (${standing} vs ${swapped})`);

  const melee = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  melee.start();
  const m = melee.state as unknown as Fight;
  for (let i = 0; i < 240 && m.phase !== 'fighting'; i++) melee.stepFrame(idle());
  m.dogSummon.active.worker = null;
  m.cooldowns.dogSummon.worker = m.time + 30;
  m.cooldowns.shot.worker = m.time + 2;
  const place = (body: Fight['worker']): void => {
    body.action = null; body.x = 560; body.facing = -1;
  };
  place(m.worker);
  m.player.x = 430; m.player.facing = 1;
  let kind: string | null = null;
  for (let i = 0; i < 180 && !kind; i++) {
    melee.stepFrame(idle());
    const action = m.worker.action;
    if (action && action.kind !== 'shot' && action.kind !== 'shotDown') kind = action.kind;
  }
  assert.ok(kind, 'a Warmup gun delay still allows a melee start');
  melee.dispose();
});

test('the Warmup gun override is refused on Street and must outlast the catalog wait', () => {
  const streetOverride = structuredClone(combatData) as unknown as CombatData;
  streetOverride.difficulties.street.shot = { aimHold: AIM_HOLD, recover: RECOVER, afterDog: AFTER_DOG };
  assert.throws(() => validateCombatData(streetOverride), CombatDataError);
  const short = structuredClone(combatData) as unknown as CombatData;
  short.difficulties.warmup.shot = { aimHold: AIM_HOLD, recover: combatData.cooldowns.shot, afterDog: AFTER_DOG };
  assert.throws(() => validateCombatData(short), CombatDataError);
});
