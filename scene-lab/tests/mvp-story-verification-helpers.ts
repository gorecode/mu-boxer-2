import { expect, type Page } from '@playwright/test';
import { moves } from '../src/fight/moves.ts';
import { grandmaFightPlan, walkAndKick, winGrandmaFight } from './gamepad-helpers.ts';

export interface ArenaSnapshot {
  d: Record<string, string>;
  playerHp: number;
  workerHp: number;
  playerGuard: number;
  workerGuard: number;
  playerReaction: string;
  playerBlock: string;
}

export async function snapshot(page: Page): Promise<ArenaSnapshot> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('#arena')!;
    const d = { ...el.dataset } as Record<string, string>;
    const val = (id: string, fallback = 0) => {
      const raw = document.querySelector(id)?.getAttribute('aria-valuenow');
      return raw === null || raw === undefined || raw === '' ? fallback : Number(raw);
    };
    return {
      d,
      playerHp: val('#player-health'),
      workerHp: val('#worker-health'),
      playerGuard: Number(d.playerGuard ?? val('#player-guard', 100)),
      workerGuard: Number(d.workerGuard ?? val('#worker-guard', 100)),
      playerReaction: d.playerReaction ?? '',
      playerBlock: d.playerBlock ?? '',
    };
  });
}

export type MoveInfo = {
  windup: number;
  active: number;
  range: number;
  level: string;
  recovery: number;
  cels: readonly { phase: string; duration: number }[];
  slide?: { distance: number };
  pounce?: { distance: number };
  hop?: { distance: number };
  kneeJump?: { distance: number };
  travel?: { slide: number };
  advance?: number[];
};
export const moveOf = (kind: string): MoveInfo | undefined => (moves as unknown as Record<string, MoveInfo>)[kind];
export function reachOf(m: MoveInfo): number {
  return m.range + Math.max(
    m.slide?.distance ?? 0, m.pounce?.distance ?? 0, m.hop?.distance ?? 0,
    m.kneeJump?.distance ?? 0, m.travel?.slide ?? 0, ...(m.advance ?? [0]),
  );
}
export function totalOf(m: MoveInfo): number {
  return m.cels.reduce((sum, cel) => sum + cel.duration, 0);
}

export class Keys {
  held = new Set<string>();
  private readonly page: Page;
  constructor(page: Page) { this.page = page; }
  async set(key: string, down: boolean): Promise<void> {
    if (down && !this.held.has(key)) { await this.page.keyboard.down(key); this.held.add(key); }
    else if (!down && this.held.has(key)) { await this.page.keyboard.up(key); this.held.delete(key); }
  }
  async apply(k: { left?: boolean; right?: boolean; down?: boolean; block?: boolean }): Promise<void> {
    await this.set('KeyA', k.left === true);
    await this.set('KeyD', k.right === true);
    await this.set('KeyS', k.down === true);
    await this.set('KeyL', k.block === true);
  }
  async toward(playerX: number, workerX: number): Promise<void> {
    const workerRight = workerX > playerX;
    await this.apply({ left: !workerRight, right: workerRight, down: false, block: false });
  }
  async release(): Promise<void> {
    for (const key of [...this.held]) await this.set(key, false);
  }
}

export interface GuardDecision { danger: boolean; low: boolean; kind: string; active: boolean }

/** Guard read for the current snapshot. Movement reach includes slides, pounces, hops and travel. */
export function threatGuard(s: Record<string, string>, lowProfile: boolean): GuardDecision {
  const wAction = s.workerAction ?? '';
  const actionTime = Number(s.workerActionTime ?? 0);
  const gap = Math.abs(Number(s.workerX) - Number(s.playerX));
  const move = moveOf(wAction);
  const clods = Number(s.clods ?? 0), shots = Number(s.shots ?? 0), tickets = Number(s.tickets ?? 0);
  const bricks = Number(s.bricks ?? 0), folders = Number(s.folders ?? 0);
  const shotKind = s.shotKind ?? '';
  const dog = (s.workerDog ?? '') !== '';
  const active = !!move && actionTime <= move.windup + move.active + 0.001 && gap <= reachOf(move) + 110;
  if (active && move) {
    if (wAction === 'lowHigh') return { danger: true, low: actionTime <= 0.48, kind: wAction, active };
    const low = move.level === 'low' || (lowProfile && move.level !== 'high' && move.level !== 'overhead');
    return { danger: true, low, kind: wAction, active };
  }
  if (clods > 0) return { danger: true, low: false, kind: 'clod', active: false };
  if (shots > 0) return { danger: true, low: shotKind === 'shotDown', kind: `shot:${shotKind}`, active: false };
  if (tickets > 0) return { danger: true, low: false, kind: 'ticket', active: false };
  if (bricks > 0) return { danger: true, low: false, kind: 'brick', active: false };
  if (folders > 0) return { danger: true, low: false, kind: 'folder', active: false };
  if (dog) return { danger: true, low: false, kind: 'dog', active: false };
  return { danger: false, low: lowProfile, kind: '', active: false };
}

export interface StageContext {
  stage: string;
  difficulty: 'warmup' | 'street';
  character: string;
  opponentName: string;
  arena: string;
  capture?: (label: string) => Promise<void>;
}

export interface StageResult {
  chapter: string;
  character: string;
  opponentName: string;
  arena: string;
  difficulty: string;
  threat: Record<string, unknown>;
  defense: Record<string, unknown>;
  answer: Record<string, unknown>;
  streetPunish?: Record<string, unknown>;
  repeats?: Record<string, unknown>;
  finish: Record<string, unknown>;
  rawActions: string[];
  [key: string]: unknown;
}

function finishRecord(s: ArenaSnapshot, actions: readonly string[], startedAt: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    result: 'win',
    endingReason: s.d.endingReason ?? '',
    phase: s.d.phase ?? '',
    time: Number(Number(s.d.time ?? 0).toFixed(3)),
    playerHp: s.playerHp,
    workerHp: s.workerHp,
    actions,
    realMs: Date.now() - startedAt,
    ...extra,
  };
}

async function runUntilResult(page: Page, maxTicks: number, tickMs = 20): Promise<void> {
  for (let i = 0; i < maxTicks; i++) {
    const phase = await page.locator('#arena').getAttribute('data-phase');
    if (phase !== 'fighting' && phase !== 'countdown' && phase !== 'ending') break;
    await page.clock.runFor(phase === 'ending' ? 50 : tickMs);
  }
}

/** Aggressive Boxer pressure that keeps a level-aware guard on live threats (Worker/Officer/Animator/Slider finishes). */
async function finishAggressive(page: Page, keys: Keys, options: {
  lowProfile: boolean; maxTicks?: number; log?: (line: string) => void; trace?: string[];
}): Promise<void> {
  const { lowProfile } = options;
  const actions: string[] = options.trace ?? [];
  let lastAction = '', lastHp = 200;
  const limit = options.maxTicks ?? 12000;
  for (let i = 0; i < limit; i++) {
    const { d: s, playerHp } = await snapshot(page);
    const phase = s.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const wAction = s.workerAction ?? '';
    if (wAction && wAction !== lastAction) actions.push(wAction);
    lastAction = wAction;
    if (playerHp < lastHp) { options.log?.(`${s.time}: hurt ${lastHp}->${playerHp} by ${wAction}`); }
    lastHp = playerHp;
    const guard = threatGuard(s, lowProfile);
    if (guard.danger) {
      await keys.apply({ block: true, down: guard.low });
      await page.clock.runFor(20);
      continue;
    }
    const gap = Math.abs(Number(s.workerX) - Number(s.playerX));
    if (gap > (lowProfile ? 330 : 330)) {
      await keys.toward(Number(s.playerX), Number(s.workerX));
      await page.clock.runFor(20);
      continue;
    }
    const pAction = s.playerAction ?? '';
    const pReaction = s.playerReaction ?? '';
    if (pAction === '' && pReaction === '') {
      await keys.apply({ block: false, down: lowProfile });
      await page.keyboard.press('KeyJ');
    } else {
      await keys.apply({ block: false, down: lowProfile });
    }
    await page.clock.runFor(20);
  }
  await keys.release();
  await page.keyboard.up('KeyJ');
  await page.clock.runFor(3000);
}

