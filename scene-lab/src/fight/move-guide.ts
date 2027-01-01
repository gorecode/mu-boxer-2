import { combatData, type ComboRecipe } from './combat-data.ts';
import type { Attack } from './moves.ts';

/**
 * Player-facing move reference: one catalog of command recipes and short
 * descriptions shared by the in-game pause guide and the DEV animation viewer.
 * Timings and zones live in moves.ts; nothing here duplicates them.
 */
export type GuideDevice = 'keyboard' | 'pad' | 'touch';
export type GuideButton = 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'block' | 'dodge';
export type GuideDirection = 'forward' | 'back' | 'up' | 'down';
export type GuideGroup = 'punches' | 'kicks' | 'shot' | 'dog' | 'series' | 'defense';

/** A direction tapped as its own part, once or twice (double-tap window). */
export interface GuideTap { dir: GuideDirection; taps?: 1 | 2 }
/**
 * One command step: directions from `hold` stay pressed while the `seq` taps
 * and the button press happen; all parts of a step print joined by `+`.
 */
export interface GuideStep {
  hold?: GuideDirection[];
  seq?: GuideTap[];
  button?: GuideButton;
  afterSwap?: boolean;
}
export interface GuideCopy { label: string; use: string; limit: string }
export interface GuideEntry {
  id: string;
  group: GuideGroup;
  /** Runtime move the recipe resolves to; composition cards (series, block) have none. */
  move?: Attack;
  /** Scene a composition card previews; series cards show the lead jab. */
  preview?: Attack;
  steps: GuideStep[];
  /** Steps are interchangeable alternatives (standing/crouching block), not a sequence. */
  alternatives?: boolean;
  copy: Record<'ru' | 'en', GuideCopy>;
}

/** Sequence and simultaneity separators; the glyphs stay latin in both locales. */
const ADD = ' + ', SEQ = ' → ', TAP_SEQ = ' › ', TWICE = ' ×2';

const directionGlyph = (dir: GuideDirection, facing: 1 | -1): string => {
  if (dir === 'up') return '↑';
  if (dir === 'down') return '↓';
  const forward = facing === 1 ? '→' : '←';
  return dir === 'forward' ? forward : forward === '→' ? '←' : '→';
};

export interface RecipeLabels { directions: Record<GuideDirection, (facing: 1 | -1) => string>; buttons: Record<GuideButton, string> }

const labelDirections = (facing: 1 | -1): RecipeLabels['directions'] => ({
  forward: f => directionGlyph('forward', f),
  back: f => directionGlyph('back', f),
  up: () => directionGlyph('up', facing),
  down: () => directionGlyph('down', facing),
});

/** The standard WASD keycaps, printed when no profile is handed in. */
export const DEFAULT_KEYBOARD_BUTTONS: Record<GuideButton, string> = {
  light: 'J', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'L', dodge: 'U',
};

/** Keyboard command labels; letters come from the current seat profile, arrows follow the current side. */
export const keyboardLabels = (
  facing: 1 | -1,
  buttons: Record<GuideButton, string> = DEFAULT_KEYBOARD_BUTTONS,
): RecipeLabels => ({
  directions: labelDirections(facing),
  buttons,
});

/** The standard pad mapping, printed when no profile is handed in. */
export const DEFAULT_PAD_BUTTONS: Record<GuideButton, string> = {
  light: 'A/×', heavy: 'X/□', leadKick: 'B/○', rearKick: 'Y/△', block: 'LB/RB', dodge: 'RT/R2',
};

/** Pad command labels; button names come from the current seat profile. */
export const padLabels = (facing: 1 | -1, buttons: Record<GuideButton, string> = DEFAULT_PAD_BUTTONS): RecipeLabels => ({
  directions: labelDirections(facing),
  buttons,
});

/** Recipe rendered as one line, e.g. `↓ + ← + N` or `→ ×2 + K`. */
export function formatRecipe(steps: GuideStep[], labels: RecipeLabels, startFacing: 1 | -1): string {
  return steps.map(step => {
    const facing = step.afterSwap ? (startFacing === 1 ? -1 : 1) : startFacing;
    const groups: string[] = [];
    // Held directions and the button are simultaneous; two taps of one direction are sequential.
    if (step.hold?.length) groups.push(step.hold.map(dir => labels.directions[dir](facing)).join(ADD));
    if (step.seq?.length) groups.push(step.seq.map(tap => labels.directions[tap.dir](facing) + (tap.taps === 2 ? TWICE : '')).join(TAP_SEQ));
    if (step.button) groups.push(labels.buttons[step.button]);
    return groups.join(ADD);
  }).join(SEQ);
}

