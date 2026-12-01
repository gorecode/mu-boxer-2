import { createFight, idleInput, type Fighter, type Fight, type Input } from '../fight/model.ts';
import { STEP_SECONDS } from '../fight/time.ts';

/** Public step name of the lab scripts; the value is the catalog's simulation step. */
export const STEP = STEP_SECONDS;

export interface ScriptBeat {
  at: number;
  to?: number;
  input?: Partial<Input>;
  apply?: (fight: Fight) => void;
}
export interface LightingScenario {
  id: string;
  label: string;
  note: string;
  duration: number;
  /** Ticks that show the pose for the contact sheet. */
  keys: number[];
  setup: (fight: Fight) => void;
  beats: ScriptBeat[];
}

function fighting(training = true): Fight {
  const fight = createFight('street', training);
  fight.phase = 'fighting'; fight.countdown = 0; fight.remaining = 90;
  fight.training.dummy = 'idle';
  fight.aiWait = 999; fight.brain.timer = 999;
  return fight;
}
function place(fight: Fight, playerX: number, workerX: number): void {
  fight.player.x = playerX; fight.worker.x = workerX;
  fight.player.facing = workerX >= playerX ? 1 : -1;
  fight.worker.facing = workerX >= playerX ? -1 : 1;
}
function calm(f: Fighter): void {
  f.action = null; f.reaction = null; f.stun = 0; f.hurt = 0; f.stop = 0; f.knockback = 0;
  f.y = 0; f.vy = 0; f.velocity = 0; f.blocking = false; f.crouch = false; f.dodge = 0;
  f.invulnerable = 0; f.travel = 0; f.walk = null;
}
function reset(playerX: number, workerX: number): (fight: Fight) => void {
  return fight => {
    calm(fight.player); calm(fight.worker);
    fight.player.hp = fight.player.maxHp; fight.player.guard = 100;
    fight.worker.hp = fight.worker.maxHp; fight.worker.guard = 100;
    fight.hitstop = 0; fight.comboQueue = []; fight.buffered = null; fight.held = idleInput();
    fight.combo = 0; fight.comboTime = 0; fight.comboActive = false;
    place(fight, playerX, workerX);
  };
}
function workerAttack(kind: NonNullable<Fight['worker']['action']>['kind']): (fight: Fight) => void {
  return fight => { fight.worker.action = { kind, time: 0, connected: false }; };
}

