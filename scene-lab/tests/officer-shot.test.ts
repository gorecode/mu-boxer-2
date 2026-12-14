import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { defineFighterRegistry, FIGHTERS, fighterAttackGrants, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { dogCallTiming, difficultyProfiles } from '../src/fight/difficulty.ts';
import { copyTraining, stepFight, type Fight, type FightEvent } from '../src/fight/model.ts';
import { createFightState, legacyMatch, idleInput } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { resetShotState, shotHitDamage } from '../src/fight/shot.ts';
import { resetCooldownState } from '../src/fight/cooldowns.ts';
import { stageFreePracticeMarks } from '../src/fight/training-controls.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { moves } from '../src/fight/moves.ts';
import { parseMovesProfile, serializeMovesProfile, ProfileError } from '../src/fight/profile.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import type { DirectionFrame, InputEvent, MatchConfig } from '../src/fight/types.ts';
import { directionFrame } from '../src/fight/state.ts';

const idle = (): FightInput => idleFightInput();

/**
 * The owned, art-complete fixture of the shot (#520): the Officer's control family and
 * measured geometry with only the shot granted. The production descriptor now carries
 * the same grant together with the walk (#521); this narrower fixture keeps the pure
 * shot contract readable without the walk interplay.
 */
const ARMED_OFFICER: FighterDescriptor = {
  id: 'armedOfficer',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [730, 590] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, reactions: 'idle' },
  commands: [],
  grants: ['shot'],
  policy: 'officer',
  getup: 'natural',
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
};
const fixtureRegistry = (): FighterRegistry =>
  defineFighterRegistry([ARMED_OFFICER, FIGHTERS.descriptor('boxer') as FighterDescriptor]);
const fixtureTraining = (): { session: FightSession; s: Fight } => {
  const match = legacyMatch();
  match.p1 = 'armedOfficer';
  match.p2 = 'boxer';
  const registry = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  return { session, s };
};

const slot = (s: Fight, seat: 'p1' | 'p2'): Fight['player'] => (seat === 'p1' ? s.player : s.worker) as Fight['player'];
const holdBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const holdDown = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: false } });

/** Starts the round and steps past the countdown; the returned state is the mutable test fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  const step = (): void => round.p2Controller === 'ai' ? round.stepCpuRound(idle()) : round.stepFrame({ p1: idle(), p2: idle() });
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) step();
  assert.equal(s.phase, 'fighting');
  return s;
}
/** Steps the round (matching its controller) until the predicate sees the per-step event list. */
function stepUntil(round: PvPRound, want: (events: FightEvent[]) => boolean, max = 90,
  frames?: { p1?: FightInput; p2?: FightInput }): { index: number; events: FightEvent[] } {
  const step = (): void => {
    if (round.p2Controller === 'ai') round.stepCpuRound(frames?.p1 ?? idle());
    else round.stepFrame({ p1: frames?.p1 ?? idle(), p2: frames?.p2 ?? idle() });
  };
  for (let i = 1; i <= max; i++) {
    step();
    const events = (round.state as unknown as Fight).events as FightEvent[];
    if (want(events)) return { index: i, events };
  }
  return assert.fail('the expected step never came');
}
/** Requests the shot from `seat` and returns the release step index and the events of that very step. */
function fireAndRelease(round: PvPRound, seat: 'p1' | 'p2', frames?: { p1?: FightInput; p2?: FightInput }): { index: number; events: FightEvent[] } {
  assert.equal(round.requestShot(seat), true, `the shot request of ${seat} must start`);
  return stepUntil(round, events => events.some(event => event.type === 'shot'), 90, frames);
}

