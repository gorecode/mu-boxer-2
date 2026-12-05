import { moves, workerAttacks, type Attack } from '../fight/moves.ts';
import { formatRecipe, guideCopy, guideEntryByMove, keyboardLabels, type GuideCopy } from '../fight/move-guide.ts';
import { keyboardButtonLabels } from '../game/controls.ts';
import { settings } from '../game/settings-store.ts';

export type CharacterId = 'boxer' | 'worker';
export type OutcomeId = 'hit' | 'block' | 'whiff';
export type SceneKind = 'attack' | 'state';

export interface SceneMeta {
  id: string;
  label: string;
  kind: SceneKind;
  move?: Attack;
  hand?: 'left' | 'right';
  group: 'Удары' | 'Состояния';
}

export interface CharacterCatalog {
  id: CharacterId;
  label: string;
  scenes: SceneMeta[];
  statesNote: string;
}

export const outcomeLabels: Record<OutcomeId, string> = { hit: 'Попадание', block: 'Блок', whiff: 'Промах' };

export const outcomeNote: Record<OutcomeId, string> = {
  hit: 'Манекен стоит и не блокирует.',
  block: 'Защита удерживается по реальным правилам блока.',
  whiff: 'Противник вне досягаемости.',
};

interface MoveCopy { label: string; command: string; use: string; limit: string }

/** Reference commands print the current solo keycaps, read fresh on every call. */
const toMoveCopy = (entryGuide: GuideCopy, steps: Parameters<typeof formatRecipe>[0]): MoveCopy =>
  ({ ...entryGuide, command: formatRecipe(steps, keyboardLabels(1, keyboardButtonLabels(settings().controls.keyboard.p1)), 1) });

/** Боксёрские описания берутся из общего справочника приёмов игры. */
const boxerCopy = (move: Attack): MoveCopy | undefined => {
  const entry = guideEntryByMove(move);
  return entry ? toMoveCopy(guideCopy(entry, 'ru'), entry.steps) : undefined;
};

const workerCopy: Partial<Record<Attack, MoveCopy>> = {
  poke: { label: 'Тычок', command: '', use: 'Быстрая угроза на ближней дистанции.', limit: 'Блокируется стоя; под тычком можно присесть.' },
  sweep: { label: 'Подсечка', command: '', use: 'Долгий замах, сбивает с ног.', limit: 'Низкий блок или отход; заметна заранее.' },
  overhead: { label: 'Удар сверху', command: '', use: 'Достаёт присевшего, сбивает с ног.', limit: 'Блокируется стоя.' },
  thrust: { label: 'Дальний выпад', command: '', use: 'Выставляет лопату и скользит по земле на средней дистанции.', limit: 'После промаха долгий возврат — окно для ответа.' },
  spin: { label: 'Вертушка', command: '', use: 'Два контакта за оборот со сближением.', limit: 'Долгая подготовка; блок и ответ после остановки.' },
  shove: { label: 'Отбой древком', command: '', use: 'Толкает на ближней дистанции, ломает сближение.', limit: 'Короткая досягаемость.' },
  lowHigh: { label: 'Подсечка → сверху', command: '', use: 'Связка: низ, затем удар сверху.', limit: 'Низкий блок держит первый удар, но не второй.' },
  dirtFlick: { label: 'Подброс земли', command: '', use: 'Короткий подброс: комок летит по дуге на дальней дистанции; в лицо — короткое ослепление.', limit: 'Один комок в воздухе: следующий подброс только после его исчезновения; блок удерживает комок.' },
};

