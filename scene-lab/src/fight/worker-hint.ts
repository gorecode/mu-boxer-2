import { i18n } from '../i18n/index.ts';
import { celAt, type Attack, type MoveCatalog } from './moves.ts';

/**
 * Authored Worker tells, resolved from the session catalog rather than the
 * shipped defaults. Worker-only copy: `opponentAttackHint` decides which
 * opponent may show it (#936).
 */
export function workerAttackHint(kind: Attack, time: number, catalog: MoveCatalog): string {
  const placed = celAt(kind, time, catalog);
  if (placed.cel.phase === 'settle' || placed.cel.phase === 'recovery') return i18n.t('hud:hints.recover');
  if (kind === 'shove') return i18n.t('hud:hints.shove');
  if (kind === 'lowHigh') return placed.index < 3 ? i18n.t('hud:hints.lowHighLow') : i18n.t('hud:hints.lowHighHigh');
  if (kind === 'sweep') return i18n.t('hud:hints.sweep');
  if (kind === 'overhead') return i18n.t('hud:hints.overhead');
  if (kind === 'spin') return i18n.t('hud:hints.spin');
  if (kind === 'thrust') return i18n.t('hud:hints.thrust');
  if (kind === 'dirtFlick') return i18n.t('hud:hints.dirtFlick');
  return i18n.t('hud:hints.poke');
}
