/**
 * Фиксированный быстрый набор PvP-ботов: все четыре состава Boxer/Worker ×
 * Boxer/Worker с одинаковыми стратегиями на обоих местах (обмен стратегиями
 * между p1/p2), production-расположение p1-слева — 16 natural-эпизодов, плюс
 * отдельно помеченные fixture: перестановка мест (p1-справа), разделение
 * профилей персонажей, стена, два комка от обоих Рабочих, host-пауза,
 * scripted-размен на помеченной редкой HP-фазе до K.O. и упражнение
 * «дистанция → промах → ответ» против политики whiff-punish.
 *
 * Natural-эпизоды не переписывают HP, позиции и не отключают production
 * вход в раунд: menu → countdown → fighting с каталожными HP по персонажу.
 */
import type { Seat } from '../../src/fight/types.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import { STEP, DIRT_FLICK_MACRO, macroPlayer, type PvPEpisodeOptions, type PvPScenario } from './pvp.ts';
import type { MacroStep, SparringInput } from './sparring.ts';

/** Scripted drills are timed in fighting seconds: skip the production countdown. */
const COUNTDOWN_STEPS = Math.ceil(combatData.round.countdown / STEP);

const MATCHUPS: readonly PvPEpisodeOptions['matchup'][] = [
  { p1: 'boxer', p2: 'boxer' },
  { p1: 'boxer', p2: 'worker' },
  { p1: 'worker', p2: 'boxer' },
  { p1: 'worker', p2: 'worker' },
];

type FastStrategy = 'jab-pressure' | 'guard' | 'mixed' | 'combo';

/** Идентичные стратегии на обоих местах: обмен местами не должен менять бой. */
const IDENTICAL_PAIRINGS: readonly { p1: FastStrategy; p2: FastStrategy }[] = [
  { p1: 'jab-pressure', p2: 'jab-pressure' },
  { p1: 'guard', p2: 'guard' },
  { p1: 'mixed', p2: 'mixed' },
  { p1: 'combo', p2: 'combo' },
];

const SEED_BY_STRATEGY: Record<FastStrategy, number> = {
  'jab-pressure': 9101,
  guard: 9203,
  mixed: 9307,
  combo: 9409,
};

const matchupTag = (matchup: PvPEpisodeOptions['matchup']): string => `${matchup.p1[0]}${matchup.p2[0]}`;

/** Ровно 16 обычных эпизодов; порядок стабилен для отчёта и повторов. */
export function pvpNaturalScenarios(): PvPScenario[] {
  const list: PvPScenario[] = [];
  for (const matchup of MATCHUPS) {
    for (const pair of IDENTICAL_PAIRINGS) {
      const seed = SEED_BY_STRATEGY[pair.p1]! + (matchup.p1 === 'worker' ? 11 : 0) + (matchup.p2 === 'worker' ? 3 : 0);
      list.push({
        id: `pvp-${matchupTag(matchup)}-${pair.p1}`,
        title: `${pair.p1} duels ${pair.p2} (${matchup.p1}/${matchup.p2}, production arrangement)`,
        timeout: 115,
        options: { matchup, strategies: pair, seed, timeoutSeconds: 100 },
        declare: t => { t.expectResult('natural round result', 97); },
        check: (t, stats) => {
          t.check('natural episode records exactly one terminal result', () => stats.terminal !== null);
          t.check('round entered fighting after the countdown', () =>
            stats.countdownSeconds >= 1.5 && stats.activeFightingSeconds > 0);
          t.check('result was held and observed without new hits', () =>
            stats.stepsAfterTerminal > 0 && stats.contactsAfterTerminal === 0);
        },
      });
    }
  }
  return list;
}

