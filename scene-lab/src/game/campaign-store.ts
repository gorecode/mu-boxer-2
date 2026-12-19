import { CAMPAIGN_VERSION, campaignStorageKey, decodeCampaign, decodeCampaignRecord, encodeCampaignRecord, type CampaignRecord } from './campaign.ts';
import type { StageId } from './route.ts';

export interface CampaignStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Outcome of a checkpoint write or clear:
 * - `saved`: the slot now holds this caller's chapter.
 * - `unchanged`: the slot already held exactly that chapter.
 * - `stale`: another caller holds a newer revision; the slot was left alone.
 * - `failed`: the write or clear threw; the previous checkpoint survives.
 * - `unavailable`: the slot cannot be read or the write lock is unavailable.
 */
export type CampaignSaveStatus = 'saved' | 'unchanged' | 'stale' | 'failed' | 'unavailable';

export interface CampaignSaveResult {
  status: CampaignSaveStatus;
  /** Chapter a reload resumes after this call; null when nothing is resumable. */
  stored: StageId | null;
}

/** One caller of the shared save slot: a page, or a test standing in for one. */
export interface CampaignSession {
  /** Chapter a reload resumes now; null when nothing is resumable. */
  read(): StageId | null;
  /** Commits a chapter, or clears the slot, under this caller's place in the order. */
  write(stage: StageId | null): Promise<CampaignSaveResult>;
}

function browserStorage(): CampaignStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** Identifies one caller; two pages of one profile never share it. */
function createOwner(): string {
  const source = globalThis.crypto;
  return typeof source?.randomUUID === 'function'
    ? source.randomUUID()
    : `page-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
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
 * A session over one shared slot. The first read adopts the slot's revision and
 * owner as this caller's view; a write is accepted while the slot still holds
 * that view, and rejected as `stale` once another caller committed past it.
 * A clear commits `stage: null` through the same record, so a cleared slot
 * keeps its place in the order.
 *
 * The named Web Lock serializes the whole comparison and commit across tabs.
 */
export function createCampaignSession(
  storage: CampaignStorage | undefined | (() => CampaignStorage | undefined),
  owner: string = createOwner(),
  locks: Pick<LockManager, 'request'> | undefined = globalThis.navigator?.locks,
): CampaignSession {
  const resolve = (): CampaignStorage | undefined => (typeof storage === 'function' ? storage() : storage);
  /** Revision and owner this caller last observed or committed. */
  let seen: { revision: number; owner: string } | undefined;
  /** Last durable chapter this caller read; reported when a read fails. */
  let known: StageId | null = null;

  function read(slot: CampaignStorage): { record: CampaignRecord | null } | undefined {
    let raw: string | null;
    try {
      raw = slot.getItem(campaignStorageKey);
    } catch {
      return undefined;
    }
    const record = decodeCampaignRecord(raw);
    known = record?.stage ?? null;
    seen ??= { revision: record?.revision ?? 0, owner: record?.owner ?? '' };
    return { record };
  }

  function commit(stage: StageId | null): CampaignSaveResult {
    const slot = resolve();
    if (!slot) return { status: 'unavailable', stored: known };
    const observed = read(slot);
    if (!observed) return { status: 'unavailable', stored: known };
    const durable = observed.record;
    const stored = durable?.stage ?? null;
    const revision = durable?.revision ?? 0;
    const durableOwner = durable?.owner ?? '';
    const mine = seen ?? { revision, owner: durableOwner };
    // The slot already holds exactly this chapter: nothing to commit, whoever wrote it.
    if (stored === stage) return { status: 'unchanged', stored };
    // Another caller advanced the slot past this caller's view.
    if (revision !== mine.revision || durableOwner !== mine.owner) {
      return { status: 'stale', stored };
    }
    const next: CampaignRecord = { version: CAMPAIGN_VERSION, stage, revision: revision + 1, owner };
    try {
      slot.setItem(campaignStorageKey, encodeCampaignRecord(next));
    } catch {
      return { status: 'failed', stored };
    }
    // An older loaded build can still write outside the lock.
    const verified = read(slot);
    if (!verified) return { status: 'unavailable', stored: known };
    const committed = verified.record;
    if (!committed || committed.revision !== next.revision || committed.owner !== owner) {
      return { status: 'stale', stored: committed?.stage ?? null };
    }
    seen = { revision: next.revision, owner };
    return { status: 'saved', stored: stage };
  }

  return {
    read() {
      const slot = resolve();
      if (!slot) return null;
      return read(slot)?.record?.stage ?? null;
    },
    async write(stage) {
      if (locks) {
        try {
          return await locks.request(campaignStorageKey, () => commit(stage));
        } catch {
          return { status: 'unavailable', stored: known };
        }
      }
      return { status: 'unavailable', stored: known };
    },
  };
}

let browserSession: CampaignSession | undefined;

/** One session per page; the browser storage is resolved on every operation. */
function session(): CampaignSession {
  browserSession ??= createCampaignSession(browserStorage);
  return browserSession;
}

export function readStoredCampaign(): StageId | null {
  return session().read();
}

export function writeStoredCampaign(stage: StageId | null): Promise<CampaignSaveResult> {
  return session().write(stage);
}

let published: CampaignSaveResult | null = null;
const listeners = new Set<() => void>();

/** Publishes the outcome the shell keeps on screen; `null` means the slot is in sync. */
export function publishCampaignSave(result: CampaignSaveResult | null): void {
  if (result === published) return;
  published = result;
  for (const listener of listeners) listener();
}

export function subscribeCampaignSave(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function campaignSaveSnapshot(): CampaignSaveResult | null {
  return published;
}