async function finishAnimatorStyle(page: Page, keys: Keys, trace?: string[]): Promise<void> {
  await keys.release();
  let lastTraceAction = '';
  for (let i = 0; i < 400; i++) {
    if (await page.locator('#arena').getAttribute('data-phase') !== 'fighting') break;
    const px = Number(await page.locator('#arena').getAttribute('data-player-x'));
    const wx = Number(await page.locator('#arena').getAttribute('data-worker-x'));
    const actionNow = (await page.locator('#arena').getAttribute('data-worker-action')) ?? '';
    if (trace && actionNow && actionNow !== lastTraceAction) trace.push(actionNow);
    lastTraceAction = actionNow;
    const gap = Math.abs(wx - px);
    if (gap > 330) {
      await page.keyboard.up('KeyL');
      const key = wx >= px ? 'KeyD' : 'KeyA';
      await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
      await page.keyboard.down(key);
      await page.clock.runFor(120);
      await page.keyboard.up(key);
      await page.keyboard.down('KeyL');
      continue;
    }
    await page.keyboard.up('KeyL');
    await page.clock.runFor(30);
    await page.keyboard.down('KeyJ'); await page.clock.runFor(40); await page.keyboard.up('KeyJ');
    await page.clock.runFor(150);
    await page.keyboard.down('KeyJ'); await page.clock.runFor(40); await page.keyboard.up('KeyJ');
    await page.clock.runFor(140);
    await page.keyboard.down('KeyL'); await page.clock.runFor(40);
  }
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyA').catch(() => undefined);
  await page.keyboard.up('KeyD').catch(() => undefined);
  await page.keyboard.up('KeyJ').catch(() => undefined);
  await page.clock.runFor(3000);
}

async function finishWithGuardedApproach(page: Page, keys: Keys, trace?: string[]): Promise<void> {
  await keys.release();
  await arenaFocus(page);
  let lastTraceAction = '';
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean) => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  for (let i = 0; i < 3000; i++) {
    if (await page.locator('#arena').getAttribute('data-phase') !== 'fighting') break;
    const s = await snapshot(page);
    const d = s.d;
    const px = Number(d.playerX), wx = Number(d.workerX);
    const gap = Math.abs(wx - px);
    const actionNow = d.workerAction ?? '';
    if (trace && actionNow && actionNow !== lastTraceAction) trace.push(actionNow);
    lastTraceAction = actionNow;
    const toward = gap > 150;
    const threaten = (d.workerAction ?? '') !== '';
    const pAction = d.playerAction ?? '';
    if (toward && wx < px) { await setKey('KeyA', true); await setKey('KeyD', false); }
    else if (toward && wx > px) { await setKey('KeyD', true); await setKey('KeyA', false); }
    else { await setKey('KeyA', false); await setKey('KeyD', false); }
    await setKey('KeyL', threaten);
    await setKey('KeyS', !toward || threaten);
    if (!toward && !threaten && pAction === '') {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyJ');
    } else {
      await page.clock.runFor(20);
    }
  }
  for (const key of [...held]) await setKey(key, false);
  await page.keyboard.up('KeyJ').catch(() => undefined);
  await page.clock.runFor(3000);
}

async function arenaFocus(page: Page): Promise<void> {
  await page.locator('#arena').focus();
}

export async function playWorker(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actions: string[] = [];
  let lastAction = '';
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let spinCue: Record<string, unknown> | null = null;
  let defense: Record<string, unknown> = {};
  let answer: Record<string, unknown> = {};
  let streetPunish: Record<string, unknown> | undefined;
  let mistakePending = ctx.difficulty === 'street';
  let mistakeSpin = false;
  let cleanDefendedAt = 0;
  let answerInitiated: Record<string, unknown> | null = null;
  let answered = false;
  let lastPressAt = -10;
  let currentActionStart = 0, currentActionCel = '';

  for (let i = 0; i < 12000; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const move = moveOf(wAction);
    if (wAction && wAction !== lastAction) { actions.push(wAction); currentActionStart = t; currentActionCel = s.d.workerCel ?? ''; }
    lastAction = wAction;
    if (s.playerHp < lastHp) {
      if (streetPunish) {
        const firstHit = (streetPunish.hits as unknown[]).length === 0;
        (streetPunish.hits as unknown[]).push({ time: +t.toFixed(3), hpBefore: lastHp, hpAfter: s.playerHp, action: wAction, reaction: s.d.playerReaction });
        streetPunish.damage = Number(streetPunish.damage) + (lastHp - s.playerHp);
        if (firstHit && mistakeSpin) await ctx.capture?.('street-mistake');
      }
      lastHp = s.playerHp;
    }
    if (s.workerHp < lastWorkerHp) {
      if (cleanDefendedAt > 0 && !answered) {
        answered = true;
        answer = {
          ...(answerInitiated ?? {}),
          action: s.d.playerAction,
          landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp,
          workerHpAfter: s.workerHp,
          workerActionAtLanding: wAction,
          workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: Math.round((t - cleanDefendedAt) * 1000),
        };
      }
      lastWorkerHp = s.workerHp;
    }
    const guard = threatGuard(s.d, false);

    if (!answered) {
      if (!spinCue) {
        if (wAction === 'spin') {
          spinCue = { kind: wAction, time: +t.toFixed(3), cel: s.d.workerCel, actionTime: +actionTime.toFixed(3), gap: Math.round(gap), windup: move?.windup, active: move?.active };
          if (mistakePending) { mistakePending = false; mistakeSpin = true; streetPunish = { mistake: 'ignored the spin guard', action: wAction, startTime: +t.toFixed(3), hits: [], damage: 0, cueVisibleMs: Math.round((move?.windup ?? 0) * 1000) }; }
        }
        if (guard.danger) {
          if (mistakeSpin && wAction === 'spin') { await keys.apply({}); }
          else { await keys.apply({ block: true, down: guard.low }); }
        } else await keys.apply({});
        await page.clock.runFor(20);
        continue;
      }
      // A spin was observed. Ignore its strikes when this is the Street mistake witness.
      if (mistakeSpin) {
        if (s.playerHp < 200 && streetPunish) {
          const lastHit = (streetPunish.hits as Array<Record<string, unknown>>).at(-1);
        streetPunish.reaction = lastHit?.reaction ?? s.d.playerReaction;
          streetPunish.finished = !wAction || actionTime > (move?.windup ?? 0) + (move?.active ?? 0);
        }
        const spinOver = wAction !== 'spin' || (!!move && actionTime > move.windup + move.active + 0.001);
        if (spinOver) {
          mistakeSpin = false;
          if (streetPunish) {
            streetPunish.recoveredTime = +t.toFixed(3);
            streetPunish.hpAfter = s.playerHp;
            if (streetPunish.reaction === 'down' || (s.d.playerReaction ?? '') === 'down') streetPunish.knockdown = true;
          }
        }
        await keys.apply({});
        await page.clock.runFor(20);
        continue;
      }
      // Defend the observed spin or the following hostile action; record the clean defense.
      if (guard.danger && guard.active) {
        await keys.apply({ block: true, down: guard.low });
        const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < 100;
        if (!cleanDefendedAt && blocked && wAction) {
          cleanDefendedAt = t;
          const cueTime = wAction === 'spin' ? Number(spinCue.time) : currentActionStart;
          await ctx.capture?.('defense');
          defense = {
            kind: wAction,
            input: guard.low ? 'KeyS+KeyL low guard' : 'KeyL standing guard',
            cue: wAction === 'spin' ? spinCue : { kind: wAction, time: +currentActionStart.toFixed(3), cel: currentActionCel },
            cueTime: +cueTime.toFixed(3),
            contactTime: +t.toFixed(3),
            playerBlock: s.playerBlock,
            playerReaction: s.playerReaction,
            guardAfter: Number(s.playerGuard),
            playerHp: s.playerHp,
            gap: Math.round(gap),
            cueVisibleMs: Math.round((t - cueTime) * 1000),
          };
        }
        await page.clock.runFor(20);
        continue;
      }
      if (cleanDefendedAt > 0) {
        const recovery = !!move && actionTime > move.windup + move.active + 0.001;
        const pAction = s.d.playerAction ?? '';
        const inRange = gap <= 330;
        if (inRange && pAction === '' && (recovery || !wAction) && t >= lastPressAt + 0.08) {
          lastPressAt = t;
          if (!answerInitiated) {
            answerInitiated = {
              initiatedTime: +t.toFixed(3),
              input: 'KeyJ jab',
              workerActionAtStart: wAction,
              workerActionTimeAtStart: +actionTime.toFixed(3),
              gapAtStart: Math.round(gap),
              initiatedInRecovery: recovery,
            };
          }
          await keys.apply({ block: false, down: false });
          await page.keyboard.press('KeyJ');
          await page.clock.runFor(20);
          continue;
        }
        if (gap > 330) { await keys.toward(Number(s.d.playerX), Number(s.d.workerX)); await page.clock.runFor(20); continue; }
        await keys.apply({ block: true, down: false });
        await page.clock.runFor(20);
        continue;
      }
      // waited for spin, but global timeout safety
      if (t > 20 && !cleanDefendedAt) {
        if (guard.danger) await keys.apply({ block: true, down: guard.low });
        else await keys.apply({});
        await page.clock.runFor(20);
        continue;
      }
      await page.clock.runFor(20);
      continue;
    }
    // Finish with proven pressure.
    break;
  }
  await keys.release();
  if (answered) await finishAggressive(page, keys, { lowProfile: false, trace: actions });
  await runUntilResult(page, 30);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(Number(end.d.endingReason === 'time'), `${ctx.stage} ${ctx.difficulty} must win by KO, not time`).toBe(0);
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} worker knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'spin', cue: spinCue },
    defense,
    answer,
    ...(streetPunish ? { streetPunish } : {}),
    finish: finishRecord(end, actions, startedAt),
    rawActions: actions,
  };
}

