import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import {
  FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable,
  hasNamedPolicy, type FighterDescriptor, type FighterRegistry,
} from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import {
  BANDIT_ATTACKS, BANDIT_BUDGET_SPECIALS, BANDIT_CROUCH_ATTACKS, BANDIT_HEADLONG_MAX_GAP,
  BANDIT_HEADLONG_MIN_GAP, BANDIT_POLICY_ABILITIES, BANDIT_POLICY_PATHS, BANDIT_SHOVE_MAX_GAP,
  BANDIT_THROW_MAX_GAP, BANDIT_TILE_MAX_GAP, BANDIT_TILE_MIN_GAP, BANDIT_TUMBLE_MAX_GAP,
  BANDIT_TUMBLE_MIN_GAP, BANDIT_WAVE_MAX_GAP, BANDIT_WAVE_MIN_GAP, banditPacing,
  type BanditPacingProfile,
} from '../src/fight/bandit-brain.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles, type Difficulty } from '../src/fight/difficulty.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { moves } from '../src/fight/moves.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { skyBellyBoundaries } from '../src/fight/sky-belly.ts';
import { sideThrowLandingPlan } from '../src/fight/bandit-side-throw.ts';
import { tumbleCastSwapHasValue } from '../src/fight/bandit-tumble.ts';
import { SEQUENCE_CONTACTS, defenderFree, planContact, acceptContact } from '../src/fight/sequence.ts';
import type { DirectionFrame, Fight, Fighter, InputEvent, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Full-finale verification and tuning contract for Bandit (#1131): all eight
 * specials plus the core nine normals through the named production `bandit`
 * policy and human routes on Story, both Versus seats, both CPU seats and Free
 * Practice. Model witnesses run real `FightSession` countdowns with production
 * seeds and real `FightInput` samples — never action injection. Per-family
 * witnesses keep each move independently runnable via --test-name-pattern.
 */

const dt = 1 / 120;
const press = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick'): InputEvent => ({ type: 'press', button });

function held(overrides: Partial<DirectionFrame> = {}, events: InputEvent[] = [], jump = false, dodge = false): FightInput {
  return { held: { left: false, right: false, down: false, up: false, block: false, ...overrides }, events, jump, dodge };
}

/** Human input with explicit direction events so directional-history chords resolve identically to device input. */
function chordFrame(overrides: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  const frame = { ...directionFrame(idleInput()), ...overrides };
  return { held: { left: false, right: false, down: false, up: false, block: false, ...overrides }, events: [{ type: 'directions', frame }, ...events], jump: false, dodge: false };
}

function chordStepsFor(kind: string, facing: number): FightInput[] {
  const fwd = facing === 1 ? { right: true } : { left: true };
  const back = facing === 1 ? { left: true } : { right: true };
  const rep = (n: number, sample: FightInput): FightInput[] => Array.from({ length: n }, () => sample);
  switch (kind) {
    case 'banditBellyShove':
      return [...rep(2, chordFrame(back)), ...rep(2, chordFrame()), ...rep(2, chordFrame(fwd)), chordFrame(fwd), chordFrame({}, [press('light')])];
    case 'banditSideThrow':
      return [...rep(2, chordFrame(fwd)), ...rep(2, chordFrame()), ...rep(2, chordFrame(back)), chordFrame({}, [press('light')])];
    case 'banditHeadlong':
      return [...rep(2, chordFrame(fwd)), ...rep(2, chordFrame()), ...rep(2, chordFrame(fwd)), chordFrame(fwd), chordFrame({}, [press('heavy')])];
    case 'banditGroundWave':
      return [...rep(2, chordFrame(back)), ...rep(2, chordFrame()), ...rep(2, chordFrame(fwd)), chordFrame(), chordFrame({}, [press('heavy')])];
    case 'banditSkyBelly':
      return [...rep(3, chordFrame(fwd)), ...rep(2, chordFrame()), ...rep(3, chordFrame(back)), chordFrame({}, [press('rearKick')])];
    case 'banditTumble':
      return [...rep(2, chordFrame(fwd)), ...rep(2, chordFrame()), ...rep(2, chordFrame(fwd)), chordFrame(fwd), chordFrame({}, [press('leadKick')])];
    case 'banditFloorTile':
      return [...rep(4, chordFrame(back)), ...rep(2, chordFrame()), ...rep(4, chordFrame(fwd)), chordFrame({}, [press('rearKick')])];
    case 'banditNineCan':
      return [...rep(4, chordFrame(fwd)), ...rep(2, chordFrame()), ...rep(4, chordFrame(back)), chordFrame(back), chordFrame({}, [press('heavy')])];
    default:
      throw new Error(`Unknown Bandit chord kind: ${kind}`);
  }
}

interface Rig {
  s: Fight;
  session: FightSession;
  seat: Seat;
  b: Fighter;
  p: Fighter;
  bSeat: Seat;
  pSeat: Seat;
  bSlot: 'player' | 'worker';
  pSlot: 'player' | 'worker';
  step: (human: FightInput) => FightEventLike[];
}
type FightEventLike = Fight['events'][number];

/** Production-style FightSession from menu → real countdown → fighting with production seed assignment. */
function newStorySession(difficulty: Difficulty, banditSeat: Seat, seed: number, training = false): Rig {
  const match: MatchConfig = banditSeat === 'p2'
    ? { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }
    : { p1: 'bandit', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const s = createFightState(difficulty, training, match, FIGHTERS);
  if (training && banditSeat === 'p2') s.training.dummy = 'cpu';
  const session = new FightSession(difficulty, training, s, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
  session.start();
  const step = (human: FightInput): FightEventLike[] => {
    if (banditSeat === 'p2') session.stepFrame(human);
    else session.stepRound({ p1: idleFightInput(), p2: human });
    return [...s.events] as FightEventLike[];
  };
  for (let i = 0; i < 1200 && s.phase !== 'fighting'; i++) step(idleFightInput());
  assert.equal(s.phase, 'fighting', 'real countdown reaches fighting');
  const b = banditSeat === 'p2' ? s.worker : s.player;
  const p = banditSeat === 'p2' ? s.player : s.worker;
  return {
    s, session, seat: banditSeat, b, p,
    bSeat: banditSeat, pSeat: banditSeat === 'p2' ? 'p1' : 'p2',
    bSlot: banditSeat === 'p2' ? 'worker' : 'player', pSlot: banditSeat === 'p2' ? 'player' : 'worker',
    step,
  };
}

const EIGHT_SPECIALS = [
  'banditBellyShove', 'banditSideThrow', 'banditHeadlong', 'banditGroundWave',
  'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan',
] as const;

type SpecialKind = (typeof EIGHT_SPECIALS)[number];

interface FamilyMeta {
  label: string;
  role: 'close reset' | 'close throw' | 'approach' | 'projectile' | 'landing' | 'transfer' | 'projectile long' | 'recovery';
  declaredWindow: (p: BanditPacingProfile) => number;
  responseField: 'shoveResponse' | 'throwResponse' | 'headlongResponse' | 'waveResponse' | 'skyResponse' | 'tumbleResponse' | 'tileResponse' | 'canResponse';
}

const FAMILY_META: Record<SpecialKind, FamilyMeta> = {
  banditBellyShove: { label: 'Belly Shove (#1123)', role: 'close reset', declaredWindow: p => p.shoveBlockYield, responseField: 'shoveResponse' },
  banditSideThrow: { label: 'Side Throw (#1124)', role: 'close throw', declaredWindow: p => p.throwWhiffYield, responseField: 'throwResponse' },
  banditHeadlong: { label: 'Running Headbutt (#1125)', role: 'approach', declaredWindow: p => p.headlongBlockYield, responseField: 'headlongResponse' },
  banditGroundWave: { label: 'Ground Wave (#1126)', role: 'projectile', declaredWindow: p => p.waveBlockYield, responseField: 'waveResponse' },
  banditSkyBelly: { label: 'Sky Belly (#1127)', role: 'landing', declaredWindow: p => p.skyWhiffYield, responseField: 'skyResponse' },
  banditTumble: { label: 'Tumble (#1128)', role: 'transfer', declaredWindow: p => p.tumbleBlockYield, responseField: 'tumbleResponse' },
  banditFloorTile: { label: 'Floor slab (#1129)', role: 'projectile long', declaredWindow: p => p.tileBlockYield, responseField: 'tileResponse' },
  banditNineCan: { label: "Red '9' can (#1130)", role: 'recovery', declaredWindow: p => p.canInterruptYield, responseField: 'canResponse' },
};

function startPositionsFor(kind: SpecialKind, onLeft: boolean): { banditX: number; dir: 1 | -1; gap: number } {
  const dir = (onLeft ? -1 : 1) as 1 | -1;
  const gapMap: Record<SpecialKind, number> = {
    banditBellyShove: 155, banditSideThrow: 185, banditHeadlong: 485, banditGroundWave: 560,
    banditSkyBelly: 330, banditTumble: 350, banditFloorTile: 935, banditNineCan: 445,
  };
  const gap = gapMap[kind];
  let bx = onLeft ? 1000 : 600;
  if (kind === 'banditFloorTile') bx = onLeft ? 1320 : 280;
  if (kind === 'banditHeadlong') bx = onLeft ? 1060 : 540;
  if (kind === 'banditTumble') {
    for (let x = 250; x <= 1350; x += 5) {
      if (tumbleCastSwapHasValue(x, x + dir * 350, dir)) { bx = x; break; }
    }
  }
  return { banditX: bx, dir, gap };
}

function conditionInput(r: Rig, kind: SpecialKind): FightInput {
  const { b, p } = r;
  const gap = Math.abs(b.x - p.x);
  const towardSign = Math.sign(b.x - p.x) || 1;
  const toward = towardSign > 0 ? { right: true } : { left: true };
  const away = towardSign > 0 ? { left: true } : { right: true };
  const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
  const awayClear = (away.left && p.x > minX + 25) || (away.right && p.x < maxX - 25);
  switch (kind) {
    case 'banditBellyShove':
      return gap > 165 ? held(toward) : held();
    case 'banditSideThrow':
      return gap > 192 ? held(toward) : held({ block: true });
    case 'banditHeadlong':
      if (gap < 535 && awayClear) return held(away);
      if (gap < 435) return held(awayClear ? away : {});
      return held();
    case 'banditGroundWave':
      if (gap > 605) return held(toward);
      if (gap < 515 && awayClear) return held(away);
      return held();
    case 'banditSkyBelly':
      if (gap > 345) return held(toward);
      if (gap < 315 && awayClear) return held(away);
      return held();
    case 'banditTumble':
      if (gap > 365) return held(toward);
      if (gap < 335 && awayClear) return held(away);
      return held({ block: true });
    case 'banditFloorTile':
      if (gap < 895 && awayClear) return held(away);
      if (gap > 975) return held(toward);
      return held();
    case 'banditNineCan':
      if (gap < 425 && awayClear) return held(away);
      if (gap > 465) return held(toward);
      return held();
  }
}

interface FamilyWitnessResult {
  ok: boolean;
  label: string;
  kind: SpecialKind;
  difficulty: Difficulty;
  seat: Seat;
  onLeft: boolean;
  seed: number;
  startTick: number;
  cueWindupSec: number;
  guardBlocked: boolean;
  throwCleanHit: boolean;
  cleanHpLostBeforeNextStart: number;
  punishBeforeNextStart: boolean;
  hpLostByBandit: number;
  idleSecAfterEnd: number;
  armedResponseSec: number;
  expectedWindowSec: number;
  guardedIdleSteps: number;
  actionDuringResponse: number;
  canHealPrevented: boolean;
  markerWindowSec: number;
  startGap: number;
}

/** One conditioned policy start + reactive defense + real retaliation on fixed steps with zero writes during execution. */
function runFamilyWitness(difficulty: Difficulty, kind: SpecialKind, seat: Seat, onLeft: boolean): FamilyWitnessResult {
  const meta = FAMILY_META[kind];
  const seeds = [11, 6, 21, 3, 7, 13, 17, 19];
  const failures: string[] = [];
  for (const seed of seeds) {
    const r = newStorySession(difficulty, seat, seed);
    const pos = startPositionsFor(kind, onLeft);
    r.b.x = pos.banditX; r.b.facing = pos.dir;
    r.p.x = pos.banditX + pos.dir * pos.gap; r.p.facing = -pos.dir as 1 | -1;
    if (kind === 'banditNineCan') r.b.hp = Math.floor(r.b.maxHp * 0.4);
    let startTick = -1;
    for (let t = 0; t < 2400; t++) {
      r.step(conditionInput(r, kind));
      // Pre-start conditioning keeps both seats in the round so earlier normals cannot cut off the condition.
      r.p.hp = r.p.maxHp;
      if (kind !== 'banditNineCan') r.b.hp = r.b.maxHp;
      if (r.b.action?.kind === kind) { startTick = t; break; }
      if (r.s.phase !== 'fighting') break;
    }
    if (startTick < 0) { failures.push(`seed ${seed}: target special did not start`); r.session.dispose(); continue; }

    // From here until the next Bandit start: real inputs only — no position, HP, or timer writes.
    const liveExec = r.b.action!.exec!;
    const hpBanditAtStart = r.b.hp, hpPlayerAtStart = r.p.hp;
    const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
    const toward = (): Partial<DirectionFrame> => (r.b.x > r.p.x ? { right: true } : { left: true });
    const away = (): Partial<DirectionFrame> => (r.b.x > r.p.x ? { left: true } : { right: true });
    const pFreeNow = (): boolean => !r.p.action && r.p.stun <= 0 && !r.p.reaction && r.p.y === 0 && r.p.dodge <= 0
      && !r.p.dash && r.p.stop <= 0 && seatRuntime(r.s, r.pSeat).getup.state === null && !r.s.transfer;
    const field = meta.responseField;
    let maxResponseSec = 0, guardBlocked = false, throwCleanHit = false, lockTick = -1, landTick = -1, phaseATicks = 0;
    const bounds = skyBellyBoundaries(moves);
    for (; phaseATicks < 700; phaseATicks++) {
      const bAct = r.b.action;
      if (!bAct || bAct.exec !== liveExec) break;
      let inp: FightInput = held();
      if (kind === 'banditBellyShove' || kind === 'banditHeadlong' || kind === 'banditTumble') inp = held({ block: true });
      else if (kind === 'banditGroundWave') inp = held({ down: true, block: true });
      else if (kind === 'banditFloorTile') inp = held({ block: true });
      else if (kind === 'banditSkyBelly') {
        const lock = bAct.sky?.landing;
        if (lock != null && lockTick < 0) lockTick = phaseATicks;
        inp = lock != null && Math.abs(r.p.x - lock) < 210 ? held(r.p.x >= lock ? { right: true } : { left: true }) : held();
        if (lockTick >= 0 && bAct.time >= bounds.touchdown - 1e-6 && landTick < 0) landTick = phaseATicks;
      } else if (kind === 'banditSideThrow') {
        const nearWall = r.p.x < minX + 40 || r.p.x > maxX - 40;
        inp = held(away(), [], false, nearWall && phaseATicks % 30 === 0);
      } else if (kind === 'banditNineCan') {
        const g = Math.abs(r.b.x - r.p.x);
        const ev = pFreeNow() && g <= 315 ? [press('light')] : [];
        inp = held(g > 270 ? toward() : {}, ev);
      }
      const evs = r.step(inp);
      maxResponseSec = Math.max(maxResponseSec, r.s.bandit[r.bSeat][field] ?? 0);
      for (const e of evs) {
        if (e.type === 'block' && (e as { attack?: string }).attack === kind) guardBlocked = true;
        if (e.type === 'projectile' && e.projectile?.outcome === 'blocked') guardBlocked = true;
        if (e.type === 'hit' && e.target === r.pSlot && (e as { attack?: string }).attack === kind && kind === 'banditSideThrow') throwCleanHit = true;
      }
    }
    if (lockTick >= 0 && landTick < 0) landTick = phaseATicks;
    const markerWindowSec = lockTick >= 0 && landTick >= lockTick ? +((landTick - lockTick) * dt).toFixed(3) : 0;

    let phaseB = 0, guardedIdleSteps = 0, punishHitOffset = -1, actionDuringResponse = 0, nextStartFound = false;
    for (; phaseB < 1500; phaseB++) {
      const g = Math.abs(r.b.x - r.p.x);
      let inp: FightInput = held();
      if (punishHitOffset < 0) {
        if (!pFreeNow()) inp = held();
        else if (g <= 315) inp = held({}, [press('light')]);
        else inp = held(toward());
      }
      const evs = r.step(inp);
      const memNow = r.s.bandit[r.bSeat];
      maxResponseSec = Math.max(maxResponseSec, memNow[field] ?? 0);
      if ((memNow[field] ?? 0) > 0.02) {
        if (r.b.action) actionDuringResponse++;
        if (!r.b.action && r.b.blocking) guardedIdleSteps++;
      }
      if (r.b.action) { nextStartFound = true; break; }
      for (const e of evs) {
        if (e.type === 'hit' && e.target === r.bSlot && punishHitOffset < 0) punishHitOffset = phaseB;
      }
    }
    const canSeat = r.s.banditNineCan.seats[r.bSlot];
    const res: FamilyWitnessResult = {
      ok: false, label: meta.label, kind, difficulty, seat, onLeft, seed, startTick,
      cueWindupSec: +moves[kind].cels.filter(c => c.phase === 'windup').reduce((sum, c) => sum + c.duration, 0).toFixed(3),
      guardBlocked, throwCleanHit,
      cleanHpLostBeforeNextStart: Math.max(0, hpPlayerAtStart - r.p.hp),
      punishBeforeNextStart: punishHitOffset >= 0,
      hpLostByBandit: +(hpBanditAtStart - r.b.hp).toFixed(1),
      idleSecAfterEnd: +((phaseB) * dt).toFixed(3),
      armedResponseSec: +maxResponseSec.toFixed(3),
      expectedWindowSec: +meta.declaredWindow(banditPacing(difficulty)).toFixed(3),
      guardedIdleSteps, actionDuringResponse,
      canHealPrevented: kind !== 'banditNineCan' || (canSeat.healedExec === 0 && canSeat.pendingExec === 0 && canSeat.lastHealAt < 0),
      markerWindowSec,
      startGap: +(pos.gap).toFixed(1),
    };
    r.session.dispose();
    res.punishBeforeNextStart = punishHitOffset >= 0 && (!nextStartFound || punishHitOffset < phaseB);
    let ok = res.punishBeforeNextStart && res.guardedIdleSteps === 0 && res.actionDuringResponse === 0
      && res.armedResponseSec >= res.expectedWindowSec - 0.03 && res.cleanHpLostBeforeNextStart === 0 && res.cueWindupSec >= 0.12;
    if (kind === 'banditNineCan') ok = ok && res.canHealPrevented && res.hpLostByBandit > 0;
    else if (kind === 'banditSideThrow') ok = ok && !res.throwCleanHit && res.punishBeforeNextStart;
    else if (kind === 'banditSkyBelly') ok = ok && res.punishBeforeNextStart && res.markerWindowSec >= 0.9;
    else ok = ok && res.guardBlocked && res.punishBeforeNextStart;
    res.ok = ok;
    if (ok) return res;
    failures.push(JSON.stringify(res));
  }
  assert.fail(`${meta.label} ${difficulty} ${seat} onLeft=${onLeft}: no verified family witness across ${seeds.length} seeds. Last: ${failures.at(-1)}`);
}

test('shipped Bandit finale route, grants, policy paths and difficulty profiles match release and breathing-room contracts', () => {
  const story = stageById('bandit');
  assert.equal(story.scene, 'bandit', 'original Bandit opening cutscene scene id');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'continuation to the epilogue');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  const desc = FIGHTERS.descriptor('bandit');
  assert.equal(desc.policy, 'bandit');
  assert.deepEqual(desc.publication, { state: 'released' });
  assert.equal(hasNamedPolicy('bandit'), true);
  assert.equal(fighterPubliclyPickable('bandit'), true);
  assert.equal(fighterAttackGrants('bandit').length, 17);
  assert.deepEqual(new Set(fighterAttackGrants('bandit')), new Set<string>([...BANDIT_ATTACKS, ...EIGHT_SPECIALS]));
  assert.deepEqual(policyPaths('bandit', 'p1'), BANDIT_POLICY_PATHS);
  assert.deepEqual(policyPaths('bandit', 'p2'), BANDIT_POLICY_PATHS);
  assert.deepEqual(policyAbilities('bandit', 'p1'), BANDIT_POLICY_ABILITIES);
  assert.equal(seatCanScore('bandit', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('bandit', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [], 'every scoring grant has an installed route');

  // Shipped severity (kept separate from design targets): HP, damageScale, can tuning, per-move damage.
  assert.equal(FIGHTERS.descriptor('boxer').vitals, 'player');
  assert.equal(combatData.fighters.worker.hp, 240, 'shipped Bandit HP');
  assert.equal(combatData.fighters.player.hp, 200, 'shipped Boxer HP');
  assert.equal(difficultyProfiles.warmup.damageScale, combatData.difficulties.warmup.damageScale);
  assert.equal(difficultyProfiles.street.damageScale, combatData.difficulties.street.damageScale);
  assert.equal(difficultyProfiles.warmup.damageScale, 0.65);
  assert.equal(difficultyProfiles.street.damageScale, 1);
  assert.equal(combatData.banditNineCan.healShare, 0.08, 'shipped heal share matches 8% design proposal');
  assert.equal(combatData.banditNineCan.chargesPerRound, 1, 'one can charge per round');
  assert.equal(combatData.banditNineCan.cpuHpShare, 0.5, 'policy can threshold at half HP');
  assert.equal(moves.banditBellyShove.damage, 12);
  assert.equal(moves.banditSideThrow.damage, 16);
  assert.equal(moves.banditHeadlong.damage, 16);
  assert.equal(moves.banditSkyBelly.damage, 14);
  assert.equal(moves.banditTumble.damage, 14);
  assert.equal(combatData.projectile.banditWave.damage, 14);
  assert.equal(combatData.projectile.banditTile.damage, 14);

  // Warmup introduces cues with more breathing room than Street on every declared special read, cooldown and yield.
  const wp = banditPacing('warmup'), sp = banditPacing('street');
  const readAndPauseKeys = [
    'shoveCrowdSeconds', 'throwObserveSeconds', 'headlongRetreatSeconds', 'waveStandoffSeconds',
    'skyLullSeconds', 'skyStillSeconds', 'tumbleValueSeconds', 'tileStandoffSeconds', 'canStandoffSeconds',
    'shoveCooldown', 'throwCooldown', 'headlongCooldown', 'waveCooldown', 'skyCooldown', 'tumbleCooldown',
    'tileCooldown', 'approachRepeatPause', 'approachYield',
    'shoveBlockYield', 'shoveWhiffYield', 'headlongBlockYield', 'headlongWhiffYield',
    'waveBlockYield', 'waveWhiffYield', 'skyBlockYield', 'skyWhiffYield', 'tumbleBlockYield', 'tumbleWhiffYield',
    'tileBlockYield', 'tileWhiffYield', 'throwBlockYield', 'throwWhiffYield', 'canYield', 'canInterruptYield',
    'neutralGap', 'burstYield', 'heavyYield', 'sweepYield', 'specialYield',
  ] as const satisfies readonly (keyof BanditPacingProfile)[];
  for (const key of readAndPauseKeys) assert.ok(wp[key] > sp[key], `Warmup ${key} (${wp[key]}) > Street (${sp[key]})`);
  assert.ok(wp.specialBudget <= sp.specialBudget, 'Street allows broader special pressure bursts before shared yield');
  assert.ok(wp.burstMax <= sp.burstMax, 'Street allows broader normal pressure bursts');
  assert.ok(wp.jumpAnswerAfter > sp.jumpAnswerAfter, 'Street punishes repeated jumps after fewer observed takeoffs');

  // Street higher sampled special commitment share than Warmup across sampled corridors.
  for (const key of ['waveChance', 'skyChance', 'tumbleChance', 'tileChance', 'throwChance', 'canChance'] as const) {
    assert.ok(sp[key] > wp[key], `Street ${key} (${sp[key]}) > Warmup (${wp[key]})`);
  }

  // Budget band placement inside declared human reach / connecting geometry.
  assert.ok(BANDIT_HEADLONG_MIN_GAP > 448 && BANDIT_HEADLONG_MAX_GAP < 530, 'Headlong band inside measured connecting interval');
  assert.ok(BANDIT_WAVE_MIN_GAP > BANDIT_TUMBLE_MAX_GAP - 1 || BANDIT_WAVE_MIN_GAP > 400, 'Wave band above close cross-over');
  assert.ok(BANDIT_TILE_MIN_GAP > BANDIT_WAVE_MAX_GAP, 'Floor slab long band disjoint above Ground Wave');
  assert.ok(BANDIT_SHOVE_MAX_GAP <= BANDIT_THROW_MAX_GAP, 'Shove band sits inside throw close band');
  assert.ok(BANDIT_TUMBLE_MIN_GAP > BANDIT_THROW_MAX_GAP && BANDIT_TUMBLE_MAX_GAP >= BANDIT_TUMBLE_MIN_GAP, 'Tumble cross band ordered above throw close band');
  assert.ok(BANDIT_TILE_MAX_GAP > BANDIT_TILE_MIN_GAP, 'Floor slab band has positive width');
  assert.deepEqual(BANDIT_CROUCH_ATTACKS.filter(k => (BANDIT_ATTACKS as readonly string[]).includes(k)), [...BANDIT_CROUCH_ATTACKS], 'crouching normals are all core nine normals');
});

for (const kind of EIGHT_SPECIALS) {
  const meta = FAMILY_META[kind];
  test(`${meta.label} finale family: policy starts on Warmup/Street and both CPU seats, readable cue, real reactive defense and retaliation`, () => {
    const results: FamilyWitnessResult[] = [];
    for (const difficulty of ['warmup', 'street'] as const) {
      const windows: number[] = [];
      for (const seat of ['p2', 'p1'] as const) {
        for (const onLeft of [true, false]) {
          const r = runFamilyWitness(difficulty, kind, seat, onLeft);
          assert.ok(r.ok, `${meta.label} ${difficulty} ${seat} ${onLeft}: verified witness`);
          assert.equal(r.cleanHpLostBeforeNextStart, 0, `${meta.label} ${difficulty} ${seat} ${onLeft}: reactive defense prevents clean HP loss before next CPU start`);
          assert.equal(r.actionDuringResponse, 0, `${meta.label}: Bandit starts no action while declared response timer is live`);
          assert.equal(r.guardedIdleSteps, 0, `${meta.label}: Bandit raises no fresh guard while idle in its response window`);
          assert.ok(r.armedResponseSec >= r.expectedWindowSec - 0.03, `${meta.label} ${difficulty}: response window ${r.armedResponseSec}s >= ${r.expectedWindowSec}s`);
          assert.ok(r.punishBeforeNextStart && r.hpLostByBandit > 0, `${meta.label} ${difficulty}: real retaliation lands before next CPU start (-${r.hpLostByBandit} HP)`);
          windows.push(r.expectedWindowSec);
          results.push(r);
        }
      }
      if (difficulty === 'warmup') {
        // Warmup's declared post-outcome response window is the longer breathing-room interval.
        assert.ok(windows[0]! > meta.declaredWindow(banditPacing('street')), `${meta.label}: Warmup response window exceeds Street`);
      }
    }
    assert.equal(results.length, 8, `${meta.label}: 8 cell witnesses (2 profiles × 2 seats × 2 facings)`);
  });
}

test('core nine normals remain useful and the shared selector/controller paths work in Versus (human both seats, CPU both seats) and Free Practice', () => {
  assert.deepEqual(BANDIT_ATTACKS.length, 9);
  // Human chord starts on both seats and facings through two-human FightSession stepRound, plus neutral Light hand alternation.
  for (const facingSeat of ['p1', 'p2'] as const) {
    for (const kind of EIGHT_SPECIALS) {
      for (const onLeft of [true, false]) {
        const match: MatchConfig = { p1: 'bandit', p2: 'bandit', controllers: { p1: 'human', p2: 'human' } };
        const s = createFightState('street', false, match, FIGHTERS);
        const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS, { p1: 5, p2: 5 });
        session.start();
        while (s.phase !== 'fighting') session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
        const me = facingSeat === 'p1' ? s.player : s.worker, other = facingSeat === 'p1' ? s.worker : s.player;
        // Arrange canonical facing so `facing` in chordSteps matches: me.facing === (onLeft ? -1 : 1)
        const dir = (onLeft ? -1 : 1) as 1 | -1;
        me.x = onLeft ? 980 : 620; me.facing = dir;
        other.x = me.x + dir * (kind === 'banditFloorTile' ? 920 : kind === 'banditHeadlong' ? 470 : kind === 'banditGroundWave' ? 520 : kind === 'banditNineCan' ? 430 : 200);
        other.facing = -dir as 1 | -1;
        if (kind === 'banditNineCan') me.hp = Math.floor(me.maxHp * 0.5);
        // Ensure clearance from walls for the special's landing/run geometry.
        if (kind === 'banditFloorTile') {
          if (onLeft) { me.x = 1300; other.x = 380; } else { me.x = 300; other.x = 1220; }
        }
        if (kind === 'banditTumble' || kind === 'banditSideThrow') {
          me.x = 800; other.x = 800 + dir * (kind === 'banditSideThrow' ? 170 : 320);
        }
        let started = false;
        for (const sample of chordStepsFor(kind, dir)) {
          if (facingSeat === 'p1') session.stepRound({ p1: sample, p2: idleFightInput() });
          else session.stepRound({ p1: idleFightInput(), p2: sample });
          if (me.action?.kind === kind) { started = true; break; }
        }
        assert.ok(started, `human ${facingSeat} facing ${dir}: real chord starts ${kind} (got ${me.action?.kind ?? 'none'})`);
        session.dispose();
      }
    }
  }

  // Neutral Light still selects ordinary hands after specials (hand selector independent of specials).
  {
    const s = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    s.player.x = 600; s.player.facing = 1; s.worker.x = 770; s.worker.facing = -1;
    session.stepFrame(held({}, [press('light')]));
    assert.equal(s.player.action?.kind, 'banditNearStraight', `neutral Light starts near straight, got ${s.player.action?.kind}`);
    session.dispose();
  }

  // Free Practice human Bandit and active Free Practice CPU Bandit, plus Versus CPU both seats through session APIs.
  {
    const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle');
    const pSession = sessionOf(practice);
    practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 950; practice.worker.facing = -1;
    let sawNormal = false;
    pSession.stepFrame(held({}, [press('light')]));
    sawNormal = practice.player.action?.kind === 'banditNearStraight';
    assert.equal(sawNormal, true, 'Free Practice human Bandit neutral Light normal works');
    pSession.dispose();
  }
  {
    const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
    const session = sessionOf(cpuPractice);
    const seen = new Set<string>();
    for (let i = 0; i < 1800; i++) {
      session.stepFrame(idleFightInput());
      cpuPractice.player.hp = cpuPractice.player.maxHp;
      if (cpuPractice.worker.action) seen.add(cpuPractice.worker.action.kind);
    }
    assert.ok([...seen].some(k => (BANDIT_ATTACKS as readonly string[]).includes(k)), `active Free Practice CPU starts Bandit normals (${[...seen].join(', ')})`);
    session.dispose();
  }
  // CPU policy on p1 seat (FightSession) and p2 seat (PvPRound.stepCpuRound) runs the named kit.
  {
    const r = newStorySession('street', 'p1', 17);
    let saw = 0;
    for (let i = 0; i < 600; i++) {
      r.step(idleFightInput());
      r.p.hp = r.p.maxHp;
      if (r.b.action) saw++;
    }
    assert.ok(saw > 20, 'CPU Bandit p1 seat through session.stepRound runs named policy attacks');
    r.session.dispose();
  }
  {
    const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 19 });
    round.start();
    for (let i = 0; i < 200 && round.state.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    const rs = round.state as unknown as Fight;
    let starts = 0, lastExec = 0;
    for (let i = 0; i < 900; i++) {
      round.stepCpuRound(idleFightInput());
      rs.player.hp = rs.player.maxHp;
      if (rs.worker.action && (rs.worker.action.exec ?? 0) !== lastExec) { lastExec = rs.worker.action.exec ?? 0; starts++; }
    }
    assert.ok(starts >= 3, `Versus CPU p2 Bandit starts policy attacks (${starts})`);
    round.dispose();
  }
});

test('sustained seeded multi-exchange fights carry positions, health and cooldowns with no teleports and vary legal openers', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const firstOpeners = new Set<string>();
    for (const seed of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const openerRig = newStorySession(difficulty, 'p2', seed);
      openerRig.b.x = 600; openerRig.b.facing = -1; openerRig.p.x = 450; openerRig.p.facing = 1;
      for (let t = 0; t < 90 && openerRig.b.action === null; t++) openerRig.step(held());
      assert.ok(openerRig.b.action, `${difficulty} seed ${seed}: opener exists`);
      firstOpeners.add(openerRig.b.action!.kind);
      openerRig.session.dispose();
    }
    for (const seed of [3, 7, 19]) {
      const r = newStorySession(difficulty, 'p2', seed);
      // Position pair naturally without touching fight inputs: initial spacing only, then pure carried simulation.
      r.b.x = 920; r.b.facing = -1; r.p.x = 920 - 230; r.p.facing = 1;
      let lastBx = r.b.x, lastPx = r.p.x, lastExec = 0, maxStepTravelB = 0, maxStepTravelP = 0;
      const normalsUsed = new Set<string>();
      let normalHitsOrBlocks = 0;
      let cooldownDecaySteps = 0, sawCooldownCarry = false;
      let prevCooldownSum = Number.POSITIVE_INFINITY;
      const cooldownSum = () => { const m = r.s.bandit.p2; return m.shovePause + m.headlongPause + m.wavePause + m.skyPause + m.tumblePause + m.tilePause + m.throwPause + m.approachPause + m.heavyPause + m.sweepPause + m.attackPause; };
      for (let t = 0; t < 120 * 24 && r.s.phase === 'fighting'; t++) {
        const gap = Math.abs(r.b.x - r.p.x);
        const toward = r.b.x > r.p.x ? { right: true } : { left: true };
        // Mild player approach with occasional light pokes — exchanges carry continuously without resets.
        const inp = gap > 210 ? held(toward) : (t % 96 === 0 ? held({}, [press('light')]) : held());
        r.step(inp);
        // Clamp HP floors only to keep the long observation from ending early; never reset positions, cooldowns or reactions.
        if (r.p.hp <= 0) r.p.hp = 40;
        if (r.b.hp <= 0) r.b.hp = 30;
        const dxB = Math.abs(r.b.x - lastBx), dxP = Math.abs(r.p.x - lastPx);
        if (!r.s.transfer) { maxStepTravelB = Math.max(maxStepTravelB, dxB); maxStepTravelP = Math.max(maxStepTravelP, dxP); }
        lastBx = r.b.x; lastPx = r.p.x;
        if (r.b.action && (r.b.action.exec ?? 0) !== lastExec) {
          lastExec = r.b.action.exec ?? 0;
              if ((BANDIT_ATTACKS as readonly string[]).includes(r.b.action.kind)) normalsUsed.add(r.b.action.kind);
        }
        for (const e of r.s.events) {
          if ((e.type === 'hit' || e.type === 'block') && e.target === r.pSlot) {
            const atk = (e as { attack?: string }).attack ?? '';
            if ((BANDIT_ATTACKS as readonly string[]).includes(atk)) normalHitsOrBlocks++;
          }
        }
        const sumNow = cooldownSum();
        if (sumNow > 0) sawCooldownCarry = true;
        if (sumNow < prevCooldownSum - 1e-6 && sumNow > 0) cooldownDecaySteps++;
        prevCooldownSum = sumNow;
      }
      assert.ok(normalsUsed.size >= 3, `${difficulty} seed ${seed}: core normals stay in regular use (${[...normalsUsed].join(', ')})`);
      assert.ok(normalHitsOrBlocks >= 5, `${difficulty} seed ${seed}: normals score real hits/blocks (${normalHitsOrBlocks})`);
      assert.ok(maxStepTravelB < 80 && maxStepTravelP < 80, `${difficulty} seed ${seed}: positions carry continuously without teleport resets (max per-step travel ${maxStepTravelB.toFixed(1)}/${maxStepTravelP.toFixed(1)})`);
      assert.ok(sawCooldownCarry && cooldownDecaySteps > 60, `${difficulty} seed ${seed}: reuse/response cooldowns actually armed and decayed continuously across exchanges (${cooldownDecaySteps} decay steps)`);
      r.session.dispose();
    }
    assert.ok(firstOpeners.size >= 3, `${difficulty}: legal openers vary across seeds (${[...firstOpeners].join(', ')})`);
  }
});

test('conditioned repeated retreat, held low/high guard and repeated jump never freeze Bandit and trigger distinct legal answers', () => {
  const runCondition = (condition: 'retreat' | 'lowGuard' | 'highGuard' | 'jump', difficulty: Difficulty, seed: number, seconds = 20) => {
    const r = newStorySession(difficulty, 'p2', seed);
    r.b.x = 900; r.b.facing = -1; r.p.x = 900 - 470; r.p.facing = 1;
    const starts: string[] = [];
    let lastExec = 0, stillRun = 0, maxStillS = 0, walkTicks = 0, airborneWalkTicks = 0, hitsOnJumper = 0, jumpEvents = 0, lastJumpAt = -999, prevAir = false;
    const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
    const total = Math.round(seconds / dt);
    for (let t = 0; t < total && r.s.phase === 'fighting'; t++) {
      const gap = Math.abs(r.b.x - r.p.x);
      const away = r.b.x > r.p.x ? { left: true } : { right: true };
      let inp: FightInput = held();
      if (condition === 'retreat') {
        if (gap < 560 && ((away.left && r.p.x > minX + 20) || (away.right && r.p.x < maxX - 20))) inp = held(away);
        else if (gap < 420 && ((away.left && r.p.x > minX + 10) || (away.right && r.p.x < maxX - 10))) inp = held(away);
      } else if (condition === 'lowGuard') {
        inp = held({ down: true, block: true });
      } else if (condition === 'highGuard') {
        inp = held({ block: true });
      } else {
        const pressJump = r.p.y === 0 && !r.p.action && r.p.stun <= 0 && !r.p.reaction && t - lastJumpAt >= 120;
        if (pressJump) lastJumpAt = t;
        inp = held({}, [], pressJump);
      }
      const evs = r.step(inp);
      if (r.p.hp <= 0) r.p.hp = r.p.maxHp;
      if (r.b.hp <= 0) r.b.hp = 45;
      const airNow = r.p.y > 0;
      if (airNow && !prevAir) jumpEvents++;
      prevAir = airNow;
      if (r.b.action && (r.b.action.exec ?? 0) !== lastExec) {
        lastExec = r.b.action.exec ?? 0;
        starts.push(r.b.action.kind);
      }
      const bFree = !r.b.action && r.b.stun <= 0 && !r.b.reaction && r.b.y === 0 && !r.b.dash;
      if (bFree) {
        if (Math.abs(r.b.velocity) > 20 || r.b.walk !== null) { walkTicks++; stillRun = 0; if (airNow) airborneWalkTicks++; }
        else { stillRun++; maxStillS = Math.max(maxStillS, stillRun * dt); }
      } else stillRun = 0;
      for (const e of evs) {
        if (e.type === 'hit' && e.target === r.pSlot && condition === 'jump') hitsOnJumper++;
      }
    }
    const count = (pred: (k: string) => boolean): number => starts.filter(pred).length;
    const res = {
      starts: starts.length, kinds: new Set(starts).size, maxStillS: +maxStillS.toFixed(2), walkS: +(walkTicks * dt).toFixed(2),
      airborneWalkTicks, jumpEvents, hitsOnJumper,
      headlong: count(k => k === 'banditHeadlong'),
      wave: count(k => k === 'banditGroundWave'),
      lows: count(k => k === 'banditLowShoe' || k === 'banditLowSweep' || k === 'banditLowStraight'),
      throws: count(k => k === 'banditSideThrow'),
      sky: count(k => k === 'banditSkyBelly'),
      normals: count(k => (BANDIT_ATTACKS as readonly string[]).includes(k)),
      specialStarts: count(k => EIGHT_SPECIALS.includes(k as SpecialKind)),
    };
    r.session.dispose();
    return res;
  };

  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seed of [7, 19]) {
      const label = `${difficulty} seed ${seed}`;
      const retreat = runCondition('retreat', difficulty, seed);
      assert.ok(retreat.headlong >= 1, `${label}: repeated retreat draws Running Headbutt (${retreat.headlong})`);
      assert.ok(retreat.walkS > 0.3 && retreat.maxStillS < 6, `${label}: retreat pressure keeps foot movement (${retreat.walkS}s walk, maxStill ${retreat.maxStillS}s)`);

      const lowG = runCondition('lowGuard', difficulty, seed);
      assert.equal(lowG.wave, 0, `${label}: Ground Wave never fires into held low guard`);
      assert.ok(lowG.starts >= 5 && lowG.throws + lowG.sky > 0, `${label}: held low guard draws throw/overhead answers (${lowG.throws} throws, ${lowG.sky} sky, maxStill ${lowG.maxStillS}s)`);

      const highG = runCondition('highGuard', difficulty, seed);
      assert.ok(highG.lows > 0, `${label}: held high guard is answered by low-line normals (${highG.lows} lows)`);

      const jump = runCondition('jump', difficulty, seed);
      assert.ok(jump.jumpEvents >= 5, `${label}: repeated jump pattern observed (${jump.jumpEvents} takeoffs)`);
      assert.ok(jump.airborneWalkTicks > 0 && jump.walkS > 0.5, `${label}: Bandit repositions on foot toward airborne target (${jump.airborneWalkTicks} airborne walk ticks)`);
      assert.ok(jump.maxStillS < 2.6, `${label}: repeated jumping never roots Bandit passively (max continuous still ${jump.maxStillS}s)`);
      assert.ok(jump.hitsOnJumper > 0 && jump.normals > 0, `${label}: landing/jump pressure meets normal hits (${jump.hitsOnJumper} clean hits on jumper)`);
    }
  }
});

