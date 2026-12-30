import { fighterVitals } from '../src/fight/fighters.ts';
import type { Page } from '@playwright/test';
import { moves } from '../src/fight/moves.ts';
import { skyBellyBoundaries } from '../src/fight/sky-belly.ts';
import { combatData } from '../src/fight/combat-data.ts';
import {
  attr, diag, keyDriver, openStoryFight, saveShot,
  type Diag, type KeyDriver, type SpecialKind,
} from './bandit-finale-helpers.ts';

/**
 * Per-family Story finale induction, reactive defense and retaliation drivers (#1131).
 */

function conditionKeysForInduce(kind: SpecialKind, d: Diag): { keys: string[] } {
  const gap = Math.abs(d.wx - d.px);
  const toward = d.wx > d.px ? 'KeyD' : 'KeyA';
  const away = d.wx > d.px ? 'KeyA' : 'KeyD';
  const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
  const awayRoom = (away === 'KeyA' && d.px > minX + 25) || (away === 'KeyD' && d.px < maxX - 25);
  const pBusy = d.pAct !== '' || d.pRe !== '';
  switch (kind) {
    case 'banditBellyShove':
      return { keys: gap > 165 ? [toward] : [] };
    case 'banditSideThrow':
      if (pBusy) return { keys: [] };
      if (gap > 175) return { keys: [toward] };
      if (gap < 130) return { keys: [away] };
      return { keys: ['KeyS', 'KeyL'] };
    case 'banditHeadlong':
      if (gap > 525) return { keys: [toward] };
      if (awayRoom) return { keys: [away] };
      return { keys: [] };
    case 'banditGroundWave':
      if (gap > 620) return { keys: [toward] };
      if (gap < 510 && awayRoom) return { keys: [away] };
      return { keys: [] };
    case 'banditSkyBelly':
      if (pBusy) return { keys: [] };
      if (gap > 345) return { keys: [toward] };
      if (gap < 315 && awayRoom) return { keys: [away] };
      return { keys: [] };
    case 'banditTumble': {
      const side = d.wx >= d.px ? 1 : -1;
      const targetX = Math.max(800, Math.min(860, d.wx - 340 * side));
      const dirX = (target: number): string[] => target > d.px + 12 ? ['KeyD'] : target < d.px - 12 ? ['KeyA'] : [];
      if (pBusy) return { keys: [] };
      if (gap < 300) return { keys: dirX(d.px - 120 * side) };
      if (gap > 430) return { keys: dirX(d.px + 120 * side) };
      return { keys: dirX(targetX) };
    }
    case 'banditFloorTile':
      if (gap < 895 && awayRoom) return { keys: [away] };
      if (gap > 980) return { keys: [toward] };
      return { keys: [] };
    case 'banditNineCan':
      return { keys: [] };
  }
}

/** Drive Bandit below half HP with real keyboard then open can separation; returns diagnostics at policy can start or null. */
async function driveStoryCanStart(page: Page, kd: KeyDriver): Promise<{ d: Diag; sawChargeCue: boolean } | null> {
  let sawChargeCue = false;
  let elapsedMs = 0, lastDodgeMs = -1000;
  for (let i = 0; i < 1800; i++) {
    const d = await diag(page);
    if (d.canCharge === '1' && d.wAct !== 'banditNineCan') sawChargeCue = true;
    if (d.wAct === 'banditNineCan') { await kd.releaseAll(); return { d, sawChargeCue }; }
    if (d.phase !== 'fighting' || d.wHp <= 8) { await kd.releaseAll(); return null; }
    const g = Math.abs(d.wx - d.px), toRight = d.wx > d.px;
    if (d.wHp < fighterVitals('bandit').hp * combatData.banditNineCan.cpuHpShare && d.canCharge === '1') {
      const move = new Set<string>();
      if (g < 426) move.add(toRight ? 'KeyA' : 'KeyD');
      else if (g > 464) move.add(toRight ? 'KeyD' : 'KeyA');
      if (g < 426 && elapsedMs - lastDodgeMs >= 55) {
        const withU = new Set(move); withU.add('KeyU');
        await kd.apply(withU); await page.clock.runFor(14); await kd.apply(move); await page.clock.runFor(12);
        elapsedMs += 26; lastDodgeMs = elapsedMs;
      } else {
        await kd.apply(move); await page.clock.runFor(24); elapsedMs += 24;
      }
    } else {
      const toward = g > 150, threaten = d.wAct !== '';
      const keys = new Set<string>();
      if (toward && d.wx < d.px) keys.add('KeyA');
      if (toward && d.wx > d.px) keys.add('KeyD');
      if (threaten) keys.add('KeyL');
      if (!toward || threaten) keys.add('KeyS');
      if (!toward && !threaten && d.pAct === '' && d.pRe === '') {
        const withJ = new Set(keys); withJ.add('KeyJ');
        await kd.apply(withJ); await page.clock.runFor(30); await kd.apply(keys); elapsedMs += 30;
      } else {
        await kd.apply(keys); await page.clock.runFor(20); elapsedMs += 20;
      }
    }
  }
  await kd.releaseAll();
  return null;
}