const entries: GuideEntry[] = [
  {
    id: 'jab', group: 'punches', move: 'jab', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Джеб', use: 'Быстрый размен на ближней дистанции, начало серии.', limit: 'После промаха и блока отмены нет.' },
      en: { label: 'Jab', use: 'Quick exchange at close range; starts a series.', limit: 'No cancel after a miss or a block.' },
    },
  },
  {
    id: 'cross', group: 'punches', move: 'cross', steps: [{ button: 'light' }, { button: 'light' }],
    copy: {
      ru: { label: 'Второй лёгкий', use: 'Второй удар серии после попавшего джеба.', limit: 'Сам по себе серии не начинает; руки чередуются.' },
      en: { label: 'Second light', use: 'The second hit of a series after a jab that connected.', limit: 'Never starts a series on its own; hands alternate.' },
    },
  },
  {
    id: 'heavy', group: 'punches', move: 'heavy', steps: [{ button: 'heavy' }],
    copy: {
      ru: { label: 'Тяжёлый боковой', use: 'Сильный удар в голову, большой отброс.', limit: 'Долгий замах; руки чередуются левая/правая — это один приём, не две команды.' },
      en: { label: 'Heavy hook', use: 'Strong head hit with a big knockback.', limit: 'Long windup; hands alternate left/right — one move, not two commands.' },
    },
  },
  {
    id: 'low', group: 'punches', move: 'low', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'По ногам', use: 'Низкий удар, достаёт стоящего без блока.', limit: 'Блокируется низким блоком.' },
      en: { label: 'Leg hit', use: 'Low hit that reaches a standing, unguarding target.', limit: 'Blocked by a crouching block.' },
    },
  },
  {
    id: 'upper', group: 'punches', move: 'upper', steps: [{ hold: ['down'], button: 'heavy' }],
    copy: {
      ru: { label: 'Апперкот', use: 'Подбрасывает цель, начинает воздушный размен.', limit: 'Короткая дальность; долгий возврат после промаха.' },
      en: { label: 'Uppercut', use: 'Launches the target and starts an air exchange.', limit: 'Short range; long recovery after a miss.' },
    },
  },
  {
    id: 'rising', group: 'punches', move: 'rising', steps: [{ hold: ['up'], button: 'light' }],
    copy: {
      ru: { label: 'Апперкот с подскоком', use: 'Апперкот с вертикальным подскоком.', limit: 'Блокируется стоя; выполняется только с земли.' },
      en: { label: 'Rising uppercut', use: 'Uppercut with a vertical hop.', limit: 'Blocked while standing; only from the ground.' },
    },
  },
  {
    id: 'overhand', group: 'punches', move: 'overhand', steps: [{ hold: ['up'], button: 'heavy' }],
    copy: {
      ru: { label: 'Размашистый сверху', use: 'Пробивает низкий блок, достаёт присевшего.', limit: 'Стоячий блок сохраняет здоровье; долгий замах.' },
      en: { label: 'Overhand', use: 'Breaks a crouching block and reaches a crouching target.', limit: 'A standing block still guards it; long windup.' },
    },
  },
  {
    id: 'backfist', group: 'punches', move: 'backfist', steps: [{ hold: ['back'], button: 'heavy' }],
    copy: {
      ru: { label: 'Бэкфист', use: 'Удар наотмашь со средним отбросом.', limit: 'Под высокой зоной удара можно присесть.' },
      en: { label: 'Backfist', use: 'Backhand swing with medium knockback.', limit: 'Duck under the high hit zone.' },
    },
  },
  {
    id: 'long', group: 'punches', move: 'long', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }],
    copy: {
      ru: { label: 'Длинный прямой', use: 'Прямой с подшагом, добирает дистанцию.', limit: 'Подшаг сокращается у самой цели.' },
      en: { label: 'Long straight', use: 'Straight with a step-in that closes distance.', limit: 'The step-in shortens at point-blank range.' },
    },
  },
  {
    id: 'ram', group: 'punches', move: 'ram', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }],
    copy: {
      ru: { label: 'Таранный прямой', use: 'Скольжение с ударом; при попадании следует второй удар.', limit: 'После промаха первого удара второго не будет.' },
      en: { label: 'Ram straight', use: 'Slide with a hit; a connected first strike follows with a second.', limit: 'Miss the first strike and the second never comes.' },
    },
  },
  {
    id: 'counter', group: 'punches', move: 'counter', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }],
    copy: {
      ru: { label: 'Подшаг → двойка', use: 'Отход и прямой, затем боковой другой рукой.', limit: 'Второй удар оставляет цель стоять, без падения.' },
      en: { label: 'Step-back → two', use: 'Back off with a straight, then a hook with the other hand.', limit: 'The second hit leaves the target standing, no knockdown.' },
    },
  },
  {
    id: 'leadKick', group: 'kicks', move: 'leadKick', steps: [{ button: 'leadKick' }],
    copy: {
      ru: { label: 'Прямой передней ногой', use: 'Быстрый удар ногой в корпус.', limit: 'Слабее задней ноги, короче досягаемость.' },
      en: { label: 'Front-leg straight', use: 'Fast body kick.', limit: 'Weaker than the rear leg, shorter reach.' },
    },
  },
  {
    id: 'rearKick', group: 'kicks', move: 'rearKick', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Прямой задней ногой', use: 'Дальний и сильный удар ногой в корпус.', limit: 'Дольше восстановление, чем у передней ноги.' },
      en: { label: 'Rear-leg straight', use: 'Long, strong body kick.', limit: 'Slower recovery than the front leg.' },
    },
  },
  {
    id: 'crouchKick', group: 'kicks', move: 'crouchKick', steps: [{ hold: ['down'], button: 'leadKick' }],
    copy: {
      ru: { label: 'Прямой из приседа', use: 'Низкий удар с места, проходит под высоким тычком.', limit: 'Блокируется низким блоком.' },
      en: { label: 'Crouch straight', use: 'Low hit from the spot that goes under a high poke.', limit: 'Blocked by a crouching block.' },
    },
  },
  {
    id: 'crouchSweep', group: 'kicks', move: 'crouchSweep', steps: [{ hold: ['down', 'back'], button: 'leadKick' }],
    copy: {
      ru: { label: 'Подсечка с опорой', use: 'Сбивает с ног, стороны не меняет.', limit: 'Блокируется низким блоком; долгий возврат.' },
      en: { label: 'Propped sweep', use: 'Knocks down without swapping sides.', limit: 'Blocked by a crouching block; long recovery.' },
    },
  },
  {
    id: 'doublePiston', group: 'kicks', move: 'doublePiston', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Двойной поршень', use: 'Два контакта: передняя → задняя нога, второй сильнее.', limit: 'Промах первого удара оставляет время для ответа.' },
      en: { label: 'Double piston', use: 'Two contacts: front then rear leg, the second hits harder.', limit: 'Missing the first strike leaves an opening for a reply.' },
    },
  },
  {
    id: 'heelSlide', group: 'kicks', move: 'heelSlide', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Подкат пяткой', use: 'Низкий удар со скольжением, сбивает с ног и переносит цель на другую сторону.', limit: 'Блокируется низким блоком; после переноса «вперёд» — уже в новую сторону.' },
      en: { label: 'Heel slide', use: 'Low sliding hit that knocks down and throws the target over your head.', limit: 'Blocked by a crouching block; after the throw, "forward" points the new way.' },
    },
  },
  {
    id: 'shot', group: 'shot', move: 'shot', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }],
    copy: {
      ru: { label: 'Выстрел участкового', use: `Горизонтальный выстрел с ноги снимает ${combatData.shot.hitShare * 100}% максимального здоровья. На раунд шесть патронов. На сенсоре есть кнопка «Выстрел».`, limit: `Стрелять можно стоя и с патроном. Присед пропускает пулю над головой. Верхний блок сохраняет здоровье и тратит ${combatData.shot.guardCost} пунктов шкалы защиты.` },
      en: { label: 'Officer shot', use: `A horizontal hip shot takes ${combatData.shot.hitShare * 100}% of the target's maximum health. Six cartridges per round. Touch controls have a dedicated Shot button.`, limit: `Fire while standing with ammo. Duck under the shot or block high to protect HP at a cost of ${combatData.shot.guardCost} guard points.` },
    },
  },
  {
    id: 'shotDown', group: 'shot', move: 'shotDown', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'light' }],
    copy: {
      ru: { label: 'Выстрел вниз участкового', use: 'Диагональный выстрел достаёт присевшего соперника. Урон и магазин общие с прямым выстрелом. На сенсоре есть кнопка «Выстрел вниз».', limit: `Стрелять можно стоя и с патроном. Нижний блок сохраняет здоровье и тратит ${combatData.shot.guardCost} пунктов шкалы защиты. Пуля исчезает при контакте с полом или краем арены.` },
      en: { label: 'Officer downward shot', use: 'The descending shot reaches crouching opponents. It shares damage and ammunition with the straight shot. Touch controls have a dedicated Down shot button.', limit: `Fire while standing with ammo. Block low to protect HP at a cost of ${combatData.shot.guardCost} guard points. The bullet expires at the floor or the arena edge.` },
    },
  },
  {
    id: 'dogSummon', group: 'dog', steps: [{ hold: ['up'], button: 'heavy' }],
    copy: {
      ru: { label: 'Вызов овчарки', use: 'Один раз за раунд участковый свистит через два пальца, и овчарка вбегает из-за края экрана. Стоящую цель без блока она хватает за голень и держит; блок получает короткий щелчок и пробег мимо, лежащая или подброшенная цель остаётся нетронутой. На сенсоре — отдельная кнопка «Собака», на клавиатуре и геймпаде — ↑ + тяжёлый удар.', limit: 'Только стоя, из покоя и без своей собаки; вызов тратится на свистке, даже если участкового сбили сразу после него. Новый раунд и сброс практики возвращают вызов.' },
      en: { label: 'Shepherd call', use: 'Once per round the Officer whistles through two fingers and the shepherd runs in from beyond the screen edge. A standing target without a guard is gripped by the shin and held; a guard gets a short snap and a run-through, a downed or launched target is left untouched. On touch it owns the direct Dog button; keyboard and gamepad use ↑ + heavy.', limit: 'Standing, idle and without a live dog only; the call is spent at the whistle even if the Officer is hit right after it. A new round and the practice reset restore it.' },
    },
  },
  {
    id: 'block', group: 'defense', alternatives: true,
    steps: [{ button: 'block' }, { hold: ['down'], button: 'block' }],
    copy: {
      ru: { label: 'Блок', use: 'Стой против ударов сверху, присядь против подсечек. Когда защита сломана, отпусти блок.', limit: 'Перебей замах, чтобы вернуть 10 очков защиты. Удар в ответ во время восстановления соперника вернёт 15.' },
      en: { label: 'Block', use: 'Stand to block overheads and crouch to block sweeps. Release block to recover a broken guard.', limit: 'Interrupt a windup to regain 10 guard. Hit during the opponent’s recovery to regain 15.' },
    },
  },
  {
    id: 'dash', group: 'defense', steps: [{ hold: ['forward'], button: 'dodge' }],
    copy: {
      ru: { label: 'Рывок со сменой сторон', use: 'Короткий рывок мимо близкого соперника: выход из зажима у стены и смена стороны.', limit: 'Нужны свободное состояние на земле, близкий соперник впереди и место за ним; удар ловит на старте и на выходе.' },
      en: { label: 'Side-change dash', use: 'A short dash past a close opponent: leaves a wall clamp and swaps sides.', limit: 'Needs a free ground state, a close opponent ahead and room behind it; a strike catches the start and the exit.' },
    },
  },
];

