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
  /** i18n key under `game:dev.tools`. */
  key: string;
}

export const devTools: readonly DevTool[] = [
  { href: './scenes.html', key: 'scenes' },
  { href: './film.html', key: 'film' },
  { href: './fight.html', key: 'fight' },
  { href: './sound-lab.html', key: 'sound' },
  { href: './animations.html', key: 'animations' },
  { href: './camera-lab.html', key: 'camera' },
  { href: './lighting-lab.html', key: 'lighting' },
  { href: './getup-lab.html', key: 'getup' },
  { href: './layered.html', key: 'layers' },
];
