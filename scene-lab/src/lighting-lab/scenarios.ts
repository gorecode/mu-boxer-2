import type { Fight } from '../fight/model.ts';
import { place, resetPair, type ScenarioScript } from '../lab-common/scenario-script.ts';

export interface LightingScenario extends ScenarioScript {
  /** Ticks that show the pose for the contact sheet. */
  keys: number[];
}

/** The requirement-free scenario a lineup falls back to; the stance shows every selected fighter as he is (#515). */
export const NEUTRAL_SCENARIO_ID = 'idle';

// The lighting lab clears combo counters on reset (camera-lab keeps them); see lab-common/scenario-script.ts.
const reset = (playerX: number, workerX: number): (fight: Fight) => void => resetPair(playerX, workerX, { clearCombo: true });

function workerAttack(kind: NonNullable<Fight['worker']['action']>['kind']): (fight: Fight) => void {
  return fight => { fight.worker.action = { kind, time: 0, connected: false }; };
}

export const scenarios: LightingScenario[] = [
  {
    id: 'idle', label: 'Стойка', note: 'Неподвижная пара: видно объём тел, тени под ногами и ровный свет без движения.',
    requires: {}, duration: 2.4, keys: [36], setup: fight => place(fight, 560, 1040), beats: [],
  },
  {
    id: 'walk', label: 'Ходьба вперёд и назад',
    note: 'Четыре рисунка шага в обе стороны: свет не должен «кипеть» при смене кадра и направления.',
    requires: { p1: ['walk'] }, duration: 4.2, keys: [48, 72, 96], setup: fight => place(fight, 300, 1300),
    beats: [{ at: .3, to: 1.5, input: { right: true } }, { at: 1.7, to: 2.6, input: { left: true } }, { at: 2.85, to: 3.7, input: { right: true } }],
  },
  {
    id: 'jabs', label: 'Джеб, второй, боковой',
    note: 'Три контакта подряд: рука выходит к источнику, вспышка контакта подсвечивает обоих.',
    requires: { p1: ['jab', 'cross', 'heavy'] }, duration: 2.8, keys: [54, 132, 240], setup: fight => place(fight, 720, 900),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: .95, input: { attackPressed: 'cross' } }, { at: 1.7, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'hooks', label: 'Оба боковых', note: 'Левый и правый боковой: одна и та же рука при двух зеркальных рисунках не меняет освещение.',
    requires: { p1: ['heavy'] }, duration: 2.6, keys: [48, 168], setup: fight => place(fight, 720, 900),
    beats: [{ at: .3, input: { attackPressed: 'heavy' } }, { at: 1.3, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'launch', label: 'Апперкот, полёт, падение',
    note: 'Подскок Боксёра, Рабочий в воздухе и на земле: высота и нормаль следуют телу, а не рамке кадра.',
    requires: { p1: ['rising'] }, duration: 3.6, keys: [36, 78, 150, 300], setup: fight => place(fight, 660, 820),
    beats: [{ at: .25, input: { attackPressed: 'rising' } }],
  },
  {
    id: 'ko', label: 'Нокаут и падение',
    note: 'Падение с поворотом, два наложенных рисунка и затемнение: свет не меняет исход и не красит HUD.',
    requires: { p1: ['rising'], scoring: true }, duration: 4.6, keys: [36, 90, 180, 330], training: false, setup: fight => { place(fight, 660, 820); fight.worker.hp = 1; },
    beats: [{ at: .25, input: { attackPressed: 'rising' } }],
  },
  {
    id: 'slide', label: 'Подкат пяткой', note: 'Низкое скольжение на 220 px: контактная подсветка идёт за реальной точкой удара.',
    requires: { p1: ['heelSlide'] }, duration: 3, keys: [36, 96, 180], setup: fight => place(fight, 600, 900),
    beats: [{ at: .3, input: { attackPressed: 'heelSlide' } }],
  },
  {
    id: 'switch', label: 'Смена сторон в прыжке',
    note: 'Боксёр перепрыгивает Рабочего и оказывается справа: зеркальный рисунок с зеркальной нормалью, источник не прыгает.',
    requires: { p1: ['jump', 'jab'] }, duration: 3.2, keys: [36, 110, 180, 270], setup: fight => place(fight, 640, 790),
    beats: [{ at: .3, to: 1.3, input: { right: true } }, { at: .3, input: { jump: true } }, { at: 2.1, input: { attackPressed: 'jab' } }],
  },
  {
    id: 'worker', label: 'Рабочий с лопатой',
    note: 'Тычок, подсечка, отбой древком и связка: объём лопаты и тела при одном источнике.',
    requires: { p2: ['poke', 'sweep', 'shove', 'lowHigh'] }, duration: 5.2, keys: [60, 186, 306, 462], setup: fight => place(fight, 640, 800),
    beats: [
      { at: .2, apply: workerAttack('poke') }, { at: 1.3, apply: reset(600, 830) }, { at: 1.3, apply: workerAttack('sweep') },
      { at: 2.4, apply: reset(640, 800) }, { at: 2.4, apply: workerAttack('shove') },
      { at: 3.5, apply: reset(600, 830) }, { at: 3.5, apply: workerAttack('lowHigh') },
    ],
  },
  {
    id: 'spin', label: 'Вертушка Рабочего', note: 'Сжатие рисунка по горизонтали с переменой знака: нормаль зеркалится вместе с телом.',
    requires: { p2: ['spin'] }, duration: 4.5, keys: [78, 120, 138], setup: fight => place(fight, 560, 1040),
    beats: [{ at: .2, apply: workerAttack('spin') }],
  },
  {
    id: 'wall-left', label: 'Левая стена', note: 'Боксёр слева, у стены: источник справа не обрезает свет и не меняет рамки.',
    requires: { p1: ['jab', 'heavy'] }, duration: 3, keys: [36, 138], setup: fight => place(fight, 215, 430),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: 1.05, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'wall-right', label: 'Правая стена', note: 'Боксёр справа, спиной к стене: зеркальная ориентация у границы арены.',
    requires: { p1: ['jab', 'heavy'] }, duration: 3, keys: [36, 138], setup: fight => place(fight, 1385, 1170),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: 1.05, input: { attackPressed: 'heavy' } }],
  },
];

/** The neutral scenario reference: labs resolve an incompatible lineup onto it before activation (#515). */
export function neutralScenario(): LightingScenario {
  return scenarios.find(s => s.id === NEUTRAL_SCENARIO_ID)!;
}

