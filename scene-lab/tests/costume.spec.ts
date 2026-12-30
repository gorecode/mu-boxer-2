import { expect, test } from '@playwright/test';

test('the standing bite keeps the teeth and sampled contour, including at the smaller arena scale', async ({ page }) => {
  await page.addInitScript(() => {
    const ctx = CanvasRenderingContext2D.prototype;
    const draw = ctx.drawImage;
    ctx.drawImage = function (this: CanvasRenderingContext2D, source: CanvasImageSource, ...args: number[]) {
      if (this.canvas.width === 1600 && args[2] === 1142 && args[3] === 1378) {
        Object.assign(window, { bite: source });
      }
      Reflect.apply(draw, this, [source, ...args]);
    };
  });
  await page.goto('./animations.html?char=animator&id=animatorStandingBite&out=whiff&t=0.133&zoom=1');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  // The distribution already contains the corrected colors. Sample the untouched source separately.
  await page.route('**/ungraded-bite.webp', route =>
    route.fulfill({ path: 'public/art/fight/animator-standing-bite-2.webp', contentType: 'image/webp' }));
  const variants = await page.evaluate(async () => {
    const { bite } = window as Window & { bite?: CanvasImageSource };
    if (!bite) throw new Error('the contact drawing did not reach the arena');
    const source = new Image();
    source.src = './ungraded-bite.webp';
    await source.decode();
    return [.48, .24].map(scale => {
      const plate = document.createElement('canvas');
      plate.width = 600;
      plate.height = 700;
      const ctx = plate.getContext('2d', { willReadFrequently: true })!;
      function pixels(image: CanvasImageSource) {
        ctx.clearRect(0, 0, plate.width, plate.height);
        ctx.drawImage(image, 0, 0, 1142 * scale, 1378 * scale);
        return ctx.getImageData(0, 0, plate.width, plate.height).data;
      }
      const before = pixels(source), after = pixels(bite);
      let alpha = 0, mouth = 0, cloth = 0;
      for (let i = 0; i < before.length; i += 4) {
        if (before[i + 3] !== after[i + 3]) alpha++;
        const x = (i / 4 % plate.width) / scale, y = Math.floor(i / 4 / plate.width) / scale;
        const change = before[i + 1]! - after[i + 1]!;
        if (x < 400 && y < 570 && change) mouth++;
        if (y > 900 && change > 10) cloth++;
      }
      return { alpha, mouth, cloth };
    });
  });
  for (const sample of variants) {
    expect(sample.alpha).toBe(0);
    expect(sample.mouth).toBe(0);
    expect(sample.cloth).toBeGreaterThan(1000);
  }
});