test('the shot is one authored clip, one release boundary and one validated tuning section', () => {
  const tuning = combatData.shot;
  const move = combatData.moves.shot;
  const windup = move.cels.slice(0, move.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  assert.ok(Math.abs(windup - tuning.release) < 1e-9, 'the clip windup is the release boundary');
  assert.equal(tuning.release, 0.19, 'the pinned registration fires at 190 ms');
  const total = move.cels.reduce((sum, cel) => sum + cel.duration, 0);
  assert.ok(Math.abs(total - 0.33) < 1e-9, 'the pinned registration holsters at 330 ms');
  assert.equal(tuning.range, 600, 'one authored forward range from the muzzle');
  assert.equal(tuning.magazine, 6, 'six cartridges per seat per round');
  assert.equal(tuning.hitShare, 0.25);
  assert.equal('blockedShareOfHit' in tuning, false, 'a guarded shot keeps no chip share: it breaks the guard outright (#642)');
  assert.equal(combatData.cooldowns.shot, 2.2, 'the shared shot cooldown ships the #645 playtest value');
  assert.equal('cpuCooldown' in tuning, false, 'the CPU-only pacing is replaced by the shared rule (#641)');
  // The muzzle derives from the pinned shot-b registration (anchor [364,570], muzzle
  // [188,139] on the b-shot cel, actor scale 1.07, facing left).
  assert.ok(Math.abs(tuning.muzzle.ahead - (364 - 188) * 1.07) < 1e-9);
  assert.ok(Math.abs(tuning.muzzle.height - (570 - 139) * 1.07) < 1e-9);
  assert.equal(move.level, 'high', 'the horizontal shot reads standing guard');
  for (const cel of move.cels) assert.deepEqual(cel.hit, [], 'the ranged active cel carries no melee strike zone');
  // The approved shot B clip: the three exact keys play draw, raise, aim, release,
  // lower and holster exactly as the registration times them (#521).
  assert.deepEqual(move.cels.map(cel => cel.pose), [8, 9, 10, 10, 9, 8], 'the cels reference the three approved keys');
  for (const cel of move.cels) assert.ok(cel.hurt.length >= 3, 'every shot phase carries its measured hurt envelope');
  // The downward aim (#522) shares the boundary, the range, the shares, the magazine
  // and the cadence, and its own clip reuses B's draw and holster keys around the
  // approved down-aim key at the authored muzzle.
  const down = combatData.shot.down;
  const downMove = combatData.moves.shotDown;
  const downWindup = downMove.cels.slice(0, downMove.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  assert.ok(Math.abs(downWindup - down.release) < 1e-9, 'the down clip windup is its release boundary');
  assert.equal(down.release, tuning.release, 'the downward aim shares B\'s release boundary');
  assert.equal(down.slope, 0.85, 'the preview down slope ships in the catalog');
  assert.ok(Math.abs(down.muzzle.ahead - (364 - 205) * 1.07) < 1e-9);
  assert.ok(Math.abs(down.muzzle.height - (570 - 273) * 1.07) < 1e-9);
  assert.deepEqual(downMove.cels.map(cel => cel.pose), [8, 9, 19, 19, 9, 8], 'the down cels reuse B\'s draw and holster keys around the approved down-aim key');
  for (const cel of downMove.cels) assert.deepEqual(cel.hit, [], 'the ranged active cel carries no melee strike zone');
  assert.deepEqual(combatData.geometry.officerShotDown.length, 1, 'one measured envelope for the down-aim key');
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'], 'the production Officer owns the walk, the guards, both shots, the dog call, the baton pair, the uppercut, both lights, the crouch kick and the grounded sweep (#521, #569, #599, #522, #654, #651, #675, #680, #681)');
  assert.deepEqual(fighterAttackGrants('officer', FIGHTERS), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  const gate = new AbilityGate();
  assert.equal(gate.allows(createFightState(), 'p1', 'shot'), false, 'the default lineup sits the Boxer, who owns no shot');
});

test('the availability query names grant, stance and magazine through the session boundary', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  assert.deepEqual(round.shotOf('p1'), { ammo: 6, available: true }, 'the armed fixture seat may fire');
  assert.deepEqual(round.shotOf('p2'), { ammo: 6, available: false }, 'the boxer owns no shot');
  slot(s, 'p1').blocking = true;
  assert.equal(round.shotOf('p1').available, false, 'a blocking shooter is refused');
  slot(s, 'p1').blocking = false;
  slot(s, 'p1').crouch = true;
  assert.equal(round.shotOf('p1').available, false, 'a crouching shooter is refused');
  slot(s, 'p1').crouch = false;
  slot(s, 'p1').y = 10;
  assert.equal(round.shotOf('p1').available, false, 'an airborne shooter is refused');
  slot(s, 'p1').y = 0;
  s.shot.ammo.player = 0;
  assert.deepEqual(round.shotOf('p1'), { ammo: 0, available: false }, 'the empty magazine is unavailable through the common gate');
  assert.equal(round.requestShot('p1'), false, 'the refused request spends nothing');
  assert.equal(slot(s, 'p1').action, null, 'a refused request starts no action');
  round.dispose();
});

test('a clean hit takes 25% of the target max health from either seat and facing', () => {
  // Seat p1 shooting right at the opening positions.
  const right = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const sr = begin(right);
  const release = fireAndRelease(right, 'p1');
  assert.ok(release.index >= 20 && release.index <= 26, 'the release lands at the 190 ms boundary of fixed steps');
  const shotEvent = release.events.find(event => event.type === 'shot')!;
  assert.deepEqual(shotEvent.shot, { phase: 'release', owner: 'player', outcome: 'hit', ammo: 5, kind: 'shot', facing: 1 });
  assert.equal(shotEvent.target, 'player');
  assert.equal(sr.worker.hp, 150, '200 max health lose exactly 50');
  assert.equal(sr.shot.ammo.player, 5);
  const hit = release.events.find(event => event.type === 'hit')!;
  assert.equal(hit.attack, 'shot');
  assert.equal(hit.power, 50);
  assert.equal(hit.target, 'worker');
  assert.deepEqual(sr.player.action && sr.player.action.contacts, [0], 'the delivering execution carries its contact');
  assert.equal(sr.player.action && sr.player.action.result, 'hit');
  right.dispose();

  // Seat p2 shooting left in a two-human round.
  const left = createPvPRound({ p1: 'boxer', p2: 'armedOfficer' }, fixtureRegistry());
  const sl = begin(left);
  const releaseLeft = fireAndRelease(left, 'p2');
  const shotEventLeft = releaseLeft.events.find(event => event.type === 'shot')!;
  assert.deepEqual(shotEventLeft.shot, { phase: 'release', owner: 'worker', outcome: 'hit', ammo: 5, kind: 'shot', facing: -1 });
  assert.equal(sl.player.hp, 150, 'the mirrored seat applies the same share');
  assert.ok(shotEventLeft.x < sl.worker.x, 'the muzzle sits ahead of the left-facing shooter');
  left.dispose();
});

test('a facing guard breaks outright with zero HP damage (#642)', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, events => events.some(event => event.type === 'break'), 90, { p2: holdBlock() });
  assert.equal(s.worker.hp, 200, 'a full meter takes no chip: the HP stands');
  assert.equal(s.shot.ammo.player, 5, 'a guarded release still spends the cartridge');
  const breaking = release.events.find(event => event.type === 'break')!;
  assert.equal(breaking.attack, 'shot');
  assert.equal(breaking.power, 0, 'the break feedback carries no damage number');
  assert.equal(s.p2.blocked, 1, 'the block feedback counter counts the shot');
  assert.equal(s.worker.blocking, false, 'the guard is open');
  assert.equal(s.worker.guard, 0, 'the meter emptied with the break');
  assert.ok(s.worker.stun > 0, 'the break stuns through the shared defense');
  assert.equal(s.worker.reaction, 'heavy', 'the ordinary break reaction');
  assert.equal(release.events.some(event => event.type === 'hit' || event.type === 'block'), false, 'no chip pass and no held-guard feedback');
  round.dispose();
});

test('a guarded shot breaks a full meter the same as an empty one, and the next shot flies clean (#642)', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  s.worker.guard = 100;
  assert.equal(round.requestShot('p1'), true);
  stepUntil(round, events => events.some(event => event.type === 'break'), 90, { p2: holdBlock() });
  assert.equal(s.worker.hp, 200, 'the full meter broke for no HP');
  assert.equal(s.worker.blocking, false);
  // The guard is gone: the fixture keeps the broken target defenseless through the
  // whole shared wait (the tuned cadence now outlasts the break stun, so a live
  // defender re-guards before the next shot — that window is the #645 contract),
  // and the next shot at the held-down target flies clean for the full share.
  for (let i = 1; i <= 300 && !round.shotOf('p1').available; i++) {
    s.worker.stun = Math.max(s.worker.stun, 2);
    round.stepFrame({ p1: idle(), p2: holdBlock() });
  }
  assert.equal(round.requestShot('p1'), true);
  const clean = stepUntil(round, events => events.some(event => event.type === 'shot'), 90, { p2: holdBlock() });
  assert.equal(clean.events.find(event => event.type === 'shot')!.shot!.outcome, 'hit');
  assert.equal(s.worker.hp, 150, '200 − 50: no guard left to stop the next shot');
  round.dispose();
});

test('a guarded opening leaves a real free window before the next possible release (#645)', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  stepUntil(round, events => events.some(event => event.type === 'break'), 90, { p2: holdBlock() });
  assert.ok(s.worker.stun > 0, 'the break reaction stuns through the shared defense');
  // The defender acts again at s.time + stun; the shooter may only start the next
  // clip when the seat's tuned wait expires. The free window is the difference —
  // at the retuned cadence it at least matches the break reaction itself, so a
  // guarded opening cannot lock the target into an endless covered cycle (#645).
  const window = s.cooldowns.shot.player - (s.time + s.worker.stun);
  assert.ok(window >= s.worker.stun, `the defender owns ${window.toFixed(2)} s before the next release may even start`);
  round.dispose();
});

test('a grounded crouch clears the horizontal shot', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, events => events.some(event => event.type === 'shot'), 90, { p2: holdDown() });
  const shotEvent = release.events.find(event => event.type === 'shot')!;
  assert.equal(shotEvent.shot!.outcome, 'miss', 'the ray passes above the crouch envelope');
  assert.equal(s.worker.hp, 200, 'a geometrically missed opponent takes nothing');
  assert.equal(s.shot.ammo.player, 5, 'the miss still spends the cartridge');
  assert.equal(release.events.some(event => event.type === 'hit' || event.type === 'block'), false);
  round.dispose();
});

test('the authored range binds the query: just inside hits, just outside misses', () => {
  const tuning = combatData.shot;
  // The muzzle height only meets the standing head box: its mirrored world edge is x − 50.
  const edge = 430 + tuning.muzzle.ahead + tuning.range + 50;
  const inside = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const si = begin(inside);
  slot(si, 'p2').x = edge - 1;
  assert.equal(inside.requestShot('p1'), true);
  const hitRelease = stepUntil(inside, events => events.some(event => event.type === 'shot'));
  assert.equal(hitRelease.events.find(event => event.type === 'shot')!.shot!.outcome, 'hit');
  assert.equal(si.worker.hp, 150);
  inside.dispose();

  const outside = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const so = begin(outside);
  slot(so, 'p2').x = edge + 1;
  assert.equal(outside.requestShot('p1'), true);
  const missRelease = stepUntil(outside, events => events.some(event => event.type === 'shot'));
  assert.equal(missRelease.events.find(event => event.type === 'shot')!.shot!.outcome, 'miss');
  assert.equal(so.worker.hp, 200);
  outside.dispose();
});