export interface FamilyRecord {
  difficulty: 'warmup' | 'street';
  kind: SpecialKind;
  label: string;
  attempts: number;
  startGap: number;
  cueCelPhase: string;
  cueWindupMs: number;
  markerWindowMs: number | null;
  defense: string;
  guardImpactSeen: boolean;
  blockOutcomeSeen: boolean;
  cleanHpLostBeforePunish: number;
  punishLanded: boolean;
  punishDelayAfterEndMs: number;
  nextCpuAttackStartedBeforeHit: boolean;
  specialResponseAtHitSec: number;
  canChargeAfter: string | null;
  canHealPrevented: boolean | null;
  damageToBanditHp: number;
  screenshots: string[];
  shippedSeverity: { banditHp: number; playerHp: number; warmupDamageScale: number; streetDamageScale: number };
  designTargetNote: string;
}

export const FAMILY_LABELS: Record<SpecialKind, { label: string; defense: string; design: string }> = {
  banditBellyShove: { label: 'Belly shove', defense: 'Standing guard through shove -> release and strike before next CPU start', design: 'Close crowding space reset; scarce on Warmup; guard gives smaller push and step-out/guard earns punish (#1123/mechanics.md)' },
  banditSideThrow: { label: 'Close grab and side throw', defense: 'Back-step out of catch (mechanics: back step defeats it) -> close and strike in whiff window', design: 'Close guard/pause catch; back-step, air or early interrupt defeats it; same startup/miss recovery as human (#1124/mechanics.md)' },
  banditHeadlong: { label: 'Running headbutt', defense: 'Standing guard against mid forehead -> retaliate during braking/post-headlong window', design: 'Observed retreat into run-fit band; block or interrupt opens punish (#1125/mechanics.md)' },
  banditGroundWave: { label: 'Two-fist floor shockwave', defense: 'Held low guard (Down+Block) -> close on foot and strike in post-wave window', design: 'Mid/far standoff low wave; jump and low block defeat it; avoids repeats after defeats (#1126/mechanics.md)' },
  banditSkyBelly: { label: 'Offscreen belly drop (Sky Belly)', defense: 'Reactive walk out beyond locked floor marker -> approach and punish landing recovery', design: 'Full marker-to-land window on both profiles; movement beyond marker main answer; overhead for standing guard (#1127/mechanics.md)' },
  banditTumble: { label: 'Rolling knockdown and side transfer', defense: 'Standing guard stops roll in front (no transfer) -> strike in planted crouch/post-tumble window', design: 'Crossing spacing with position-swap value; shared Tumble/Headlong approach budget; guard stops roll with answer time (#1128/mechanics.md)' },
  banditFloorTile: { label: 'Floor slab projectile', defense: 'Standing guard (mid slab) -> close on foot and strike in post-slab response window', design: 'Long-range genuine separation after tell; guard/advance beats it; no loop with ground wave (#1129/mechanics.md)' },
  banditNineCan: { label: "Red '9' can and small recovery", defense: 'Attentive close and strike before 0.58s completion -> follow-up strike inside post-can window', design: 'One charge per round below ~half HP (8% heal target), heal only at completion, no defensive coverage (#1130/mechanics.md)' } };

function windupSeconds(kind: SpecialKind): number {
  return moves[kind].cels.filter(c => c.phase === 'windup').reduce((sum, c) => sum + c.duration, 0);
}

