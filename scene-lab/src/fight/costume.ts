import { reusedFrameSource, type SpriteCategory } from './sprite-sets.ts';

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

// Relative RGB gains for the shadows and midtones of each source run.
// Match the idle costume's channel ratios, with a gentler falloff on highlights.
// A single grade per run keeps folds and lighting stable as the pose changes.
type Grade = readonly [red: number, green: number, blue: number];
function gradeFor(category: SpriteCategory, i: number): Grade | undefined {
  switch (category) {
    case 'boxer':
      if (i >= 12 && i <= 20) return [1, .935, .94];
      break;
    case 'worker':
      if (i === 8 || i === 10 || i === 11 || i === 17) return [1.035, 1.14, 1.09];
      if (i === 12 || i === 20) return [1.045, 1.025, 1.045];
      if (i >= 13 && i <= 15) return [1, .965, .955];
      if (i >= 21 && i <= 26) return [1.085, 1.015, 1.01];
      break;
    case 'officer':
      if (i >= 2 && i <= 7) return [.96, .91, .91];
      break;
    case 'animator':
      if (i >= 5 && i <= 11 || i === 15) return [.95, .955, .95];
      if (i >= 16 && i <= 18) return [1.01, .965, .91];
      break;
    case 'animatorBrickPocket':
      if (i > 0) return [.985, .965, .93];
      break;
    case 'slider':
      if (i >= 1 && i <= 4) return [.91, .84, .82];
      if (i >= 5 && i <= 8) return [.945, .89, .87];
      break;
    case 'sliderStandingKnee': case 'sliderJumpingKnee':
      return [1.085, .99, .955];
    case 'sliderKneeSlide': case 'sliderDoublePlunge':
      return [.905, .91, .91];
    case 'grandma': case 'bandit':
      if (i >= 2 && i <= 5) return [.94, .92, .91];
      break;
    case 'grandmaTrolleyRide': case 'grandmaTrolleyWrap':
      if (category !== 'grandmaTrolleyRide' || i < 2) return [.835, .825, .825];
      break;
    case 'grandmaLowTumble':
      if (i >= 1 && i <= 6) return [.89, .88, .88];
      break;
    case 'grandmaNearPalm': case 'grandmaFarPalm': case 'grandmaDoublePalm':
    case 'grandmaScuff': case 'grandmaBoot': case 'grandmaTicket': case 'grandmaUmbrellaPop':
      return [.925, .9, .89];
    case 'banditFarStraight': case 'banditGroundWave':
      return i === 1 && category === 'banditFarStraight' ? [.96, .94, .935] : [.88, .866, .87];
    case 'banditSideThrow':
      return [.9, .85, .84];
    case 'angelika':
      if (i >= 2 && i <= 5) return i === 2 ? [1, .95, .94] : [.95, .92, .92];
      break;
    case 'angelikaToeNudge': case 'angelikaNearPalm': case 'angelikaRehearsalKick':
      return [.955, .93, .93];
  }
}

// Uniform, around the registered root. Preserve the crouch, lift and reach
// difference of the pose itself instead of fitting every silhouette to a box.
export function costumeScale(category: SpriteCategory, index: number): number {
  if (category === 'worker' && (index === 12 || index === 20)) return 1.045;
  if (category === 'slider' && index >= 1 && index <= 4) return .983;
  if (category === 'boxer' && index >= 16 && index <= 19) return .97;
  if (category === 'animator' && index >= 15 && index <= 18) return 1.025;
  return 1;
}

// Production files carry the palette correction. The few drawings with
// hand-painted masks keep their original pixels for the fine detail pass.
export function bakePalette(category: SpriteCategory, index: number): boolean {
  return !materials[category]?.[index] && !!gradeFor(category, index);
}

export function correctCostume(pixels: Uint8ClampedArray, width: number, height: number, category: SpriteCategory, index: number, top = 0): void {
  const grade = gradeFor(category, index);
  const material = materials[category]?.[index];
  if (!grade && !material) return;
  const [red, green, blue] = grade ?? [1, 1, 1];
  for (let y = top, i = 0; y < height; y++) {
    const intensity = !grade ? 0 : category === 'officer' ? 1 - ramp(y, 260, 318) : 1;
    for (let x = 0; x < width; x++, i += 4) {
      if (pixels[i + 3]! < 250) continue;
      const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
      const light = (54 * r + 183 * g + 19 * b) / 256;
      if (light <= 18 || light >= 210) continue;
      const mid = ramp(light, 18, 54) * (1 - ramp(light, 158, 210));
      const gain = material ? 1 - material.weight(x, y) * mid : 1;
      const tint = mid * intensity;
      pixels[i] = r * gain * (1 + tint * (red - 1));
      pixels[i + 1] = g * gain * (1 + tint * (green - 1));
      pixels[i + 2] = b * gain * (1 + tint * (blue - 1));
    }
  }
}

/**
 * Prepare only the affected cloth midtones once at load. Keep the ink, specular
 * points and alpha channel, including holes and translucent outline pixels.
 * The approved source remains available to other slots and to the fallback.
 */
export async function costumeImage(source: HTMLImageElement, category: SpriteCategory, index: number, baked = false): Promise<HTMLImageElement> {
  const origin = reusedFrameSource(category, index) ?? { category, index };
  const material = materials[origin.category]?.[origin.index];
  if (baked && bakePalette(origin.category, origin.index)) return source;
  const grade = gradeFor(origin.category, origin.index);
  if ((!material && !grade) || typeof document === 'undefined') return source;
  const top = grade ? 0 : material!.top;
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.height <= top || !canvas.width) return source;
  ctx.drawImage(source, 0, 0);
  let band: ImageData;
  try {
    band = ctx.getImageData(0, top, canvas.width, canvas.height - top);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
    return source;
  }
  const pixels = band.data;
  correctCostume(pixels, canvas.width, canvas.height, origin.category, origin.index, top);
  ctx.putImageData(band, 0, top);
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
