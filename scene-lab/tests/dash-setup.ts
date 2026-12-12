/**
 * Setup contract of the #481 dash capture (#625): the drive measures the CPU
 * Worker's dash, so a run that launched another fighter, or a second seat that
 * is not the CPU, must fail before it records anything. The check is pure: the
 * capture reads the launched lineup from the live fight host and compares it
 * with the lineup it needs.
 */

/** What the fight host announces about the launched match. */
export interface LaunchedLineup {
  /** Seated fighter of seat p1. */
  readonly p1: string;
  /** Seated fighter of seat p2. */
  readonly p2: string;
  /** Controller seat p2 runs with for the whole match. */
  readonly p2Controller: string;
}

/** Empty when the launched match is the one the drive measures. */
export function setupProblems(launched: LaunchedLineup, expected: LaunchedLineup): string[] {
  const shown = (value: string): string => (value === '' ? 'unknown' : value);
  const problems: string[] = [];
  if (launched.p1 !== expected.p1) problems.push(`seat p1 launched "${shown(launched.p1)}", expected "${expected.p1}"`);
  if (launched.p2 !== expected.p2) problems.push(`seat p2 launched "${shown(launched.p2)}", expected "${expected.p2}"`);
  if (launched.p2Controller !== expected.p2Controller) {
    problems.push(`seat p2 controller is "${shown(launched.p2Controller)}", expected "${expected.p2Controller}"`);
  }
  return problems;
}