function phasesOf(moveKind: string): { wa: number } {
  const m = moves[moveKind as keyof typeof moves];
  const w = m.cels.filter(c => c.phase === 'windup').reduce((s, c) => s + c.duration, 0);
  const a = m.cels.filter(c => c.phase === 'active').reduce((s, c) => s + c.duration, 0);
  return { wa: w + a };
}

function runAdaptivePair(difficulty: Difficulty, seed: number, banditSeat: Seat, seconds = 25): {
  adaptive: { taken: number; dealt: number; blocks: number }; unadapted: { taken: number; dealt: number; blocks: number };
} {
  const runOne = (adaptive: boolean) => {
    const r = newStorySession(difficulty, banditSeat, seed);
    r.b.x = 960; r.b.facing = -1; r.p.x = 960 - 340; r.p.facing = 1;
    let taken = 0, dealt = 0, blocks = 0;
    const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
    for (let t = 0; t < Math.round(seconds / dt) && r.s.phase === 'fighting'; t++) {
      const gap = Math.abs(r.b.x - r.p.x);
      const toward = r.b.x > r.p.x ? { right: true } : { left: true };
      const away = r.b.x > r.p.x ? { left: true } : { right: true };
      const bAct = r.b.action;
      const ph = bAct ? phasesOf(bAct.kind) : null;
      const inStrike = bAct && ph && bAct.time <= ph.wa;
      const recovering = bAct && ph && bAct.time > ph.wa;
      const wave = r.s.banditWave.active.find(w => !w.resolved && w.owner === r.bSlot);
      const tile = r.s.banditTile.active.find(w => !w.resolved && w.owner === r.bSlot);
      const skyLanding = bAct?.kind === 'banditSkyBelly' && bAct.sky?.landing != null ? bAct.sky.landing : null;
      const pFree = !r.p.action && r.p.stun <= 0 && !r.p.reaction && r.p.y === 0 && r.p.invulnerable <= 0
        && seatRuntime(r.s, r.pSeat).getup.state === null && !r.s.transfer;
      const mem = r.s.bandit[r.bSeat];
      const respOpen = mem.shoveResponse > 0 || mem.headlongResponse > 0 || mem.waveResponse > 0 || mem.skyResponse > 0
        || mem.tumbleResponse > 0 || mem.tileResponse > 0 || mem.canResponse > 0 || mem.throwResponse > 0 || mem.specialResponse > 0;
      let inp: FightInput = held();
      if (!adaptive) {
        if (gap > 170) inp = held(toward);
        else if (pFree && t % 36 === 0) inp = held({}, [press('light')]);
      } else if (bAct?.kind === 'banditNineCan') {
        if (pFree) { if (gap > 300) inp = held(toward); else if (t % 20 === 0) inp = held({}, [press('light')]); }
      } else if (skyLanding != null) {
        if (Math.abs(r.p.x - skyLanding) < 210) {
          const esc = Math.sign(r.p.x - skyLanding) || (r.p.x > 800 ? 1 : -1);
          const safeEsc = (r.p.x + esc * 60 < minX + 30 || r.p.x + esc * 60 > maxX - 30) ? -esc : esc;
          inp = held(safeEsc > 0 ? { right: true } : { left: true });
        } else if (pFree && bAct && bAct.time > 1.35) {
          if (gap > 300) inp = held(toward); else if (t % 22 === 0) inp = held({}, [press('light')]);
        }
      } else if (wave) inp = held({ down: true, block: true });
      else if (tile && Math.abs(tile.x - r.p.x) < 620) inp = held({ block: true });
      else if (bAct && inStrike) {
        if (bAct.kind === 'banditSideThrow') inp = held(away);
        else if (bAct.kind === 'banditGroundWave' || moves[bAct.kind].level === 'low') inp = held({ down: true, block: true });
        else inp = held({ block: true });
      } else if (pFree) {
        if (respOpen || recovering || (!bAct && mem.attackPause > 0.05)) {
          if (gap > 300) inp = held(toward); else if (t % 24 === 0) inp = held({}, [press('light')]);
        } else if (!bAct && gap > 360) inp = held(toward);
        else if (!bAct && gap < 280 && r.p.x > minX + 80 && r.p.x < maxX - 80) inp = held(away);
      }
      const evs = r.step(inp);
      if (r.p.hp <= 0) r.p.hp = 40; // keep observation window alive without touching positions/cooldowns
      if (r.b.hp <= 0) r.b.hp = 35;
      for (const e of evs) {
        if (e.type === 'hit' && e.target === r.pSlot) taken += e.power;
        if (e.type === 'hit' && e.target === r.bSlot) dealt += e.power;
        if (e.type === 'block' && e.target === r.pSlot) blocks++;
      }
    }
    r.session.dispose();
    return { taken, dealt, blocks };
  };
  return { adaptive: runOne(true), unadapted: runOne(false) };
}