/** Run one fresh Story attempt for a specific family. Throws only unexpected assertion errors on non-retryable shell failures. */
export async function tryStoryFamily(page: Page, kind: SpecialKind, difficulty: 'warmup' | 'street', outDir: string): Promise<FamilyRecord | { retryReason: string }> {
  await openStoryFight(page, difficulty, { fullCutscene: false });
  const kd = keyDriver(page);
  try {
    await kd.releaseAll();
    // Stage 1: induce the policy start of this family with real keyboard conditions.
    if (kind === 'banditNineCan') {
      const canStart = await driveStoryCanStart(page, kd);
      if (!canStart) return { retryReason: 'can policy start not reached on this round seed' };
      if (!canStart.sawChargeCue) return { retryReason: 'can charge cue not observed before reveal' };
      return await runFamilyDefenseAndPunish(page, kd, kind, difficulty, outDir, canStart.d, 1);
    }

    if (kind === 'banditHeadlong') {
      // Proven real-keyboard retreat driver (same timings as the #1125 Story witness): close on foot to gap <=490, then hold away.
      const initialToward = Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
      await page.keyboard.down(initialToward);
      for (let i = 0; i < 600; i++) {
        const g = Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
        if (g <= 490) break;
        await page.clock.runFor(12);
      }
      await page.keyboard.up(initialToward);
      const awayKey = Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyA' : 'KeyD';
      await page.keyboard.down(awayKey);
      let found = false;
      for (let tick = 0; tick < 300 && !found; tick++) {
        await page.clock.runFor(16);
        found = (await attr(page, 'worker-action')) === 'banditHeadlong';
        if ((await attr(page, 'phase')) !== 'fighting') break;
      }
      await page.keyboard.up(awayKey);
      if (!found) { await kd.releaseAll(); return { retryReason: 'proven retreat induction did not start Running Headbutt' }; }
      const startedHl = await diag(page);
      const recHl = await runFamilyDefenseAndPunish(page, kd, kind, difficulty, outDir, startedHl, 1);
      if ('screenshots' in recHl) recHl.screenshots.unshift(await saveShot(page, outDir, `${difficulty}-${kind}-retaliation-state-1366x768-ru`));
      return recHl;
    }

    const maxInduceSteps = kind === 'banditFloorTile' ? 2600 : 2000;
    let startedDiag: Diag | null = null;
    let cueShot = '';
    for (let i = 0; i < maxInduceSteps; i++) {
      const d = await diag(page);
      if (d.phase !== 'fighting') return { retryReason: `left fighting phase during ${kind} induction (${d.phase})` };
      if (d.wAct === kind) {
        startedDiag = d;
        cueShot = await saveShot(page, outDir, `${difficulty}-${kind}-cue-1366x768-ru`);
        break;
      }
      const { keys } = conditionKeysForInduce(kind, d);
      await kd.apply(new Set(keys));
      await page.clock.runFor(16);
    }
    if (!startedDiag) { await kd.releaseAll(); return { retryReason: `${kind} did not start within induction window` }; }
    const rec = await runFamilyDefenseAndPunish(page, kd, kind, difficulty, outDir, startedDiag, 1);
    if ('screenshots' in rec && cueShot) rec.screenshots.unshift(cueShot);
    return rec;
  } finally {
    await kd.releaseAll();
  }
}

