import { join } from 'node:path';
import sharp from 'sharp';
import { bakePalette, correctCostume } from '../../src/fight/costume.ts';
import { paletteFile, spriteFile } from '../../src/fight/sprite-files.ts';
import { reusedFrameSource, spriteCategories, spriteSets } from '../../src/fight/sprite-sets.ts';

// Always start from public/ so repeated builds cannot stack the correction.
export async function preparePalettes(publicDir: string, emit: (file: string, image: Buffer) => Promise<void> | void): Promise<void> {
  const jobs: (() => Promise<void>)[] = [];
  for (const category of spriteCategories) {
    for (let index = 0; index < spriteSets[category].count; index++) {
      if (reusedFrameSource(category, index) || !bakePalette(category, index)) continue;
      const file = join('art', 'fight', spriteFile(category, index));
      jobs.push(async () => {
        const { data, info } = await sharp(join(publicDir, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const { width, height, channels } = info;
        correctCostume(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height, category, index);
        // Keep the build lossless. The release compressor owns the final WebP quality.
        const image = await sharp(data, { raw: { width, height, channels } }).webp({ lossless: true, effort: 1 }).toBuffer();
        await emit(join('art', 'fight', paletteFile(category, index)), image);
      });
    }
  }
  for (let i = 0; i < jobs.length; i += 4) await Promise.all(jobs.slice(i, i + 4).map(run => run()));
}
