import type { Attack, FightEvent } from '../fight/model.ts';
import type { LabEvent, SoundKind, SoundMaterial } from './synth.ts';
import { resolveEventSound } from './synth.ts';
import type { ScenarioStep } from './engine.ts';
import { combatTrace } from './fight-trace.ts';

const attackNames: Partial<Record<Attack, string>> = {
  jab: 'джеб', cross: 'второй лёгкий', heavy: 'тяжёлый боковой', low: 'удар по ногам', upper: 'апперкот', rising: 'апперкот в прыжке',
  long: 'длинный прямой', overhand: 'размашистый сверху', backfist: 'бэкфист', ram: 'таранный прямой', counter: 'подшаг → двойка',
  leadKick: 'удар передней ногой', rearKick: 'удар задней ногой', doublePiston: 'двойной поршень', heelSlide: 'подкат пяткой',
  crouchKick: 'прямой из приседа', crouchSweep: 'подсечка с опорой',
  poke: 'тычок древком', sweep: 'подсечка лопатой', overhead: 'удар лопатой сверху', thrust: 'выпад лопатой',
  spin: 'вертушка', shove: 'отбой древком', lowHigh: 'подсечка → сверху',
};

const materialNames: Record<SoundMaterial, string> = {
  fist: 'кулак', boot: 'нога', shovel: 'лопата', shaft: 'древко', glove: 'блок Боксёра', wood: 'блок лопатой', body: 'корпус', bell: 'гонг',
};

const kindNames: Record<SoundKind, string> = {
  impact: 'попадание', whiff: 'взмах мимо', block: 'блок', break: 'пробитие защиты',
  land: 'приземление', fall: 'падение', ko: 'финальный контакт', start: 'старт боя',
};

/** Человекочитаемое имя события: категория плюс приём или источник звука. */
export function describeEvent(event: LabEvent): string {
  const sound = resolveEventSound(event);
  const name = event.attack ? attackNames[event.attack] ?? materialNames[sound.material] : materialNames[sound.material];
  return `${kindNames[sound.kind]}: ${name}`;
}

export interface CatalogItem { id: string; title: string; hint: string; event: LabEvent }
export interface Scenario { id: string; title: string; note: string; steps: ScenarioStep[] }

const event = (type: FightEvent['type'], target: 'player' | 'worker', power = 0, attack?: Attack, down?: boolean): LabEvent =>
  { const item: LabEvent = { type, target, power, ...(attack ? { attack } : {}), ...(down ? { down } : {}) }; return item; };

/** Каталог отдельных событий: по кнопке на каждый тип события боя и источник звука. */
export const catalog: CatalogItem[] = [
  { id: 'punch-light', title: 'Лёгкий удар кулаком', hint: 'джеб Боксёра · попадание', event: event('hit', 'worker', 8, 'jab') },
  { id: 'punch-heavy', title: 'Тяжёлый удар кулаком', hint: 'боковой Боксёра · попадание', event: event('hit', 'worker', 20, 'heavy') },
  { id: 'kick-front', title: 'Удар ногой · передняя', hint: 'прямой передней ногой · попадание', event: event('hit', 'worker', 14, 'leadKick') },
  { id: 'kick-rear', title: 'Удар ногой · задняя', hint: 'прямой задней ногой · попадание', event: event('hit', 'worker', 20, 'rearKick') },
  { id: 'shovel-hit', title: 'Попадание лопатой', hint: 'подсечка Рабочего', event: event('hit', 'player', 17, 'sweep') },
  { id: 'shaft-hit', title: 'Попадание древком', hint: 'тычок Рабочего', event: event('hit', 'player', 12, 'poke') },
  { id: 'whiff-punch', title: 'Взмах кулака — мимо', hint: 'Боксёр не достал', event: event('miss', 'player', 0, 'jab') },
  { id: 'whiff-shovel', title: 'Взмах лопаты — мимо', hint: 'Рабочий не достал', event: event('miss', 'worker', 0, 'thrust') },
  { id: 'block-player', title: 'Блок Боксёра', hint: 'удар принят на блок', event: event('block', 'player', 8, 'jab') },
  { id: 'block-worker', title: 'Блок лопатой', hint: 'Рабочий отбил удар', event: event('block', 'worker', 8, 'jab') },
  { id: 'guard-break', title: 'Пробитие защиты', hint: 'защита сломана', event: event('break', 'player', 22, 'overhead') },
  { id: 'jump', title: 'Прыжок', hint: 'взмах в воздухе', event: event('jump', 'player') },
  { id: 'land', title: 'Приземление', hint: 'после прыжка', event: event('land', 'player') },
  { id: 'fall', title: 'Падение', hint: 'приземление после нокдауна', event: event('land', 'player', 0, undefined, true) },
  { id: 'ko', title: 'Финальный контакт', hint: 'решающий контакт · K.O.', event: event('finish', 'worker') },
  { id: 'start', title: 'Гонг старта', hint: 'конец отсчёта', event: event('start', 'player') },
];

const step = (at: number, type: FightEvent['type'], target: 'player' | 'worker', power = 0, attack?: Attack, down?: boolean): ScenarioStep => {
  const item = event(type, target, power, attack, down);
  return { at, label: describeEvent(item), event: item };
};

/** Синтетические сценарии: расписание показано пользователю, это не замер реального боя. */
export const scenarios: Scenario[] = [
  {
    id: 'light-heavy',
    title: 'Два лёгких → тяжёлый',
    note: 'Джеб, второй лёгкий, затем тяжёлый боковой.',
    steps: [
      step(0, 'hit', 'worker', 8, 'jab'),
      step(.4, 'hit', 'worker', 9, 'cross'),
      step(1, 'hit', 'worker', 20, 'heavy'),
    ],
  },
  {
    id: 'block-answer',
    title: 'Удар → блок → ответ',
    note: 'Джеб принят лопатой, ответ приходит древком.',
    steps: [
      step(0, 'block', 'worker', 8, 'jab'),
      step(.55, 'hit', 'worker', 9, 'cross'),
      step(1.15, 'hit', 'player', 12, 'poke'),
    ],
  },
  {
    id: 'spin-contacts',
    title: 'Вертушка · два контакта',
    note: 'Два раздельных окна контакта одного приёма Рабочего.',
    steps: [
      step(0, 'hit', 'player', 16, 'spin'),
      step(.9, 'block', 'player', 16, 'spin'),
    ],
  },
  {
    id: 'ko-fall',
    title: 'Контакт → падение → K.O.',
    note: 'Тяжёлое попадание, нокдаун и финальный контакт.',
    steps: [
      step(0, 'hit', 'worker', 20, 'heavy'),
      step(.5, 'land', 'worker', 0, undefined, true),
      step(1.1, 'finish', 'worker'),
    ],
  },
];

/** Сценарий из реальной записи: события настоящей симуляции боя с их реальными моментами. */
export const traceScenario: Scenario = {
  id: 'combat-trace',
  title: 'Боевой фрагмент (реальная запись)',
  note: 'События настоящей симуляции боя (модель 1/120 с, спарринг с AI) с реальными моментами. Это не синтетическая последовательность.',
  steps: combatTrace.map(entry => ({ at: entry.t, label: describeEvent(entry.event), event: entry.event })),
};

export const allScenarios: Scenario[] = [...scenarios, traceScenario];
