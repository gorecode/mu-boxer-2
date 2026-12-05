import { createFight, idleInput, stepFight, type Fight, type Fighter, type Input } from '../fight/model.ts';
import { celAt, moves, strikeAt, type Attack } from '../fight/moves.ts';
import { spriteSelection } from '../fight/boxer-animation.ts';
import { contactDistance, clodFlightSeconds, PREVIEW_ACTOR_X, PREVIEW_TAIL_SECONDS, previewSteps } from '../fight/scene-preview.ts';
import { STEP_SECONDS } from '../fight/time.ts';
import { combatData } from '../fight/combat-data.ts';
import { characterById, type CharacterId, type OutcomeId, type SceneMeta } from './catalog.ts';

/** Public step name of the viewer scripts; the value is the catalog's simulation step. */
export const STEP = STEP_SECONDS;
/** На этой дистанции не достаёт ни один приём, включая скользящие ветки тарана и вертушки. */
const WHIFF_DISTANCE = 1100;

export interface Scene {
  readonly character: CharacterId;
  readonly meta: SceneMeta;
  readonly outcome: OutcomeId | null;
  readonly steps: number;
  readonly note: string;
  /** Чистое начальное состояние изолированного предпросмотра. */
  setup(): Fight;
  /** Ввод на шаге; зависит только от номера шага, поэтому воспроизведение детерминировано. */
  input(step: number): Input;
}

const actorOf = (fight: Fight, character: CharacterId): Fighter => character === 'boxer' ? fight.player : fight.worker;
const targetOf = (fight: Fight, character: CharacterId): Fighter => character === 'boxer' ? fight.worker : fight.player;

function baseFight(training = true): Fight {
  const fight = createFight('street', training);
  fight.phase = 'fighting';
  return fight;
}

function placePair(fight: Fight, character: CharacterId, distance: number): void {
  const actor = actorOf(fight, character), target = targetOf(fight, character);
  actor.x = PREVIEW_ACTOR_X; actor.facing = 1;
  target.x = Math.min(1385, PREVIEW_ACTOR_X + distance); target.facing = -1;
}

const phaseNames = { windup: 'Замах', active: 'Контакт', settle: 'Выдержка', recovery: 'Возврат' } as const;

function attackScene(character: CharacterId, meta: SceneMeta, outcome: OutcomeId): Scene {
  const move = meta.move!, kind = moves[move];
  const distance = outcome === 'whiff' ? WHIFF_DISTANCE : contactDistance(move);
  const dummyGuards = outcome === 'block' && character === 'boxer';
  // Связка низ→верх: низкий блок держит первый удар, но не второй — держим низ до его замаха.
  const lastActive = kind.cels.findLastIndex(cel => cel.phase === 'active');
  const standUpStep = kind.strikes && lastActive > 0
    ? Math.ceil(kind.cels.slice(0, lastActive).reduce((sum, cel) => sum + cel.duration, 0) / STEP) : Number.POSITIVE_INFINITY;
  const simpleLow = !kind.strikes && kind.level === 'low';
  // Дальняя атака (#261): сцена живёт дольше приёма — до реального исхода летящего комка.
  const dirtFlight = kind.cels.every(cel => !cel.hit.length) ? clodFlightSeconds(distance) : 0;
  const steps = previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS + dirtFlight + (outcome === 'block' ? .35 : 0));
  return {
    character, meta, outcome, steps,
    note: `${meta.hand === 'left' ? 'Левая рука.' : meta.hand === 'right' ? 'Правая рука.' : ''}`,
    setup(): Fight {
      const fight = baseFight();
      fight.training.dummy = dummyGuards ? 'guard' : 'idle';
      placePair(fight, character, distance);
      const actor = actorOf(fight, character);
      actor.action = { kind: move, time: 0, connected: false };
      if (meta.hand) actor.action.hand = meta.hand;
      if (dirtFlight) {
        // Фикстура готовит то же окно выпуска, что открывает настоящий приём: комок отделяется на ключе release.
        const owner = character === 'worker' ? 'worker' : 'player';
        fight.dirtFlick.pending[owner] = { owner, remaining: combatData.projectile.dirtFlick.startup };
      }
      return fight;
    },
    input(step: number): Input {
      if (outcome === 'block' && character === 'worker') {
        const holdLow = Number.isFinite(standUpStep) ? step < standUpStep : simpleLow;
        return { ...idleInput(), block: true, down: holdLow };
      }
      return idleInput();
    },
  };
}

const holdAt = (...keys: ('left' | 'right' | 'down' | 'block')[]) => (): Input => {
  const input = idleInput();
  for (const key of keys) input[key] = true;
  return input;
};
const pressAt = (step: number, key: 'jump' | 'dodge'): Input => {
  const input = idleInput();
  if (step === 2) input[key] = true;
  return input;
};