test('play-side adaptation measurably reduces incoming damage and adds defense across seeds, seats and profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p2', 'p1'] as const) {
      let aTaken = 0, uTaken = 0, aBlocks = 0, uBlocks = 0;
      for (const seed of [3, 7, 19]) {
        const r = runAdaptivePair(difficulty, seed, seat, 25);
        assert.ok(r.adaptive.taken < r.unadapted.taken,
          `${difficulty} ${seat} seed ${seed}: adaptive player takes less clean damage (${r.adaptive.taken} < ${r.unadapted.taken})`);
        aTaken += r.adaptive.taken; uTaken += r.unadapted.taken;
        aBlocks += r.adaptive.blocks; uBlocks += r.unadapted.blocks;
      }
      assert.ok(aTaken < uTaken * 0.55, `${difficulty} ${seat}: aggregate adapted damage taken is far below unadapted (${aTaken} vs ${uTaken})`);
      assert.ok(aBlocks > uBlocks, `${difficulty} ${seat}: adaptive player earns real guard blocks (${aBlocks} vs ${uBlocks})`);
    }
  }
});

test('continued movement or attacks when special choices are unavailable (cooldowns and grants)', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    // 1. Special reuse timers all armed high in live policy memory: Bandit keeps moving and attacking with normals.
    const f = newStorySession(difficulty, 'p2', 23);
    Object.assign(f.s.bandit.p2, {
      shovePause: 120, headlongPause: 120, wavePause: 120, skyPause: 120, tumblePause: 120, tilePause: 120, throwPause: 120,
      shoveResponse: 0, specialResponse: 0, approachPause: 120,
    });
    let specialStarts = 0, normalStarts = 0, moveTicks = 0, lastExec = 0;
    for (let t = 0; t < 120 * 14; t++) {
      f.step(held());
      f.p.hp = f.p.maxHp;
      if (Math.abs(f.b.velocity) > 20) moveTicks++;
      if (f.b.action && (f.b.action.exec ?? 0) !== lastExec) {
        lastExec = f.b.action.exec ?? 0;
        if ((BANDIT_ATTACKS as readonly string[]).includes(f.b.action.kind)) normalStarts++;
        else specialStarts++;
      }
    }
    assert.equal(specialStarts, 0, `${difficulty}: no special starts while all special reuse pauses are live`);
    assert.ok(normalStarts >= 3 && moveTicks > 0, `${difficulty}: normals and foot movement continue when specials unavailable (${normalStarts} normals, ${moveTicks} move ticks)`);
    f.session.dispose();

    // 2. Special grants removed through a legal registry descriptor: route and movement continue without inventing specials.
    const base = FIGHTERS.descriptor('bandit');
    const strippedId = `bandit-normals-only-${difficulty}`;
    const stripped: FighterDescriptor = { ...base, id: strippedId, grants: base.grants.filter(g => !(EIGHT_SPECIALS as readonly string[]).includes(g)) };
    const registry: FighterRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), stripped]);
    const match: MatchConfig = { p1: 'boxer', p2: strippedId, controllers: { p1: 'human', p2: 'ai' } };
    const st = createFightState(difficulty, false, match, registry);
    const session = new FightSession(difficulty, false, st, undefined, undefined, registry, { p1: 7, p2: 7 });
    session.start();
    while (st.phase !== 'fighting') session.stepFrame(idleFightInput());
    st.worker.x = 1100; st.worker.facing = -1; st.player.x = 1100 - 520; st.player.facing = 1;
    let normals = 0, lastEx = 0;
    for (let i = 0; i < 600; i++) {
      session.stepFrame(held());
      st.player.hp = st.player.maxHp;
      if (st.worker.action && (st.worker.action.exec ?? 0) !== lastEx) {
        lastEx = st.worker.action.exec ?? 0;
        assert.ok((BANDIT_ATTACKS as readonly string[]).includes(st.worker.action.kind), `ungranted special never starts: ${st.worker.action.kind}`);
        normals++;
      }
    }
    assert.ok(normals >= 2, `${difficulty}: ungranted specials fall back to normal kit starts (${normals})`);
    session.dispose();
  }
});

