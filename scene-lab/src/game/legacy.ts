/**
 * Old stand links documented `index.html#scene=…`. The root page is now the
 * game, so such a hash moves the viewer page without losing parameters. The
 * `game.html` page never redirects: its shell must ignore stand hashes.
 */
export function legacySceneRedirect(pathname: string, hash: string): string | null {
  if (!hash.startsWith('#scene=')) return null;
  const path = pathname.toLowerCase();
  if (!path.endsWith('/') && !path.endsWith('/index.html')) return null;
  return `scenes.html${hash}`;
}
