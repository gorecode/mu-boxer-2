import { useSyncExternalStore } from 'react';
import { settings, subscribeSettings } from './settings-store.ts';
import type { GameSettings } from './settings.ts';

/** Live settings snapshot for React screens; re-renders only after a real change. */
export function useGameSettings(): GameSettings {
  return useSyncExternalStore(subscribeSettings, settings, settings);
}