const boxerStates: SceneMeta[] = [
  { id: 'idle', label: 'Стойка', kind: 'state', group: 'Состояния' },
  { id: 'walkFwd', label: 'Ходьба вперёд', kind: 'state', group: 'Состояния' },
  { id: 'walkBack', label: 'Ходьба назад', kind: 'state', group: 'Состояния' },
  { id: 'blockStand', label: 'Блок стоя', kind: 'state', group: 'Состояния' },
  { id: 'blockCrouch', label: 'Низкий блок', kind: 'state', group: 'Состояния' },
  { id: 'crouch', label: 'Присяд', kind: 'state', group: 'Состояния' },
  { id: 'jump', label: 'Прыжок', kind: 'state', group: 'Состояния' },
  { id: 'dodge', label: 'Отскок', kind: 'state', group: 'Состояния' },
  { id: 'hurtLight', label: 'Получение лёгкого удара', kind: 'state', group: 'Состояния' },
  { id: 'hurtHeavy', label: 'Получение сильного удара', kind: 'state', group: 'Состояния' },
  { id: 'down', label: 'Падение и подъём', kind: 'state', group: 'Состояния' },
  { id: 'ko', label: 'Нокаут и завершение', kind: 'state', group: 'Состояния' },
];
const workerStates: SceneMeta[] = [
  { id: 'idle', label: 'Стойка', kind: 'state', group: 'Состояния' },
  { id: 'walkFwd', label: 'Подход (преследование)', kind: 'state', group: 'Состояния' },
  { id: 'walkBack', label: 'Отступление', kind: 'state', group: 'Состояния' },
  { id: 'guard', label: 'Блок лопатой', kind: 'state', group: 'Состояния' },
  { id: 'lowGuard', label: 'Низкий блок', kind: 'state', group: 'Состояния' },
  { id: 'hurtLight', label: 'Получение лёгкого удара', kind: 'state', group: 'Состояния' },
  { id: 'hurtHeavy', label: 'Получение сильного удара', kind: 'state', group: 'Состояния' },
  { id: 'launch', label: 'Подброс', kind: 'state', group: 'Состояния' },
  { id: 'down', label: 'Падение и подъём', kind: 'state', group: 'Состояния' },
  { id: 'ko', label: 'Нокаут и завершение', kind: 'state', group: 'Состояния' },
];

const workerMoveScenes: SceneMeta[] = workerAttacks.map(move => ({
  id: move, label: `Рабочий: ${workerCopy[move]!.label.toLowerCase()}`, kind: 'attack' as const, move, group: 'Удары' as const,
}));

const boxerAttackMoves: Attack[] = (Object.keys(moves) as Attack[]).filter(move => !workerAttacks.includes(move));
const boxerMoveScenes: SceneMeta[] = boxerAttackMoves.flatMap(move => {
  const base: SceneMeta = { id: move, label: boxerCopy(move)!.label, kind: 'attack', move, group: 'Удары' };
  return move === 'heavy' ? [
    { ...base, id: 'heavy-left', label: `${base.label} · левая`, hand: 'left' as const },
    { ...base, id: 'heavy-right', label: `${base.label} · правая`, hand: 'right' as const },
  ] : [base];
});

export const characters: CharacterCatalog[] = [
  {
    id: 'boxer', label: 'Боксёр',
    scenes: [...boxerMoveScenes, ...boxerStates],
    statesNote: 'Прыжок и отскок есть; подброс Боксёру противник нанести не может, поэтому состояние не показано.',
  },
  {
    id: 'worker', label: 'Рабочий',
    scenes: [...workerMoveScenes, ...workerStates],
    statesNote: 'Свободной ходьбы и прыжка у Рабочего нет: он держит позицию, подходит преследованием и отступает в тесноте. Присяд существует только как низкий блок.',
  },
];

export function characterById(id: string): CharacterCatalog {
  return characters.find(character => character.id === id) ?? characters[0];
}
export function sceneById(character: CharacterCatalog, id: string): SceneMeta {
  return character.scenes.find(scene => scene.id === id) ?? character.scenes[0];
}
export function copyFor(character: CharacterCatalog, meta: SceneMeta): MoveCopy | null {
  if (meta.kind !== 'attack' || !meta.move) return null;
  return (character.id === 'worker' ? workerCopy[meta.move] : boxerCopy(meta.move)) ?? null;
}
/** Истина, когда выбор исхода имеет смысл: у приёмов есть попадание, блок и промах. */
export function supportsOutcome(meta: SceneMeta): boolean {
  return meta.kind === 'attack';
}
