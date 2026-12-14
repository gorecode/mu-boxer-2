import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, OFFICER_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { celAt, moves, strikeStarts } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { folderFlightSeconds, folderHeight, folderLive, folderReach, initialFolderState } from '../src/fight/folder.ts';
import { FOLDER_PALETTE, FOLDER_PROP, FOLDER_SHAPES, folderHeldPose, folderSpin } from '../src/fight/folder-prop.ts';
import { versusCommand, versusGuideEntries } from '../src/game/versus-guide.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const direction = (held: Partial<DirectionFrame>): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const forward = { right: true };

/** Starts the round and steps past the countdown; the returned state is the mutable fixture. */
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

/** A two-human round with the Officer on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 700): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 1150; s.worker.facing = -1;
    s.player.x = 1150 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

const forwardOf = (facing: number): Partial<DirectionFrame> => facing === 1 ? { right: true } : { left: true };

/** Types the four-step forward-forward-light folder chord for the seat's facing; returns every event. */
function chord(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const ahead = forwardOf(b.me.facing);
  const samples: FightInput[] = [frame(ahead, [direction(ahead)]), frame({}, [direction({})]), frame(ahead, [direction(ahead)]), frame({}, [press('light')])];
  const events: FightEvent[] = [];
  for (const sample of samples) events.push(...step(b, sample, other));
  return events;
}

/** Steps until the seat's action clears; returns every collected event. */
function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the folder clip completes');
  return events;
}

/** Steps through the release and the whole pass; returns every event and the final folder event. */
function fly(b: Branch, other: FightInput = idleFightInput()): { events: FightEvent[]; exit: FightEvent | undefined } {
  const events: FightEvent[] = [];
  let exit: FightEvent | undefined, seen = false;
  for (let i = 0; i < 300; i++) {
    const stepEvents = step(b, idleFightInput(), other);
    events.push(...stepEvents);
    exit = stepEvents.find(event => event.type === 'folder' && (event.folder?.phase === 'contact' || event.folder?.phase === 'expire')) ?? exit;
    if (folderLive(b.s, b.seat)) seen = true;
    if (seen && !folderLive(b.s, b.seat)) break;
  }
  return { events, exit };
}