test('an invulnerable or downed opponent is not touched, behind the muzzle is out of reach', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  s.worker.invulnerable = 0.5;
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, events => events.some(event => event.type === 'shot'));
  assert.equal(release.events.find(event => event.type === 'shot')!.shot!.outcome, 'miss', 'the invulnerability window skips the contact');
  assert.equal(s.worker.hp, 200);
  round.dispose();

  const turned = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const st = begin(turned);
  st.worker.stun = 0.5;
  st.worker.reaction = 'down';
  assert.equal(turned.requestShot('p1'), true);
  const downedRelease = stepUntil(turned, events => events.some(event => event.type === 'shot'));
  assert.equal(downedRelease.events.find(event => event.type === 'shot')!.shot!.outcome, 'miss', 'a downed body takes no shot');
  assert.equal(st.worker.hp, 200);
  turned.dispose();

  const behind = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const sb = begin(behind);
  slot(sb, 'p2').x = 250;
  sb.worker.facing = 1;
  assert.equal(behind.requestShot('p1'), true);
  const behindRelease = stepUntil(behind, events => events.some(event => event.type === 'shot'));
  assert.equal(behindRelease.events.find(event => event.type === 'shot')!.shot!.outcome, 'miss', 'the query never reaches behind the muzzle');
  behind.dispose();
});

test('a guarded shot at low HP breaks the guard and never KOes (#642)', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  s.worker.hp = 20;
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, events => events.some(event => event.type === 'break'), 90, { p2: holdBlock() });
  assert.equal(s.worker.hp, 20, 'the guard break leaves the last 20 standing');
  assert.equal(round.outcome(), null, 'a guarded shot cannot finish the round');
  assert.equal(release.events.some(event => event.type === 'block' || event.type === 'hit'), false, 'no damage path rides on the break');
  for (let i = 0; i < 120; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(round.outcome(), null, 'the round keeps running past the break');
  round.dispose();
});

test('practice keeps its health floor against a lethal shot', () => {
  const { session, s } = fixtureTraining();
  s.worker.hp = 1;
  assert.equal(session.requestShot('p1'), true);
  stepUntil(sessionRound(session), events => events.some(event => event.type === 'shot'));
  assert.equal(s.worker.hp, 1, 'the training floor keeps the dummy at one');
  const firstHit = s.training.firstHit;
  session.dispose();
  assert.equal(firstHit, true, 'the shot counts as a landed training contact');
});

/** The session-level step until helper for training fixtures: one p1 sample per step. */
function sessionRound(session: FightSession): PvPRound {
  const adapter = {
    get state() { return session.state; },
    get p2Controller() { return 'ai' as const; },
    stepCpuRound: (frame: FightInput): void => { session.stepFrame(frame); },
  };
  return adapter as unknown as PvPRound;
}

test('simultaneous releases resolve as one trade from the pre-application state', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'armedOfficer' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  assert.equal(round.requestShot('p2'), true);
  const trade = stepUntil(round, events => events.some(event => event.type === 'shot'));
  const releases = trade.events.filter(event => event.type === 'shot');
  assert.equal(releases.length, 2, 'both windows release on the same step');
  assert.deepEqual(releases.map(event => event.shot!.outcome), ['hit', 'hit'], 'both outcomes resolved before any damage applied');
  assert.equal(s.player.hp, 180, 'both contacts land: 240 − 60');
  assert.equal(s.worker.hp, 180);
  assert.deepEqual([s.shot.ammo.player, s.shot.ammo.worker], [5, 5]);
  round.dispose();
});

test('the release fires once, the action holsters at 330 ms and a miss emits the ordinary miss', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  s.worker.invulnerable = 999; // every release misses without killing the target
  assert.equal(round.requestShot('p1'), true);
  let releases = 0, missAt = -1, actionGone = -1;
  for (let i = 1; i <= 60; i++) {
    round.stepCpuRound(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
    if (missAt < 0 && (s.events as FightEvent[]).some(event => event.type === 'miss')) missAt = i;
    if (actionGone < 0 && !s.player.action) actionGone = i;
    assert.ok(releases <= 1, 'one shot burns one ammo even across multi-step aiming');
  }
  assert.equal(releases, 1);
  assert.equal(s.shot.ammo.player, 5);
  assert.ok(actionGone >= 38 && actionGone <= 42, `the action finishes at 330 ms (ended at step ${actionGone})`);
  assert.ok(missAt > 0 && missAt <= actionGone, 'the miss event rides the action completion');
  round.dispose();
});

test('hitstop suspends the release clock and the boundary fires once afterwards', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  s.player.stop = 0.25; // a real contact leaves exactly this freeze behind
  for (let i = 1; i <= 23; i++) round.stepCpuRound(idle());
  assert.equal((s.events as FightEvent[]).some(event => event.type === 'shot') || s.shot.ammo.player < 6, false,
    'the frozen clock never reaches the boundary');
  assert.equal(s.shot.ammo.player, 6, 'no spend before the release');
  let releases = 0;
  for (let i = 1; i <= 40 && releases === 0; i++) {
    round.stepCpuRound(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 1);
  assert.equal(s.shot.ammo.player, 5);
  for (let i = 1; i <= 20; i++) round.stepCpuRound(idle());
  assert.equal(s.shot.ammo.player, 5, 'the suspended window never double-fires');
  round.dispose();
});

test('pause suspends the release clock; resume completes the same single release', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  round.pause();
  for (let i = 1; i <= 40; i++) round.stepCpuRound(idle());
  assert.equal(s.shot.ammo.player, 6, 'a paused fight never reaches the boundary');
  round.resume();
  let releases = 0;
  for (let i = 1; i <= 40 && releases === 0; i++) {
    round.stepCpuRound(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 1);
  assert.equal(s.shot.ammo.player, 5);
  round.dispose();
});

test('an interrupted windup cancels the window and spends nothing', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  // What a landed hit leaves behind: the action cleared, the seat stunned and reacting.
  s.player.action = null;
  s.player.stun = 0.3;
  s.player.reaction = 'light';
  for (let i = 1; i <= 40; i++) round.stepCpuRound(idle());
  assert.equal(s.shot.ammo.player, 6, 'an interruption before release spends zero');
  assert.equal(s.worker.hp, 200);
  assert.equal(s.player.action, null, 'the dud action does not come back');
  round.dispose();
});

/** Training with the armed Officer on the AI dummy seat: the reported #575 scenario. */
const armedOfficerDummyTraining = (): { session: FightSession; s: Fight } => {
  const match = legacyMatch();
  match.p1 = 'boxer';
  match.p2 = 'armedOfficer';
  const registry = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  return { session, s };
};

