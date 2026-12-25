import { fightOpponent, stageArena, stageById, upcomingFightStage, type StageId } from './route.ts';
import { ARENAS, type ArenaRegistry } from '../fight/arenas.ts';
import type { FighterRegistry } from '../fight/fighters.ts';
import { warmAssets } from '../fight/render.ts';

/**
 * Warms the art of the fight that follows the story cutscene of `stage`, so the
 * launch finds its arena and sprites in place instead of downloading them while
 * the player waits on an empty arena. Returns the cancel function for the
 * screen that started it; a warm-up that fails stays silent, because the launch
 * reports its own failure.
 */
export function warmUpcomingFight(
  stage: StageId,
  arenas: ArenaRegistry = ARENAS,
  fighters?: FighterRegistry,
): () => void {
  const target = upcomingFightStage(stage);
  const arena = target ? stageArena(stageById(target)) : null;
  if (!target || !arena) return () => {};
  const controller = new AbortController();
  void warmAssets({
    signal: controller.signal,
    arena,
    arenas,
    lineup: { p1: 'boxer', p2: fightOpponent(stageById(target)) },
    ...(fighters ? { fighters } : {}),
  }).catch(() => {});
  return () => controller.abort();
}