test('Case Closed is one approved composite clip, one ranged pass and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('folder'));
  assert.ok(OFFICER_ATTACK_IDS.includes('folder'), 'the Officer move stays outside the Boxer art family');
  assert.ok(RANGED_ATTACK_IDS.includes('folder'), 'the pass resolves through its own query, not a melee zone');
  const m = moves.folder;
  // The approved specials-v1 staging: the right-travel windup, the extended release
  // and the recover cel, all from the already registered officerLight set.
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.2, 3], ['active', 0.072, 4], ['recovery', 0.088, 2],
  ]);
  assert.ok(Math.abs(m.windup - 0.2) < 1e-9, 'the release boundary is the approved 200 ms');
  assert.ok(Math.abs(m.active - 0.072) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.088) < 1e-9);
  assert.equal(m.damage, 18);
  assert.equal(m.level, 'high');
  assert.equal(m.reaction, 'light');
  assert.equal(m.push, 60);
  // A ranged pass owns no melee strike and never produces a strike index.
  for (const cel of m.cels) assert.deepEqual(cel.hit, []);
  assert.deepEqual(strikeStarts('folder', m.cels), []);
  for (const cel of m.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerLight[cel.pose], `pose ${cel.pose} keeps its approved light-set envelope`);
  // The catalog tuning carries the approved release point, high line and slow pass.
  const tuning = combatData.folder;
  assert.equal(tuning.release, m.windup);
  assert.deepEqual(tuning.launch, { ahead: 138, height: 431 });
  assert.equal(tuning.landingHeight, 449);
  assert.equal(tuning.arc, 13);
  assert.equal(tuning.radius, 30);
  assert.equal(tuning.maxActivePerOwner, 1);
  assert.ok(tuning.speed < combatData.shot.range / 0.05, 'the pass is visibly slower than the instant firearm design');
  assert.ok(Math.abs(folderFlightSeconds - tuning.range / tuning.speed) < 1e-12);
  assert.equal(folderReach, tuning.launch.ahead + tuning.range, 'the policy band reads the release point plus the authored travel');
  assert.ok(Math.abs(folderHeight(0) - tuning.launch.height) < 1e-9, 'the pass starts at the approved release height');
  assert.ok(Math.abs(folderHeight(folderFlightSeconds) - tuning.landingHeight) < 1e-9, 'the pass ends on the high line');
  assert.ok(folderHeight(folderFlightSeconds / 2) > folderHeight(0) && folderHeight(folderFlightSeconds / 2) > folderHeight(folderFlightSeconds), 'the pass rises over the line between its ends');
  assert.deepEqual(initialFolderState(), { pending: { player: null, worker: null }, active: [] }, 'a fresh session owns no window and no pass');
  // The high pass reaches standing hurt geometry but clears the crouching band.
  const standingTop = Math.max(...combatData.geometry.standing.map(box => box.top));
  const crouchingTop = Math.max(...combatData.geometry.crouching.map(box => box.top));
  const contactLow = Math.min(tuning.launch.height, tuning.landingHeight) - tuning.radius;
  assert.ok(contactLow < standingTop, 'the standing body is inside the pass');
  assert.ok(contactLow > crouchingTop, 'a crouching opponent stays strictly below the pass');
  // The prop is the approved drawing, not a substitute.
  assert.deepEqual(FOLDER_PROP, { width: 68, height: 46 });
  assert.equal(FOLDER_SHAPES.length, 7);
  assert.equal(FOLDER_PALETTE.back, '#9f6946');
  assert.equal(FOLDER_PALETTE.front, '#c09565');
  assert.equal(FOLDER_PALETTE.sheet, '#ead5ae');
  const heldStart = folderHeldPose(0), heldEnd = folderHeldPose(1);
  assert.ok(Math.abs(heldEnd.ahead - tuning.launch.ahead) < 1e-9, 'the held folder reaches the approved release point');
  assert.ok(Math.abs(heldEnd.height - tuning.launch.height) < 1e-9);
  assert.ok(heldStart.ahead < heldEnd.ahead);
  // The approved spin keeps its endpoints and stays a single forward tumble.
  assert.ok(Math.abs(folderSpin(0).angle + 13 * Math.PI / 180) < 1e-9);
  assert.ok(Math.abs(folderSpin(1).foreshorten - .39) < 1e-9);
  for (let i = 0; i <= 20; i++) assert.ok(folderSpin(i / 20).foreshorten >= .39 - 1e-9 && folderSpin(i / 20).foreshorten <= 1 + 1e-9);
  // The production grant, the shared input surface and the guide.
  assert.ok(FIGHTERS.descriptor('officer').grants.includes('folder'));
  assert.ok(fighterAttackGrants('officer').includes('folder'));
  assert.ok(fighterTouchInputs('officer').includes('light'), 'the touch panel keeps its plain Light button');
  for (const character of ['boxer', 'worker'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'folder'), `${character} keeps no folder row`);
  }
  const guide = versusGuideEntries('officer', FIGHTERS).find(entry => entry.move === 'folder');
  assert.ok(guide, 'the Officer guide teaches the throw');
  assert.equal(versusCommand(guide!, null, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + J');
  assert.equal(versusCommand(guide!, null, 'p2', -1, 'officer', FIGHTERS), '← ×2 + Num 7');
  assert.equal(versusCommand(guide!, { kind: 'pad', uid: 0 }, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + A/×');
  assert.equal(versusCommand(guide!, { kind: 'touch' }, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + УДАР');
  assert.equal(RULES_IDENTITY_VERSION, 63);
});

test('the forward-forward light chord throws on both seats and facings; every other route stays', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    chord(b);
    assert.equal(b.me.action?.kind, 'folder', `${seat}: the chord starts the granted throw`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    assert.equal(b.s.folder.pending[seat === 'p1' ? 'player' : 'worker']?.exec, 1, `${seat}: the window belongs to that execution`);
    assert.equal(b.me.blocking, false);
    b.round.dispose();
  }
  // The plain Light keeps the approved single; the plain Heavy keeps the baton.
  for (const seat of ['p1', 'p2'] as const) {
    const plain = branch(seat, 700);
    step(plain, frame({}, [press('light')]));
    assert.notEqual(plain.me.action?.kind, 'folder', `${seat}: a plain light never throws the folder`);
    plain.round.dispose();
  }
  // Heavy on the same taps is the approved closing lunge, not the folder.
  const lunge = branch('p1', 640);
  const ahead = forwardOf(lunge.me.facing);
  for (const sample of [frame(ahead, [direction(ahead)]), frame({}, [direction({})]), frame(ahead, [direction(ahead)]), frame({}, [press('heavy')])]) step(lunge, sample);
  assert.equal(lunge.me.action?.kind, 'batonLunge');
  lunge.round.dispose();
  // Down + Light and Up + Light keep their own routes; the folder chord excludes both.
  const crouch = branch('p1', 500);
  step(crouch, frame(forward, [direction(forward)]));
  step(crouch, frame({}, [direction({})]));
  step(crouch, frame(forward, [direction(forward)]));
  step(crouch, frame({ down: true }, [direction({ down: true })]));
  step(crouch, frame({ down: true }, [press('light')]));
  assert.equal(crouch.me.action?.kind, 'officerCrouchPunch', 'Down + Light keeps the crouch punch');
  crouch.round.dispose();
  const stand = branch('p1', 500);
  step(stand, frame(forward, [direction(forward)]));
  step(stand, frame({}, [direction({})]));
  step(stand, frame(forward, [direction(forward)]));
  step(stand, frame({ up: true }, [direction({ up: true })]));
  step(stand, frame({ up: true }, [press('light')]));
  assert.equal(stand.me.action?.kind, 'batonUpperStand', 'Up + Light keeps the standing launcher');
  stand.round.dispose();
  // Up + Heavy stays the dog call and both firearm chords keep their aims.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame(forward, [direction(forward)]));
  dogSession.stepFrame(frame({}, [direction({})]));
  dogSession.stepFrame(frame(forward, [direction(forward)]));
  dogSession.stepFrame(frame({}, [direction({})]));
  dogSession.stepFrame(frame({ up: true }, [direction({ up: true })]));
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the folder taps start no folder');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'the dog call keeps the heavy press with up held');
  dogSession.dispose();
  for (const [chordKind, aim] of [['straight', 'shot'], ['down', 'shotDown']] as const) {
    const match = legacyMatch();
    match.p1 = 'officer';
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    const back = state.player.facing === 1 ? { left: true } : { right: true };
    const ahead2 = state.player.facing === 1 ? { right: true } : { left: true };
    const first = chordKind === 'straight' ? back : ahead2, second = chordKind === 'straight' ? ahead2 : back;
    session.stepFrame(frame(first, [direction(first)]));
    session.stepFrame(frame({}, [direction({})]));
    session.stepFrame(frame(second, [direction(second), press('light')]));
    assert.equal(state.player.action?.kind, aim, `the ${chordKind} chord keeps its firearm aim`);
    session.dispose();
  }
});

test('the pass leaves at its boundary and lands one clean hit on the high line', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const hp = b.other.hp;
    const events = chord(b);
    const startX = b.me.x;
    assert.equal(b.s.folder.active.length, 0, `${seat}: no folder exists before the boundary`);
    // Walk the clip to the boundary and release.
    let release: FightEvent | undefined;
    for (let i = 0; i < 40 && !release; i++) {
      const stepEvents = step(b, idleFightInput());
      events.push(...stepEvents);
      release = stepEvents.find(event => event.type === 'folder' && event.folder?.phase === 'release');
    }
    assert.ok(release, `${seat}: the boundary releases exactly one folder`);
    const launched = folderLive(b.s, seat)!;
    assert.equal(launched.y, combatData.folder.launch.height);
    assert.ok(Math.abs(launched.x - (b.me.x + b.me.facing * combatData.folder.launch.ahead)) < 1e-6, `${seat}: the approved release point is the thrower's own hand`);
    assert.ok((launched.x - startX) * b.me.facing > 0);
    // The flight keeps its high line and grows no melee contact.
    for (let i = 0; i < 130 && folderLive(b.s, seat); i++) {
      const stepEvents = step(b, idleFightInput());
      events.push(...stepEvents);
      const live = folderLive(b.s, seat);
      if (live) {
        assert.ok(live.y > combatData.folder.launch.height - 1e-9, `${seat}: the pass never drops below its release height`);
        assert.ok(live.y >= 431 && live.y <= 465, `${seat}: the whole pass stays on the high line (${live.y.toFixed(1)})`);
      }
    }
    const hits = events.filter(event => event.type === 'hit' && event.attack === 'folder');
    assert.equal(hits.length, 1, `${seat}: exactly one clean contact`);
    assert.equal(hits[0]!.power, 18);
    assert.ok(hits[0]!.y > 420, `${seat}: the contact point is the high line (${hits[0]!.y.toFixed(1)})`);
    assert.equal(b.other.hp, hp - 18, `${seat}: one clean hit costs the catalog damage`);
    assert.equal(b.other.reaction, 'light', `${seat}: the hit gives the light reaction`);
    assert.equal(folderLive(b.s, seat), null, `${seat}: the contact consumes the folder`);
    assert.equal(b.me.action, null, `${seat}: the throw clip has recovered by the contact`);
    b.round.dispose();
  }
});

test('a facing standing guard takes the ordinary block; a crouching opponent passes below', () => {
  // A real held guard on the far seat meets the folder as an ordinary block.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const hp = b.other.hp;
    const guard = { ...idleFightInput(), held: { ...neutral(), block: true } };
    const guardStart = b.other.guard;
    chord(b, guard);
    const events = fly(b, guard).events;
    const blocked = events.filter(event => event.type === 'folder' && event.folder?.phase === 'contact');
    assert.equal(blocked.length, 1, `${seat}: one reached guard contact`);
    assert.equal(blocked[0]!.folder?.outcome, 'blocked');
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: the guard takes no health damage`);
    assert.equal(b.other.hp, hp, `${seat}: the guard keeps full health`);
    assert.ok(b.other.guard < guardStart, `${seat}: the ordinary block spends the guard meter`);
    assert.equal(b.other.reaction, 'guard', `${seat}: the ordinary guard reaction`);
    b.round.dispose();
  }
  // Crouching before the contact leaves the high line untouched: no hit, no block.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const hp = b.other.hp;
    const holdCrouch = { ...idleFightInput(), held: { ...neutral(), down: true } };
    chord(b);
    // The defender ducks as soon as the throw starts, exactly like a real read.
    const events = fly(b, holdCrouch).events;
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the crouch takes nothing`);
    const exit = events.find(event => event.type === 'folder' && event.folder?.phase === 'expire');
    assert.equal(exit?.folder?.reason, 'range', `${seat}: the pass leaves the arena at its authored range`);
    assert.equal(b.other.hp, hp, `${seat}: the crouch keeps full health`);
    assert.equal(folderLive(b.s, seat), null);
    b.round.dispose();
  }
});

