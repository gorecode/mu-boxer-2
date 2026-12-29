import type { SpriteCategory } from './sprite-sets.ts';

// Source-pixel boundaries on the registered drawings. Feather across a belt,
// seam or fold, leaving the face, bare hands and upper costume out of the mask.
const ramp = (n: number, from: number, to: number) => Math.max(0, Math.min(1, (n - from) / (to - from)));

interface Material {
  top: number;
  weight: (x: number, y: number) => number;
}

function leather(amount: number, sleeve = false): Material {
  return {
    top: sleeve ? 198 : 420,
    weight(x, y) {
      const trousers = ramp(y, 420, 494);
      // The hit and retraction also expose the bright left sleeve below the studs.
      const arm = sleeve ? .22 * ramp(y, 198, 310) * (1 - ramp(x, 336, 398)) : 0;
      return arm + (amount - arm) * trousers;
    },
  };
}

const bite: Material = {
  top: 440,
  weight(x, y) {
    // At full extension the shoulder rises next to the muzzle.
    const shoulder = .16 * ramp(y, 440, 556) * ramp(x, 432, 550);
    return shoulder + (.24 - shoulder) * ramp(y, 592, 747) - .07 * ramp(y, 1150, 1250);
  },
};

const trousers: Material = { top: 322, weight: (_, y) => .23 * ramp(y, 322, 380) };
const materials: Partial<Record<SpriteCategory, readonly (Material | undefined)[]>> = {
  sliderEncore: [undefined, leather(.23), leather(.3, true), leather(.3, true), leather(.26)],
  animatorStandingBite: [undefined, { top: 628, weight: (_, y) => .13 * ramp(y, 628, 783) - .04 * ramp(y, 1390, 1490) }, bite],
  officer: [undefined, undefined, trousers, trousers, trousers, trousers, trousers, trousers],
};

/**
 * Prepare only the affected cloth midtones once at load. Keep the ink, specular
 * points and alpha channel, including holes and translucent outline pixels.
 * The approved source remains available to other slots and to the fallback.
 */
export async function costumeImage(source: HTMLImageElement, category: SpriteCategory, index: number): Promise<HTMLImageElement> {
  const material = materials[category]?.[index];
  if (!material || typeof document === 'undefined') return source;
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.height <= material.top || !canvas.width) return source;
  ctx.drawImage(source, 0, 0);
  let band: ImageData;
  try {
    band = ctx.getImageData(0, material.top, canvas.width, canvas.height - material.top);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
    return source;
  }
  const pixels = band.data;
  for (let y = material.top, i = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++, i += 4) {
      if (pixels[i + 3]! < 250) continue;
      const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
      const light = (54 * r + 183 * g + 19 * b) / 256;
      if (light <= 18 || light >= 210) continue;
      const gain = 1 - material.weight(x, y) * ramp(light, 18, 54) * (1 - ramp(light, 158, 210));
      pixels[i] = r * gain;
      pixels[i + 1] = g * gain;
      pixels[i + 2] = b * gain;
    }
  }
  ctx.putImageData(band, 0, material.top);
  // Canvas and ImageBitmap downsample differently from the other cels below
  // half size in Chromium. Decode a lossless image to keep the very same edge
  // samples on the bite, the small guide and low-resolution arena renders.
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
  if (!png) return source;
  const url = URL.createObjectURL(png);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    return source;
  } finally {
    URL.revokeObjectURL(url);
  }
}