test('a training dummy change disarms the pending shot of the cleared execution', () => {
  const { session, s } = armedOfficerDummyTraining();
  assert.equal(session.requestShot('p2'), true);
  for (let i = 1; i <= 10; i++) session.stepFrame(idle());
  const pending = s.shot.pending.worker;
  assert.ok(pending, 'the window is armed mid-aim');
  assert.equal(pending.exec, s.worker.action?.exec, 'the window names the aiming execution');
  session.training.setDummy('idle');
  assert.equal(s.worker.action, null, 'the standing dummy drops the aim pose');
  let releases = 0;
  for (let i = 1; i <= 45; i++) {
    session.stepFrame(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 0, 'the cleared pose never releases');
  assert.equal(s.shot.ammo.worker, 6, 'the cleared aim spends no cartridge');
  assert.equal(s.player.hp, 200, 'the boxer takes no delayed damage');
  assert.equal(s.shot.pending.worker, null, 'the stale window is gone');
  session.dispose();
});

test('switching after a release keeps the spent round and the completed damage', () => {
  const { session, s } = armedOfficerDummyTraining();
  assert.equal(session.requestShot('p2'), true);
  const release = stepUntil(sessionRound(session), events => events.some(event => event.type === 'shot'));
  assert.equal(release.events.find(event => event.type === 'shot')!.shot!.ammo, 5);
  assert.equal(s.player.hp, 150, 'the release landed its authored share');
  session.training.setDummy('idle');
  assert.equal(s.worker.action, null);
  let releases = 0;
  for (let i = 1; i <= 45; i++) {
    session.stepFrame(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 0, 'the dummy change adds no second release');
  assert.equal(s.shot.ammo.worker, 5, 'the spent cartridge stays spent');
  assert.equal(s.player.hp, 150, 'the landed damage stays');
  session.dispose();
});

test('replacing the arming execution disarms its window before the boundary', () => {
  const { session, s } = armedOfficerDummyTraining();
  assert.equal(session.requestShot('p2'), true);
  for (let i = 1; i <= 10; i++) session.stepFrame(idle());
  assert.ok(s.shot.pending.worker);
  // A different execution takes the seat over: the old window must not fire for it.
  s.worker.action = { kind: 'shot', time: 0.05, connected: false, exec: 9999 };
  for (let i = 1; i <= 45; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.worker, 6, 'the replaced execution spends nothing');
  assert.equal(s.player.hp, 200);
  assert.equal(s.shot.pending.worker, null);
  session.dispose();
});

test('pause suspends an intact windup and resume produces exactly one release', () => {
  const { session, s } = fixtureTraining();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 10; i++) session.stepFrame(idle());
  const action = s.player.action, pending = s.shot.pending.player;
  assert.ok(action && pending, 'the windup is intact and armed');
  session.pause();
  for (let i = 1; i <= 40; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.player, 6, 'a paused windup never spends');
  assert.equal(s.player.action, action, 'pause keeps the same execution');
  session.resume();
  let releases = 0;
  for (let i = 1; i <= 40; i++) {
    session.stepFrame(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 1, 'the resumed execution releases exactly once');
  assert.equal(s.shot.ammo.player, 5);
  assert.equal(s.worker.hp, 150);
  session.dispose();
});

test('the sixth shot fires and the seventh is refused through the gate', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  s.worker.invulnerable = 999; // misses keep the target alive for the whole magazine
  for (let shot = 1; shot <= 6; shot++) {
    // Each release arms the shared cooldown; the seat asks again once it expires.
    for (let i = 1; i <= 300 && !round.shotOf('p1').available; i++) round.stepCpuRound(idle());
    assert.deepEqual(round.shotOf('p1'), { ammo: 6 - shot + 1, available: true });
    assert.equal(round.requestShot('p1'), true, `shot ${shot} starts`);
    for (let i = 1; i <= 45; i++) round.stepCpuRound(idle());
    assert.equal(s.shot.ammo.player, 6 - shot, `shot ${shot} spent exactly one cartridge`);
    assert.equal(s.player.action, null, `shot ${shot} holstered before the next request`);
  }
  assert.deepEqual(round.shotOf('p1'), { ammo: 0, available: false }, 'the empty magazine is unavailable');
  assert.equal(round.requestShot('p1'), false, 'the seventh request is refused');
  assert.equal(s.player.action, null);
  assert.equal(s.shot.ammo.player, 0);
  assert.equal(s.worker.hp, 200);
  round.dispose();
});

test('independent magazines: one seat spending never touches the other', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'armedOfficer' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  for (let i = 1; i <= 45; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.deepEqual([s.shot.ammo.player, s.shot.ammo.worker], [5, 6]);
  for (let i = 1; i <= 60 && !round.shotOf('p2').available; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(round.requestShot('p2'), true, 'seat p2 still owns its full magazine');
  const release = stepUntil(round, events => events.some(event => event.type === 'shot'));
  assert.equal(release.events.find(event => event.type === 'shot')!.shot!.owner, 'worker');
  assert.deepEqual([s.shot.ammo.player, s.shot.ammo.worker], [5, 5]);
  assert.equal(s.player.hp, 240 - 60, 'seat p2 hit landed for the worker-vitals share');
  round.dispose();
});

test('a new round and the explicit practice reset refill the magazines', () => {
  const spent = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const ss = begin(spent);
  ss.worker.invulnerable = 999;
  assert.equal(spent.requestShot('p1'), true);
  for (let i = 1; i <= 45; i++) spent.stepCpuRound(idle());
  assert.equal(ss.shot.ammo.player, 5);
  spent.dispose();
  // A new round is a new world: full cartridges again.
  const fresh = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  assert.equal(fresh.shotOf('p1').ammo, 6, 'a new round is a new world with full cartridges');
  fresh.dispose();
  // The explicit practice round reset restores a mid-aim training magazine.
  const { session, s } = fixtureTraining();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 10; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.player, 6, 'the mid-aim moment has not spent yet');
  stageFreePracticeMarks(s, false);
  assert.deepEqual([s.shot.ammo.player, s.shot.ammo.worker], [6, 6], 'the practice reset refills both magazines');
  assert.equal(s.shot.pending.player, null);
  session.dispose();
});

test('a controller change and pause preserve the magazine', () => {
  const { session, s } = fixtureTraining();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 45; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.player, 5);
  session.pause();
  session.training.setDummy('guard');
  assert.equal(s.shot.ammo.player, 5, 'the dummy reset never refills a spent magazine');
  session.resume();
  assert.equal(s.shot.ammo.player, 5);
  session.dispose();
});

test('a moment saved before the release restores the armed window and fires exactly once', () => {
  const { session, s } = fixtureTraining();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 10; i++) session.stepFrame(idle());
  assert.ok(s.shot.pending.player, 'the window is armed mid-aim');
  const registry = fixtureRegistry();
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(session.state, { speed: 1, hitboxes: false }), { fighters: registry });
  assert.equal(snapshot.state.shot.ammo.player, 6, 'no spend happened before the boundary');
  const restored = restoreTrainingSnapshot(snapshot, registry);
  const rs = restored as unknown as Fight;
  assert.equal(rs.shot.ammo.player, 6, 'the restore neither refunds nor spends early');
  assert.equal(rs.shot.pending.player && rs.shot.pending.player.owner, 'player');
  assert.equal(rs.worker.hp, s.worker.hp);
  // The original world completes its one release.
  for (let i = 1; i <= 45; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.player, 5);
  assert.equal(s.worker.hp, 150);
  // The restored world completes exactly one release of its own — no refund, no duplicate.
  let restoredReleases = 0;
  for (let i = 1; i <= 45; i++) {
    stepFight(restored, idleInput(), 1 / 120);
    restoredReleases += rs.events.filter(event => event.type === 'shot').length;
  }
  assert.equal(restoredReleases, 1, 'the restored armed window fires exactly once');
  assert.equal(rs.shot.ammo.player, 5);
  assert.equal(rs.worker.hp, 150);
  session.dispose();
});

