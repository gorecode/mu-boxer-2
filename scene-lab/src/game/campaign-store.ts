import { campaignStorageKey, decodeCampaign, encodeCampaign } from './campaign.ts';
import type { StageId } from './route.ts';

export interface CampaignStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): CampaignStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** A missing or unreadable store means there is no resumable chapter. */
export function loadCampaign(storage: CampaignStorage | undefined): StageId | null {
  if (!storage) return null;
  try {
    return decodeCampaign(storage.getItem(campaignStorageKey));
  } catch {
    return null;
  }
}

/**
 * Writes the chapter position, or removes it when the run has no checkpoint.
 * A blocked or full store leaves the active page playable.
 */
export function saveCampaign(storage: CampaignStorage | undefined, stage: StageId | null): void {
  if (!storage) return;
  try {
    if (stage === null) storage.removeItem(campaignStorageKey);
    else storage.setItem(campaignStorageKey, encodeCampaign(stage));
  } catch {
    /* Private mode or a full quota: the in-memory route stays playable. */
  }
}

export function readStoredCampaign(): StageId | null {
  return loadCampaign(browserStorage());
}

export function writeStoredCampaign(stage: StageId | null): void {
  saveCampaign(browserStorage(), stage);
}