/** Чужой приём, наносимый по рассматриваемому бойцу с фиксированной отметки. */
function foreignAttack(character: CharacterId, move: Attack) {
  return (fight: Fight): void => {
    placePair(fight, character, contactDistance(move));
    const attacker = targetOf(fight, character);
    attacker.action = { kind: move, time: 0, connected: false };
  };
}

interface StateSpec {
  steps: number;
  note?: string;
  setup(fight: Fight): void;
  input?(step: number): Input;
}

const PLAYER_STATES: Record<string, StateSpec> = {
  idle: { steps: 1.2, setup: () => undefined },
  walkFwd: { steps: 1.2, setup: fight => { fight.worker.x = 1200; }, input: holdAt('right') },
  walkBack: { steps: 1.2, setup: fight => { fight.worker.x = 1200; }, input: holdAt('left') },
  blockStand: { steps: 1.2, setup: fight => { fight.worker.x = 900; }, input: holdAt('block') },
  blockCrouch: { steps: 1.2, setup: fight => { fight.worker.x = 900; }, input: holdAt('block', 'down') },
  crouch: { steps: 1.2, setup: fight => { fight.worker.x = 900; }, input: holdAt('down') },
  jump: { steps: 1.35, setup: fight => { fight.worker.x = 1100; }, input: step => pressAt(step, 'jump') },
  dodge: { steps: .95, setup: fight => { fight.worker.x = 950; }, input: step => pressAt(step, 'dodge') },
  hurtLight: { steps: 1.3, note: 'Тычок Рабочего нанесён с фиксированной отметки.', setup: foreignAttack('boxer', 'poke') },
  hurtHeavy: { steps: 1.5, note: 'Выпад Рабочего с его настоящим движением корня.', setup: foreignAttack('boxer', 'thrust') },
  down: {
    steps: 2.3, note: 'Подсечка Рабочего; подъём происходит сам после оглушения, отдельной анимации вставания нет.',
    setup: foreignAttack('boxer', 'sweep'),
  },
  ko: {
    steps: 3,
    note: 'Стадии падения, K.O. и затемнения воспроизводятся боевым завершением; начальное состояние зафиксировано как после решающего попадания.',
    setup(fight: Fight): void {
      finishAt(fight, fight.player, 'loss');
    },
  },
};

const WORKER_STATES: Record<string, StateSpec> = {
  idle: { steps: 1.2, setup: () => undefined },
  walkFwd: {
    steps: 1.5, note: 'Настоящий подход AI: Боксёр отступает, Рабочий догоняет.',
    setup(fight: Fight): void {
      fight.training.dummy = 'cpu';
      fight.player.x = 700; fight.worker.x = 1300; fight.worker.facing = -1;
      fight.aiWait = 0; fight.brain.decisions = 4;
    },
    input: holdAt('left'),
  },
  walkBack: {
    steps: 1.7, note: 'Настоящее отступление: начинается, когда Боксёр подходит вплотную.',
    setup(fight: Fight): void {
      fight.training.dummy = 'cpu';
      fight.player.x = 700; fight.worker.x = 1020; fight.worker.facing = -1;
      fight.aiWait = 999;
    },
    input: holdAt('right'),
  },
  guard: { steps: 1.2, setup: fight => { fight.training.dummy = 'guard'; fight.player.x = 900; } },
  lowGuard: {
    steps: 1.3, note: 'Рабочий приседает под низкий удар, который не достаёт: настоящий низкий блок.',
    setup(fight: Fight): void {
      fight.training.dummy = 'guard';
      fight.player.x = 900;
      placePair(fight, 'worker', WHIFF_DISTANCE);
      fight.player.action = { kind: 'low', time: 0, connected: false };
    },
  },
  hurtLight: { steps: 1.2, note: 'Джеб Боксёра нанесён с фиксированной отметки.', setup: foreignAttack('worker', 'jab') },
  hurtHeavy: { steps: 1.4, setup: foreignAttack('worker', 'heavy') },
  launch: { steps: 2.1, note: 'Апперкот подбрасывает; полёт и падение — физика боя.', setup: foreignAttack('worker', 'upper') },
  down: {
    steps: 2.3, note: 'Подсечка с опорой; после оглушения Рабочий встаёт сам.',
    setup: foreignAttack('worker', 'crouchSweep'),
  },
  ko: {
    steps: 3,
    note: 'Стадии падения, K.O. и затемнения воспроизводятся боевым завершением; начальное состояние зафиксировано как после решающего попадания.',
    setup(fight: Fight): void {
      finishAt(fight, fight.worker, 'win');
    },
  },
};