test('a moment saved after the release keeps the spent magazine without a duplicate', () => {
  const { session, s } = fixtureTraining();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 45; i++) session.stepFrame(idle());
  assert.equal(s.shot.ammo.player, 5);
  assert.equal(s.worker.hp, 150);
  const registry = fixtureRegistry();
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(session.state, { speed: 1, hitboxes: false }), { fighters: registry });
  const restored = restoreTrainingSnapshot(snapshot, registry);
  const rs = restored as unknown as Fight;
  assert.equal(rs.shot.ammo.player, 5, 'the spent cartridge stays spent');
  assert.equal(rs.shot.pending.player, null);
  assert.equal(rs.worker.hp, 150);
  let restoredReleases = 0;
  for (let i = 1; i <= 45; i++) {
    stepFight(restored, idleInput(), 1 / 120);
    restoredReleases += rs.events.filter(event => event.type === 'shot').length;
  }
  assert.equal(restoredReleases, 0, 'no duplicate release rides on the restore');
  assert.equal(rs.shot.ammo.player, 5, 'no refund appears after stepping');
  session.dispose();
});

test('a pre-shot moment file loads full and unarmed through the optional-field path', () => {
  const { session } = fixtureTraining();
  const registry = fixtureRegistry();
  const text = serializeTrainingSnapshot(session.state, { speed: 1, hitboxes: false });
  const legacy = JSON.parse(text) as Record<string, unknown>;
  const state = legacy.state as Record<string, unknown>;
  delete state.shot;
  const parsed = parseTrainingSnapshot(JSON.stringify(legacy), { fighters: registry });
  assert.deepEqual(parsed.state.shot, { ammo: { player: 6, worker: 6 }, pending: { player: null, worker: null } },
    'a file written before the shot loads full and unarmed');
  assert.deepEqual(parsed.state.cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 } },
    'a file written before the cooldowns loads every seat ready');
  const restored = restoreTrainingSnapshot(parsed, registry);
  assert.deepEqual((restored as unknown as Fight).shot, { ammo: { player: 6, worker: 6 }, pending: { player: null, worker: null } });
  assert.deepEqual((restored as unknown as Fight).cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 } });
  session.dispose();
});

test('a bad shot section rejects the whole moment file', () => {
  const { session } = fixtureTraining();
  const registry = fixtureRegistry();
  const text = serializeTrainingSnapshot(session.state, { speed: 1, hitboxes: false });
  const broken = JSON.parse(text) as { state: { shot: { ammo: { player: number } } } };
  broken.state.shot.ammo.player = 7;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(broken), { fighters: registry }),
    /Снимок: выстрел/, 'a cartridge count above the magazine rejects the file');
  session.dispose();
});

test('the CPU seat fires the same shares through the same gate', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'armedOfficer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  let releases = 0;
  // The tuned cadence (#645) spaces the releases: the budget rides past the four
  // spaced hits instead of sizing the drill to the old 1.1 s wait.
  for (let i = 0; i < 1400 && round.outcome() === null; i++) {
    round.stepCpuRound(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot' && event.shot!.owner === 'worker').length;
  }
  assert.ok(releases >= 4, `the policy emptied its reach window (${releases} releases)`);
  assert.deepEqual(round.outcome(), { winner: 'p2', reason: 'ko' }, 'four clean hits end the 200 hp seat');
  assert.equal(s.player.hp, 0);
  assert.equal(s.shot.ammo.player, 6, 'the human seat never spent');
  assert.ok(s.shot.ammo.worker < 6, 'the CPU magazine spent its own cartridges');
  round.dispose();
});

test('the production Officer fires through the same gate as any granted seat', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  const s = begin(round);
  assert.deepEqual(round.shotOf('p2'), { ammo: 6, available: true }, 'the campaign Officer owns the shot');
  assert.equal(round.requestShot('p1'), false, 'the Boxer seat still owns no shot');
  // The campaign CPU walks the boxer into his band and fires through the ordinary
  // request path; the cartridges spend exactly like the human seat's.
  const release = stepUntil(round, events => events.some(event => event.type === 'shot'), 600);
  const releaseEvent = release.events.find(event => event.type === 'shot')!;
  assert.equal(releaseEvent.shot!.owner, 'worker');
  assert.equal(s.shot.ammo.worker, 5, 'the CPU release spent one cartridge');
  round.dispose();
});

test('the paced CPU answers a steady crouch with the downward aim, and refuses a spent magazine and an ungranted seat', () => {
  const crouchRound = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  const crouched = begin(crouchRound);
  // Isolate the shot cadence: the dog call has its own coverage (#569).
  crouched.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  // The boxer holds a steady crouch: the high line never pays, so the Officer closes
  // in and the descending query answers the crouch where it reaches (#522).
  crouched.player.crouch = true;
  const aims = new Set<string>();
  for (let i = 0; i < 600 && aims.size === 0 && crouchRound.outcome() === null; i++) {
    crouchRound.stepCpuRound(holdDown());
    for (const event of (crouchRound.state as unknown as Fight).events as FightEvent[]) {
      if (event.type === 'shot') aims.add(event.shot!.kind);
    }
  }
  assert.deepEqual([...aims], ['shotDown'], 'a steady crouch draws only the downward fire');
  assert.ok(crouched.player.hp < crouched.player.maxHp, 'the descending shot reached the crouch');
  assert.ok(crouched.shot.ammo.worker < 6, 'the shared magazine paid the release');
  crouchRound.dispose();

  const spentRound = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  const spent = begin(spentRound);
  spent.shot.ammo.worker = 0;
  for (let i = 0; i < 300 && spentRound.outcome() === null; i++) spentRound.stepCpuRound(idle());
  assert.equal(spent.shot.ammo.worker, 0, 'a depleted CPU stops trying, not overdraws');
  assert.equal(spent.player.action?.kind ?? null, null);
  spentRound.dispose();

  const workerRound = createPvPRound({ p1: 'boxer', p2: 'worker', p2Controller: 'ai' });
  const workerSeat = begin(workerRound);
  for (let i = 0; i < 240 && workerRound.outcome() === null; i++) workerRound.stepCpuRound(idle());
  assert.equal((workerSeat.events as FightEvent[]).some(event => event.type === 'shot'), false, 'an ungranted CPU seat never invents the attack');
  workerRound.dispose();
});

test('the shared cooldown waits for the catalog setting between releases, for the CPU like for anyone', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  const s = begin(round);
  const releases: number[] = [];
  for (let i = 0; i < 1200 && round.outcome() === null; i++) {
    round.stepCpuRound(idle());
    if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot!.owner === 'worker')) releases.push(s.time);
  }
  assert.ok(releases.length >= 2, `the policy fires repeatedly (${releases.length})`);
  for (let i = 1; i < releases.length; i++) {
    assert.ok(releases[i]! - releases[i - 1]! >= combatData.cooldowns.shot - 1e-9,
      `the ${i}th release waits the shared cooldown: ${releases[i]! - releases[i - 1]!}`);
  }
  round.dispose();
});

