/**
 * Фиксированный быстрый набор спарринга: четыре политики × обе стороны ×
 * Street/Warmup — ровно 16 полных обычных эпизодов из меню, плюс отдельно
 * обозначенные fixture для блока/ответа, стен и редких HP-фаз Рабочего.
 *
 * Обычные эпизоды не переписывают HP, позиции и action и не отключают
 * production getup/AI; вторая сторона — только зеркало стартовых позиций
 * `createFight`.
 */
import type { Scenario, Technician } from './technician.ts';
import { sparringScenario, SPARRING_POLICIES, type SparringPolicyId, type SparringStats } from './sparring.ts';
import { combatData } from '../../src/fight/combat-data.ts';

const FACINGS: (1 | -1)[] = [1, -1];
const DIFFICULTIES: ('street' | 'warmup')[] = ['street', 'warmup'];

const SEEDS: Record<SparringPolicyId, number> = {
  idle: 1101,
  'jab-pressure': 2203,
  guard: 3307,
  mixed: 4409,
  combo: 8801,
  'whiff-punish': 5501,
};

function seedFor(policy: SparringPolicyId, difficulty: 'street' | 'warmup', facing: 1 | -1): number {
  return SEEDS[policy] + (difficulty === 'street' ? 0 : 50) + (facing === 1 ? 0 : 7);
}

/** Обычный эпизод без переписанного состояния: только заявленные проверки политики. */
function natural(policy: SparringPolicyId, difficulty: 'street' | 'warmup', facing: 1 | -1): Scenario {
  const street = difficulty === 'street';
  return sparringScenario({
    policy, difficulty, facing, seed: seedFor(policy, difficulty, facing),
    timeoutSeconds: 100,
    declare: t => {
      if (policy === 'idle' && street) {
        // Street обязан сам сократить дистанцию и нанести настоящий контакт.
        t.expectEvent('hit', 1, undefined, { target: 'player', within: 92 });
      }
    },
    check: (t, stats) => {
      t.expectState('ordinary episode records exactly one terminal result', () => stats.terminal !== null);
      if (!street) return;
      if (policy === 'jab-pressure') {
        t.expectState(`jab pressure meets real guard: ${stats.metrics.workerBlocks} blocks`, () =>
          stats.metrics.workerBlocks > 0);
        t.expectState(`blocked jabs meet a real worker answer: ${stats.metrics.workerHits} hits taken`, () =>
          stats.metrics.workerHits > 0);
      }
      if (policy === 'guard') {
        t.expectState(`guard policy raises a real block: ${stats.metrics.playerBlocks} blocks`, () =>
          stats.metrics.playerBlocks > 0);
        t.expectState(`sustained guard breaks: ${stats.metrics.playerBreaks} breaks`, () =>
          stats.metrics.playerBreaks > 0);
        t.expectState(`exhausted guard recovers after a break: ${stats.metrics.playerGuardMaxAfterBreak.toFixed(1)}`, () =>
          stats.metrics.playerGuardMaxAfterBreak > 0);
        if (!street) {
          // A stationary high/low blocker must meet a real worker answer in the budget (#232).
          t.expectState(`sustained guard meets a legal contact in the budget: ${stats.metrics.firstContactSeconds?.toFixed(2) ?? 'none'}`, () =>
            stats.metrics.firstContactSeconds !== null && stats.metrics.firstContactSeconds <= 10);
        }
      }
      if (policy === 'mixed') {
        const kinds = Object.keys(stats.metrics.actionsByKind);
        t.expectState(`mixed policy uses several real attacks: ${kinds.join(',')}`, () =>
          kinds.length >= 2);
        t.expectState(`mixed policy lands or meets a real contact: ${stats.metrics.playerHits + stats.metrics.workerBlocks}`, () =>
          stats.metrics.playerHits + stats.metrics.workerBlocks > 0);
      }
    },
  });
}

function expectTerminalCheck(t: Technician, stats: SparringStats): void {
  t.expectState('fixture reaches a bounded result', () => stats.terminal !== null);
}

/**
 * Отдельное упражнение на старую жалобу «затыкивание Рабочего джебом»:
 * настоящий блок после попадания и законный ответ Рабочего. Контракт
 * `worker-specials`/`mk-commands`: повторные джебы встречают блок, после блока
 * возможен быстрый тычок/толчок; запрет бесконечного подавления не запрещает
 * разрешённые серии. Это ограниченный drill, а не natural-эпизод.
 */