test('shared pressure/reuse budget spans approach, projectile, transfer and landing and yields a real open response before replenishing', () => {
  assert.deepEqual([...BANDIT_BUDGET_SPECIALS].sort(), [
    'banditFloorTile', 'banditGroundWave', 'banditHeadlong', 'banditSideThrow', 'banditSkyBelly', 'banditTumble',
  ].sort(), 'budget covers Headlong (approach), Ground Wave + Floor slab (projectiles), Tumble + Side Throw (transfer), Sky Belly (landing)');

  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    // Live policy starts of the four-role special families increment specialUses on start.
    const r = newStorySession(difficulty, 'p2', 11);
    r.s.bandit.p2.waveStandoff = pacing.waveStandoffSeconds + 1;
    r.s.bandit.p2.waveThink = 0;
    r.s.bandit.p2.attackPause = 0;
    r.b.x = 800; r.b.facing = -1; r.p.x = 800 - 560; r.p.facing = 1;
    let startedWave = false;
    for (let t = 0; t < 900; t++) {
      r.step(held());
      r.p.hp = r.p.maxHp; r.b.hp = r.b.maxHp;
      if (r.b.action?.kind === 'banditGroundWave') { startedWave = true; break; }
    }
    assert.ok(startedWave, `${difficulty}: policy started Ground Wave for shared budget measurement`);
    assert.equal(r.s.bandit.p2.specialUses, 1, `${difficulty}: projectile special start spends one shared special budget use`);
    r.session.dispose();

    // Cross-category budget exhaustion: last budgeted start resolves -> shared specialResponse open window.
    const budgetRig = newStorySession(difficulty, 'p2', 11);
    const m = budgetRig.s.bandit.p2;
    m.specialUses = pacing.specialBudget - 1;
    m.specialResponse = 0;
    // Condition policy Tumble start with ripe observed swap value at a value-holding position (start spends last budget unit).
    m.tumbleValue = pacing.tumbleValueSeconds + 2;
    m.tumbleThink = 0;
    m.attackPause = 0;
    m.tumblePause = 0;
    m.tumbleResponse = 0;
    m.approachPause = 0;
    budgetRig.b.x = 430; budgetRig.b.facing = 1; budgetRig.p.x = 430 + 350; budgetRig.p.facing = -1;
    if (!tumbleCastSwapHasValue(430, 780, 1)) {
      for (let x = 250; x <= 1300; x += 5) {
        if (tumbleCastSwapHasValue(x, x + 350, 1)) { budgetRig.b.x = x; budgetRig.p.x = x + 350; break; }
      }
    }
    let startedTumble = false;
    for (let t = 0; t < 900; t++) {
      budgetRig.step(held());
      budgetRig.p.hp = budgetRig.p.maxHp;
      if (budgetRig.b.action?.kind === 'banditTumble') { startedTumble = true; break; }
    }
    assert.ok(startedTumble, `${difficulty}: budgeted transfer special Tumble started`);
    assert.equal(m.specialUses, pacing.specialBudget, 'Tumble start fills shared budget across categories');
    // Let Tumble run out naturally with target idle (unpinned), watching for shared response arming on resolution.
    let armedShared = -1;
    for (let i = 0; i < 600; i++) {
      budgetRig.step(held());
      budgetRig.p.hp = budgetRig.p.maxHp;
      if (m.specialResponse > 0) { armedShared = m.specialResponse; break; }
    }
    assert.ok(armedShared >= pacing.specialYield - 0.03, `${difficulty}: shared specialResponse armed at ${armedShared}s (>= ${pacing.specialYield}s)`);
    assert.ok(armedShared <= pacing.specialYield + 0.001, `${difficulty}: shared specialResponse never exceeds declared specialYield`);

    // While specialResponse is live: holds refuse specials and Bandit stays planted unguarded (even with ripe reads staged).
    m.waveStandoff = 10; m.tileStandoff = 10; m.skyLull = 10; m.tumbleValue = 10;
    let actionDuring = 0, guardDuring = 0, stepsSpent = 0;
    for (; stepsSpent < 1200; stepsSpent++) {
      if (m.specialResponse <= 0) break;
      budgetRig.step(held());
      if (m.specialResponse > 0.001 && budgetRig.b.action) actionDuring++;
      if (m.specialResponse > 0.001 && !budgetRig.b.action && budgetRig.b.blocking) guardDuring++;
    }
    assert.equal(actionDuring, 0, `${difficulty}: no actions start inside shared special yield`);
    assert.equal(guardDuring, 0, `${difficulty}: no guard raised inside shared special yield`);
    assert.ok(stepsSpent * dt >= pacing.specialYield - 0.05, `${difficulty}: shared special yield lasted its full declared window (${(stepsSpent * dt).toFixed(3)}s)`);
    assert.equal(m.specialUses, 0, `${difficulty}: shared special budget replenishes after its open yield elapses`);

    // Non-budgeted close reset (Belly Shove) does not consume the four-role budget count.
    m.specialUses = 0; m.shovePause = 0; m.shoveResponse = 0; m.crowdTime = pacing.shoveCrowdSeconds + 0.5;
    budgetRig.b.x = 800; budgetRig.b.facing = -1; budgetRig.p.x = 800 - 160; budgetRig.p.facing = 1;
    for (let i = 0; i < 300 && budgetRig.b.action?.kind !== 'banditBellyShove'; i++) {
      budgetRig.step(held());
      budgetRig.p.hp = budgetRig.p.maxHp;
    }
    assert.equal(budgetRig.b.action?.kind, 'banditBellyShove', 'shove started for non-budgeted check');
    assert.equal(m.specialUses, 0, 'Belly Shove does not spend the approach/projectile/transfer/landing budget');
    budgetRig.session.dispose();
  }
});

