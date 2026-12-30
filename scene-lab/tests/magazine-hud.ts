import { expect, type Locator } from '@playwright/test';

/** A clipped status can still pass toBeVisible even when only a 1px box remains. */
export async function expectMagazine(row: Locator, remaining: number): Promise<void> {
  await expect(row.locator('b')).toHaveText(String(remaining));
  await expect(row).toHaveCSS('clip-path', 'none');
  await expect(row).toBeInViewport({ ratio: 1 });
  const icon = row.locator('svg');
  await expect(icon).toHaveAttribute('aria-hidden', 'true');
  await expect(icon).toBeInViewport({ ratio: 1 });
  await expect(icon.locator('.ammo-slash')).toBeVisible({ visible: remaining === 0 });
  const status = await row.evaluate(node => {
    const box = node.getBoundingClientRect();
    const bullet = node.querySelector('svg')!.getBoundingClientRect();
    const count = node.querySelector('b')!.getBoundingClientRect();
    const neighbours = document.querySelectorAll('.hud strong, #timer, .versus-pips i, #pause, .hud [id$="-hp"], .health-track');
    const overlaps = [...neighbours].filter(other => {
      if (!other.getClientRects().length || getComputedStyle(other).clipPath !== 'none') return false;
      const r = other.getBoundingClientRect();
      return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
    }).map(other => other.id || other.className || other.tagName);
    return {
      readable: bullet.width >= 10 && bullet.height >= 12 && count.width >= 6 && count.height >= 12,
      fits: box.left <= bullet.left && bullet.right <= count.left && count.right <= box.right
        && [bullet, count].every(r => box.top <= r.top && r.bottom <= box.bottom),
      overlaps,
    };
  });
  expect(status).toEqual({ readable: true, fits: true, overlaps: [] });
}