test('an out-of-range target takes nothing and the pass expires at its authored range', () => {
  const b = branch('p1', 920);
  const hp = b.other.hp;
  chord(b);
  let exit: FightEvent | undefined;
  for (let i = 0; i < 160; i++) {
    const events = step(b, idleFightInput());
    exit = events.find(event => event.type === 'folder' && event.folder?.phase === 'expire') ?? exit;
  }
  assert.equal(exit?.folder?.reason, 'range', 'the unreached pass expires at the authored range');
  assert.equal(b.other.hp, hp, 'the far target takes nothing');
  assert.equal(b.s.events.filter(event => event.type === 'hit').length, 0);
  assert.equal(folderLive(b.s, 'p1'), null, 'the expired folder is gone');
  // The policy still sees the band as a policy read, not a gate: a direct request
  // from the same distance is legal and simply misses.
  const direct = branch('p1', 920);
  assert.equal(direct.round.requestFolder('p1'), true, 'the gate does not range-gate the throw');
  const directEvents = fly(direct).events;
  assert.equal(directEvents.filter(event => event.type === 'hit').length, 0);
  assert.equal(direct.other.hp, hp);
  direct.round.dispose();
  b.round.dispose();
});

test('one live folder per seat: a second throw waits, the other seat throws its own, and a consumed pass frees the next', () => {
  // Two Officers beyond each other's contact reach: each seat owns its own one-pass eligibility.
  const round = createPvPRound({ p1: 'officer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  s.player.x = 430; s.player.facing = 1; s.worker.x = 1330; s.worker.facing = -1;
  const b: Branch = { round, s, me: s.player, other: s.worker, seat: 'p1' };
  chord(b);
  // The clip recovers before the folder is consumed; the cap still refuses the second.
  finish(b);
  assert.ok(folderLive(s, 'p1'), 'the first folder is still live after the clip');
  assert.deepEqual(round.folderOf('p1'), { available: false, live: true });
  assert.equal(round.requestFolder('p1'), false, 'the second throw is refused while the first flies');
  assert.equal(s.folder.active.length, 1);
  // The other seat owns its own eligibility and its own pass.
  assert.deepEqual(round.folderOf('p2'), { available: true, live: false });
  assert.equal(round.requestFolder('p2'), true, 'the other seat throws independently');
  assert.equal(folderLive(s, 'p2'), null, 'the second seat waits for its own release boundary');
  for (let i = 0; i < 40 && !folderLive(s, 'p2'); i++) step(b, idleFightInput());
  assert.ok(folderLive(s, 'p2'), 'the second seat releases its own folder');
  assert.equal(s.folder.active.length, 2, 'both seats may hold one live folder each');
  assert.deepEqual(round.folderOf('p2'), { available: false, live: true });
  // The expired first pass frees its own seat again, independently of the other pass.
  for (let i = 0; i < 240 && folderLive(s, 'p1'); i++) step(b, idleFightInput());
  assert.equal(folderLive(s, 'p1'), null);
  assert.deepEqual(round.folderOf('p1'), { available: true, live: false });
  assert.equal(round.requestFolder('p1'), true, 'the seat throws again once its folder is consumed');
  round.dispose();
});

test('the gun magazine and the dog cadence stay untouched by the throw', () => {
  const b = branch('p1', 700);
  const ammo = b.s.shot.ammo.player;
  const shotReady = b.s.cooldowns.shot.player;
  const dogReady = b.s.cooldowns.dogSummon.player;
  chord(b);
  finish(b);
  assert.equal(b.s.shot.ammo.player, ammo, 'the folder spends no cartridge');
  assert.equal(b.s.cooldowns.shot.player, shotReady, 'the folder starts no shot cooldown');
  assert.equal(b.s.cooldowns.dogSummon.player, dogReady, 'the folder starts no dog cooldown');
  // The spent Receiver still answers its own specials once the throw clip is done.
  assert.equal(b.round.requestShot('p1'), true, 'the loaded gun still fires after the throw');
  b.round.dispose();
  const dog = branch('p1', 700);
  chord(dog);
  finish(dog);
  assert.equal(dog.round.requestDogSummon('p1'), true, 'the call is still available after the throw');
  dog.round.dispose();
});

test('facing, pause/hitstop and an in-flight restore keep one forward pass', () => {
  // The launch facing fixes the pass; a mid-flight side change never re-aims it.
  const mirrored = branch('p2', 700);
  chord(mirrored);
  for (let i = 0; i < 30; i++) step(mirrored, idleFightInput());
  const launched = folderLive(mirrored.s, 'p2')!;
  const facing = launched.facing, x = launched.x;
  mirrored.me.facing = 1 as 1 | -1;
  for (let i = 0; i < 3; i++) step(mirrored, idleFightInput());
  assert.equal(launched.facing, facing, 'the pass keeps its launch facing');
  assert.ok(launched.x < x, 'the mirrored pass keeps travelling forward');
  mirrored.round.dispose();

  // Pause freezes the flight; resume continues the same execution.
  const paused = branch('p1', 700);
  chord(paused);
  for (let i = 0; i < 30; i++) step(paused, idleFightInput());
  const frozenX = folderLive(paused.s, 'p1')!.x, frozenAge = folderLive(paused.s, 'p1')!.age;
  paused.s.phase = 'paused';
  for (let i = 0; i < 40; i++) paused.round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(folderLive(paused.s, 'p1')!.x, frozenX, 'pause freezes the folder');
  assert.equal(folderLive(paused.s, 'p1')!.age, frozenAge, 'pause freezes its age');
  paused.s.phase = 'fighting';
  for (let i = 0; i < 5; i++) step(paused, idleFightInput());
  assert.ok(folderLive(paused.s, 'p1')!.x > frozenX, 'the resumed folder continues from the same spot');
  paused.round.dispose();

  // Hitstop holds the folder and the model clock together.
  const stopped = branch('p1', 700);
  chord(stopped);
  for (let i = 0; i < 30; i++) step(stopped, idleFightInput());
  stopped.s.hitstop = 0.2;
  const stopX = folderLive(stopped.s, 'p1')!.x, stopAge = folderLive(stopped.s, 'p1')!.age;
  step(stopped, idleFightInput());
  assert.equal(folderLive(stopped.s, 'p1')!.x, stopX, 'hitstop freezes the folder');
  assert.equal(folderLive(stopped.s, 'p1')!.age, stopAge);
  stopped.round.dispose();

  // A saved moment inside the flight keeps the same pass and lands exactly once.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 1130; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of [frame(forward, [direction(forward)]), frame({}, [direction({})]), frame(forward, [direction(forward)]), frame({}, [press('light')])]) session.stepFrame(sample);
  for (let i = 0; i < 30; i++) session.stepFrame(idleFightInput());
  const saved = folderLive(state, 'p1')!;
  assert.ok(saved.age > 0);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.folder.active.length, 1, 'the file keeps the flying folder');
  assert.ok(Math.abs(snapshot.state.folder.active[0]!.x - saved.x) < 1e-6);
  assert.ok(Math.abs(snapshot.state.folder.active[0]!.age - saved.age) < 1e-6);
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  let hits = 0;
  for (let i = 0; i < 200; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'folder').length;
    if (!folderLive(restored, 'p1') && i > 20) break;
  }
  assert.equal(hits, 1, 'the restored pass lands exactly once');
  assert.equal(restored.worker.hp, restored.worker.maxHp - 18);
  session.dispose();
});