test('usable player response intervals are measured after guard, whiff, corner transfer and landing', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);

    // Guard measurement for Sky Belly (landing block) — family tests already measured guard for shove/headlong/wave/tumble/tile.
    {
      const r = newStorySession(difficulty, 'p2', 13);
      r.b.x = 1000; r.b.facing = -1; r.p.x = 1000 - 330; r.p.facing = 1;
      let started = false;
      for (let t = 0; t < 1200 && !started; t++) {
        r.step(held());
        r.p.hp = r.p.maxHp; r.b.hp = r.b.maxHp;
        started = r.b.action?.kind === 'banditSkyBelly';
      }
      assert.ok(started, 'Sky Belly started for landing guard measurement');
      const liveExec = r.b.action!.exec;
      const hp0 = r.p.hp;
      let guardBlocked = false;
      while (r.b.action && r.b.action.exec === liveExec) {
        const evs = r.step(held({ block: true }));
        if (evs.some(e => e.type === 'block' && (e as { attack?: string }).attack === 'banditSkyBelly')) guardBlocked = true;
      }
      assert.equal(guardBlocked, true, 'standing guard blocks landing overhead');
      assert.equal(r.p.hp, hp0, 'standing landing guard deals 0 HP');
      assert.ok(r.s.bandit.p2.skyResponse >= pacing.skyBlockYield - 0.06, `post-landing-block skyResponse open (${r.s.bandit.p2.skyResponse})`);
      r.session.dispose();
    }

    // Whiff measurements from proven policy starts with pure real defensive inputs: Sky Belly walk-out and Side Throw back-step.
    for (const whiffKind of ['banditSkyBelly', 'banditSideThrow'] as const) {
      const res = runFamilyWitness(difficulty, whiffKind, 'p2', true);
      const expected = whiffKind === 'banditSkyBelly' ? pacing.skyWhiffYield : pacing.throwWhiffYield;
      assert.ok(res.ok, `${difficulty} ${whiffKind}: whiff defense and retaliation witness verified`);
      assert.equal(res.cleanHpLostBeforeNextStart, 0, `${difficulty} ${whiffKind}: whiff defense avoids clean HP loss`);
      assert.ok(res.armedResponseSec >= expected - 0.03, `${difficulty} ${whiffKind}: whiff response window ${res.armedResponseSec}s >= ${expected}s`);
      assert.ok(res.punishBeforeNextStart && res.hpLostByBandit > 0, `${difficulty} ${whiffKind}: real retaliation lands inside usable whiff window`);
    }

    // Corner transfer: Side Throw where fair side swap cannot fit resolves as bounded same-side knockdown,
    // never attacks down/getup/transfer, and hands control back before the next Bandit offensive contact.
    for (const [bx, dir, label] of [[380, 1, 'left-wall mirror'], [1220, -1, 'right-wall mirror']] as const) {
      const plan = sideThrowLandingPlan(bx, dir);
      assert.equal(plan.swap, false, `${label}: fixture is a non-swap corner landing plan`);
      const r = newStorySession(difficulty, 'p2', 6);
      r.b.x = bx; r.b.facing = dir; r.p.x = bx + dir * 165; r.p.facing = -dir as 1 | -1;
      let caught = false;
      for (let t = 0; t < 2400; t++) {
        // Real held guard + small approach keeps target catchable until policy chooses throw.
        const gap = Math.abs(r.b.x - r.p.x);
        const toward = r.b.x > r.p.x ? { right: true } : { left: true };
        r.step(gap > 192 ? held(toward) : held({ block: true }));
        r.p.hp = r.p.maxHp;
        if (r.s.sideThrow.live && r.s.sideThrow.live.target === r.pSlot) { caught = true; break; }
        if (r.b.hp < 40) r.b.hp = r.b.maxHp;
      }
      if (!caught) {
        // Bounded fallback across deterministic seeds for rare early-shove interference.
        r.session.dispose();
        const alt = newStorySession(difficulty, 'p2', 3);
        alt.b.x = bx; alt.b.facing = dir; alt.p.x = bx + dir * 165; alt.p.facing = -dir as 1 | -1;
        let got = false;
        for (let t = 0; t < 2400; t++) {
          const gap = Math.abs(alt.b.x - alt.p.x);
          const toward = alt.b.x > alt.p.x ? { right: true } : { left: true };
          alt.step(gap > 192 ? held(toward) : held({ block: true }));
          alt.p.hp = alt.p.maxHp;
          if (alt.s.sideThrow.live && alt.s.sideThrow.live.target === alt.pSlot) { got = true; break; }
        }
        assert.ok(got, `${label} ${difficulty}: policy side throw caught guarded corner target`);
        runCornerTransferContinuation(alt, label, difficulty);
        continue;
      }
      runCornerTransferContinuation(r, label, difficulty);
    }

  }
});