/** The fixed model step of the training fixtures below. */
const dt = 1 / 120;
/** Boxer training against the paced Officer CPU, standing inside his forward band (#576). */
function officerTraining(): Fight {
  const officer: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, officer);
  new FightSession('street', true, s, moves);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 1240;
  return s;
}
/** Steps until the Officer's CPU release lands, then past the holster of that same action. */
function afterFirstRelease(s: Fight): void {
  for (let i = 0; i < 400; i++) {
    stepFight(s, idleInput(), dt);
    if ((s.events as FightEvent[]).some(event => event.type === 'shot' && event.shot!.owner === 'worker')) break;
  }
  assert.equal(s.shot.ammo.worker, 5, 'the first CPU release spent one cartridge');
  assert.equal(s.player.hp, s.player.maxHp - shotHitDamage(s.player.maxHp), 'the standing boxer took the hit');
  for (let i = 0; i < 30 && s.worker.action !== null; i++) stepFight(s, idleInput(), dt);
  assert.equal(s.worker.action, null, 'the moment sits after the holster');
}
/** The worker release of one step; null when the step released nothing. */
const workerRelease = (t: Fight): number | null => {
  const event = (t.events as FightEvent[]).find(event => event.type === 'shot' && event.shot!.owner === 'worker');
  return event ? event.shot!.ammo : null;
};

/** The acceptance's per-step contract: the aim, the release, the hit and the ammunition of one branch. */
const behavior = (t: Fight): { aim: boolean; release: number | null; hit: boolean; ammo: number } => ({
  aim: t.worker.action?.kind === 'shot',
  release: workerRelease(t),
  hit: (t.events as FightEvent[]).some(event => event.type === 'hit' && event.target === 'player'),
  ammo: t.shot.ammo.worker,
});

test('a moment saved inside the shared shot cooldown restores the same next attempt (#641)', () => {
  const s = officerTraining();
  afterFirstRelease(s);
  assert.ok(s.cooldowns.shot.worker > s.time, 'the save lands inside the seat\'s own shared wait');
  assert.equal(s.cooldowns.shot.player, 0, 'the other seat stays ready');
  // The acceptance's three sessions: uninterrupted, the in-memory restore and the file restore.
  const inMemory = copyTraining(s);
  const fromFile = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.equal(fromFile.cooldowns.shot.worker, s.cooldowns.shot.worker, 'the file carries the armed wait');
  const branches: Fight[] = [s, inMemory, fromFile];
  // Sixty equal idle steps inside the saved wait: no branch aims again, magazine and damage stand.
  for (let i = 0; i < 60; i++) {
    const states = branches.map(t => { stepFight(t, idleInput(), dt); return behavior(t); });
    for (const state of states) assert.deepEqual(state, { aim: false, release: null, hit: false, ammo: 5 }, 'an attempt came inside the saved wait');
  }
  assert.equal(s.player.hp, s.player.maxHp - shotHitDamage(s.player.maxHp), 'the restored wait never repeats the hit');
  // The wait comes due for all three together: the same aim, the same release, the same hit and ammunition.
  for (let i = 0; i < 300; i++) {
    const states = branches.map(t => { stepFight(t, idleInput(), dt); return behavior(t); });
    if (states.some(state => state.release !== null)) {
      for (const state of states) assert.deepEqual(state, { aim: true, release: 4, hit: true, ammo: 4 }, 'the sessions release on the same step');
      return;
    }
    assert.deepEqual(states[0], states[1]);
    assert.deepEqual(states[0], states[2]);
  }
  assert.fail('the second attempt never came');
});

test('a moment saved after the shared shot cooldown ran out keeps the seat ready (#641)', () => {
  const s = officerTraining();
  afterFirstRelease(s);
  // The boxer is untouchable while the wait runs out dry: both aims refuse an
  // invulnerable target, so the policy asks and is answered with nothing.
  s.player.invulnerable = 5;
  for (let i = 0; i < 300 && s.cooldowns.shot.worker > s.time; i++) stepFight(s, idleInput(), dt);
  assert.ok(s.cooldowns.shot.worker <= s.time, 'the wait ran out on the untouchable target');
  assert.equal(s.shot.ammo.worker, 5, 'an untouchable target drew no second shot');
  s.player.invulnerable = 0;
  const inMemory = copyTraining(s);
  const fromFile = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.equal(fromFile.cooldowns.shot.worker, s.cooldowns.shot.worker, 'the spent wait rides the file');
  assert.ok(fromFile.cooldowns.shot.worker <= fromFile.time, 'the restored seat is already ready');
  // Equal idle steps clear the protection: the three sessions ask together and release together.
  const branches: Fight[] = [s, inMemory, fromFile];
  for (let i = 0; i < 300; i++) {
    const states = branches.map(t => { stepFight(t, idleInput(), dt); return behavior(t); });
    if (states.some(state => state.release !== null)) {
      for (const state of states) assert.deepEqual(state, { aim: true, release: 4, hit: true, ammo: 4 }, 'the sessions release on the same step');
      return;
    }
    assert.deepEqual(states[0], states[1]);
    assert.deepEqual(states[0], states[2]);
  }
  assert.fail('the disarmed attempt never came');
});

test('a fresh round and the practice reset start every seat ready (#641)', () => {
  const s = officerTraining();
  assert.deepEqual(s.cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 } }, 'a fresh round arms no wait');
  afterFirstRelease(s);
  assert.ok(s.cooldowns.shot.worker > s.time, 'the release armed the shared wait');
  // The explicit practice reset readies both timers with the rest of the exchange.
  const resetAt = s.time;
  resetShotState(s);
  resetCooldownState(s);
  assert.deepEqual(s.cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 } }, 'the reset readies every timer');
  assert.equal(s.shot.ammo.worker, combatData.shot.magazine, 'the reset refills the magazine');
  let releaseAt = 0;
  for (let i = 0; i < 400 && releaseAt === 0; i++) {
    stepFight(s, idleInput(), dt);
    const ammo = workerRelease(s);
    if (ammo !== null) releaseAt = s.time;
  }
  assert.ok(releaseAt > 0, 'the ready seat asked again');
  assert.ok(releaseAt - resetAt < combatData.cooldowns.shot, 'the fresh exchange waits no leftover wait');
});

test('a moment file without the cooldown section loads ready and a wrong one rejects the file (#641)', () => {
  const s = officerTraining();
  afterFirstRelease(s);
  const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  // The pre-#641 file keeps the restore it was recorded with: every seat loads ready.
  const stripped = JSON.parse(text) as { state: Record<string, unknown> };
  delete stripped.state.cooldowns;
  assert.deepEqual(parseTrainingSnapshot(JSON.stringify(stripped)).state.cooldowns,
    { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 } });
  const source = (): { state: { cooldowns: Record<string, unknown> } } => JSON.parse(text) as { state: { cooldowns: Record<string, unknown> } };
  const cases: Array<[string, (cooldowns: Record<string, unknown>) => void]> = [
    ['a negative deadline', cooldowns => { (cooldowns.shot as Record<string, unknown>).worker = -1; }],
    ['a non-numeric deadline', cooldowns => { cooldowns.shot = 'soon'; }],
    ['an unknown deadline seat', cooldowns => { (cooldowns.shot as Record<string, unknown>).extra = 1; }],
    ['a missing deadline seat', cooldowns => { delete (cooldowns.shot as Record<string, unknown>).worker; }],
    ['a non-finite deadline', cooldowns => { (cooldowns.shot as Record<string, unknown>).player = Number.NaN; }],
    ['an unknown timer', cooldowns => { (cooldowns as Record<string, unknown>).jab = 1; }],
    ['a missing timer', cooldowns => { delete cooldowns.dogSummon; }],
  ];
  for (const [name, mutate] of cases) {
    const file = source();
    mutate(file.state.cooldowns);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), SnapshotError, name);
  }
});

