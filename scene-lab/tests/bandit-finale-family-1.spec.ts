import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { banditPacing } from '../src/fight/bandit-brain.ts';
import { EIGHT_SPECIALS, evidenceDir, seedSettings, type SpecialKind } from './bandit-finale-helpers.ts';
import { FAMILY_LABELS, tryStoryFamily, type FamilyRecord } from './bandit-finale-family-lib.ts';

test.use({ video: 'off' });

const FAMILIES: readonly SpecialKind[] = [
  'banditBellyShove' as SpecialKind,
  'banditSideThrow' as SpecialKind,
  'banditHeadlong' as SpecialKind,
  'banditGroundWave' as SpecialKind,
];

for (const difficulty of ['warmup', 'street'] as const) {
  for (const kind of FAMILIES) {
    test(`Story finale ${difficulty} ${FAMILY_LABELS[kind].label}: readable cue, real reactive defense and retaliation (#1131)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop Story per-family witness');
      test.setTimeout(600_000);
      const outDir = evidenceDir(info, `${difficulty}-${kind}`);
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width: 1366, height: 768 });
      await seedSettings(page, { stage: 'bandit', difficulty, seed: 4100 + EIGHT_SPECIALS.indexOf(kind) * 97 + (difficulty === 'street' ? 11 : 0) });
      let record: FamilyRecord | null = null;
      const reasons: string[] = [];
      const maxAttempts = 5;
      for (let attempt = 1; attempt <= maxAttempts && !record; attempt++) {
        const res = await tryStoryFamily(page, kind, difficulty, outDir);
        if ('retryReason' in res) reasons.push(`attempt ${attempt}: ${res.retryReason}`);
        else { res.attempts = attempt; record = res; }
      }
      expect(record, `${difficulty} ${kind}: verified real Story reactive defense and retaliation across <=${maxAttempts} attempts.\n${reasons.join('\n')}`).not.toBeNull();
      const r = record!;
      expect(r.cueWindupMs, `${kind}: visible startup cue windup ms`).toBeGreaterThanOrEqual(120);
      expect(r.cleanHpLostBeforePunish, `${kind} ${difficulty}: clean HP lost before punishment`).toBe(0);
      expect(r.punishLanded, `${kind} ${difficulty}: retaliation landed`).toBe(true);
      expect(r.nextCpuAttackStartedBeforeHit, `${kind} ${difficulty}: retaliation precedes next CPU action`).toBe(false);
      if (kind === 'banditSkyBelly') expect(r.markerWindowMs ?? 0, 'Sky Belly marker-to-land window readable').toBeGreaterThanOrEqual(850);
      if (kind === 'banditNineCan') {
        expect(r.canHealPrevented, 'can heal interrupted before completion').toBe(true);
        expect(r.canChargeAfter, 'revealed can charge remains spent after interrupt').toBe('0');
      }
      writeFileSync(path.join(outDir, `${difficulty}-${kind}.json`), JSON.stringify({ ...r, attemptReasons: reasons, banditPacing: banditPacing(difficulty) }, null, 2));
      expect(errors).toEqual([]);
    });
  }
}