function runCornerTransferContinuation(r: Rig, label: string, difficulty: Difficulty): void {
  const plan = r.s.sideThrow.live;
  assert.ok(plan && plan.target === r.pSlot);
  const expectedLanding = plan.landingX;
  let attackedWhileDownOrGetup = false, sawReleaseHit = false, releases = 0;
  for (let t = 0; t < 900; t++) {
    const preFree = r.p.stun <= 0 && !r.p.reaction && r.p.y === 0 && seatRuntime(r.s, r.pSeat).getup.state === null && !r.s.transfer;
    const evs = r.step(held());
    for (const e of evs) {
      if (e.type === 'hit' && e.target === r.pSlot && (e as { attack?: string }).attack === 'banditSideThrow') { sawReleaseHit = true; releases++; }
    }
    const downOrGetup = r.p.reaction === 'down' || r.p.reaction === 'getup' || seatRuntime(r.s, r.pSeat).getup.state !== null || !!r.s.transfer;
    if (downOrGetup && r.b.action && (r.b.action.time ?? 0) <= dt + 1e-9) attackedWhileDownOrGetup = true;
    // Stop once victim stands free again after landing.
    if (t > 30 && preFree && !downOrGetup && r.p.reaction === null && r.p.stun <= 0 && seatRuntime(r.s, r.pSeat).getup.state === null && !r.s.transfer) break;
    if (r.b.hp < 40) r.b.hp = r.b.maxHp;
  }
  assert.equal(sawReleaseHit, true, `${label}: release dealt damage once`);
  assert.equal(releases, 1, `${label}: exactly one release hit event`);
  assert.ok(r.p.x >= 350 && r.p.x <= 1250, `${label}: corner landing stays inside shared composition band (${r.p.x})`);
  assert.ok(Math.abs(r.p.x - expectedLanding) <= 12, `${label}: victim landed on planned bounded landing X`);
  assert.equal(attackedWhileDownOrGetup, false, `${label}: policy never starts an attack into down/getup/transfer`);

  // From free control: player can act and reaches next clean-hit threat only after a usable interval.
  let toNextCleanHit = -1, toNextStart = -1, playerActed = false;
  for (let i = 0; i < 1200; i++) {
    const g = Math.abs(r.b.x - r.p.x);
    const inp = !playerActed ? (g > 310 ? held(r.b.x > r.p.x ? { right: true } : { left: true }) : held({}, [press('light')])) : held();
    const evs = r.step(inp);
    if (r.p.action && !playerActed) playerActed = true;
    if (toNextStart < 0 && r.b.action) toNextStart = i * dt;
    for (const e of evs) if (e.type === 'hit' && e.target === r.pSlot && toNextCleanHit < 0) toNextCleanHit = i * dt;
    if (toNextCleanHit >= 0 || i > 900) break;
  }
  assert.equal(playerActed, true, `${label}: player regains voluntary action immediately after wake-up`);
  assert.ok(toNextStart > 0.05, `${label} ${difficulty}: next CPU offensive start comes after a positive usable interval (${toNextStart.toFixed(3)}s)`);
  assert.ok(toNextCleanHit < 0 || toNextCleanHit >= toNextStart, `${label} ${difficulty}: clean hit never lands before its offensive start`);
}

