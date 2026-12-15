/**
 * Pure campaign checkpoint: one versioned chapter id. The story route is the
 * authority for stage ids. Storage access lives in `campaign-store.ts`.
 */
import { isStageId, type StageId } from './route.ts';

export const CAMPAIGN_VERSION = 1;

export const campaignStorageKey = 'mu-boxer.campaign';

export interface CampaignCheckpoint {
  version: typeof CAMPAIGN_VERSION;
  stage: StageId;
}

export function encodeCampaign(stage: StageId): string {
  const checkpoint: CampaignCheckpoint = { version: CAMPAIGN_VERSION, stage };
  return JSON.stringify(checkpoint);
}

/** Absent, malformed, unsupported-version and unknown-stage records resume nothing. */
export function decodeCampaign(raw: string | null | undefined): StageId | null {
  if (typeof raw !== 'string' || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.version !== CAMPAIGN_VERSION) return null;
  return typeof record.stage === 'string' && isStageId(record.stage) ? record.stage : null;
}