test('a pre-release interruption cancels the throw without a folder or a spend', () => {
  const b = branch('p1', 700);
  chord(b);
  step(b, idleFightInput());
  assert.ok(b.s.folder.pending.player, 'the window is armed before the boundary');
  // A real interruption shape: the reaction clears the action while the stun holds.
  b.me.action = null; b.me.stun = 0.3; b.me.reaction = 'light';
  const events = step(b, idleFightInput());
  const cancelled = events.find(event => event.type === 'folder' && event.folder?.phase === 'cancel');
  assert.equal(cancelled?.folder?.reason, 'interrupted', 'the disarmed window reports the interruption');
  assert.equal(b.s.folder.pending.player, null);
  assert.equal(b.s.folder.active.length, 0, 'no folder spawns');
  b.round.dispose();
  // A replaced execution disarms the window too: the same seat starting another
  // granted action before the boundary spends nothing.
  const replaced = branch('p1', 700);
  chord(replaced);
  step(replaced, idleFightInput());
  assert.ok(replaced.s.folder.pending.player);
  replaced.me.action = null;
  replaced.me.action = { kind: 'baton', time: 0, connected: false, exec: 99 };
  const events2 = step(replaced, idleFightInput());
  assert.equal(events2.find(event => event.type === 'folder' && event.folder?.phase === 'cancel')?.folder?.reason, 'replaced');
  assert.equal(replaced.s.folder.active.length, 0);
  replaced.round.dispose();
});