async function runFamilyDefenseAndPunish(
  page: Page, kd: KeyDriver, kind: SpecialKind, difficulty: 'warmup' | 'street',
  outDir: string, started: Diag, initialAttempt: number,
): Promise<FamilyRecord | { retryReason: string }> {
  const meta = FAMILY_LABELS[kind];
  const hpP0 = started.pHp, hpB0 = started.wHp;
  const screenshots: string[] = [];
  let defenseShot = '';

  // Defense phase: run family's legal reactive defense until target Bandit action ends (or can interrupted).
  const towardKey = (d: Diag): string => d.wx > d.px ? 'KeyD' : 'KeyA';
  const awayKey = (d: Diag): string => d.wx > d.px ? 'KeyA' : 'KeyD';
  let caughtByThrow = false, guardImpactSeen = false, blockOutcomeSeen = false, endD: Diag | null = null, markerWindowMs: number | null = null;
  let lockT = -1, landT = -1, hpAfterLanding = hpP0, canHealedAtEnd = false, canLastHealAtEnd = 0;

  const touchdownTime = skyBellyBoundaries(moves).touchdown;
  for (let i = 0; i < 260; i++) {
    const d = await diag(page);
    if (d.phase !== 'fighting') return { retryReason: `left fighting during ${kind} defense (${d.phase})` };
    if (kind === 'banditSkyBelly' && lockT >= 0 && landT < 0 && d.wAct === 'banditSkyBelly' && d.wActTime >= touchdownTime - 1e-6) landT = d.t;
    if (d.throwLive === 'worker>player') caughtByThrow = true;
    if (d.pBlock === 'impact' || (d.pRe === 'guard' && !d.pAct)) guardImpactSeen = true;
    if ((kind === 'banditGroundWave' && d.waveOutcome === 'block') || (kind === 'banditFloorTile' && d.tileOutcome === 'block')) blockOutcomeSeen = true;

    if (kind !== 'banditNineCan' && d.wAct !== kind && d.wAct === '') {
      endD = d;
      if (kind === 'banditSkyBelly') { hpAfterLanding = d.pHp; if (lockT >= 0 && landT < 0) landT = d.t; }
      break;
    }
    if (kind === 'banditNineCan') {
      if ((d.canHealed !== '' && d.canHealed !== '0') || Number(d.canLastHeal) > 0) { canHealedAtEnd = true; endD = d; break; }
      if (d.wAct !== 'banditNineCan') {
        endD = d;
        canHealedAtEnd = (d.canHealed !== '' && d.canHealed !== '0') || Number(d.canLastHeal) > 0;
        canLastHealAtEnd = Number(d.canLastHeal);
        break;
      }
    }

    const gap = Math.abs(d.wx - d.px);
    if (kind === 'banditBellyShove' || kind === 'banditHeadlong' || kind === 'banditTumble') {
      await kd.apply(new Set(['KeyL']));
    } else if (kind === 'banditGroundWave') {
      await kd.apply(new Set(['KeyS', 'KeyL']));
    } else if (kind === 'banditFloorTile') {
      await kd.apply(new Set(['KeyL']));
    } else if (kind === 'banditSideThrow') {
      await kd.apply(new Set([awayKey(d)]));
    } else if (kind === 'banditSkyBelly') {
      if (d.skyLanding !== '') {
        if (lockT < 0) { lockT = d.t; defenseShot = await saveShot(page, outDir, `${difficulty}-${kind}-marker-1366x768-ru`); }
        const lockX = Number(d.skyLanding);
        if (Math.abs(d.px - lockX) < 215) {
          const escDir = d.px >= lockX ? 'KeyD' : 'KeyA';
          const altDir = escDir === 'KeyD' ? 'KeyA' : 'KeyD';
          const atWall = (escDir === 'KeyA' && d.px < combatData.arena.minX + 20) || (escDir === 'KeyD' && d.px > combatData.arena.maxX - 20);
          await kd.apply(new Set([atWall ? altDir : escDir]));
        } else {
          await kd.apply(new Set());
        }
      } else {
        await kd.apply(new Set());
      }
    } else if (kind === 'banditNineCan') {
      const evGap = gap;
      await kd.apply(new Set(evGap > 265 ? [towardKey(d)] : []));
      if (evGap <= 315 && d.pAct === '' && d.pRe === '' && d.py === 0) {
        await page.keyboard.down('KeyJ'); await page.clock.runFor(20); await page.keyboard.up('KeyJ');
        await page.clock.runFor(8);
        continue;
      }
    }
    await page.clock.runFor(16);
  }
  if (!endD) { await kd.releaseAll(); return { retryReason: `${kind} defense phase timed out` }; }
  if (lockT >= 0 && landT > lockT) markerWindowMs = Math.round((landT - lockT) * 1000);
  if (kind === 'banditNineCan') {
    canHealedAtEnd = canHealedAtEnd || (endD.canHealed !== '' && endD.canHealed !== '0') || Number(endD.canLastHeal) > 0;
    canLastHealAtEnd = Number(endD.canLastHeal);
  }

  // Defense success checks specific to the family's legal answer.
  const hpPAtActionEnd = kind === 'banditSkyBelly' ? hpAfterLanding : endD.pHp;
  if (kind === 'banditSideThrow' && (caughtByThrow || hpP0 - hpPAtActionEnd > 0)) {
    await kd.releaseAll();
    return { retryReason: `side throw caught target or dealt HP (caught=${caughtByThrow}, hpLost=${hpP0 - hpPAtActionEnd})` };
  }
  if (kind === 'banditNineCan' && (canHealedAtEnd || canLastHealAtEnd > 0)) {
    await kd.releaseAll();
    return { retryReason: 'can completed heal before player interrupt' };
  }
  if (kind !== 'banditNineCan' && kind !== 'banditSideThrow' && hpP0 - hpPAtActionEnd > 0) {
    await kd.releaseAll();
    return { retryReason: `${kind} defense leaked ${hpP0 - hpPAtActionEnd} clean HP damage before action end` };
  }

  if (!defenseShot) defenseShot = await saveShot(page, outDir, `${difficulty}-${kind}-defense-1366x768-ru`);
  screenshots.push(defenseShot);

  // Post-action response measurement & real retaliation: close and strike before Bandit's next action starts.
  await kd.releaseAll();
  const hpBWindowStart = (await diag(page)).wHp;
  const tWindowStart = endD.t;
  let punishHit = false, nextCpuStarted = false, hitD: Diag | null = null;
  for (let i = 0; i < 140; i++) {
    const d = await diag(page);
    if (d.phase !== 'fighting') break;
    if (d.wAct !== '') { nextCpuStarted = true; hitD = d; break; }
    if (d.wHp < hpBWindowStart) { punishHit = true; hitD = d; break; }
    const gap = Math.abs(d.wx - d.px);
    const keys = gap > 290 ? [towardKey(d)] : [];
    if (d.pAct === '' && d.pRe === '' && gap <= 315) {
      await kd.apply(new Set(keys));
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(24);
      await page.keyboard.up('KeyJ');
      await page.clock.runFor(10);
    } else {
      await kd.apply(new Set(keys));
      await page.clock.runFor(16);
    }
  }
  if (!punishHit) {
    const dLast = await diag(page);
    await kd.releaseAll();
    return { retryReason: `${kind} retaliation did not land before next CPU action (nextStarted=${nextCpuStarted}, wAct=${dLast.wAct}, wHp=${dLast.wHp} vs ${hpBWindowStart})` };
  }
  const afterHit = await saveShot(page, outDir, `${difficulty}-${kind}-retaliation-1366x768-ru`);
  screenshots.push(afterHit);

  const rec: FamilyRecord = {
    difficulty, kind, label: meta.label, attempts: initialAttempt,
    startGap: Math.round(Math.abs(started.wx - started.px)),
    cueCelPhase: started.wCel,
    cueWindupMs: Math.round(windupSeconds(kind) * 1000),
    markerWindowMs,
    defense: meta.defense,
    guardImpactSeen,
    blockOutcomeSeen,
    cleanHpLostBeforePunish: Math.max(0, hpP0 - hpPAtActionEnd),
    punishLanded: punishHit,
    punishDelayAfterEndMs: hitD ? Math.round((hitD.t - tWindowStart) * 1000) : -1,
    nextCpuAttackStartedBeforeHit: nextCpuStarted,
    specialResponseAtHitSec: hitD ? Number((kind === 'banditTumble' ? hitD.tumbleResp : kind === 'banditSideThrow' ? hitD.throwResp : kind === 'banditGroundWave' ? hitD.waveResp : kind === 'banditFloorTile' ? hitD.tileResp : hitD.specialResp).toFixed(3)) : 0,
    canChargeAfter: kind === 'banditNineCan' ? (hitD?.canCharge ?? endD.canCharge) : null,
    canHealPrevented: kind === 'banditNineCan' ? !canHealedAtEnd : null,
    damageToBanditHp: +(hpB0 - (hitD?.wHp ?? hpBWindowStart)).toFixed(1),
    screenshots,
    shippedSeverity: {
      banditHp: combatData.fighters.dummy.hp, playerHp: combatData.fighters.player.hp,
      warmupDamageScale: combatData.difficulties.warmup.damageScale, streetDamageScale: combatData.difficulties.street.damageScale },
    designTargetNote: meta.design };
  return rec;
}