function finishAt(fight: Fight, defeated: Fighter, result: 'win' | 'loss'): void {
  fight.training.enabled = false;
  fight.phase = 'ending';
  fight.ending = { result, reason: 'ko', stage: 'fall', elapsed: 0 };
  for (const f of [fight.player, fight.worker]) { f.blocking = false; f.velocity = 0; f.crouch = false; f.dodge = 0; }
  Object.assign(defeated, { action: null, hp: 0, y: .1, vy: 420, reaction: 'down' as const });
}

export function buildScene(characterId: string, meta: SceneMeta, outcome: OutcomeId | null): Scene {
  const character = characterById(characterId).id;
  if (meta.kind === 'attack' && meta.move && outcome) return attackScene(character, meta, outcome);
  const specs = character === 'worker' ? WORKER_STATES : PLAYER_STATES;
  const spec = specs[meta.id];
  if (!spec) throw new Error(`Нет сценария состояния: ${character}/${meta.id}`);
  return {
    character, meta, outcome: null, steps: previewSteps(spec.steps),
    note: spec.note ?? '',
    setup(): Fight {
      const fight = baseFight();
      placePair(fight, character, 300);
      spec.setup(fight);
      return fight;
    },
    input: spec.input ?? (() => idleInput()),
  };
}

/** Сцена по идентификаторам из адреса страницы; невалидные значения дают первый приём. */
export function resolveScene(characterId: string, sceneId: string, outcome: OutcomeId | null): Scene {
  const character = characterById(characterId);
  const meta = character.scenes.find(scene => scene.id === sceneId) ?? character.scenes[0];
  return buildScene(character.id, meta, meta.kind === 'attack' ? outcome ?? 'hit' : null);
}

export interface Mark { step: number; kind: 'cel' | 'sprite' | 'strike' | 'strikeEnd'; label: string }

/** Границы фаз, смен рисунка и контактные окна, снятые с настоящего выбора рисунков рендера. */
export function sceneMarks(scene: Scene): Mark[] {
  const fight = scene.setup();
  const actor = actorOf(fight, scene.character);
  const worker = scene.character === 'worker';
  const marks: Mark[] = [];
  let previousSprite = '', previousPhase = '', previousStrike = false;
  for (let step = 0; step <= scene.steps; step++) {
    const selection = selectionKey(actor, worker);
    if (selection !== previousSprite) marks.push({ step, kind: 'sprite', label: selection });
    const phase = describePhase(fight, actor);
    if (phase !== previousPhase) marks.push({ step, kind: 'cel', label: phase });
    const strike = !!actor.action && strikeAt(actor.action.kind, actor.action.time) >= 0;
    if (strike && !previousStrike) marks.push({ step, kind: 'strike', label: 'Контактное окно' });
    if (!strike && previousStrike) marks.push({ step, kind: 'strikeEnd', label: '' });
    previousSprite = selection; previousPhase = phase; previousStrike = strike;
    if (step < scene.steps) stepFight(fight, scene.input(step), STEP);
  }
  return marks;
}

function selectionKey(actor: Fighter, worker: boolean): string {
  const selection = spriteSelection(actor, worker);
  return `${selection.category}-${selection.index}`;
}

export interface PlaybackInfo {
  phase: string;
  sprite: string;
  rootDx: number;
  rootY: number;
}

export function describeInfo(scene: Scene, fight: Fight): PlaybackInfo {
  const actor = actorOf(fight, scene.character);
  return {
    phase: describePhase(fight, actor),
    sprite: selectionKey(actor, scene.character === 'worker'),
    rootDx: Math.round(actor.x - PREVIEW_ACTOR_X),
    rootY: Math.round(actor.y),
  };
}

function describePhase(fight: Fight, actor: Fighter): string {
  if (fight.ending) return { fall: 'Падение', ko: 'K.O.', fade: 'Затемнение' }[fight.ending.stage];
  if (actor.reaction === 'down') return actor.stun > 0 ? 'Сбит с ног' : 'Подъём';
  if (actor.reaction === 'getup') return 'Подъём';
  if (actor.reaction || actor.hurt > 0) return 'Получение удара';
  if (actor.action) {
    const { cel, index } = celAt(actor.action.kind, actor.action.time);
    const rootMove = ['thrust', 'spin', 'ram', 'counter', 'heelSlide'].includes(actor.action.kind);
    const base = `${phaseNames[cel.phase]}${rootMove ? ' · движение корня' : ''}`;
    return moves[actor.action.kind].strikes ? `${base} · фаза ${index + 1}/${moves[actor.action.kind].cels.length}` : base;
  }
  if (actor.dodge > 0) return 'Отскок';
  if (actor.blocking) return actor.crouch ? 'Низкий блок' : 'Блок';
  if (actor.crouch) return 'Присяд';
  if (actor.y > 0) return 'В воздухе';
  if (Math.abs(actor.velocity) > 1) return 'Ходьба';
  return 'Стойка';
}