test('a folder released on the hitstop step waits for the thaw before it lands', () => {
  // Two-human Officer vs Boxer at 140 px (#746): the Boxer's jab lands exactly on
  // the folder release step and opens the hitstop. The age-zero pass overlaps the
  // Boxer during the freeze and must not resolve there; the resumed simulation
  // lands it once on the first eligible thawed step.
  const probe = branch('p1', 140);
  chord(probe);
  let release = -1;
  for (let i = 0; i < 120 && release < 0; i++) {
    if (step(probe, idleFightInput()).some(event => event.type === 'folder' && event.folder?.phase === 'release')) release = i;
  }
  probe.round.dispose();
  assert.ok(release >= 0, 'the probe finds the folder release step');

  const b = branch('p1', 140);
  const boxerHp = b.other.hp, officerHp = b.me.hp;
  // The Boxer presses Light so the jab contact lands exactly on the release step:
  // the probe measured the release 10 fixed steps after the jab's press, counted
  // like the probe, from the step after the chord.
  chord(b);
  let jabbed = false, released = -1, jabLanded = -1;
  for (let i = 0; i < 120 && released < 0; i++) {
    const boxer = !jabbed && i === release - 10 ? (jabbed = true, frame({}, [press('light')])) : idleFightInput();
    const events = step(b, idleFightInput(), boxer);
    if (events.some(event => event.type === 'folder' && event.folder?.phase === 'release')) released = i;
    if (events.some(event => event.type === 'hit' && event.target === 'player')) jabLanded = i;
  }
  assert.ok(released >= 0, 'the folder releases on its boundary');
  assert.equal(jabLanded, released, 'the jab contact lands on the very release step');
  const pass = folderLive(b.s, 'p1');
  assert.ok(pass, 'the release spawned the live pass');
  assert.equal(pass!.age, 0, 'the pass is age zero when the fight freezes');
  assert.ok(b.s.hitstop > 0, 'the simultaneous contact opened the hitstop');
  assert.ok(b.me.hp < officerHp, 'the jab cost the Officer health');
  assert.equal(b.other.hp, boxerHp, 'the Boxer is still untouched');

  const frozenTime = b.s.time;
  let frozenSteps = 0;
  for (let i = 0; i < 60 && b.s.hitstop > 0; i++) {
    const events = step(b, idleFightInput(), idleFightInput());
    frozenSteps++;
    assert.equal(b.s.time, frozenTime, 'the fight time stays frozen');
    assert.equal(b.other.hp, boxerHp, 'the frozen pass takes no Boxer health');
    assert.ok(!events.some(event => event.type === 'folder' && (event.folder?.phase === 'contact' || event.folder?.phase === 'expire')),
      'no folder contact or expiry event during the hitstop');
    assert.equal(events.filter(event => event.type === 'hit').length, 0, 'no hit event during the hitstop');
    const live = folderLive(b.s, 'p1')!;
    assert.ok(live, 'the pass stays live through the freeze');
    assert.equal(live.age, 0, 'the age-zero pass does not age on the frozen clock');
    assert.equal(live.x, pass!.x, 'the frozen pass does not move');
  }
  assert.ok(frozenSteps > 0, 'the hitstop actually held frozen steps');

  // The first eligible thawed step resolves the waiting pass once: the idle Boxer
  // still overlaps the sweep, so the contact lands with the catalog damage.
  const thaw = step(b, idleFightInput(), idleFightInput());
  const contacts = thaw.filter(event => event.type === 'folder' && event.folder?.phase === 'contact');
  assert.equal(contacts.length, 1, 'the resumed simulation lands the waiting pass once');
  assert.equal(contacts[0]!.folder?.outcome, 'hit');
  assert.equal(b.other.hp, boxerHp - 18, 'the thawed pass costs the catalog damage');
  assert.equal(folderLive(b.s, 'p1'), null, 'the contact consumes the pass');
  b.round.dispose();
});