test('finite-combo sequence termination hands back controls across specials, hitstop, knockdown, projectiles, throw and can', () => {
  // Boundary unit check of plan/accept for special lifts.
  {
    const seq = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
    const plan = planContact(seq, 300);
    assert.equal(plan.terminal, true, 'contact filling SEQUENCE_CONTACTS is terminal');
    acceptContact(seq, plan, 300);
    assert.equal(seq.handback, true);
    assert.equal(seq.total, 0);
  }

  for (const deliver of ['banditHeadlong', 'banditFloorTile', 'banditBellyShove'] as const) {
    const match: MatchConfig = { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
    const s = createFightState('street', false, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    const b = s.player, p = s.worker; // attacker Bandit on p1, defender Boxer on p2
    const rt = seatRuntime(s, 'p2');
    const gap = deliver === 'banditHeadlong' ? 480 : deliver === 'banditFloorTile' ? 640 : 155;
    b.x = 400; b.facing = 1; p.x = 400 + gap; p.facing = -1;
    const queue = chordStepsFor(deliver, 1);
    let terminal = false, sawSpecialStart = false;
    for (let t = 0; t < 400 && !terminal; t++) {
      if (b.action && b.action.kind === deliver && !b.action.connected) {
        rt.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
        sawSpecialStart = true;
      }
      session.stepRound({ p1: queue.shift() ?? chordFrame(), p2: chordFrame() });
      if (rt.sequence.handback) terminal = true;
    }
    assert.equal(sawSpecialStart, true, `${deliver}: human Bandit chord started special for terminal delivery`);
    assert.equal(terminal, true, `${deliver}: real clean contact at SEQUENCE_CONTACTS boundary arms hand-back`);

    // Hitstop steps never clear hand-back and deal no further HP.
    p.hp = Math.max(p.hp, 120);
    const hpProtected = p.hp;
    s.hitstop = 0.2;
    for (let i = 0; i < 40; i++) {
      rt.sequence = { total: 0, airborne: 0, handback: true };
      session.stepRound({ p1: chordFrame(), p2: chordFrame() });
      assert.equal(rt.sequence.handback, true, `${deliver}: frozen hitstop step never clears hand-back`);
    }
    assert.equal(p.hp, hpProtected, `${deliver}: defender loses 0 HP during protected hand-back/hitstop interval`);

    // One full unfrozen free control step releases hand-back only at step end (contacts resolved first).
    b.action = null; b.stun = 0; b.reaction = null; b.stop = 0; b.x = 800; b.facing = 1;
    p.reaction = null; p.stun = 0; p.stop = 0; p.y = 0; p.vy = 0; p.action = null; p.invulnerable = 0; p.x = 300;
    rt.getup.state = null;
    if (s.transfer?.victim === 'worker') s.transfer = null;
    rt.sequence = { total: 0, airborne: 0, handback: true };
    s.hitstop = 0;
    assert.equal(defenderFree(s, 'p2'), true, 'hand-back release step starts genuinely free');
    session.stepRound({ p1: chordFrame(), p2: chordFrame({ left: true }) });
    assert.equal(rt.sequence.handback, false, 'one full unfrozen free control step ends hand-back at step end');
    assert.deepEqual({ ...rt.sequence }, { total: 0, airborne: 0, handback: false });

    // Live Floor slab projectile into defender hand-back emits suppressed with 0 damage and 0 control denial.
    b.action = null; b.stun = 0; b.reaction = null; b.stop = 0; b.crouch = false; b.blocking = false;
    b.x = 400; b.facing = 1; p.x = 1040; p.facing = -1;
    s.banditTile.active.length = 0; s.banditTile.cooldownUntil.player = 0;
    if (s.transfer?.victim === 'worker') s.transfer = null;
    const tileQueue = [...chordStepsFor('banditFloorTile', 1)];
    let sawSuppressed = false;
    for (let t = 0; t < 400 && !sawSuppressed; t++) {
      rt.sequence = { total: 0, airborne: 0, handback: true };
      p.reaction = null; p.stun = 0; p.y = 0; p.invulnerable = 0; p.action = null;
      session.stepRound({ p1: tileQueue.shift() ?? chordFrame(), p2: chordFrame() });
      p.hp = hpProtected; b.hp = b.maxHp;
      for (const e of s.events) {
        if (e.type === 'projectile' && e.projectile.outcome === 'suppressed') sawSuppressed = true;
      }
    }
    assert.equal(sawSuppressed, true, `${deliver}: live projectile contact during hand-back emits suppressed instead of damage`);
    assert.equal(p.hp, hpProtected, `${deliver}: suppressed projectile dealt zero HP`);
    session.dispose();
  }

  // Side Throw catch is refused while defender hand-back is armed across the whole catch window.
  {
    const s = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    s.worker.x = 800; s.worker.facing = -1; s.player.x = 800 - 170; s.player.facing = 1;
    s.bandit.p2.throwRead = 5; s.bandit.p2.throwSeenAction = true; s.bandit.p2.throwPause = 0; s.bandit.p2.throwResponse = 0;
    s.bandit.p2.attackPause = 0; s.bandit.p2.shovePause = 60; s.bandit.p2.shoveResponse = 0;
    let throwStarted = false;
    for (let i = 0; i < 900 && !throwStarted; i++) {
      session.stepFrame(held());
      s.player.hp = 200;
      throwStarted = s.worker.action?.kind === 'banditSideThrow';
    }
    assert.equal(throwStarted, true, 'policy started side throw for hand-back catch test');
    for (let i = 0; i < 80; i++) {
      seatRuntime(s, 'p1').sequence = { total: 0, airborne: 0, handback: true };
      session.stepFrame(held());
      assert.equal(s.sideThrow.live, null, `no side throw catch attaches during protected hand-back (step ${i})`);
      s.player.hp = 200;
      if (!s.worker.action) break;
    }
    session.dispose();
  }
});

test('repeated special use never traps the player with an unavoidable follow-up after knockdown or in sustained exchanges', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const r = newStorySession(difficulty, 'p2', 31);
    r.b.x = 960; r.b.facing = -1; r.p.x = 960 - 260; r.p.facing = 1;
    let attacksIntoProtectedWake = 0, cleanHits = 0, maxSeqTotal = 0, hitsDuringHandback = 0, responseSteps = 0;
    let lastExec = 0, actionStarts = 0, specialStarts = 0;
    const rt = seatRuntime(r.s, r.pSeat);
    for (let t = 0; t < 120 * 40 && r.s.phase === 'fighting'; t++) {
      const handbackBefore = rt.sequence.handback;
      const inp = (Math.floor(t / 240) % 2 === 0) ? held() : held({ block: true });
      const evs = r.step(inp);
      if (r.p.hp < 45) r.p.hp = r.p.maxHp;
      if (r.b.hp < 25) r.b.hp = 50;
      maxSeqTotal = Math.max(maxSeqTotal, rt.sequence.total);
      const mem = r.s.bandit[r.bSeat];
      if (mem.specialResponse > 0 || mem.shoveResponse > 0 || mem.waveResponse > 0 || mem.skyResponse > 0 || mem.tumbleResponse > 0 || mem.tileResponse > 0 || mem.throwResponse > 0 || mem.headlongResponse > 0) responseSteps++;
      for (const e of evs) {
        if (e.type === 'hit' && e.target === r.pSlot) {
          cleanHits++;
          if (handbackBefore) hitsDuringHandback++;
        }
      }
      if (r.b.action && (r.b.action.exec ?? 0) !== lastExec) {
        lastExec = r.b.action.exec ?? 0;
        actionStarts++;
        if (EIGHT_SPECIALS.includes(r.b.action.kind as SpecialKind)) specialStarts++;
        if ((r.b.action.time ?? 0) <= dt + 1e-9) {
          const protectedTarget = r.p.reaction === 'down' || r.p.reaction === 'getup' || rt.getup.state !== null || r.p.invulnerable > 0 || !!r.s.transfer;
          if (protectedTarget) attacksIntoProtectedWake++;
        }
      }
    }
    assert.ok(actionStarts >= 10 && specialStarts >= 3, `${difficulty}: repeated special pressure runs real starts (${actionStarts} starts, ${specialStarts} specials)`);
    assert.ok(cleanHits >= 5 && responseSteps > 100, `${difficulty}: repeated pressure connects and leaves response windows (${cleanHits} clean hits, ${responseSteps} response steps)`);
    assert.equal(attacksIntoProtectedWake, 0, `${difficulty}: Bandit never starts an attack into down/getup/invulnerable/transfer protection`);
    assert.ok(maxSeqTotal < SEQUENCE_CONTACTS, `${difficulty}: sequence budget never exceeds SEQUENCE_CONTACTS without terminal reset (${maxSeqTotal})`);
    assert.equal(hitsDuringHandback, 0, `${difficulty}: protected hand-back frames never take a clean hit`);
    r.session.dispose();
  }
});

