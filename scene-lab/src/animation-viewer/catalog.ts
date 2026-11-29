import { moves, workerAttacks, type Attack } from '../fight/moves.ts';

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

/** Описания приёмов для «Справочника». Тайминги и зоны читаются из moves.ts, не дублируются. */
const boxerCopy: Partial<Record<Attack, MoveCopy>> = {
  jab: { label: 'Джеб', command: 'J', use: 'Быстрый размен на ближней дистанции, начало серии.', limit: 'После промаха и блока отмены нет.' },
  cross: { label: 'Второй лёгкий', command: 'J → J', use: 'Второй удар серии после попавшего джеба.', limit: 'Сам по себе серии не начинает; руки чередуются.' },
  heavy: { label: 'Тяжёлый боковой', command: 'K', use: 'Сильный удар в голову, большой отброс.', limit: 'Долгий замах; руки чередуются левая/правая.' },
  low: { label: 'По ногам', command: '↓ + J', use: 'Низкий удар, достаёт стоящего без блока.', limit: 'Блокируется низким блоком.' },
  upper: { label: 'Апперкот', command: '↓ + K', use: 'Подбрасывает цель, начинает воздушный размен.', limit: 'Короткая дальность; долгий возврат после промаха.' },
  rising: { label: 'Апперкот с подскоком', command: '↑ + J', use: 'Апперкот с вертикальным подскоком.', limit: 'Блокируется стоя; выполняется только с земли.' },
  leadKick: { label: 'Прямой передней ногой', command: 'N', use: 'Быстрый удар ногой в корпус.', limit: 'Слабее задней ноги, короче досягаемость.' },
  rearKick: { label: 'Прямой задней ногой', command: 'M', use: 'Дальний и сильный удар ногой в корпус.', limit: 'Дольше восстановление, чем у передней ноги.' },
  crouchKick: { label: 'Прямой из приседа', command: '↓ + N', use: 'Низкий удар с места, проходит под высоким тычком.', limit: 'Блокируется низким блоком.' },
  crouchSweep: { label: 'Подсечка с опорой', command: '↓ + назад + N', use: 'Сбивает с ног, стороны не меняет.', limit: 'Блокируется низким блоком; долгий возврат.' },
  doublePiston: { label: 'Двойной поршень', command: 'вперёд ×2 + N', use: 'Два контакта: передняя → задняя нога, второй сильнее.', limit: 'Промах первого удара оставляет время для ответа.' },
  heelSlide: { label: 'Подкат пяткой', command: 'назад → вперёд + N', use: 'Низкий удар со скольжением, сбивает с ног и переносит цель.', limit: 'Блокируется низким блоком.' },
  long: { label: 'Длинный прямой', command: 'вперёд ×2 + K', use: 'Прямой с подшагом, добирает дистанцию.', limit: 'Подшаг сокращается у самой цели.' },
  overhand: { label: 'Размашистый сверху', command: '↑ + K', use: 'Пробивает низкий блок, достаёт присевшего.', limit: 'Стоячий блок сохраняет здоровье; долгий замах.' },
  backfist: { label: 'Бэкфист', command: 'назад + K', use: 'Удар наотмашь со средним отбросом.', limit: 'Под высокой зоной удара можно присесть.' },
  ram: { label: 'Таранный прямой', command: 'вперёд ×2 + J', use: 'Скольжение с ударом; при попадании следует второй удар.', limit: 'После промаха первого удара второго не будет.' },
  counter: { label: 'Подшаг → двойка', command: 'назад → вперёд + J', use: 'Отход и прямой, затем боковой другой рукой.', limit: 'Второй удар оставляет цель стоять, без падения.' },
};
const workerCopy: Partial<Record<Attack, MoveCopy>> = {
  poke: { label: 'Тычок', command: '', use: 'Быстрая угроза на ближней дистанции.', limit: 'Блокируется стоя; под тычком можно присесть.' },
  sweep: { label: 'Подсечка', command: '', use: 'Долгий замах, сбивает с ног.', limit: 'Низкий блок или отход; заметна заранее.' },
  overhead: { label: 'Удар сверху', command: '', use: 'Достаёт присевшего, сбивает с ног.', limit: 'Блокируется стоя.' },
  thrust: { label: 'Дальний выпад', command: '', use: 'Шаг с ударом на средней дистанции.', limit: 'После промаха долгий возврат — окно для ответа.' },
  spin: { label: 'Вертушка', command: '', use: 'Два контакта за оборот со сближением.', limit: 'Долгая подготовка; блок и ответ после остановки.' },
  shove: { label: 'Отбой древком', command: '', use: 'Толкает на ближней дистанции, ломает сближение.', limit: 'Короткая досягаемость.' },
  lowHigh: { label: 'Подсечка → сверху', command: '', use: 'Связка: низ, затем удар сверху.', limit: 'Низкий блок держит первый удар, но не второй.' },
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
  const base: SceneMeta = { id: move, label: boxerCopy[move]!.label, kind: 'attack', move, group: 'Удары' };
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
  return (character.id === 'worker' ? workerCopy[meta.move] : boxerCopy[meta.move]) ?? null;
}
/** Истина, когда выбор исхода имеет смысл: у приёмов есть попадание, блок и промах. */
export function supportsOutcome(meta: SceneMeta): boolean {
  return meta.kind === 'attack';
}