test('the throw draws the approved windup, release and recover keys of one registered set', () => {
  const b = branch('p1', 700);
  chord(b);
  const samples: { time: number; pose: number }[] = [];
  for (let i = 0; i < 60 && b.me.action !== null; i++) {
    const action = b.me.action;
    if (action) {
      const live = celAt('folder', action.time);
      const draw = fighterSprites(b.me, false, manifest, b.s.time, b.s.ending, false, false, undefined, undefined, moves, 'officer')[0]!;
      assert.equal(draw.category, 'officerLight', 'the whole throw draws the approved light set');
      assert.equal(draw.index, live.cel.pose, 'the drawn key follows the live cel');
      if (!samples.some(sample => sample.pose === live.cel.pose)) samples.push({ time: action.time, pose: live.cel.pose });
    }
    step(b, idleFightInput());
  }
  assert.deepEqual(samples.map(sample => sample.pose), [3, 4, 2], 'windup, release and recover are the three approved keys');
  // The full hurt envelope of each drawn key is the measured light-set silhouette.
  for (const sample of samples) {
    b.me.action = { kind: 'folder', time: sample.time, connected: false, exec: 1 };
    const hurt = fighterGeometryOf(b.me);
    assert.deepEqual(hurt, combatData.geometry.officerLight[sample.pose]);
  }
  b.me.action = null;
  b.round.dispose();
});

