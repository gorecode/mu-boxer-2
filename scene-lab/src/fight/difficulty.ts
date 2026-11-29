/** The two existing levels; the Worker's personality and the approved HP phases are shared by both. */
export type Difficulty = 'warmup' | 'street';

/**
 * Explicit behavior profile of the Worker for one difficulty level.
 *
 * Difficulty changes only these behavior parameters. Damage values, animation speeds,
 * hitboxes, command rules and block rules are shared; the HP phases (`brain.stage`)
 * stay available on both levels. Every decision reads only what the previous
 * observation step saw (`brain.observed*`, `brain.recovering`), never the player's
 * current input or any future state. All selection is deterministic: the same trace
 * produces the same decisions without Math.random or Date.now.
 */
export interface DifficultyProfile {
  /** Seconds between observation/decision steps; the visible reaction delay is this interval plus one step. */
  decideEvery: number;
  /** Every Nth decision deliberately skips a guard or punish reaction. */
  mistakeEvery: number;
  /** Consecutive recovery observations required before a punish intent is allowed. */
  punishAfter: number;
  /** Consecutive observed jab decisions required before the in-range jab answer is allowed. */
  jabPatience: number;
  /** Seconds after a finished attack before the next one, per HP phase 1/2/3. */
  actDelay: readonly [number, number, number];
  /** Seconds between a successful block and the counter answer. */
  counterDelay: number;
  /** Approach speed in px/s toward the working distance; 0 keeps the distance. */
  approachSpeed: number;
  /** Multiplier of the Worker's outgoing damage. */
  damageScale: number;
}

export const difficultyProfiles: Record<Difficulty, DifficultyProfile> = {
  // Разминка: редкие решения, позднее и часто пропускаемое наказание, никаких сближений
  // и смягчённый урон (решение автора в #45). Пауза после атаки одна на всех фазах.
  warmup: { decideEvery: .24, mistakeEvery: 3, punishAfter: 2, jabPatience: 4, actDelay: [1.2, 1.2, 1.2], counterDelay: .65, approachSpeed: 0, damageScale: .65 },
  // Улица: игровая трактовка Medium из MK3_OPPONENT_AI.md — быстрый темп, редкие ошибки,
  // наказание промаха с первого наблюдения, ранний ответ на повторные джебы, сближения,
  // усталость только в третьей фазе.
  street: { decideEvery: .10, mistakeEvery: 5, punishAfter: 1, jabPatience: 2, actDelay: [.32, .18, .65], counterDelay: .3, approachSpeed: 170, damageScale: 1 },
};
