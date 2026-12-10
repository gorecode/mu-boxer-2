import { place, resetPair, type ScenarioScript } from '../lab-common/scenario-script.ts';

export type CameraScenario = ScenarioScript;

/** The lineup-independent scenario a lab falls back to when the selected pair cannot run the authored beats (#515). */
export const NEUTRAL_SCENARIO_ID = 'preview';

// The camera lab keeps combo counters across resets (lighting-lab clears them); see lab-common/scenario-script.ts.
export const scenarios: CameraScenario[] = [
  {
    id: 'approach',
    label: 'Сближение и отход',
    note: 'Ходьба вперёд и назад: видно, как кадр укрупняется в ближнем бою и отъезжает при разрыве дистанции.',
    requires: { p1: ['walk'] },
    duration: 4.2,
    setup: fight => place(fight, 300, 1300),
    beats: [
      { at: .3, to: 1.5, input: { right: true } },
      { at: 1.7, to: 2.6, input: { left: true } },
      { at: 2.85, to: 3.7, input: { right: true } },
    ],
  },
  {
    id: 'strikes',
    label: 'Джеб, второй, тяжёлый',
    note: 'Три лёгких контакта подряд: проверка головы, стоп и читаемости силуэта при укрупнении.',
    requires: { p1: ['jab', 'cross', 'heavy'] },
    duration: 2.8,
    setup: fight => place(fight, 720, 900),
    beats: [
      { at: .3, input: { attackPressed: 'jab' } },
      { at: .95, input: { attackPressed: 'cross' } },
      { at: 1.7, input: { attackPressed: 'heavy' } },
    ],
  },
  {
    id: 'specials',
    label: 'Таран, двойка, апперкот стоя',
    note: 'Подшаги и подскок в одном прогоне; позиция сбрасывается между приёмами, камера не привязана к «игрок всегда слева».',
    requires: { p1: ['ram', 'counter', 'rising'] },
    duration: 5,
    setup: fight => place(fight, 600, 830),
    beats: [
      { at: .2, input: { attackPressed: 'ram' } },
      { at: 1.7, apply: resetPair(600, 830) },
      { at: 1.9, input: { attackPressed: 'counter' } },
      { at: 3.4, apply: resetPair(600, 830) },
      { at: 3.6, input: { attackPressed: 'rising' } },
    ],
  },
  {
    id: 'spin',
    label: 'Вертушка Рабочего',
    note: 'Длинное движение противника с двумя окнами контакта: камера держит обоих бойцов в кадре.',
    requires: { p2: ['spin'] },
    duration: 4.5,
    setup: fight => place(fight, 560, 1040),
    beats: [
      { at: .2, apply: fight => { fight.worker.action = { kind: 'spin', time: 0, connected: false }; } },
    ],
  },
  {
    id: 'ko',
    label: 'Апперкот, падение, K.O.',
    note: 'Подскок, запуск и падение Рабочего: голова, ноги и лежащая поза не обрезаются.',
    requires: { p1: ['rising'], scoring: true },
    duration: 4.6,
    training: false,
    setup: fight => { place(fight, 660, 820); fight.worker.hp = 1; },
    beats: [
      { at: .25, input: { attackPressed: 'rising' } },
    ],
  },
  {
    id: 'wall-left',
    label: 'Левая стена',
    note: 'Игрок слева, у стены: кадр не уходит за край арены и не обрезает бойца сильнее baseline.',
    requires: { p1: ['jab', 'heavy'] },
    duration: 3,
    setup: fight => place(fight, 215, 430),
    beats: [
      { at: .3, input: { attackPressed: 'jab' } },
      { at: 1.05, input: { attackPressed: 'heavy' } },
    ],
  },
  {
    id: 'wall-right',
    label: 'Правая стена',
    note: 'Игрок справа, спиной к стене: зеркальная ориентация и ограничение кадра у правого края.',
    requires: { p1: ['jab', 'heavy'] },
    duration: 3,
    setup: fight => place(fight, 1385, 1170),
    beats: [
      { at: .3, input: { attackPressed: 'jab' } },
      { at: 1.05, input: { attackPressed: 'heavy' } },
    ],
  },
  {
    id: 'preview',
    label: 'Нейтральный прогон',
    note: 'Стойка и ходьба любого выбранного состава без приёмов: лаборатория показывает настоящих бойцов, когда авторский сценарий им недоступен.',
    requires: {},
    duration: 4.2,
    setup: fight => place(fight, 560, 1040),
    beats: [
      { at: .4, to: 1.6, input: { right: true } },
      { at: 2.2, to: 3.4, input: { left: true } },
    ],
  },
];

/** The fallback target for an incompatible lineup: the neutral scenario keeps the selected pair visible (#515). */
export function neutralScenario(): CameraScenario {
  return scenarios.find(s => s.id === NEUTRAL_SCENARIO_ID)!;
}