/** The officer's live hurt boxes through the shared resolver, mapped back to the registered local frame. */
function fighterGeometryOf(f: Fight['player']) {
  const round = (value: number): number => Math.round(value * 1e6) / 1e6;
  return fighterGeometry(f, false, moves, 'officer', FIGHTERS).hurt.map(box => f.facing === 1
    ? { left: round(box.left - f.x), right: round(box.right - f.x), bottom: round(box.bottom), top: round(box.top) }
    : { left: round(f.x - box.right), right: round(f.x - box.left), bottom: round(box.bottom), top: round(box.top) });
}

test('the production officer policy opens the folder band and keeps the shot, shepherd, lunge and close routes', () => {
  const cpu = (): { round: PvPRound; s: Fight } => {
    const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
    round.start();
    const s = round.state as unknown as Fight;
    for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    assert.equal(s.phase, 'fighting');
    s.shot.ammo.worker = 0;
    s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
    return { round, s };
  };
  const startAt = (round: PvPRound, s: Fight): string | null => {
    for (let i = 0; i < 900; i++) {
      round.stepCpuRound(idleFightInput());
      if (s.worker.action) return s.worker.action.kind;
    }
    return null;
  };
  // Beyond the lunge the spent specials open the approved throw, not a forever walk.
  const band = cpu();
  band.s.player.x = 500; band.s.player.facing = 1; band.s.worker.x = 1200; band.s.worker.facing = -1;
  assert.equal(startAt(band.round, band.s), 'folder', 'the policy starts the folder from the band beyond the lunge without an injection');
  band.round.dispose();
  // The lunge band keeps its own choice.
  const lunge = cpu();
  lunge.s.player.x = 700; lunge.s.player.facing = 1; lunge.s.worker.x = 1320; lunge.s.worker.facing = -1;
  assert.equal(startAt(lunge.round, lunge.s), 'batonLunge', 'the lunge band still chooses the lunge');
  lunge.round.dispose();
  // A loaded gun still owns the shot at the same distance.
  const gun = cpu();
  gun.s.shot.ammo.worker = 6;
  gun.s.player.x = 500; gun.s.player.facing = 1; gun.s.worker.x = 1200; gun.s.worker.facing = -1;
  assert.equal(startAt(gun.round, gun.s), 'shot', 'the loaded gun keeps its priority');
  gun.round.dispose();
  // The close kit still answers inside its own reach.
  const close = cpu();
  close.s.player.x = 1000; close.s.player.facing = 1; close.s.worker.x = 1320; close.s.worker.facing = -1;
  const closeKind = startAt(close.round, close.s);
  assert.ok(closeKind && ['batonUpperStand', 'officerLeadKick', 'lightLeft', 'lightRight', 'baton', 'officerRearKick', 'batonLunge'].includes(closeKind), `the close kit still answers (${closeKind})`);
  assert.notEqual(closeKind, 'folder', 'the close bands never throw the folder');
  close.round.dispose();
});

