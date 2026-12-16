import { combatData } from './combat-data.ts';
import { recoveryExtension, strikeStarts, type Attack, type RecoveryExtensions } from './moves.ts';

/**
 * Facts a live action can actually be in, shared by the training-moment codec and
 * the replay checkpoint (#721). Each format still owns its own fields, legacy
 * omissions and error wording; both ask this module whether the clip time, the
 * strike indices and a single contact's opening and final outcome can exist.
 */
export type ActionFactField = 'time' | 'contacts' | 'connected' | 'result' | 'opening' | 'hand';

export interface ActionFactFault {
  field: ActionFactField;
  /**
   * A contact index the clip does not have is a bad value. An index the clip has,
   * named before that strike can have happened or out of order, is a relation.
   * The moment codec uses a different sentence for the relation.
   */
  relation?: boolean;
}

export interface SharedActionFacts {
  kind: Attack;
  time: number;
  connected: boolean;
  contacts?: readonly number[];
  result?: 'hit' | 'block';
  opening?: 'hit' | 'block';
  hand?: 'left' | 'right';
  /** A replay checkpoint cannot sit on the instant the action ends. A moment can. */
  clip: 'inclusive' | 'open';
}

const STRIKE_EPSILON = 1e-9;

export function actionClipDuration(cels: readonly { duration: number }[]): number {
  return cels.reduce((sum, cel) => sum + cel.duration, 0);
}

/** The fixed release boundary the shot clock and the approved clip already share. */
export function shotReleaseBoundary(kind: 'shot' | 'shotDown'): number {
  return kind === 'shot' ? combatData.shot.release : combatData.shot.down.release;
}

/**
 * Returns the first shared fact the action cannot have, or null when the clip,
 * the strikes and the recorded outcome agree.
 */
export function checkSharedActionFacts(
  action: SharedActionFacts,
  cels: Parameters<typeof strikeStarts>[1],
  recoveryExtensions?: RecoveryExtensions,
): ActionFactFault | null {
  const duration = actionClipDuration(cels);
  // The extension belongs only to the outcome the action actually resolved.
  const resolved = action.connected ? action.result : undefined;
  const deadline = duration + recoveryExtension(recoveryExtensions, resolved);
  const past = action.clip === 'open' ? action.time >= deadline : action.time > deadline;
  if (!(action.time >= 0) || past) return { field: 'time' };
  const starts = strikeStarts(action.kind, cels);
  const contacts = action.contacts;
  if (contacts) {
    if (!contacts.length) return { field: 'contacts' };
    for (const [index, strike] of contacts.entries()) {
      if (!Number.isInteger(strike) || strike < 0 || strike >= starts.length) return { field: 'contacts' };
      if (index > 0 && strike <= contacts[index - 1]!) return { field: 'contacts', relation: true };
      if (starts[strike]! > action.time + STRIKE_EPSILON) return { field: 'contacts', relation: true };
    }
  }
  if (action.hand !== undefined && action.kind !== 'heavy') return { field: 'hand' };
  const connected = !!contacts?.length;
  if (action.connected !== connected) return { field: 'connected' };
  if ((action.result !== undefined) !== action.connected) return { field: 'result' };
  const opened = contacts?.includes(0) ?? false;
  const openingAllowed = action.kind === 'ram' || action.kind === 'counter';
  if (openingAllowed ? opened !== (action.opening !== undefined) : action.opening !== undefined) return { field: 'opening' };
  // Strike 0 is the only contact, so the opening and the latest result name one outcome.
  if (action.opening !== undefined && contacts?.length === 1 && action.opening !== action.result) return { field: 'opening' };
  return null;
}

const SHOT_KINDS = ['shot', 'shotDown'] as const;
type ShotKind = (typeof SHOT_KINDS)[number];
const isShotKind = (kind: string): kind is ShotKind => (SHOT_KINDS as readonly string[]).includes(kind);

export interface PendingShotAction {
  kind: string;
  time: number;
  exec?: number;
  connected: boolean;
  result?: string;
}

/**
 * A pending release belongs to the seat's live shot execution (#575, #721).
 * An orphan window left behind by an interrupt this step cannot fire: the next
 * shot step disarms it. A window that still names the live pre-release execution
 * must carry that execution's remaining time, and a released execution cannot
 * be armed again.
 */
export function pendingShotFault(input: {
  owner: 'player' | 'worker';
  action: PendingShotAction | null;
  pending: { exec: number; remaining: number } | null;
  grants: readonly string[];
}): string | null {
  const { owner, action, pending, grants } = input;
  const live = action && isShotKind(action.kind) ? action.kind : null;
  const boundary = live === null ? null : shotReleaseBoundary(live);
  const beforeRelease = live !== null && boundary !== null && action !== null
    && action.time < boundary - STRIKE_EPSILON && !action.connected && action.result === undefined;
  if (beforeRelease && action) {
    if (!grants.includes(live!)) {
      return `Снимок: выстрел: окно ${owner}: у бойца нет способности «${live}», поэтому прицел невозможен.`;
    }
    if (!pending || action.exec !== pending.exec) {
      return `Снимок: выстрел: окно ${owner}: незавершённый прицел можно восстановить только вместе с окном его исполнения.`;
    }
    if (Math.abs(action.time + pending.remaining - boundary!) > 1e-4) {
      return `Снимок: выстрел: окно ${owner}: оставшееся время не совпадает с границей выпуска этого исполнения.`;
    }
    return null;
  }
  if (pending && live && action && action.exec === pending.exec) {
    return `Снимок: выстрел: окно ${owner}: выпущенное исполнение нельзя снова поставить на взвод.`;
  }
  if (pending && !grants.includes('shot') && !grants.includes('shotDown')) {
    return `Снимок: выстрел: окно ${owner}: у бойца нет выстрела, поэтому окно выпуска невозможно.`;
  }
  return null;
}
