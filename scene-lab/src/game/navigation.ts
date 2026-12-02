/**
 * Page-level navigation shared by the game menu and the practice page. The
 * practice page accepts only the two named internal entries; a query string
 * never supplies a return URL, and an unknown value falls back to the menu.
 */

export type PracticeEntry = 'menu' | 'fight';

const practiceEntries: readonly PracticeEntry[] = ['menu', 'fight'];

export function parsePracticeEntry(search: string): PracticeEntry | null {
  const value = new URLSearchParams(search).get('from');
  return practiceEntries.includes(value as PracticeEntry) ? value as PracticeEntry : null;
}

export function practiceEntryHref(entry: PracticeEntry): string {
  return `./practice.html?from=${entry}`;
}

/** The exit goes back to the menu, or to the standalone fight page that sent the player. */
export function practiceExitHref(entry: PracticeEntry | null): string {
  return entry === 'fight' ? './fight.html' : './index.html?focus=practice';
}

/**
 * The menu starts at the practice item only for the practice return entry. It is
 * not a general route switch: no other focus value or hash opens a screen.
 */
export function parseMenuFocus(search: string): 'practice' | null {
  return new URLSearchParams(search).get('focus') === 'practice' ? 'practice' : null;
}