test('retry reset clears live phased state, spent can charge, hazards and policy memory to fresh round state', () => {
  const story = stageById('bandit');
  const match: MatchConfig = { p1: 'boxer', p2: story.encounter!.character, controllers: { p1: 'human', p2: 'ai' } };
  for (const difficulty of ['warmup', 'street'] as const) {
    // Build a dirty mid-phased live state: spent can charge + pending heal, live throw, wave/tile ledgers, hand-back and policy counters.
    const dirty = createFightState(difficulty, false, match, FIGHTERS);
    dirty.worker.hp = 34; dirty.player.hp = 77;
    dirty.banditNineCan.seats.worker.charge = 0;
    dirty.banditNineCan.seats.worker.pendingExec = 3;
    dirty.bandit.p2.specialUses = 3; dirty.bandit.p2.specialResponse = 1.2; dirty.bandit.p2.jumpReads = 3; dirty.bandit.p2.shovePause = 4;
    seatRuntime(dirty, 'p2').sequence = { total: 4, airborne: 2, handback: true };

    // Production retry construction path (same as app.ts host relaunch): fresh FightSession for same matchup/difficulty, start() + countdown.
    const freshState = createFightState(difficulty, false, match, FIGHTERS);
    const fresh = new FightSession(difficulty, false, freshState, undefined, undefined, FIGHTERS, { p1: 41, p2: 41 });
    fresh.start();
    while (freshState.phase !== 'fighting') fresh.stepFrame(idleFightInput());
    const st = freshState;
    assert.equal(st.worker.hp, 240, 'retry restores Bandit to full HP');
    assert.equal(st.player.hp, 200, 'retry restores Boxer 200 HP');
    assert.equal(st.banditNineCan.seats.worker.charge, 1, 'retry restores fresh can charge');
    assert.equal(st.banditNineCan.seats.worker.pendingExec, 0, 'retry clears pending heal');
    assert.equal(st.sideThrow.live, null, 'retry clears live side throw hold');
    assert.equal(st.transfer, null, 'retry clears side transfer transport');
    assert.equal(st.banditWave.active.length, 0, 'retry clears live Ground Wave hazards');
    assert.equal(st.banditTile.active.length, 0, 'retry clears live Floor slabs');
    const freshMem: Record<string, unknown> = { ...st.bandit.p2 };
    assert.equal(freshMem.specialUses, 0);
    assert.equal(freshMem.specialResponse, 0);
    assert.equal(freshMem.jumpReads, 0);
    assert.equal(freshMem.shovePause, 0);
    assert.equal(freshMem.lastKind, null);
    assert.deepEqual({ ...st.p2.sequence }, { total: 0, airborne: 0, handback: false });
    fresh.dispose();
  }
});

test('save restore midway through live phased actions preserves exact continuation and new policy memory round-trips', () => {
  const points: Array<{ name: string; kind: string; reach: (r: Rig) => boolean }> = [
    {
      name: 'Sky Belly locked marker hold', kind: 'banditSkyBelly',
      reach: (r) => r.b.action?.kind === 'banditSkyBelly' && r.b.action.sky?.landing != null && r.b.action.time > 0.8,
    },
    {
      name: 'Sky Belly visible descent', kind: 'banditSkyBelly',
      reach: (r) => r.b.action?.kind === 'banditSkyBelly' && r.b.action.sky?.landing != null && r.b.action.time > 1.32 && r.b.y > 200,
    },
    {
      name: 'Side Throw attached hold pre-release', kind: 'banditSideThrow',
      reach: (r) => !!(r.s.sideThrow.live && !r.s.sideThrow.live.released && r.s.sideThrow.live.target === r.pSlot),
    },
    {
      name: 'Tumble pending side transfer transport', kind: 'banditTumble',
      reach: (r) => !!r.s.transfer && r.b.action?.kind === 'banditTumble',
    },
    {
      name: "Red '9' can pending heal before completion", kind: 'banditNineCan',
      reach: (r) => r.b.action?.kind === 'banditNineCan' && r.s.banditNineCan.seats[r.bSlot].pendingExec !== 0 && r.b.action.time > 0.2 && r.s.banditNineCan.seats[r.bSlot].healedExec === 0,
    },
    {
      name: 'Floor slab live flight', kind: 'banditFloorTile',
      reach: (r) => r.s.banditTile.active.some(item => !item.resolved && item.age > 0.08),
    },
  ];

  for (const point of points) {
    const seed = point.kind === 'banditSideThrow' ? 6 : 11;
    const r = newStorySession('street', 'p2', seed, true);
    const kind = point.kind as SpecialKind;
    const pos = startPositionsFor(kind, true);
    r.b.x = pos.banditX; r.b.facing = pos.dir; r.p.x = pos.banditX + pos.dir * pos.gap; r.p.facing = -pos.dir as 1 | -1;
    if (kind === 'banditNineCan') r.b.hp = 36;
    let reached = false;
    for (let t = 0; t < 3600 && !reached; t++) {
      r.step(conditionInput(r, kind));
      // Keep fixture alive only before snapshot capture so snapshot records a clean live phased moment.
      if (r.p.hp < 50) r.p.hp = r.p.maxHp;
      if (kind !== 'banditNineCan' && r.b.hp < 30) r.b.hp = r.b.maxHp;
      reached = point.reach(r);
    }
    assert.ok(reached, `${point.name}: reached live phased action state naturally through session steps`);

    const text = serializeTrainingSnapshot(r.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.bandit, r.s.bandit, `${point.name}: snapshot carries all Bandit policy memory fields verbatim`);
    // Legacy moment without new #1131 keys loads with zero defaults:
    const legacyObj = JSON.parse(text) as { state?: { bandit?: Record<string, Record<string, unknown>> } };
    const rawBandit = legacyObj.state?.bandit ?? (JSON.parse(text) as { bandit?: Record<string, Record<string, unknown>> }).bandit;
    if (rawBandit) {
      for (const seatKey of ['p1', 'p2']) {
        if (rawBandit[seatKey]) {
          for (const key of ['specialUses', 'specialResponse', 'jumpReads', 'jumpWindow', 'jumpAirborne']) delete rawBandit[seatKey]![key];
        }
      }
    }
    const legacyParsed = parseTrainingSnapshot(JSON.stringify(legacyObj), { fighters: FIGHTERS });
    assert.equal(legacyParsed.state.bandit.p2.specialUses, 0, 'legacy moment missing new keys loads default specialUses 0');
    assert.equal(legacyParsed.state.bandit.p2.jumpAirborne, false, 'legacy moment missing new keys loads default jumpAirborne false');

    const restored = restoreTrainingSnapshot(parsed);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const liveTrace: string[] = [], restoredTrace: string[] = [];
    for (let i = 0; i < 480; i++) {
      const sample = i % 72 === 0 ? held({}, [press('light')]) : i % 72 < 18 ? held({ left: true }) : held();
      r.session.stepFrame(sample);
      restoredSession.stepFrame(sample);
      liveTrace.push(stateSignature(r.s));
      restoredTrace.push(stateSignature(restored));
    }
    assert.deepEqual(restoredTrace, liveTrace, `${point.name}: restored continuation matches live for 480 frames`);
    assert.deepEqual(restored.bandit, r.s.bandit, `${point.name}: policy memory stays identical after 480 steps`);
    r.session.dispose();
    restoredSession.dispose();
  }
});

function stateSignature(s: Fight): string {
  const f = (x: Fighter): string => `${x.x.toFixed(3)},${x.y.toFixed(3)},${x.facing},${x.hp},${x.action?.kind ?? ''}:${x.action?.exec ?? ''}:${(x.action?.time ?? 0).toFixed(3)},${x.reaction ?? ''},${x.stun.toFixed(3)}`;
  return `${f(s.player)}|${f(s.worker)}|${s.bandit.p2.liveExec}|${s.bandit.p2.specialUses}|${s.bandit.p2.specialResponse.toFixed(4)}|${s.bandit.p2.jumpReads}|${s.bandit.p2.rngState}|${s.sideThrow.live ? `${s.sideThrow.live.released}:${s.sideThrow.live.landingX}` : ''}|${s.banditNineCan.seats.worker.healedExec}`;
}

test('real replay recording reproduces human eight-special chords and named CPU specials with zero mismatches', () => {
  // Human Bandit on p1 runs all eight real chords against p2; CPU Bandit on p2 runs named policy in a Boxer-vs-Bandit Story match.
  for (const difficulty of ['warmup', 'street'] as const) {
    {
      const match: MatchConfig = { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
      const session = new FightSession(difficulty, false, undefined, undefined, match, FIGHTERS, { p1: 11, p2: 23 });
      const recorder = new FightReplayRecorder({ difficulty, training: false, dummy: session.state.training.dummy, match, build: 'bandit-finale-human-1131' }, session.profile());
      session.start();
      recorder.transition('start');
      const humanKinds = new Set<string>();
      let queue: FightInput[] = [], chordIndex = 0;
      for (let t = 0; t < 1500; t++) {
        if (session.state.phase !== 'fighting') {
          const inp = idleFightInput();
          session.stepFrame(inp);
          recorder.record(session.state, inp);
          continue;
        }
        if (queue.length === 0) {
          // Position spacing is NOT touched: steer on foot with real direction inputs toward chord's band, then press chord.
          queue = chordStepsFor(EIGHT_SPECIALS[chordIndex % EIGHT_SPECIALS.length]!, session.state.player.facing);
          chordIndex++;
        }
        const human = queue.shift() ?? idleFightInput();
        session.stepFrame(human);
        recorder.record(session.state, human);
        if (session.state.player.action) humanKinds.add(session.state.player.action.kind);
      }
      assert.ok(humanKinds.size >= 3, `${difficulty}: human replay run contains multiple special/move kinds (${[...humanKinds].join(', ')})`);
      const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
      const replay = parseFightReplay(text, { build: 'bandit-finale-human-1131' });
      const check = checkFightReplay(replay, { build: 'bandit-finale-human-1131' });
      assert.equal(check.ok, true, `${difficulty} human Bandit replay matches live (${check.mismatches.slice(0, 2).join('; ')})`);
      assert.deepEqual(check.mismatches, []);
      session.dispose();
    }
    {
      const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
      const session = new FightSession(difficulty, false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 41 });
      const recorder = new FightReplayRecorder({ difficulty, training: false, dummy: session.state.training.dummy, match, build: 'bandit-finale-cpu-1131' }, session.profile());
      session.start();
      recorder.transition('start');
      const cpuSpecials = new Set<string>();
      let lastPress = -999;
      const s = session.view();
      for (let i = 0; i < 1800; i++) {
        const gap = Math.abs(s.worker.x - s.player.x);
        const toward = s.worker.x > s.player.x ? { right: true } : { left: true };
        let sample: FightInput = held();
        if (s.player.action === null && s.player.stun <= 0 && !s.player.reaction) {
          if (gap > 180) sample = held(toward);
          else if (i - lastPress >= 20) { lastPress = i; sample = held({}, [press('light')]); }
        } else if (s.worker.action) sample = held({ block: true });
        session.stepFrame(sample);
        recorder.record(session.state, sample);
        if (s.worker.action && EIGHT_SPECIALS.includes(s.worker.action.kind as SpecialKind)) cpuSpecials.add(s.worker.action.kind);
      }
      assert.ok(cpuSpecials.size >= 1, `${difficulty}: live recording contains named policy special starts (${[...cpuSpecials].join(', ')})`);
      const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
      const replay = parseFightReplay(text, { build: 'bandit-finale-cpu-1131' });
      const check = checkFightReplay(replay, { build: 'bandit-finale-cpu-1131' });
      assert.equal(check.ok, true, `${difficulty} CPU Bandit replay matches live (${check.mismatches.slice(0, 2).join('; ')})`);
      assert.deepEqual(check.mismatches, []);
      session.dispose();
    }
  }
});