export const scenarios: LightingScenario[] = [
  {
    id: 'idle', label: 'Стойка', note: 'Неподвижная пара: видно объём тел, тени под ногами и ровный свет без движения.',
    duration: 2.4, keys: [36], setup: fight => place(fight, 560, 1040), beats: [],
  },
  {
    id: 'walk', label: 'Ходьба вперёд и назад',
    note: 'Четыре рисунка шага в обе стороны: свет не должен «кипеть» при смене кадра и направления.',
    duration: 4.2, keys: [48, 72, 96], setup: fight => place(fight, 300, 1300),
    beats: [{ at: .3, to: 1.5, input: { right: true } }, { at: 1.7, to: 2.6, input: { left: true } }, { at: 2.85, to: 3.7, input: { right: true } }],
  },
  {
    id: 'jabs', label: 'Джеб, второй, боковой',
    note: 'Три контакта подряд: рука выходит к источнику, вспышка контакта подсвечивает обоих.',
    duration: 2.8, keys: [54, 132, 240], setup: fight => place(fight, 720, 900),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: .95, input: { attackPressed: 'cross' } }, { at: 1.7, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'hooks', label: 'Оба боковых', note: 'Левый и правый боковой: одна и та же рука при двух зеркальных рисунках не меняет освещение.',
    duration: 2.6, keys: [48, 168], setup: fight => place(fight, 720, 900),
    beats: [{ at: .3, input: { attackPressed: 'heavy' } }, { at: 1.3, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'launch', label: 'Апперкот, полёт, падение',
    note: 'Подскок Боксёра, Рабочий в воздухе и на земле: высота и нормаль следуют телу, а не рамке кадра.',
    duration: 3.6, keys: [36, 78, 150, 300], setup: fight => place(fight, 660, 820),
    beats: [{ at: .25, input: { attackPressed: 'rising' } }],
  },
  {
    id: 'ko', label: 'Нокаут и падение',
    note: 'Падение с поворотом, два наложенных рисунка и затемнение: свет не меняет исход и не красит HUD.',
    duration: 4.6, keys: [36, 90, 180, 330], setup: fight => { place(fight, 660, 820); fight.training.enabled = false; fight.worker.hp = 1; },
    beats: [{ at: .25, input: { attackPressed: 'rising' } }],
  },
  {
    id: 'slide', label: 'Подкат пяткой', note: 'Низкое скольжение на 220 px: контактная подсветка идёт за реальной точкой удара.',
    duration: 3, keys: [36, 96, 180], setup: fight => place(fight, 600, 900),
    beats: [{ at: .3, input: { attackPressed: 'heelSlide' } }],
  },
  {
    id: 'switch', label: 'Смена сторон в прыжке',
    note: 'Боксёр перепрыгивает Рабочего и оказывается справа: зеркальный рисунок с зеркальной нормалью, источник не прыгает.',
    duration: 3.2, keys: [36, 110, 180, 270], setup: fight => place(fight, 640, 790),
    beats: [{ at: .3, to: 1.3, input: { right: true } }, { at: .3, input: { jump: true } }, { at: 2.1, input: { attackPressed: 'jab' } }],
  },
  {
    id: 'worker', label: 'Рабочий с лопатой',
    note: 'Тычок, подсечка, отбой древком и связка: объём лопаты и тела при одном источнике.',
    duration: 5.2, keys: [60, 186, 306, 462], setup: fight => place(fight, 640, 800),
    beats: [
      { at: .2, apply: workerAttack('poke') }, { at: 1.3, apply: reset(600, 830) }, { at: 1.3, apply: workerAttack('sweep') },
      { at: 2.4, apply: reset(640, 800) }, { at: 2.4, apply: workerAttack('shove') },
      { at: 3.5, apply: reset(600, 830) }, { at: 3.5, apply: workerAttack('lowHigh') },
    ],
  },
  {
    id: 'spin', label: 'Вертушка Рабочего', note: 'Сжатие рисунка по горизонтали с переменой знака: нормаль зеркалится вместе с телом.',
    duration: 4.5, keys: [78, 120, 138], setup: fight => place(fight, 560, 1040),
    beats: [{ at: .2, apply: workerAttack('spin') }],
  },
  {
    id: 'wall-left', label: 'Левая стена', note: 'Боксёр слева, у стены: источник справа не обрезает свет и не меняет рамки.',
    duration: 3, keys: [36, 138], setup: fight => place(fight, 215, 430),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: 1.05, input: { attackPressed: 'heavy' } }],
  },
  {
    id: 'wall-right', label: 'Правая стена', note: 'Боксёр справа, спиной к стене: зеркальная ориентация у границы арены.',
    duration: 3, keys: [36, 138], setup: fight => place(fight, 1385, 1170),
    beats: [{ at: .3, input: { attackPressed: 'jab' } }, { at: 1.05, input: { attackPressed: 'heavy' } }],
  },
];

export function createScenarioFight(scenario: LightingScenario): Fight {
  const fight = fighting(scenario.id !== 'ko');
  scenario.setup(fight);
  return fight;
}
export function appliesAt(scenario: LightingScenario, tick: number): ScriptBeat[] {
  return scenario.beats.filter(beat => beat.apply && Math.round(beat.at / STEP) === tick);
}
export function scriptedInput(scenario: LightingScenario, tick: number): Input {
  const input = idleInput();
  for (const beat of scenario.beats) {
    if (!beat.input) continue;
    const first = Math.round(beat.at / STEP);
    const active = beat.to === undefined ? tick === first : tick >= first && tick < Math.round(beat.to / STEP);
    if (active) Object.assign(input, beat.input);
  }
  return input;
}
export const durationTicks = (scenario: LightingScenario): number => Math.max(1, Math.round(scenario.duration / STEP));