interface ShotEvent {
  kind: string; cueTime: number; flightTime?: number; contactTime: number; outcome: 'blocked' | 'hit' | 'miss';
  hpBefore: number; hpAfter: number; guardBefore: number; guardAfter: number;
  cueVisibleMs: number; playerBlock: string; playerReaction: string; gap: number;
  shotX?: string; shotOwner?: string; shotDistance?: string;
}
interface DogEvent {
  startTime: number; phases: string[]; outcome: string; outcomeTime: number;
  callStartTime: number; runTime?: number; clearedTime?: number;
  hpBefore: number; hpAfter: number; guardBefore: number; guardAfter: number;
  playerBlock: string; playerReaction: string; snapDurationMs?: number;
}

function parseDogState(raw: string): { phase: string; callTime: number; outcome: string } | null {
  if (!raw) return null;
  const [head, outcome = ''] = raw.split(':');
  const [phase = '', time = '0'] = (head ?? '').split('@');
  return { phase, callTime: Number(time), outcome };
}

export async function playOfficer(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  // Sample every animation frame of the browser clock. Skipping a frame here
  // can miss the end of a shot and commit the Boxer to the wrong follow-up.
  const frameMs = 16;
  const startedAt = Date.now();
  const actions: string[] = [];
  let lastAction = '';
  const shots: ShotEvent[] = [];
  const dogs: DogEvent[] = [];
  let currentShot: { kind: string; cueTime: number; flightTime?: number; shotX?: string; shotOwner?: string; shotDistance?: string } | null = null;
  let shotInFlight = false;
  let currentDog: {
    startTime: number; phases: string[]; callStartTime: number; runTime?: number;
    hpBefore: number; guardBefore: number; lastState: string; outcome?: string; outcomeTime?: number; snapSeenAt?: number;
  } | null = null;
  let mistakePending = ctx.difficulty === 'street';
  let streetPunish: Record<string, unknown> | undefined;
  let cleanDefenseAt = 0;
  let shotBlocks = 0, dogGuards = 0;
  let lastHp = 200, lastGuard = 100;
  let answer: Record<string, unknown> = {};
  let answered = false;

  for (let i = 0; i < 12000; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(frameMs);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const shotsNow = Number(s.d.shots ?? 0);
    const shotKind = s.d.shotKind ?? '';
    const playerHp = s.playerHp, guard = s.playerGuard;
    const pReaction = s.d.playerReaction ?? '';
    const pBlock = s.d.playerBlock ?? '';
    const dogRaw = s.d.workerDog ?? '';

    if (wAction && wAction !== lastAction) {
      actions.push(wAction);
      if (wAction === 'shot' || wAction === 'shotDown') {
        currentShot = { kind: wAction, cueTime: t };
        shotInFlight = false;
      }
    }
    lastAction = wAction;

    // Shot lifecycle
    if (currentShot && shotsNow > 0) {
      shotInFlight = true;
      if (currentShot.flightTime === undefined) {
        currentShot.flightTime = t;
        currentShot.shotX = s.d.shotX; currentShot.shotOwner = s.d.shotOwner; currentShot.shotDistance = s.d.shotDistance;
      }
    }
    if (currentShot && (shotInFlight || shotsNow > 0)) {
      const resolved = shotsNow === 0 && (
        playerHp < lastHp || guard < lastGuard || pReaction === 'guard' || pBlock === 'impact' || t > (currentShot.flightTime ?? t) + 2
      );
      if (resolved) {
        const outcome: ShotEvent['outcome'] = playerHp < lastHp ? 'hit' : (guard < lastGuard || pReaction === 'guard' || pBlock === 'impact') ? 'blocked' : 'miss';
        const event: ShotEvent = {
          kind: currentShot.kind, cueTime: +currentShot.cueTime.toFixed(3), flightTime: currentShot.flightTime !== undefined ? +currentShot.flightTime.toFixed(3) : undefined,
          contactTime: +t.toFixed(3), outcome, hpBefore: lastHp, hpAfter: playerHp, guardBefore: lastGuard, guardAfter: guard,
          cueVisibleMs: Math.round((t - currentShot.cueTime) * 1000), playerBlock: pBlock, playerReaction: pReaction, gap: Math.round(gap),
          shotX: currentShot.shotX, shotOwner: currentShot.shotOwner, shotDistance: currentShot.shotDistance,
        };
        shots.push(event);
        if (outcome === 'blocked') {
          shotBlocks += 1;
          if (!cleanDefenseAt) cleanDefenseAt = t;
          if (shotBlocks === 1) await ctx.capture?.('shot-blocked');
        }
        if (outcome === 'hit' && mistakePending) {
          mistakePending = false;
          await ctx.capture?.('street-mistake');
          streetPunish = {
            mistake: 'ignored the first shot line', action: currentShot.kind, cueTime: event.cueTime,
            contactTime: event.contactTime, hpBefore: event.hpBefore, hpAfter: event.hpAfter,
            damage: event.hpBefore - event.hpAfter, reaction: pReaction, cueVisibleMs: event.cueVisibleMs,
          };
        }
        currentShot = null;
        shotInFlight = false;
      }
    }
    if (shotsNow > 0 && !currentShot) {
      currentShot = { kind: shotKind, cueTime: t, flightTime: t, shotX: s.d.shotX, shotOwner: s.d.shotOwner, shotDistance: s.d.shotDistance };
      shotInFlight = true;
    }

    // Dog lifecycle
    const parsedDog = parseDogState(dogRaw);
    if (parsedDog) {
      if (!currentDog || (parsedDog.phase === 'call' && parsedDog.callTime < (currentDog.callStartTime ?? 99) && currentDog.phases.some(p => p.startsWith('leave') || p.startsWith('snap')))) {
        // new summon after an earlier one left
        if (currentDog && !currentDog.outcome) {
          const outcome = currentDog.phases.some(p => p.includes(':guard')) ? 'guard' : currentDog.phases.some(p => p.includes(':bite')) ? 'bite' : 'cleared';
          dogs.push({
            startTime: +currentDog.startTime.toFixed(3), phases: currentDog.phases, outcome,
            outcomeTime: +t.toFixed(3), callStartTime: currentDog.callStartTime, runTime: currentDog.runTime,
            hpBefore: currentDog.hpBefore, hpAfter: playerHp, guardBefore: currentDog.guardBefore, guardAfter: guard,
            playerBlock: pBlock, playerReaction: pReaction,
          });
        }
        currentDog = null;
      }
      if (!currentDog) {
        currentDog = {
          startTime: t, phases: [], callStartTime: parsedDog.callTime, hpBefore: lastHp, guardBefore: lastGuard, lastState: '',
        };
      }
      const phaseKey = `${parsedDog.phase}${parsedDog.outcome ? ':' + parsedDog.outcome : ''}`;
      if (phaseKey !== currentDog.lastState) {
        currentDog.phases.push(`${parsedDog.phase}@${parsedDog.callTime.toFixed(3)}${parsedDog.outcome ? ':' + parsedDog.outcome : ''}`);
        currentDog.lastState = phaseKey;
        if (parsedDog.phase === 'call' && currentDog.phases.length === 1) currentDog.startTime = t;
        if (parsedDog.phase === 'run' && currentDog.runTime === undefined) currentDog.runTime = t;
        if (parsedDog.outcome && !currentDog.outcome && (parsedDog.phase === 'snap' || parsedDog.phase === 'leave' || parsedDog.phase === 'hold')) {
          currentDog.outcome = parsedDog.outcome;
          currentDog.outcomeTime = t;
          if (currentDog.snapSeenAt === undefined && parsedDog.phase === 'snap') currentDog.snapSeenAt = t;
          if (parsedDog.outcome === 'guard') {
            dogGuards += 1;
            if (!cleanDefenseAt) cleanDefenseAt = t;
            const dogGuardShots = dogs.filter(d => d.outcome === 'guard').length;
            if (dogGuardShots === 0) await ctx.capture?.('dog-guard');
          }
        }
      }
    } else if (currentDog) {
      const ph = currentDog.phases.join(',');
      const outcome = ph.includes(':guard') ? 'guard' : ph.includes(':bite') ? 'bite' : 'cleared';
      const event: DogEvent = {
        startTime: +currentDog.startTime.toFixed(3), phases: currentDog.phases, outcome,
        outcomeTime: +(currentDog.outcomeTime ?? t).toFixed(3), callStartTime: currentDog.callStartTime,
        runTime: currentDog.runTime !== undefined ? +currentDog.runTime.toFixed(3) : undefined,
        clearedTime: +t.toFixed(3), hpBefore: currentDog.hpBefore, hpAfter: playerHp,
        guardBefore: currentDog.guardBefore, guardAfter: guard, playerBlock: pBlock, playerReaction: pReaction,
        snapDurationMs: currentDog.outcomeTime !== undefined ? Math.round((t - currentDog.outcomeTime) * 1000) : undefined,
      };
      dogs.push(event);
      currentDog = null;
    }
    lastHp = playerHp; lastGuard = guard;

    if (answered) break;

    // Street mistake: leave the first straight shot unguarded, then raise the guard.
    if (mistakePending) {
      await keys.apply({});
      await page.clock.runFor(frameMs);
      continue;
    }

    if (shotBlocks >= 1 && dogGuards >= 1) {
      // End the observation phase: answer in the next safe window and finish.
      break;
    }
    // Observation phase: hold the facing guard and absorb the shot / dog sequence.
    await keys.apply({ block: true, down: false });
    await page.clock.runFor(frameMs);
  }

  const endQuest = await snapshot(page);
  const endTime = Number(endQuest.d.time);
  expect(endQuest.d.phase, `${ctx.stage} ${ctx.difficulty}: observation phase still fighting`).toBe('fighting');
  expect(shotBlocks, `${ctx.stage} ${ctx.difficulty}: at least one blocked shot`).toBeGreaterThanOrEqual(1);
  expect(dogGuards, `${ctx.stage} ${ctx.difficulty}: at least one guarded dog snap`).toBeGreaterThanOrEqual(1);
  expect(endQuest.playerHp, `${ctx.stage} ${ctx.difficulty}: guard defense kept the Boxer healthy`)
    .toBe(ctx.difficulty === 'street' ? 150 : 200);

  // Finish with pressure, recording the answer that follows the defense.
  let finishWorkerHp = endQuest.workerHp;
  let lastAction2 = '';
  let answerPress: Record<string, unknown> | null = null;
  let framesToStrike = 0, strikeCount = 0;
  for (let i = 0; i < 12000; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(frameMs);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    if (wAction && wAction !== lastAction2) actions.push(wAction);
    lastAction2 = wAction;
    if (s.workerHp < finishWorkerHp && !answered) {
      answered = true;
      answer = {
        ...(answerPress ?? {}),
        action: s.d.playerAction ?? '',
        landedTime: +t.toFixed(3),
        workerHpBefore: finishWorkerHp,
        workerHpAfter: s.workerHp,
        workerActionAtLanding: wAction,
        workerActionTimeAtLanding: +actionTime.toFixed(3),
        gapAtLanding: Math.round(gap),
        latencyMsFromDefense: Math.round((t - cleanDefenseAt) * 1000),
        defensesBeforeAnswer: shots.filter(shot => shot.outcome === 'blocked').length + dogGuards,
      };
      await ctx.capture?.('answer');
    }
    finishWorkerHp = s.workerHp;
    // Alternate lead hand and front foot. Stop the sequence to guard a visible
    // aim and the bullet that can still be in flight after the holster.
    if (wAction === 'shot' || wAction === 'shotDown' || Number(s.d.shots) > 0) {
      await keys.apply({ block: true, down: wAction === 'shotDown' || s.d.shotKind === 'shotDown' });
    } else {
      await keys.toward(Number(s.d.playerX), Number(s.d.workerX));
      if (framesToStrike === 0) {
        const jab = strikeCount++ % 2 === 0;
        answerPress = {
          initiatedTime: +t.toFixed(3), input: jab ? 'KeyJ jab' : 'KeyN lead kick', workerActionAtStart: wAction,
          workerActionTimeAtStart: +actionTime.toFixed(3), gapAtStart: Math.round(gap),
        };
        await page.keyboard.press(jab ? 'KeyJ' : 'KeyN');
        framesToStrike = 12;
      }
      framesToStrike--;
    }
    await page.clock.runFor(frameMs);
  }
  await keys.release();
  await page.clock.runFor(3000);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} officer knocked out`).toBe(0);
  const blockedShots = shots.filter(shot => shot.outcome === 'blocked');
  const defense = {
    kind: 'shot+dog sequence',
    shotGuard: blockedShots[0],
    dogGuard: dogs.find(dog => dog.outcome === 'guard'),
    shotBlocks: blockedShots.length,
    dogGuards,
    hpBefore: 200,
    hpAfter: answered ? endQuest.playerHp : end.playerHp,
  };
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'gun shot and shepherd call', cue: { shot: blockedShots[0] ?? shots[0], dog: dogs[0] } },
    defense,
    answer,
    shots,
    dogs,
    repeats: { shotBlocks: blockedShots.length, dogGuards, defendedEvents: blockedShots.length + dogGuards, controlSteps: answered ? 1 : 0 },
    ...(streetPunish ? { streetPunish } : {}),
    finish: finishRecord(end, actions, startedAt, { observedAt: +endTime.toFixed(3) }),
    rawActions: actions,
  };
}

export async function playAnimator(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actions: Array<Record<string, unknown>> = [];
  const actionKinds: string[] = [];
  let lastAction = '';
  let startedCount = 0, defendedCount = 0;
  let cleanDefense: Record<string, unknown> | null = null;
  let streetPunish: Record<string, unknown> | undefined;
  let mistakePending = ctx.difficulty === 'street';
  let ignoreAction = false;
  const mistakeHits: Array<Record<string, unknown>> = [];
  let mistakeDamage = 0, mistakeReaction = '';
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let currentStart = 0, currentKind = '';
  let answerPress: Record<string, unknown> | null = null;
  let answer: Record<string, unknown> = {};
  let answered = false;
  let stopped = false;
  let prevGuard = 100, prevBricks = 0;
  const actionCueByKind = new Map<string, number>();
  const defendedKeys = new Set<string>();

  for (let i = 0; i < 12000 && !stopped; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const move = moveOf(wAction);
    const bricks = Number(s.d.bricks ?? 0);
    const guardBefore = prevGuard; prevGuard = s.playerGuard;
    const bricksBefore = prevBricks; prevBricks = bricks;
    const active = !!move && actionTime <= move.windup + move.active + 0.001 && gap <= reachOf(move) + 120;
    const incoming = active || bricks > 0;

    if (wAction && wAction !== lastAction) {
      startedCount += 1;
      actionKinds.push(wAction);
      currentStart = t; currentKind = wAction;
      actionCueByKind.set(wAction, t);
      const entry: Record<string, unknown> = {
        kind: wAction, startTime: +t.toFixed(3), actionTimeAtStart: +actionTime.toFixed(3),
        gap: Math.round(gap), level: move?.level, windup: move?.windup, active: move?.active,
        defended: false, ignored: false,
      };
      actions.push(entry);
      if (mistakePending && incoming) {
        mistakePending = false; ignoreAction = true;
        entry.ignored = true;
        streetPunish = { mistake: 'ignored the opening pressure', action: wAction, cueTime: +t.toFixed(3), windupMs: Math.round((move?.windup ?? 0) * 1000), hits: mistakeHits, damage: 0 };
      }
    }
    lastAction = wAction;

    if (s.playerHp < lastHp) {
      const dmg = lastHp - s.playerHp;
      if (ignoreAction || streetPunish && !answered && t < currentStart + 1.8) {
        if (mistakeHits.length === 0) await ctx.capture?.('street-mistake');
        mistakeDamage += dmg;
        mistakeHits.push({ time: +t.toFixed(3), hpBefore: lastHp, hpAfter: s.playerHp, action: wAction, damage: dmg, reaction: s.d.playerReaction });
        mistakeReaction = s.d.playerReaction ?? '';
      }
      lastHp = s.playerHp;
    }
    if (s.workerHp < lastWorkerHp) {
      if (defendedCount > 0 && !answered) {
        answered = true;
        answer = {
          ...(answerPress ?? {}),
          action: s.d.playerAction,
          landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp,
          workerHpAfter: s.workerHp,
          workerActionAtLanding: wAction,
          workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: cleanDefense ? Math.round((t - Number(cleanDefense.contactTime)) * 1000) : undefined,
        };
        await ctx.capture?.('answer');
      }
      lastWorkerHp = s.workerHp;
    }
    if (ignoreAction) {
      const over = !move || actionTime > move.windup + move.active + 0.001 || wAction !== currentKind;
      if (over) {
        ignoreAction = false;
        if (streetPunish) {
          streetPunish.damage = mistakeDamage;
          streetPunish.hits = mistakeHits;
          streetPunish.reaction = mistakeReaction;
          streetPunish.recoveredTime = +t.toFixed(3);
          if (mistakeReaction === 'down' || s.d.playerReaction === 'down') streetPunish.knockdown = true;
        }
      }
      await keys.apply({});
      await page.clock.runFor(20);
      continue;
    }

    // Guard live strikes (include the movement reach of pounce / hop), plus the brick flight.
    if (incoming) {
      const low = active && move?.level === 'low' && bricks === 0;
      await keys.apply({ block: true, down: low });
      const brickContact = bricksBefore > 0 && bricks < bricksBefore;
      const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < guardBefore;
      const defenseKind = brickContact || (bricks > 0 && currentKind !== 'animatorBrickPocket') ? 'animatorBrickPocket' : (currentKind || wAction);
      if (blocked && !answered) {
        const keyForDefense = `${defenseKind}@${actionCueByKind.get(defenseKind) ?? currentStart}`;
        if (!defendedKeys.has(keyForDefense)) {
          defendedKeys.add(keyForDefense);
          defendedCount += 1;
          const cueTime = actionCueByKind.get(defenseKind) ?? currentStart;
          if (!cleanDefense) {
            await ctx.capture?.('defense');
            cleanDefense = {
              kind: defenseKind,
              input: low ? 'KeyS+KeyL low guard' : 'KeyL standing guard',
              cueTime: +cueTime.toFixed(3),
              contactTime: +t.toFixed(3),
              playerBlock: s.playerBlock, playerReaction: s.playerReaction,
              guardAfter: s.playerGuard, playerHp: s.playerHp,
              gap: Math.round(gap),
              cueVisibleMs: Math.round((t - cueTime) * 1000),
            };
          }
        }
        const entry = actions.at(-1);
        if (entry && entry.kind === defenseKind && !entry.defended) {
          entry.defended = true;
          entry.contactTime = +t.toFixed(3);
          entry.playerBlock = s.playerBlock; entry.playerReaction = s.playerReaction;
          entry.guardAfter = s.playerGuard; entry.playerHp = s.playerHp;
        }
      }
      await page.clock.runFor(20);
      continue;
    }

    // Answer in a visible recovery window while staying in reach.
    const recovery = !!move && actionTime > move.windup + move.active + 0.001;
    const pAction = s.d.playerAction ?? '';
    if (defendedCount > 0 && !answered && recovery && gap <= 320 && pAction === '') {
      await keys.apply({ block: false, down: false });
      if (t >= (Number(answerPress?.initiatedTime ?? -10)) + 0.08) {
        answerPress = {
          initiatedTime: +t.toFixed(3), input: 'KeyJ jab', workerActionAtStart: wAction,
          workerActionTimeAtStart: +actionTime.toFixed(3), gapAtStart: Math.round(gap),
          initiatedInRecovery: true,
          recoveryRemainingMs: Math.round((totalOf(move!) - actionTime) * 1000),
        };
      }
      await page.keyboard.press('KeyJ');
      await page.clock.runFor(20);
      continue;
    }
    if (answered && startedCount >= 2 && defendedCount >= 1) {
      stopped = true;
      break;
    }
    // Keep pressure / wait for the second hostile action to prove repeated pressure returns control.
    if (gap > 280) {
      await keys.toward(Number(s.d.playerX), Number(s.d.workerX));
      await page.clock.runFor(20);
      continue;
    }
    await keys.apply({ block: true, down: false });
    await page.clock.runFor(20);
  }
  await keys.release();
  expect(answered, `${ctx.stage} ${ctx.difficulty}: recovery answer landed`).toBe(true);
  expect(startedCount, `${ctx.stage} ${ctx.difficulty}: observed repeated hostile pressure`).toBeGreaterThanOrEqual(2);
  expect(defendedCount, `${ctx.stage} ${ctx.difficulty}: at least one pressure defense`).toBeGreaterThanOrEqual(1);
  await finishAnimatorStyle(page, keys, actionKinds);
  await runUntilResult(page, 30);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} animator knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'close pressure sequence', cue: actions[0] ?? {} },
    defense: cleanDefense ?? {},
    answer,
    ...(streetPunish ? { streetPunish } : {}),
    repeats: { hostileStarts: startedCount, defended: defendedCount, actions },
    finish: finishRecord(end, actionKinds, startedAt),
    rawActions: actionKinds,
  };
}

export async function playSlider(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actionKinds: string[] = [];
  const slides: Array<Record<string, unknown>> = [];
  let lastAction = '';
  let currentSlide: Record<string, unknown> | null = null;
  let slideCount = 0;
  let mistakePending = ctx.difficulty === 'street';
  let streetPunish: Record<string, unknown> | undefined;
  let cleanDefense: Record<string, unknown> | null = null;
  let answerPress: Record<string, unknown> | null = null;
  let answer: Record<string, unknown> = {};
  let answered = false;
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let stopped = false;
  let lastAnswerPressAt = -10;
  let prevGuard = 100;

  for (let i = 0; i < 12000 && !stopped; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const move = moveOf(wAction);
    const guardBefore = prevGuard; prevGuard = s.playerGuard;
    if (wAction && wAction !== lastAction) actionKinds.push(wAction);
    if (wAction === 'sliderKneeSlide' && lastAction !== 'sliderKneeSlide') {
      slideCount += 1;
      lastAnswerPressAt = -10;
      currentSlide = {
        index: slideCount, cueTime: +t.toFixed(3), cueCel: s.d.workerCel, cueActionTime: +actionTime.toFixed(3),
        cueGap: Math.round(gap), windupMs: Math.round((move?.windup ?? 0) * 1000),
        defended: false, hit: false, answered: false, ignored: false,
      };
      slides.push(currentSlide);
      if (mistakePending) {
        mistakePending = false;
        currentSlide.ignored = true;
        streetPunish = { mistake: 'ignored the first Underfoot slide', action: 'sliderKneeSlide', cueTime: +t.toFixed(3), hits: [], damage: 0 };
      }
    }
    lastAction = wAction;

    if (s.playerHp < lastHp) {
      const dmg = lastHp - s.playerHp;
      if (currentSlide && currentSlide.ignored && !currentSlide.hit) {
        currentSlide.hit = true;
        await ctx.capture?.('street-mistake');
        currentSlide.hitTime = +t.toFixed(3);
        currentSlide.hitReaction = s.d.playerReaction;
        currentSlide.hitGap = Math.round(gap);
        const sp = streetPunish!;
        (sp.hits as unknown[]).push({
          time: +t.toFixed(3), hpBefore: lastHp, hpAfter: s.playerHp, action: 'sliderKneeSlide', damage: dmg,
          reaction: s.d.playerReaction, transfer: s.d.transfer ?? '', knockdown: (s.d.playerReaction ?? '') === 'down' || Number(s.d.playerGetup ? 0 : 0) > 0,
        });
        sp.damage = Number(sp.damage) + dmg;
        sp.reaction = s.d.playerReaction;
        sp.afterHp = s.playerHp;
        sp.sideTransfer = s.d.transfer ?? '';
      }
      lastHp = s.playerHp;
    }
    if (s.workerHp < lastWorkerHp) {
      if (cleanDefense && !answered && currentSlide) {
        answered = true;
        currentSlide.answered = true;
        answer = {
          ...(answerPress ?? {}),
          action: s.d.playerAction,
          landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp,
          workerHpAfter: s.workerHp,
          workerActionAtLanding: wAction,
          workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: Math.round((t - Number(cleanDefense.contactTime)) * 1000),
        };
        await ctx.capture?.('answer');
      }
      lastWorkerHp = s.workerHp;
    }

    const lowDanger = !!move && actionTime <= move.windup + move.active + 0.001 && gap <= reachOf(move) + 120;
    const ignoreThis = !!(currentSlide && currentSlide.ignored && wAction === 'sliderKneeSlide' && lowDanger);
    if (ignoreThis) {
      // Take the first Street slide as the repeated-mistake punish witness.
      if (!wAction || wAction !== 'sliderKneeSlide' || actionTime <= move.windup + move.active + 0.001) {
        await keys.apply({});
        await page.clock.runFor(20);
        continue;
      }
    }
    if (lowDanger || Number(s.d.tickets ?? 0) > 0 || Number(s.d.clods ?? 0) > 0) {
      await keys.apply({ block: true, down: true });
      const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < guardBefore;
      if (blocked && currentSlide && !currentSlide.defended && !currentSlide.ignored) {
        currentSlide.defended = true;
        currentSlide.contactTime = +t.toFixed(3);
        currentSlide.playerBlock = s.d.playerBlock;
        currentSlide.playerReaction = s.d.playerReaction;
        currentSlide.guardAfter = s.playerGuard;
        currentSlide.playerHp = s.playerHp;
        currentSlide.cueVisibleMs = Math.round((t - Number(currentSlide.cueTime)) * 1000);
        if (!cleanDefense) {
          await ctx.capture?.('defense');
          cleanDefense = {
            kind: 'sliderKneeSlide', input: 'KeyS+KeyL low guard',
            cueTime: currentSlide.cueTime, contactTime: +t.toFixed(3),
            cueCel: currentSlide.cueCel, cueGap: currentSlide.cueGap,
            playerBlock: s.d.playerBlock, playerReaction: s.d.playerReaction,
            guardAfter: s.playerGuard, playerHp: s.playerHp,
            gap: Math.round(gap), cueVisibleMs: Math.round((t - Number(currentSlide.cueTime)) * 1000),
          };
        }
      }
      await page.clock.runFor(20);
      continue;
    }

    const recovery = !!move && wAction === 'sliderKneeSlide' && actionTime > move.windup + move.active + 0.001;
    const pAction = s.d.playerAction ?? '';
    const inRange = gap <= 340;
    if (recovery && cleanDefense && !answered && inRange && pAction === '') {
      if (!answerPress && t >= lastAnswerPressAt + 0.08) {
        answerPress = {
          initiatedTime: +t.toFixed(3), input: 'KeyS+KeyJ low strike', workerActionAtStart: wAction,
          workerActionTimeAtStart: +actionTime.toFixed(3), gapAtStart: Math.round(gap),
          initiatedInRecovery: true,
          recoveryRemainingMs: Math.round((totalOf(move!) - actionTime) * 1000),
        };
        lastAnswerPressAt = t;
      }
      await keys.apply({ block: false, down: true });
      await page.keyboard.press('KeyJ');
      await page.clock.runFor(20);
      continue;
    }
    if (answered && slideCount >= 2 && slides.some(slide => slide.defended || slide.answered)) {
      stopped = true;
      break;
    }
    if (gap > 380) {
      await keys.toward(Number(s.d.playerX), Number(s.d.workerX));
      await page.clock.runFor(20);
      continue;
    }
    // Hold the low guard in the slide band so the next Underfoot is met on contact.
    await keys.apply({ block: true, down: true });
    await page.clock.runFor(20);
  }
  await keys.release();
  expect(answered, `${ctx.stage} ${ctx.difficulty}: slide recovery answer landed`).toBe(true);
  expect(slideCount, `${ctx.stage} ${ctx.difficulty}: observed at least two slides`).toBeGreaterThanOrEqual(2);
  await finishWithGuardedApproach(page, keys, actionKinds);
  await runUntilResult(page, 30);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} slider knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'Underfoot slide', cue: { ...(slides[0] ?? {}) } },
    defense: cleanDefense ?? {},
    answer,
    ...(streetPunish ? { streetPunish } : {}),
    repeats: { slides, slideCount, defenses: slides.filter(slide => slide.defended).length, answers: answered ? 1 : 0 },
    finish: finishRecord(end, actionKinds, startedAt),
    rawActions: actionKinds,
  };
}

export async function playAngelika(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actions: Array<Record<string, unknown>> = [];
  const actionKinds: string[] = [];
  let lastAction = '';
  let startedCount = 0, defendedCount = 0;
  let cleanDefense: Record<string, unknown> | null = null;
  let streetPunish: Record<string, unknown> | undefined;
  let mistakePending = ctx.difficulty === 'street';
  let ignoreAction = false;
  let currentStart = 0, currentKind = '';
  let mistakeDamage = 0;
  const mistakeHits: Array<Record<string, unknown>> = [];
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let answerPress: Record<string, unknown> | null = null;
  let answer: Record<string, unknown> = {};
  let answered = false;
  let stopped = false;
  let prevGuard = 100;

  for (let i = 0; i < 12000 && !stopped; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const move = moveOf(wAction);
    const guardBefore = prevGuard; prevGuard = s.playerGuard;
    const active = !!move && actionTime <= move.windup + move.active + 0.001 && gap <= reachOf(move) + 120;

    if (wAction && wAction !== lastAction) {
      startedCount += 1;
      actionKinds.push(wAction);
      currentStart = t; currentKind = wAction;
      const entry: Record<string, unknown> = {
        kind: wAction, startTime: +t.toFixed(3), actionTimeAtStart: +actionTime.toFixed(3), gap: Math.round(gap),
        level: move?.level, windup: move?.windup, active: move?.active, defended: false, ignored: false,
      };
      actions.push(entry);
      if (mistakePending && active) {
        mistakePending = false; ignoreAction = true; entry.ignored = true;
        streetPunish = { mistake: 'ignored the first Angelika strike', action: wAction, cueTime: +t.toFixed(3), hits: mistakeHits, damage: 0 };
      }
    }
    lastAction = wAction;

    if (s.playerHp < lastHp) {
      const dmg = lastHp - s.playerHp;
      if (ignoreAction) {
        if (mistakeHits.length === 0) await ctx.capture?.('street-mistake');
        mistakeDamage += dmg;
        mistakeHits.push({ time: +t.toFixed(3), hpBefore: lastHp, hpAfter: s.playerHp, action: wAction, damage: dmg, reaction: s.d.playerReaction });
      }
      lastHp = s.playerHp;
    }
    if (s.workerHp < lastWorkerHp) {
      if (defendedCount > 0 && !answered) {
        answered = true;
        answer = {
          ...(answerPress ?? {}),
          action: s.d.playerAction, landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp, workerHpAfter: s.workerHp,
          workerActionAtLanding: wAction, workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: cleanDefense ? Math.round((t - Number(cleanDefense.contactTime)) * 1000) : undefined,
        };
        await ctx.capture?.('answer');
      }
      lastWorkerHp = s.workerHp;
    }
    if (ignoreAction) {
      const over = !move || actionTime > move.windup + move.active + 0.001 || wAction !== currentKind;
      if (over) {
        ignoreAction = false;
        if (streetPunish) {
          streetPunish.damage = mistakeDamage;
          streetPunish.hits = mistakeHits;
          streetPunish.reaction = s.d.playerReaction;
          streetPunish.recoveredTime = +t.toFixed(3);
          if ((s.d.playerReaction ?? '') === 'down') streetPunish.knockdown = true;
        }
      }
      await keys.apply({});
      await page.clock.runFor(20);
      continue;
    }
    if (active) {
      const low = move?.level === 'low';
      await keys.apply({ block: true, down: true });
      const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < guardBefore;
      if (blocked && !answered) {
        const entry = actions.at(-1);
        if (entry && !entry.defended) {
          entry.defended = true;
          entry.contactTime = +t.toFixed(3);
          entry.playerBlock = s.d.playerBlock; entry.playerReaction = s.d.playerReaction;
          entry.guardAfter = s.playerGuard; entry.playerHp = s.playerHp;
          defendedCount += 1;
          if (!cleanDefense) {
            await ctx.capture?.('defense');
            cleanDefense = {
              kind: currentKind, input: low ? 'KeyS+KeyL low guard' : 'KeyS+KeyL low guard',
              cueTime: +currentStart.toFixed(3), contactTime: +t.toFixed(3),
              playerBlock: s.d.playerBlock, playerReaction: s.d.playerReaction,
              guardAfter: s.playerGuard, playerHp: s.playerHp,
              gap: Math.round(gap), cueVisibleMs: Math.round((t - currentStart) * 1000),
            };
          }
        }
      }
      await page.clock.runFor(20);
      continue;
    }

    const recovery = !!move && actionTime > move.windup + move.active + 0.001;
    const pAction = s.d.playerAction ?? '';
    const inRange = gap <= 340;
    if (recovery && defendedCount > 0 && !answered && inRange && pAction === '') {
      if (!answerPress || t >= Number(answerPress.initiatedTime) + 0.08) {
        answerPress = {
          initiatedTime: +t.toFixed(3), input: 'KeyS+KeyJ low strike', workerActionAtStart: wAction,
          workerActionTimeAtStart: +actionTime.toFixed(3), gapAtStart: Math.round(gap),
          initiatedInRecovery: true,
          recoveryRemainingMs: Math.round((totalOf(move) - actionTime) * 1000),
        };
      }
      await keys.apply({ block: false, down: true });
      await page.keyboard.press('KeyJ');
      await page.clock.runFor(20);
      continue;
    }
    if (answered && startedCount >= 2 && defendedCount >= 1) { stopped = true; break; }
    if (gap > 155) {
      await keys.toward(Number(s.d.playerX), Number(s.d.workerX));
      await page.clock.runFor(20);
      continue;
    }
    await keys.apply({ block: true, down: true });
    await page.clock.runFor(20);
  }
  await keys.release();
  expect(answered, `${ctx.stage} ${ctx.difficulty}: Angelika recovery answer landed`).toBe(true);
  expect(defendedCount, `${ctx.stage} ${ctx.difficulty}: Angelika strike defended`).toBeGreaterThanOrEqual(1);
  expect(startedCount, `${ctx.stage} ${ctx.difficulty}: observed repeated hostile actions`).toBeGreaterThanOrEqual(2);
  await finishWithGuardedApproach(page, keys, actionKinds);
  await runUntilResult(page, 30);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} Angelika knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'grounded standing/crouching strike', cue: actions[0] ?? {} },
    defense: cleanDefense ?? {},
    answer,
    ...(streetPunish ? { streetPunish } : {}),
    repeats: { hostileStarts: startedCount, defended: defendedCount, actions },
    finish: finishRecord(end, actionKinds, startedAt),
    rawActions: actionKinds,
  };
}

export async function playGrandma(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actionKinds: string[] = [];
  let lastAction = '';
  let ticketCue: Record<string, unknown> | null = null;
  let defense: Record<string, unknown> = {};
  let defenseAt = 0;
  let ticketResolved = false;
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let answerPress: Record<string, unknown> | null = null;
  let answer: Record<string, unknown> = {};
  let answered = false;
  let rearKickPresses = 0;
  let recoveryPresses = 0;

  for (let i = 0; i < 12000; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const tickets = Number(s.d.tickets ?? 0);
    const move = moveOf(wAction);
    if (wAction && wAction !== lastAction) actionKinds.push(wAction);
    lastAction = wAction;
    const playerHp = s.playerHp, workerHp = s.workerHp;
    if (s.playerHp < lastHp) lastHp = s.playerHp;

    if (!ticketCue) {
      if (wAction === 'grandmaTicket') {
        ticketCue = {
          kind: wAction, cueTime: +t.toFixed(3), cel: s.d.workerCel, actionTime: +actionTime.toFixed(3),
          gap: Math.round(gap), windup: move?.windup, active: move?.active,
        };
      }
      await keys.apply({});
      await page.clock.runFor(20);
      continue;
    }
    if (!ticketResolved) {
      await keys.apply({ block: true, down: false });
      const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < 100;
      if (blocked && tickets === 0) {
        await ctx.capture?.('defense');
        ticketResolved = true;
        defenseAt = t;
        defense = {
          kind: 'grandmaTicket', input: 'KeyL standing guard',
          cue: ticketCue, cueTime: ticketCue.cueTime, contactTime: +t.toFixed(3),
          playerBlock: s.d.playerBlock, playerReaction: s.d.playerReaction,
          guardAfter: s.playerGuard, playerHp: s.playerHp, gap: Math.round(gap),
          cueVisibleMs: Math.round((t - Number(ticketCue.cueTime)) * 1000),
          flightObserved: tickets === 0,
        };
      }
      await page.clock.runFor(20);
      continue;
    }
    // Plan loop from winGrandmaFight: answer the ticket opening with the rear kick, then finish.
    const plan = grandmaFightPlan({
      playerX: Number(s.d.playerX), workerX: Number(s.d.workerX), playerY: Number(s.d.playerY),
      playerGuard: s.playerGuard, playerAction: s.d.playerAction ?? '', playerReaction: s.d.playerReaction ?? '',
      workerAction: wAction, workerActionTime: actionTime,
    });
    const wMove = moveOf(wAction);
    const wRecovering = !!wMove && actionTime > wMove.windup + wMove.active + 1e-9;
    await keys.apply({ left: plan.left, right: plan.right, down: plan.down, block: plan.block });
    if (plan.rearKick) {
      rearKickPresses += 1;
      if (wRecovering && gap <= 390) recoveryPresses += 1;
      if (!answered) {
        answerPress = {
          initiatedTime: +t.toFixed(3), input: 'KeyM standing rear kick',
          workerActionAtStart: wAction, workerActionTimeAtStart: +actionTime.toFixed(3),
          workerRecovering: wRecovering,
          workerSpecialResponseWindow: wAction === '' || (wMove ? wRecovering : true),
          gapAtStart: Math.round(gap),
        };
      }
      for (const key of [...keys.held]) await keys.set(key, false);
      await page.keyboard.down('KeyM');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyM');
      await page.clock.runFor(15);
    } else {
      await page.clock.runFor(20);
    }
    if (workerHp < lastWorkerHp) {
      if (!answered) {
        answered = true;
        answer = {
          ...(answerPress ?? {}),
          action: s.d.playerAction ?? 'rearKick',
          landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp,
          workerHpAfter: workerHp,
          workerActionAtLanding: wAction,
          workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: Math.round((t - defenseAt) * 1000),
          inTicketOpening: true,
        };
        await ctx.capture?.('answer');
        break;
      }
      lastWorkerHp = workerHp;
    }
    lastHp = playerHp;
  }
  await keys.release();
  await page.keyboard.up('KeyM');
  // Street punishes repeated rear kicks. Warmup leaves long gaps between attacks, so press the advantage.
  if (ctx.difficulty === 'street') await winGrandmaFight(page);
  else await walkAndKick(page, false);
  const end = await snapshot(page);
  expect(ticketResolved, `${ctx.stage} ${ctx.difficulty}: Ticket No. 111 defended`).toBe(true);
  expect(answered, `${ctx.stage} ${ctx.difficulty}: rear kick answer landed`).toBe(true);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} Grandma knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'Ticket No. 111', cue: ticketCue ?? {} },
    defense,
    answer,
    repeats: { rearKickPresses, recoveryPresses, actions: actionKinds },
    finish: finishRecord(end, actionKinds, startedAt),
    rawActions: actionKinds,
  };
}

export async function playBandit(page: Page, keys: Keys, ctx: StageContext): Promise<StageResult> {
  const startedAt = Date.now();
  const actions: Array<Record<string, unknown>> = [];
  const actionKinds: string[] = [];
  let lastAction = '';
  let startedCount = 0, defendedCount = 0;
  let cleanDefense: Record<string, unknown> | null = null;
  let streetPunish: Record<string, unknown> | undefined;
  let mistakePending = ctx.difficulty === 'street';
  let ignoreAction = false;
  let currentStart = 0, currentKind = '';
  let mistakeDamage = 0;
  const mistakeHits: Array<Record<string, unknown>> = [];
  let { playerHp: lastHp, workerHp: lastWorkerHp } = await snapshot(page);
  let answerPress: Record<string, unknown> | null = null;
  let answer: Record<string, unknown> = {};
  let answered = false;
  let stopped = false;
  let prevGuard = 100;

  for (let i = 0; i < 12000 && !stopped; i++) {
    const s = await snapshot(page);
    const phase = s.d.phase ?? '';
    if (phase !== 'fighting') {
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
      await page.clock.runFor(20);
      continue;
    }
    const t = Number(s.d.time);
    const wAction = s.d.workerAction ?? '';
    const actionTime = Number(s.d.workerActionTime ?? 0);
    const gap = Math.abs(Number(s.d.workerX) - Number(s.d.playerX));
    const move = moveOf(wAction);
    const guardBefore = prevGuard; prevGuard = s.playerGuard;
    const active = !!move && actionTime <= move.windup + move.active + 0.001 && gap <= reachOf(move) + 120;

    if (wAction && wAction !== lastAction) {
      startedCount += 1;
      actionKinds.push(wAction);
      currentStart = t; currentKind = wAction;
      const entry: Record<string, unknown> = {
        kind: wAction, startTime: +t.toFixed(3), actionTimeAtStart: +actionTime.toFixed(3), gap: Math.round(gap),
        level: move?.level, windup: move?.windup, active: move?.active, defended: false, ignored: false,
      };
      actions.push(entry);
      if (mistakePending && active) {
        mistakePending = false; ignoreAction = true; entry.ignored = true;
        streetPunish = { mistake: 'ignored the first office attack', action: wAction, cueTime: +t.toFixed(3), hits: mistakeHits, damage: 0 };
      }
    }
    lastAction = wAction;

    if (s.playerHp < lastHp) {
      const dmg = lastHp - s.playerHp;
      if (ignoreAction) {
        if (mistakeHits.length === 0) await ctx.capture?.('street-mistake');
        mistakeDamage += dmg;
        mistakeHits.push({ time: +t.toFixed(3), hpBefore: lastHp, hpAfter: s.playerHp, action: wAction, damage: dmg, reaction: s.d.playerReaction });
      }
      lastHp = s.playerHp;
    }
    if (s.workerHp < lastWorkerHp) {
      if (defendedCount > 0 && !answered) {
        answered = true;
        answer = {
          ...(answerPress ?? {}),
          action: s.d.playerAction, landedTime: +t.toFixed(3),
          workerHpBefore: lastWorkerHp, workerHpAfter: s.workerHp,
          workerActionAtLanding: wAction, workerActionTimeAtLanding: +actionTime.toFixed(3),
          gapAtLanding: Math.round(gap),
          latencyMsFromDefense: cleanDefense ? Math.round((t - Number(cleanDefense.contactTime)) * 1000) : undefined,
        };
        await ctx.capture?.('answer');
      }
      lastWorkerHp = s.workerHp;
    }
    if (ignoreAction) {
      const over = !move || actionTime > move.windup + move.active + 0.001 || wAction !== currentKind;
      if (over) {
        ignoreAction = false;
        if (streetPunish) {
          streetPunish.damage = mistakeDamage;
          streetPunish.hits = mistakeHits;
          streetPunish.reaction = s.d.playerReaction;
          streetPunish.recoveredTime = +t.toFixed(3);
          if ((s.d.playerReaction ?? '') === 'down') streetPunish.knockdown = true;
        }
      }
      await keys.apply({});
      await page.clock.runFor(20);
      continue;
    }
    if (active) {
      await keys.apply({ block: true, down: true });
      const blocked = s.playerReaction === 'guard' || s.playerBlock === 'impact' || s.playerGuard < guardBefore;
      if (blocked && !answered) {
        const entry = actions.at(-1);
        if (entry && !entry.defended) {
          entry.defended = true;
          entry.contactTime = +t.toFixed(3);
          entry.playerBlock = s.d.playerBlock; entry.playerReaction = s.d.playerReaction;
          entry.guardAfter = s.playerGuard; entry.playerHp = s.playerHp;
          defendedCount += 1;
          if (!cleanDefense) {
            await ctx.capture?.('defense');
            cleanDefense = {
              kind: currentKind, input: 'KeyS+KeyL low guard',
              cueTime: +currentStart.toFixed(3), contactTime: +t.toFixed(3),
              playerBlock: s.d.playerBlock, playerReaction: s.d.playerReaction,
              guardAfter: s.playerGuard, playerHp: s.playerHp,
              gap: Math.round(gap), cueVisibleMs: Math.round((t - currentStart) * 1000),
            };
          }
        }
      }
      await page.clock.runFor(20);
      continue;
    }
    const recovery = !!move && actionTime > move.windup + move.active + 0.001;
    const pAction = s.d.playerAction ?? '';
    const inRange = gap <= 340;
    if (recovery && defendedCount > 0 && !answered && inRange && pAction === '') {
      if (!answerPress || t >= Number(answerPress.initiatedTime) + 0.08) {
        answerPress = {
          initiatedTime: +t.toFixed(3), input: 'KeyS+KeyJ low strike', workerActionAtStart: wAction,
          workerActionTimeAtStart: +actionTime.toFixed(3), gapAtStart: Math.round(gap),
          initiatedInRecovery: true,
          recoveryRemainingMs: Math.round((totalOf(move) - actionTime) * 1000),
        };
      }
      await keys.apply({ block: false, down: true });
      await page.keyboard.press('KeyJ');
      await page.clock.runFor(20);
      continue;
    }
    if (answered && startedCount >= 2 && defendedCount >= 1) { stopped = true; break; }
    if (gap > 155) {
      await keys.toward(Number(s.d.playerX), Number(s.d.workerX));
      await page.clock.runFor(20);
      continue;
    }
    await keys.apply({ block: true, down: true });
    await page.clock.runFor(20);
  }
  await keys.release();
  expect(answered, `${ctx.stage} ${ctx.difficulty}: Bandit recovery answer landed`).toBe(true);
  expect(defendedCount, `${ctx.stage} ${ctx.difficulty}: Bandit office attack defended`).toBeGreaterThanOrEqual(1);
  expect(startedCount, `${ctx.stage} ${ctx.difficulty}: observed repeated office actions`).toBeGreaterThanOrEqual(2);
  await walkAndKick(page, false);
  const end = await snapshot(page);
  expect(end.d.phase, `${ctx.stage} ${ctx.difficulty} win phase`).toBe('win');
  expect(end.d.endingReason, `${ctx.stage} ${ctx.difficulty} must win by KO`).toBe('ko');
  expect(end.workerHp, `${ctx.stage} ${ctx.difficulty} Bandit knocked out`).toBe(0);
  return {
    chapter: ctx.stage, character: ctx.character, opponentName: ctx.opponentName, arena: ctx.arena, difficulty: ctx.difficulty,
    threat: { kind: 'grounded office normal', cue: actions[0] ?? {} },
    defense: cleanDefense ?? {},
    answer,
    ...(streetPunish ? { streetPunish } : {}),
    repeats: { hostileStarts: startedCount, defended: defendedCount, actions },
    finish: finishRecord(end, actionKinds, startedAt),
    rawActions: actionKinds,
  };
}