/**
 * Series cards are built from the same finite recipes the fight executes, so
 * the guide, the practice goals and the controller never drift apart.
 */
const seriesCopy: Record<string, { id: string; recipe: string; ru: GuideCopy; en: GuideCopy }> = {
  series: {
    id: 'series', recipe: 'jab-cross-heavy',
    ru: { label: 'Тройка: две руки и боковой', use: 'Два лёгких чередуют руки, сильный боковой замыкает серию.', limit: 'Продолжение — только после попадания; блок, промах, пауза и смена стороны обрывают серию.' },
    en: { label: 'Triple: two hands and a hook', use: 'Two lights alternate the hands, the heavy hook closes the series.', limit: 'A follow-up needs the previous hit; a block, a whiff, a pause or a side swap breaks the series.' },
  },
  'series-mixed': {
    id: 'series-mixed', recipe: 'jab-lead-rear',
    ru: { label: 'Смешанная тройка: рука и две ноги', use: 'Лёгкий, передняя и задняя нога — короткая быстрая серия.', limit: 'Нога добивает только после попадания предыдущего звена.' },
    en: { label: 'Mixed triple: hand and both legs', use: 'A light, the lead leg and the rear leg: a short fast series.', limit: 'The leg only follows a landed previous link.' },
  },
  'series-long': {
    id: 'series-long', recipe: 'jab-cross-lead-rear',
    ru: { label: 'Длинная смешанная серия', use: 'Две руки, затем обе ноги: больше урона за одно открытие.', limit: 'Четвёртое нажатие — последнее; лишняя кнопка новую ветку не начнёт.' },
    en: { label: 'Long mixed series', use: 'Two hands, then both legs: more damage for one opening.', limit: 'The fourth press is the last; an extra button does not start another branch.' },
  },
  'series-upper': {
    id: 'series-upper', recipe: 'jab-heavy-upper',
    ru: { label: 'Тройка с апперкотом', use: 'Лёгкий, тяжёлый и апперкот: подброс замыкает серию.', limit: 'Апперкот не двигает Боксёра; после подброса серия закончена.' },
    en: { label: 'Uppercut triple', use: 'A light, the heavy and the uppercut: the launcher closes the series.', limit: 'The uppercut does not move the boxer; the launch ends the series.' },
  },
};
const stepsFor = (kind: Attack): GuideStep[] => {
  const entry = entries.find(candidate => candidate.move === kind);
  // The last step of a move card is the command of the move itself; earlier steps are its setup
  // (the second light is catalogued together with the lead jab that precedes it).
  const step = entry?.steps.at(-1);
  if (!step) throw new RangeError(`Нет команды для приёма ${kind} в справочнике.`);
  return [step];
};
const recipeById = new Map<string, ComboRecipe>(combatData.commands.combo.recipes.map(recipe => [recipe.id, recipe]));
const seriesEntries: GuideEntry[] = Object.values(seriesCopy).map(item => {
  const recipe = recipeById.get(item.recipe);
  if (!recipe) throw new RangeError(`Нет рецепта ${item.recipe} в данных боя.`);
  return {
    id: item.id, group: 'series', preview: 'jab' as const,
    steps: recipe.moves.flatMap(kind => stepsFor(kind)),
    copy: { ru: { label: item.ru.label, use: item.ru.use, limit: item.ru.limit }, en: { label: item.en.label, use: item.en.use, limit: item.en.limit } },
  };
});

/** Display order: punches, kicks, the shot, series, defense. */
export const guideEntries: readonly GuideEntry[] = [
  ...entries.filter(entry => entry.group !== 'defense'), ...seriesEntries, ...entries.filter(entry => entry.group === 'defense'),
];

/** Attacks of each series card in execution order: the guide keeps a series only for fighters granting every move of it (#580). */
export const seriesRecipeMoves: Readonly<Record<string, readonly Attack[]>> = Object.fromEntries(
  Object.values(seriesCopy).map(item => [item.id, recipeById.get(item.recipe)!.moves]),
);

const byId = new Map(guideEntries.map(entry => [entry.id, entry]));
const byMove = new Map(entries.filter(entry => entry.move).map(entry => [entry.move!, entry]));
export function guideEntryById(id: string): GuideEntry | undefined { return byId.get(id); }
export function guideEntryByMove(move: Attack): GuideEntry | undefined { return byMove.get(move); }

/** Descriptions of one entry in the requested language; anything but EN reads RU. */
export function guideCopy(entry: GuideEntry, locale: string): GuideCopy {
  return locale === 'en' && entry.copy.en.label ? entry.copy.en : entry.copy.ru;
}