test('the officer draws the approved shot keys and their measured envelopes per phase', () => {
  const manifest = validateSpriteManifest(manifestJson);
  const match = legacyMatch();
  match.p1 = 'officer';
  match.controllers.p2 = 'human';
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const shooter = slot(s, 'p1');
  const draw = (time: number): { index: number; hurt: number } => {
    shooter.action = { kind: 'shot', time, connected: false };
    const [sprite] = fighterSprites(shooter, false, manifest, 0, null, false, false, undefined, undefined, moves, 'officer', FIGHTERS);
    const hurt = fighterGeometry(shooter, false, moves, 'officer', FIGHTERS).hurt;
    return { index: sprite!.index, hurt: hurt.length };
  };
  // The six registered phases play the three approved keys exactly as the
  // registration times them: draw, raise, aim, release, lower, holster.
  assert.deepEqual([draw(0.02).index, draw(0.07).index, draw(0.15).index, draw(0.21).index, draw(0.26).index, draw(0.31).index], [8, 9, 10, 10, 9, 8]);
  // The three keys carry their own measured bands; the idle envelope returns after holstering.
  for (const time of [0.02, 0.07, 0.15]) assert.equal(draw(time).hurt, 3, `phase ${time} resolves the measured envelope`);
  shooter.action = null;
  assert.equal(fighterGeometry(shooter, false, moves, 'officer', FIGHTERS).hurt.length, 3);
  // The drawing mirrors with the facing, together with the pinned muzzle of the release.
  shooter.action = { kind: 'shot', time: 0.21, connected: false };
  for (const facing of [1, -1] as const) {
    shooter.facing = facing;
    const [sprite] = fighterSprites(shooter, false, manifest, 0, null, false, false, undefined, undefined, moves, 'officer', FIGHTERS);
    assert.equal(sprite!.index, 10);
    assert.equal(sprite!.facing, -facing, 'the left-facing approved drawing mirrors only with facing');
    const muzzleX = shooter.x + facing * combatData.shot.muzzle.ahead;
    const ahead = fighterGeometry(shooter, false, moves, 'officer', FIGHTERS).hurt;
    assert.ok(ahead.every(box => box.bottom === 0 || box.bottom > 0), 'the envelope sits on the ground convention');
    assert.ok(Number.isFinite(muzzleX), 'the registered muzzle projects with the facing');
  }
  shooter.action = null;
  session.dispose();
});

test('a cancelled windup cannot spend after restore, and a released execution cannot rearm (#721)', () => {
  const { session, s } = fixtureTraining();
  const registry = fixtureRegistry();
  assert.equal(session.requestShot('p1'), true);
  for (let i = 1; i <= 8; i++) session.stepFrame(idle());
  assert.equal(s.player.action?.kind, 'shot');
  assert.equal(s.shot.pending.player?.exec, s.player.action?.exec);
  const armed = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })) as {
    state: { player: { action: { exec?: number } | null }; shot: { pending: { player: { exec: number } | null; worker: { owner: string; exec: number; remaining: number } | null } } };
  };
  const wrongExec = structuredClone(armed);
  wrongExec.state.shot.pending.player = wrongExec.state.shot.pending.player && { ...wrongExec.state.shot.pending.player, exec: (wrongExec.state.player.action?.exec ?? 1) + 1 };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(wrongExec), { fighters: registry }), /окном его исполнения/);
  const wrongSeat = structuredClone(armed);
  wrongSeat.state.shot.pending.worker = { owner: 'worker', exec: 1, remaining: combatData.shot.release / 2 };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(wrongSeat), { fighters: registry }), /нет выстрела/);

  s.player.action = null;
  const cancelled = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }), { fighters: registry }), registry);
  const cancelledState = cancelled as unknown as Fight;
  let releases = 0;
  for (let i = 1; i <= 40; i++) {
    stepFight(cancelled, idleInput(), 1 / combatData.simulationHz);
    releases += cancelledState.events.filter(event => event.type === 'shot').length;
  }
  assert.equal(releases, 0, 'an aborted windup does not release after restore');
  assert.equal(cancelledState.shot.ammo.player, combatData.shot.magazine);
  assert.equal(cancelledState.shot.pending.player, null);
  assert.equal(cancelledState.worker.hp, s.worker.hp);

  for (let i = 1; i <= 5; i++) session.stepFrame(idle());
  assert.equal(session.requestShot('p1'), true, 'the seat can aim again after the cancelled window is gone');
  for (let i = 1; i <= 40 && s.shot.ammo.player === combatData.shot.magazine; i++) session.stepFrame(idle());
  assert.ok(s.shot.ammo.player < combatData.shot.magazine, 'the new aim still releases once');
  const releasedAction = (s.player as Fight['player']).action;
  assert.equal(releasedAction?.connected, true, 'the released execution keeps its outcome');
  const spent = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })) as {
    state: { player: { action: { exec?: number; result?: string } | null }; shot: { pending: { player: unknown } } };
  };
  assert.equal(spent.state.shot.pending.player, null);
  spent.state.shot.pending.player = { owner: 'player', exec: spent.state.player.action?.exec ?? 1, remaining: combatData.shot.release };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(spent), { fighters: registry }), /нельзя снова поставить на взвод/);
  session.dispose();
});

test('Warmup and Street restore the catalog gun release and the shared cooldown (#721)', () => {
  const release = combatData.shot.release;
  const wait = combatData.cooldowns.shot;
  const step = 1 / combatData.simulationHz;
  assert.notEqual(difficultyProfiles.warmup.decideEvery, difficultyProfiles.street.decideEvery);
  assert.notEqual(dogCallTiming('warmup', true).turn, dogCallTiming('street', true).turn);
  for (const difficulty of ['warmup', 'street'] as const) {
    const match = legacyMatch();
    match.p1 = 'armedOfficer';
    match.p2 = 'boxer';
    const registry = fixtureRegistry();
    const session = new FightSession(difficulty, true, createFightState(difficulty, true, match, registry), undefined, undefined, registry);
    session.start();
    const s = session.state as unknown as Fight;
    for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
    const started = s.time;
    assert.equal(session.requestShot('p1'), true);
    let released = false;
    for (let i = 1; i <= Math.ceil(release / step) + 3; i++) {
      session.stepFrame(idle());
      if (s.events.some(event => event.type === 'shot')) { released = true; break; }
    }
    assert.equal(released, true, `${difficulty} releases on the catalog boundary`);
    assert.ok(Math.abs(s.time - started - release) <= step + 1e-9, `${difficulty} release time follows shot.release`);
    assert.ok(Math.abs(s.cooldowns.shot.player - (s.time + wait)) < 1e-6, `${difficulty} cooldown is the shared gun wait`);
    const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }), { fighters: registry }), registry);
    const rs = restored as unknown as Fight;
    assert.equal(rs.cooldowns.shot.player, s.cooldowns.shot.player);
    assert.equal(rs.shot.ammo.player, s.shot.ammo.player);
    assert.equal(rs.player.action?.result, s.player.action?.result);
    assert.equal(sessionOf(restored).requestShot('p1'), false, `${difficulty} stays on cooldown after restore`);
    const cap = Math.ceil(wait / step) + 40;
    let extra = 0;
    for (let i = 0; i < cap && rs.time < rs.cooldowns.shot.player; i++) {
      stepFight(restored, idleInput(), step);
      extra += rs.events.filter(event => event.type === 'shot').length;
    }
    assert.ok(rs.time >= rs.cooldowns.shot.player, `${difficulty} reaches the shared gun deadline`);
    assert.equal(extra, 0, `${difficulty} cooldown adds no extra release`);
    assert.equal(rs.player.action, null, `${difficulty} has finished the released clip before the next aim`);
    assert.equal(sessionOf(restored).requestShot('p1'), true, `${difficulty} can fire again only after the shared wait`);
    session.dispose();
  }
});