/** Отдельно помеченные fixture; каждая объявляет свою редкую границу явно. */
export function pvpFixtureScenarios(): PvPScenario[] {
  const list: PvPScenario[] = [];
  // Перестановка мест реально выполняется: те же дуэли с p1-справа.
  const permuted: { matchup: PvPEpisodeOptions['matchup']; pair: { p1: FastStrategy; p2: FastStrategy } }[] = [
    { matchup: { p1: 'boxer', p2: 'boxer' }, pair: { p1: 'jab-pressure', p2: 'jab-pressure' } },
    { matchup: { p1: 'worker', p2: 'worker' }, pair: { p1: 'combo', p2: 'combo' } },
  ];
  for (const { matchup, pair } of permuted) {
    list.push({
      id: `pvp-fixture-seats-right-${matchupTag(matchup)}-${pair.p1}`,
      title: `${pair.p1} duel with the seat permutation (p1 starts right)`,
      timeout: 115,
      options: {
        matchup, strategies: pair, seed: SEED_BY_STRATEGY[pair.p1]!, arrangement: 'p1-right', timeoutSeconds: 100,
      },
      declare: t => { t.expectResult('permuted round result', 97); },
      check: (t, stats) => {
        t.check('seat permutation fixture starts p1 on the right', () => stats.start.p1X > stats.start.p2X);
        t.check('seat permutation fixture reaches a result', () => stats.terminal !== null);
      },
    });
  }
  // Разделение персонажа и места: одинаковые нажатия в p1-Боксёре и p2-Рабочем.
  const BOXER_ONLY = ['jab', 'cross', 'heavy', 'upper', 'low'];
  const WORKER_ONLY = ['poke', 'shove', 'sweep', 'overhead', 'thrust', 'spin', 'lowHigh', 'dirtFlick'];
  list.push({
    id: 'pvp-fixture-profiles-bw-jabs',
    title: 'identical light presses resolve per character: boxer hands vs worker pokes',
    timeout: 40,
    options: {
      matchup: { p1: 'boxer', p2: 'worker' },
      strategies: { p1: 'jab-pressure', p2: 'jab-pressure' },
      seed: 9607, distance: 300, timeoutSeconds: 25,
    },
    declare: t => { t.expectResult('profile fixture round result', 22); },
    check: (t, stats) => {
      const boxerKinds = Object.keys(stats.seats.p1.actionsByKind);
      const workerKinds = Object.keys(stats.seats.p2.actionsByKind);
      const thrown = (metrics: typeof stats.seats.p1): number =>
        Object.values(metrics.actionsByKind).reduce((total, count) => total + count, 0);
      t.check(`boxer seat throws boxer hands: ${boxerKinds.join(',')}`, () => boxerKinds.length > 0);
      t.check(`worker seat throws worker moves: ${workerKinds.join(',')}`, () => workerKinds.length > 0);
      t.check('worker seat never produces a boxer-specific hand', () =>
        workerKinds.every(kind => !BOXER_ONLY.includes(kind)));
      t.check('boxer seat never produces a worker-only move', () =>
        boxerKinds.every(kind => !WORKER_ONLY.includes(kind)));
      t.check('both seats really acted in this fixture', () =>
        thrown(stats.seats.p1) >= 2 && thrown(stats.seats.p2) >= 2);
    },
  });
  // Стена: помеченный угол у левой стены.
  list.push({
    id: 'pvp-fixture-wall-left',
    title: 'mixed duel pinned to the left wall',
    timeout: 115,
    options: {
      matchup: { p1: 'boxer', p2: 'boxer' },
      strategies: { p1: 'mixed', p2: 'mixed' },
      seed: 9703, wall: 'left', distance: 280, timeoutSeconds: 100,
    },
    declare: t => { t.expectResult('wall fixture round result', 97); },
    check: (t, stats) => {
      t.check('wall fixture starts at the wall band', () => stats.start.p1X <= 260);
      t.check('wall fixture observes real wall contact', () => stats.wallSamples > 0);
      t.check('wall fixture reaches a result', () => stats.terminal !== null);
    },
  });
  // Два комка: оба Рабочих бросают землю независимыми окнами владельцев.
  const clodDrill = macroPlayer(DIRT_FLICK_MACRO, true);
  list.push({
    id: 'pvp-fixture-two-clods',
    title: 'both worker seats throw dirt: independent clods with explicit owners',
    timeout: 40,
    options: {
      matchup: { p1: 'worker', p2: 'worker' },
      strategies: { p1: 'idle', p2: 'idle' },
      seed: 9803, distance: 600, timeoutSeconds: 14,
      scripted: (step: number, seat: Seat): SparringInput => clodDrill(Math.max(0, step - COUNTDOWN_STEPS) + (seat === 'p2' ? 3 : 0)),
      scriptedLabel: 'dirt-flick-drill',
    },
    check: (t, stats) => {
      t.check(`both owners launched clods: ${stats.clodsLaunched}`, () => stats.clodsLaunched >= 2);
      t.check('clods really reached someone', () =>
        stats.seats.p1.clodContacts + stats.seats.p2.clodContacts > 0);
    },
  });
  // Host-пауза в бою: ввод обоих мест очищается, продолжение честное.
  list.push({
    id: 'pvp-fixture-pause',
    title: 'host pause clears both seats and the round continues honestly',
    timeout: 115,
    options: {
      matchup: { p1: 'boxer', p2: 'worker' },
      strategies: { p1: 'jab-pressure', p2: 'jab-pressure' },
      seed: 9903, pauseAt: [4, 8], timeoutSeconds: 100,
    },
    declare: t => { t.expectResult('paused round result', 97); },
    check: (t, stats) => {
      t.check('both declared pauses ran', () => stats.pauses === 2);
      t.check('paused round reaches a result', () => stats.terminal !== null);
    },
  });
  // KO-размен на помеченной редкой HP-фазе: финальные стадии и владелец победы.
  // Подход считается от входа в раунд (включая countdown, как у живого игрока),
  // нажатия тяжёлой начинаются ровно на контакте.
  const exchange: MacroStep[] = [
    { steps: 302, directions: { forward: true } },
    // One press per step: a held button never repeats the strike, the drill spams real presses.
    ...Array.from({ length: 400 }, (): MacroStep => ({ steps: 1, directions: { forward: true }, press: 'heavy' })),
  ];
  const exchangeDrill = macroPlayer(exchange, false);
  list.push({
    id: 'pvp-fixture-ko-exchange',
    title: 'labelled low-HP exchange ends in a real K.O. with owned stages',
    timeout: 30,
    options: {
      matchup: { p1: 'boxer', p2: 'boxer' },
      strategies: { p1: 'idle', p2: 'idle' },
      seed: 9953, hp: { p2: 40 }, timeoutSeconds: 12,
      scripted: (step: number): SparringInput => exchangeDrill(step),
      scriptedLabel: 'heavy-exchange',
    },
    check: (t, stats) => {
      t.check('KO exchange reaches a ko result for p1', () =>
        stats.terminal?.winner === 'p1' && stats.terminal.reason === 'ko');
      t.check('KO plays the full production ending', () =>
        JSON.stringify(stats.endingStages) === JSON.stringify(['fall', 'ko', 'fade']));
      t.check('the winner dealt the finishing hits', () => stats.seats.p1.hits >= 2);
    },
  });
  // Детерминированное упражнение «дистанция → промах → ответ» (#288, #308):
  // джеб-давление против политики промаха. Переписанная стартовая дистанция
  // делает эпизод помеченным fixture; вход в раунд остаётся production
  // (menu → countdown), наказующая сторона играет политикой через обычное
  // отложенное наблюдение и семантический directions/press.
  list.push({
    id: 'pvp-fixture-whiff-punish',
    title: 'whiff-punish keeps the distance and answers the observed jab whiff',
    timeout: 40,
    options: {
      matchup: { p1: 'boxer', p2: 'boxer' },
      strategies: { p1: 'jab-pressure', p2: 'whiff-punish' },
      seed: 9751, distance: 400, timeoutSeconds: 25,
    },
    declare: t => { t.expectResult('whiff-punish fixture round result', 22); },
    check: (t, stats) => {
      t.check(`jabber really whiffed from the pinned distance: ${stats.seats.p1.misses} misses`, () =>
        stats.seats.p1.misses >= 1);
      t.check(`punisher answered with its own landed hit: ${stats.seats.p2.hits} hits`, () =>
        stats.seats.p2.hits >= 1);
      t.check('punisher never whiffed its own answer', () => stats.seats.p2.misses === 0);
      t.check('the answer is a real light press through the seat input path', () =>
        stats.seats.p2.actionsByKind['jab'] !== undefined);
    },
  });
  return list;
}

/** Полный быстрый набор: 16 natural + помеченные fixture. */
export function pvpScenarios(): PvPScenario[] {
  return [...pvpNaturalScenarios(), ...pvpFixtureScenarios()];
}
