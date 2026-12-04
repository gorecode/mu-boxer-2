export function format(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

export const later = (a: number, b: number): number => Math.max(a, b);
export const parsed = Date.parse('2026-12-04T00:00:00Z');
export const epoch = new Date(0).toISOString();

export function shadowed(Math: { random(): number }, Date: { now(): number }): number {
  const { random } = Math;
  const { now } = Date;
  return random() + now();
}

export function local(): number {
  const Math = { random: () => 0.5 };
  const Date = { now: () => 1 };
  return Math.random() + Date.now();
}
