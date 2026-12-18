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

/**
 * The durable save slot with its ordering. `stage: null` is a deliberate clear
 * that keeps the slot's place in the order, so a page holding an older view
 * cannot restore a run another page replaced or completed. A v1 record without
 * `revision` or `owner` reads as revision 0 and no owner.
 */
export interface CampaignRecord {
  version: typeof CAMPAIGN_VERSION;
  stage: StageId | null;
  /** Monotonic write counter of the slot; every accepted write adds one. */
  revision: number;
  /** Caller that committed this revision; empty for a v1 record. */
  owner: string;
}

export function encodeCampaign(stage: StageId): string {
  const checkpoint: CampaignCheckpoint = { version: CAMPAIGN_VERSION, stage };
  return JSON.stringify(checkpoint);
}

export function encodeCampaignRecord(record: CampaignRecord): string {
  return JSON.stringify(record);
}

/** Absent, malformed, unsupported-version and unknown-stage records resume nothing. */
export function decodeCampaign(raw: string | null | undefined): StageId | null {
  return decodeCampaignRecord(raw)?.stage ?? null;
}

/**
 * Reads the whole slot record, ordering included. Anything that is not a
 * version-1 object decodes to nothing: such a slot has no chapter and no order.
 */
export function decodeCampaignRecord(raw: string | null | undefined): CampaignRecord | null {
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
  const stage = typeof record.stage === 'string' && isStageId(record.stage) ? record.stage : null;
  const revision = typeof record.revision === 'number' && Number.isInteger(record.revision) && record.revision >= 0
    ? record.revision
    : 0;
  const owner = typeof record.owner === 'string' ? record.owner : '';
  return { version: CAMPAIGN_VERSION, stage, revision, owner };
}
