import releaseArt from './bandit-proportions.json' with { type: 'json' };
import { validateSpriteFrame, validateSpriteManifest, type SpriteCategory, type SpriteManifest } from './sprite-sets.ts';

const releasedSlots: Partial<Record<SpriteCategory, readonly { readonly file: string }[]>> = releaseArt;
const releasedFrames = Object.fromEntries(Object.entries(releaseArt)
  .map(([category, entries]) => [category, entries.map(entry => entry.frame)]));

export const banditHurtFrame = validateSpriteFrame(releaseArt.bandit[9]?.frame, 'bandit[9]');

export function fightArtManifest(value: unknown, categories?: readonly SpriteCategory[]): SpriteManifest {
  const manifest = validateSpriteManifest(value, categories);
  return validateSpriteManifest({ ...manifest, ...releasedFrames }, categories);
}

export function banditProportionsFile(category: SpriteCategory, index: number): string | undefined {
  return releasedSlots[category]?.[index]?.file;
}
