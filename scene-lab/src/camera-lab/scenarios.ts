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

export interface CameraScenario {
  id: string;
  label: string;
  note: string;
  duration: number;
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
    place(fight, playerX, workerX);
  };
}

export const scenarios: CameraScenario[] = [
  {
    id: 'approach',
    label: 'Сближение и отход',
    note: 'Ходьба вперёд и назад: видно, как кадр укрупняется в ближнем бою и отъезжает при разрыве дистанции.',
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
    duration: 5,
    setup: fight => place(fight, 600, 830),
    beats: [
      { at: .2, input: { attackPressed: 'ram' } },
      { at: 1.7, apply: reset(600, 830) },
      { at: 1.9, input: { attackPressed: 'counter' } },
      { at: 3.4, apply: reset(600, 830) },
      { at: 3.6, input: { attackPressed: 'rising' } },
    ],
  },
  {
    id: 'spin',
    label: 'Вертушка Рабочего',
    note: 'Длинное движение противника с двумя окнами контакта: камера держит обоих бойцов в кадре.',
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
    duration: 4.6,
    setup: fight => { place(fight, 660, 820); fight.training.enabled = false; fight.worker.hp = 1; },
    beats: [
      { at: .25, input: { attackPressed: 'rising' } },
    ],
  },
  {
    id: 'wall-left',
    label: 'Левая стена',
    note: 'Игрок слева, у стены: кадр не уходит за край арены и не обрезает бойца сильнее baseline.',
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
    duration: 3,
    setup: fight => place(fight, 1385, 1170),
    beats: [
      { at: .3, input: { attackPressed: 'jab' } },
      { at: 1.05, input: { attackPressed: 'heavy' } },
    ],
  },
];

export function createScenarioFight(scenario: CameraScenario): Fight {
  const fight = fighting(scenario.id !== 'ko');
  scenario.setup(fight);
  return fight;
}

export function appliesAt(scenario: CameraScenario, tick: number): ScriptBeat[] {
  return scenario.beats.filter(beat => beat.apply && Math.round(beat.at / STEP) === tick);
}

export function scriptedInput(scenario: CameraScenario, tick: number): Input {
  const input = idleInput();
  for (const beat of scenario.beats) {
    if (!beat.input) continue;
    const first = Math.round(beat.at / STEP);
    const active = beat.to === undefined ? tick === first : tick >= first && tick < Math.round(beat.to / STEP);
    if (active) Object.assign(input, beat.input);
  }
  return input;
}