test('a fixed-step CPU Versus and Story route resolve the policy-started folder contact', () => {
  // Supported CPU Versus: the named officer policy throws and the folder lands once.
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  s.player.x = 500; s.player.facing = 1; s.worker.x = 1200; s.worker.facing = -1;
  s.shot.ammo.worker = 0;
  s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const hp = s.player.hp;
  let started = false, hits = 0;
  for (let i = 0; i < 900; i++) {
    round.stepCpuRound(idleFightInput());
    if (s.worker.action?.kind === 'folder') started = true;
    hits += (s.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'folder').length;
    if (started && s.folder.active.length === 0 && hits > 0) break;
  }
  assert.equal(started, true, 'the CPU Versus policy started the folder');
  assert.equal(hits, 1, 'the folder landed exactly one contact');
  assert.equal(s.player.hp, hp - 18);
  round.dispose();

  // The real Story session (human Boxer against the named AI Officer) resolves the same way.
  const story = createFightState('warmup', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  story.phase = 'fighting'; story.countdown = 0;
  story.player.x = 500; story.player.facing = 1; story.worker.x = 1200; story.worker.facing = -1;
  story.shot.ammo.worker = 0; story.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const session = new FightSession('warmup', false, story, undefined, undefined, FIGHTERS);
  const storyHp = story.player.hp;
  let storyStarted = false, storyHits = 0;
  for (let i = 0; i < 900; i++) {
    session.stepFrame(idleFightInput());
    if (story.worker.action?.kind === 'folder') storyStarted = true;
    storyHits += (story.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'folder').length;
    if (storyStarted && story.folder.active.length === 0 && storyHits > 0) break;
  }
  assert.equal(storyStarted, true, 'the Story policy started the folder without an injection');
  assert.equal(storyHits, 1);
  assert.equal(story.player.hp, storyHp - 18);
  session.dispose();
});