test('a conflicting shot profile is refused before the active catalog or a moment changes', () => {
  const { session, s } = fixtureTraining();
  const before = serializeMovesProfile(session.profile());
  const approved = parseMovesProfile(before);

  // The observation of #577: pose 10 for 0.4 s in the first windup cel would
  // disagree with both the registered drawing keys and the fixed release clock.
  const edited = session.profile();
  edited.shot[0] = { ...edited.shot[0]!, pose: 10, duration: .4 };
  assert.throws(() => session.applyProfile(edited), (error: unknown) => {
    assert.ok(error instanceof ProfileError);
    assert.match(error.message, /выстрел Участкового/);
    assert.match(error.message, /190 мс/);
    assert.match(error.message, /330 мс/);
    assert.match(error.message, /позу 10/);
    assert.match(error.message, /400 мс/);
    return true;
  });
  assert.equal(serializeMovesProfile(session.profile()), before, 'the active profile stays intact');
  assert.throws(() => session.editCel('shot', 0, { pose: 10 }), ProfileError);
  assert.equal(serializeMovesProfile(session.profile()), before, 'an editor edit cannot half-apply');

  // A moment file carrying the same conflict is refused as a whole before restore.
  const moment = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const broken = JSON.parse(moment) as { profile: { moves: { shot: { cels: Array<{ pose: number; duration: number }> } } } };
  broken.profile.moves.shot.cels[0]!.pose = 10;
  broken.profile.moves.shot.cels[0]!.duration = .4;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(broken), { fighters: fixtureRegistry() }), ProfileError);

  // The approved profile still applies and leaves the registered clip in place.
  session.applyProfile(approved);
  assert.deepEqual(parseMovesProfile(serializeMovesProfile(session.profile())).shot, approved.shot);

  const down = session.profile();
  down.shotDown[2] = { ...down.shotDown[2]!, duration: combatData.shot.down.release };
  assert.throws(() => session.applyProfile(down), (error: unknown) => {
    assert.ok(error instanceof ProfileError);
    assert.match(error.message, /выстрел Участкового вниз/);
    assert.match(error.message, new RegExp(`${Math.round(combatData.shot.down.release * 1000)} мс`));
    return true;
  });
  assert.equal(serializeMovesProfile(session.profile()), before, 'a downward-aim edit cannot move the release clock');
  session.dispose();
});

test('an approved profile keeps the registered shot keys, its single release and the 330 ms holster', () => {
  const manifest = validateSpriteManifest(manifestJson);
  const { session, s } = fixtureTraining();
  const approved = parseMovesProfile(serializeMovesProfile(session.profile()));
  session.applyProfile(approved);
  const shot = session.moves.shot;
  assert.deepEqual(shot.cels.map(cel => cel.pose), [8, 9, 10, 10, 9, 8]);
  assert.ok(Math.abs(shot.windup - combatData.shot.release) < 1e-9, 'the profile clip keeps the fixed release boundary');
  assert.ok(Math.abs(shot.windup + shot.active + shot.recovery - .33) < 1e-9, 'the profile clip holsters at 330 ms');

  const shooter = slot(s, 'p1');
  const draw = (time: number): { index: number; hurt: number } => {
    shooter.action = { kind: 'shot', time, connected: false };
    const [sprite] = fighterSprites(shooter, false, manifest, 0, null, false, false, undefined, undefined, session.moves, 'armedOfficer', fixtureRegistry());
    const hurt = fighterGeometry(shooter, false, session.moves, 'armedOfficer', fixtureRegistry()).hurt;
    return { index: sprite!.index, hurt: hurt.length };
  };
  assert.deepEqual([.02, .07, .15, .21, .26, .31].map(time => draw(time).index), [8, 9, 10, 10, 9, 8],
    'the active profile draws the registered keys, not a re-timed edit');
  for (const time of [.02, .07, .15, .21, .26, .31]) assert.ok(draw(time).hurt >= 3, `phase ${time} keeps the measured envelope`);
  shooter.action = null;

  // An invulnerable target keeps the action clock out of hitstop, like the pinned-clip test above.
  s.worker.invulnerable = 999;
  assert.equal(session.requestShot('p1'), true);
  let releases = 0, actionGone = -1;
  for (let i = 1; i <= 60; i++) {
    session.stepFrame(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot').length;
    if (actionGone < 0 && !s.player.action) actionGone = i;
  }
  assert.equal(releases, 1, 'the approved clip fires exactly once');
  assert.equal(s.shot.ammo.player, 5);
  assert.ok(actionGone >= 38 && actionGone <= 42, `the approved clip holsters at 330 ms (ended at step ${actionGone})`);
  session.dispose();
});

test('the Officer chord routes through the shared command path while other seats keep theirs', () => {
  const match = legacyMatch();
  match.p1 = 'officer';
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const leftFacing = s.player.facing === 1;
  const back = leftFacing ? { left: true } : { right: true };
  const forward = leftFacing ? { right: true } : { left: true };
  const frame = (held: Partial<DirectionFrame>, events: InputEvent[] = []): FightInput =>
    ({ held: { ...directionFrame(idleInput()), ...held }, events, jump: false, dodge: false });
  const dirFrame = (held: Partial<DirectionFrame>): InputEvent[] => [{ type: 'directions', frame: { ...directionFrame(idleInput()), ...held } }];
  // A plain leg press resolves its own granted standing kick (#678), and the
  // rear-kick press its own (#679): the chord below must still reach its aim.
  session.stepFrame(frame({}, [...dirFrame({}), { type: 'press', button: 'rearKick' }]));
  assert.equal(slot(s, 'p1').action?.kind, 'officerRearKick', 'a plain rear-kick press starts its own standing kick');
  for (let i = 0; i < 80 && slot(s, 'p1').action; i++) session.stepFrame(frame({}, dirFrame({})));
  assert.equal(slot(s, 'p1').action, null, 'the rear kick finishes before the chord');
  session.stepFrame(frame({}, dirFrame({})));
  // Back → forward + light is the chord both the keyboard and the pad answer.
  session.stepFrame(frame(back, dirFrame(back)));
  session.stepFrame(frame({}, dirFrame({})));
  session.stepFrame(frame(forward, [...dirFrame(forward), { type: 'press', button: 'light' }]));
  assert.equal(slot(s, 'p1').action?.kind, 'shot', 'the chord starts the granted shot through the gate');
  session.dispose();

  // The Boxer keeps his own chord: the same input is his counter, not a shot.
  const boxer = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  const boxerSession = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(frame({ left: true }, dirFrame({ left: true })));
  boxerSession.stepFrame(frame({}, dirFrame({})));
  boxerSession.stepFrame(frame({ right: true }, [...dirFrame({ right: true }), { type: 'press', button: 'light' }]));
  assert.equal(boxer.player.action?.kind, 'counter', 'the Boxer chord is unchanged');
  boxerSession.dispose();

  // The Worker keeps his: back → forward + light stays the dirt flick.
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const workerSeat = createFightState('street', false, workerMatch, FIGHTERS);
  workerSeat.phase = 'fighting'; workerSeat.countdown = 0;
  const workerSession = new FightSession('street', false, workerSeat, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({ left: true }, dirFrame({ left: true })));
  workerSession.stepFrame(frame({}, dirFrame({})));
  workerSession.stepFrame(frame({ right: true }, [...dirFrame({ right: true }), { type: 'press', button: 'light' }]));
  assert.equal(workerSeat.player.action?.kind, 'dirtFlick', 'the Worker chord is unchanged');
  workerSession.dispose();
});
