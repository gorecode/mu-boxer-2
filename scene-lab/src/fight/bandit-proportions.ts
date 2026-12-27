import releaseArt from './bandit-proportions.json' with { type: 'json' };
import { validateSpriteManifest, type SpriteCategory, type SpriteManifest } from './sprite-sets.ts';

const releasedSlots: Partial<Record<SpriteCategory, readonly { readonly file: string }[]>> = releaseArt;
const releasedFrames = Object.fromEntries(Object.entries(releaseArt)
  .map(([category, entries]) => [category, entries.map(entry => entry.frame)]));

export function fightArtManifest(value: unknown, categories?: readonly SpriteCategory[]): SpriteManifest {
  const manifest = validateSpriteManifest(value, categories);
  return validateSpriteManifest({ ...manifest, ...releasedFrames }, categories);
}

export function banditProportionsFile(category: SpriteCategory, index: number): string | undefined {
  return releasedSlots[category]?.[index]?.file;
}
