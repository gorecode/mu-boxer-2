import type { Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';

/**
 * The muzzle flash of the Officer shot (#643): the registered muzzle in Canvas
 * coordinates and the near-white warm core around it. The core is the only mark
 * the flash draws in that square; the ordinary impact particles stay below the
 * threshold, so a count over zero means the flash itself is visible.
 */

/** Canvas point of the registered straight-shot muzzle for a fighter at `x` with `facing`. */
export function straightMuzzle(x: number, facing: number): { x: number; y: number } {
  return { x: x + facing * combatData.shot.muzzle.ahead, y: combatData.arena.ground - combatData.shot.muzzle.height };
}

/** Canvas point of the registered descending-shot muzzle for a fighter at `x` with `facing`. */
export function downMuzzle(x: number, facing: number): { x: number; y: number } {
  return { x: x + facing * combatData.shot.down.muzzle.ahead, y: combatData.arena.ground - combatData.shot.down.muzzle.height };
}

/** Near-white warm pixels inside a square around a Canvas point; zero without a flash. */
export async function flashCorePixels(page: Page, point: { x: number; y: number }, radius = 80, selector = '#arena'): Promise<number> {
  return page.locator(selector).evaluate((element: HTMLCanvasElement, args: number[]) => {
    const cx = args[0]!, cy = args[1]!, r = args[2]!;
    const x = Math.max(0, Math.round(cx - r));
    const y = Math.max(0, Math.round(cy - r));
    const width = Math.min(element.width - x, 2 * r);
    const height = Math.min(element.height - y, 2 * r);
    const data = element.getContext('2d')!.getImageData(x, y, width, height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 240 && data[i + 1]! > 215 && data[i + 2]! > 150) count++;
    }
    return count;
  }, [point.x, point.y, radius]);
}
