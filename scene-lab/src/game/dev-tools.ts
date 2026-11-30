/**
 * The DEV-tools catalog shown by the game submenu. A plain explicit list, no
 * scanning: every entry must be a built page in the repository root of
 * `scene-lab/`. To add a tool: create `tool.html`, register it in
 * `vite.config.ts` input, add a row here with an i18n key in both languages,
 * and extend `tests/dev-tools.*`.
 */
export interface DevTool {
  /** Page path relative to the game pages. */
  href: string;
  /** i18n key under `game:dev.tools` and `game:dev.captions`. */
  key: string;
  /** Image under `public/`, cropped in the panel. Sound draws its own mark. */
  art?: string;
  /** `object-position` for the crop. */
  crop?: string;
}

/**
 * Wide-screen reading order of the workshop. Narrow layouts reflow these
 * same entries; they are not a second catalog.
 */
export const devTools: readonly DevTool[] = [
  { href: './fight.html', key: 'fight', art: 'art/worker-boxer-point-v2.webp', crop: 'center 34%' },
  { href: './animations.html', key: 'animations', art: 'art/animator-final-v2.webp', crop: 'center 32%' },
  { href: './getup-lab.html', key: 'getup', art: 'art/intro-escape-v4.webp', crop: 'center 30%' },
  { href: './scenes.html', key: 'scenes', art: 'art/precinct.webp', crop: 'center 36%' },
  { href: './film.html', key: 'film', art: 'art/service-wide-v1.webp', crop: 'center 40%' },
  { href: './layered.html', key: 'layers', art: 'art/service-building-v1.webp', crop: 'center 42%' },
  { href: './sound-lab.html', key: 'sound' },
  { href: './camera-lab.html', key: 'camera', art: 'art/service-door-v2.webp', crop: 'center 38%' },
  { href: './lighting-lab.html', key: 'lighting', art: 'art/epilogue-city-v1.webp', crop: 'center 45%' },
];

/** Approved character art flanking the wide workshop. Decorative only. */
export const devPortraits = {
  boxer: 'art/boxer-angry.webp',
  worker: 'art/worker-ready-v2.webp',
} as const;