function jabAnswerExercise(): Scenario {
  return sparringScenario({
    id: 'sparring-exercise-jab-answer',
    title: 'jab pressure meets a real block and a lawful worker answer',
    policy: 'jab-pressure', difficulty: 'street', facing: 1, seed: 5501,
    fixture: { id: 'duel', distance: 240, facing: 1, difficulty: 'street' },
    category: 'fixture', timeoutSeconds: 20, expectResult: false,
    check: (t, stats) => {
      t.expectState(`drill throws real jabs: ${stats.metrics.actionsByKind.jab ?? 0}`, () =>
        (stats.metrics.actionsByKind.jab ?? 0) + (stats.metrics.actionsByKind.cross ?? 0) > 0);
      t.expectState(`drill meets a real block: ${stats.metrics.workerBlocks}`, () =>
        stats.metrics.workerBlocks > 0);
      t.expectState(`drill meets a lawful worker answer: ${stats.metrics.workerHits}`, () =>
        stats.metrics.workerHits > 0);
    },
  });
}

/**
 * Ограниченный drill combo-политики: против production AI она должна провести
 * хотя бы одну тройку тем же вводом, что и живой игрок. Это fixture-упражнение,
 * а не natural-эпизод; полный бой и финальный результат остаются отдельными.
 */
function comboDrill(): Scenario {
  return sparringScenario({
    id: 'sparring-exercise-combo-series',
    title: 'combo policy lands a triple against the live Worker',
    policy: 'combo', difficulty: 'street', facing: 1, seed: 8801,
    fixture: { id: 'duel', distance: 300, facing: 1, difficulty: 'street' },
    category: 'fixture', timeoutSeconds: 30, expectResult: false,
    check: (t, stats) => {
      t.expectState(`combo policy reaches a three-hit series: max combo ${stats.metrics.maxCombo}`, () =>
        stats.metrics.maxCombo >= 3);
      t.expectState(`combo policy lands real hits: ${stats.metrics.playerHits}`, () => stats.metrics.playerHits >= 3);
    },
  });
}

/** Отдельно обозначенная редкая HP-фаза: production stage/time from the initial HP. */
function rarePhase(workerHp: number, stage: number, facing: 1 | -1): Scenario {
  return sparringScenario({
    id: `sparring-fixture-worker-stage-${stage}-${facing === 1 ? 'fr' : 'fl'}`,
    title: `mixed play against the Worker already in phase ${stage}`,
    policy: 'mixed', difficulty: 'street', facing, seed: 6607 + stage + (facing === 1 ? 0 : 3),
    fixture: { id: 'duel', distance: 740, facing, difficulty: 'street', hp: { worker: workerHp } },
    category: 'fixture', timeoutSeconds: 100,
    check: (t, stats) => {
      expectTerminalCheck(t, stats);
      t.expectState(`fixture really observes worker phase ${stage}`, () =>
        stats.metrics.workerStages.includes(stage));
    },
  });
}

const workerMaxHp = combatData.fighters.worker.hp;

/** Отдельно обозначенный угол у стены; обычный набор стороны не привязывает к стене. */
function wallFixture(wall: 'far' | 'near', facing: 1 | -1): Scenario {
  return sparringScenario({
    id: `sparring-fixture-wall-${wall}`,
    title: `mixed play from a labelled ${wall}-wall fixture`,
    policy: 'mixed', difficulty: 'street', facing, seed: 7703 + (facing === 1 ? 0 : 5),
    fixture: { id: 'duel', distance: 280, facing, difficulty: 'street', wall },
    category: 'fixture', timeoutSeconds: 100,
    check: (t, stats) => {
      expectTerminalCheck(t, stats);
      t.expectState('fixture starts and keeps the pair at a real wall', () => stats.metrics.wallSamples > 0);
    },
  });
}

/** Ровно 16 обычных эпизодов; порядок стабилен для отчёта и повторов. */
export function sparringScenarios(): Scenario[] {
  const list: Scenario[] = [];
  for (const policy of SPARRING_POLICIES) for (const difficulty of DIFFICULTIES) for (const facing of FACINGS) {
    list.push(natural(policy, difficulty, facing));
  }
  return list;
}

/** Отдельные fixture: блок/ответ, все три фазы HP Рабочего и обе стены. */
export function sparringExercises(): Scenario[] {
  return [
    jabAnswerExercise(),
    comboDrill(),
    rarePhase(workerMaxHp, 1, 1),
    rarePhase(Math.round(workerMaxHp * 2 / 3), 2, 1),
    rarePhase(Math.round(workerMaxHp / 3), 3, -1),
    wallFixture('far', 1),
    wallFixture('near', -1),
  ];
}
