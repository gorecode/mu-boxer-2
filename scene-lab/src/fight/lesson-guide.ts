import { guideEntryById, guideEntryByMove, type GuideStep } from './move-guide.ts';
import { lessonIds, type LessonId } from './lessons.ts';

/** One localized text of the lesson support. */
export type LessonCopy = Record<'ru' | 'en', string>;

export interface LessonStepInfo {
  /** What this step asks for, short. */
  label: LessonCopy;
  /** The fact that credits the step: a contact, a block level, a window hit. */
  criterion: LessonCopy;
}

export interface LessonGuide {
  id: LessonId;
  /** Command recipe in the shared move-guide format; device labels stay in the UI. */
  recipe: GuideStep[];
  /** The recipe lists interchangeable alternatives (defense levels), not a sequence. */
  alternatives?: boolean;
  /** One entry per evaluator step: LessonAttempt.progress.step counts these. */
  steps: LessonStepInfo[];
}

const seriesSteps = (): GuideStep[] => [...guideEntryById('series')!.steps];
const moveSteps = (move: Parameters<typeof guideEntryByMove>[0]): GuideStep[] => [...guideEntryByMove(move)!.steps];

/** Per-lesson support: the real catalog recipes and the per-step pass criteria. */
export const lessonGuides: Record<LessonId, LessonGuide> = {
  combo: {
    id: 'combo',
    recipe: seriesSteps(),
    steps: [
      {
        label: { ru: 'Лёгкий до цели', en: 'First light lands' },
        criterion: { ru: 'контакт джеба', en: 'the jab lands' },
      },
      {
        label: { ru: 'Второй в серии', en: 'Second in the series' },
        criterion: { ru: 'контакт без разрыва', en: 'lands unbroken' },
      },
      {
        label: { ru: 'Сильный замыкает', en: 'The heavy closes it' },
        criterion: { ru: 'контакт — зачёт', en: 'lands — done' },
      },
    ],
  },
  mixed: {
    id: 'mixed',
    recipe: [...guideEntryById('series-long')!.steps],
    steps: [
      {
        label: { ru: 'Лёгкий до цели', en: 'First light lands' },
        criterion: { ru: 'контакт джеба', en: 'the jab lands' },
      },
      {
        label: { ru: 'Второй в серии', en: 'Second in the series' },
        criterion: { ru: 'контакт без разрыва', en: 'lands unbroken' },
      },
      {
        label: { ru: 'Передняя нога', en: 'Lead leg' },
        criterion: { ru: 'контакт ногой', en: 'the kick lands' },
      },
      {
        label: { ru: 'Задняя нога замыкает', en: 'The rear leg closes it' },
        criterion: { ru: 'контакт — зачёт', en: 'lands — done' },
      },
    ],
  },
  ram: {
    id: 'ram',
    recipe: moveSteps('ram'),
    steps: [
      {
        label: { ru: 'Первый контакт', en: 'First contact' },
        criterion: { ru: 'первый удар тарана', en: 'first ram strike' },
      },
      {
        label: { ru: 'Второй контакт', en: 'Second contact' },
        criterion: { ru: 'след добивает', en: 'slide lands the second' },
      },
    ],
  },
  lowHigh: {
    id: 'lowHigh',
    recipe: [{ hold: ['down'], button: 'block' }, { button: 'block' }],
    steps: [
      {
        label: { ru: 'Низкий блок', en: 'Low block' },
        criterion: { ru: '↓ + блок, присед', en: '↓ + block, crouching' },
      },
      {
        label: { ru: 'Верхний блок', en: 'Standing block' },
        criterion: { ru: 'отпусти ↓, держи блок', en: 'release ↓, keep block' },
      },
    ],
  },
  punish: {
    id: 'punish',
    recipe: moveSteps('jab'),
    steps: [
      {
        label: { ru: 'Ответ в окно', en: 'Answer in the window' },
        criterion: { ru: 'бей после промаха', en: 'strike after the whiff' },
      },
    ],
  },
  heelSwap: {
    id: 'heelSwap',
    recipe: [...moveSteps('heelSlide'), ...moveSteps('ram').map(step => ({ ...step, afterSwap: true }))],
    steps: [
      {
        label: { ru: 'Подкат с переносом', en: 'Sliding throw' },
        criterion: { ru: 'сбил и перенёс', en: 'knocks down and swaps' },
      },
      {
        label: { ru: 'Таран с новой стороны', en: 'Ram from the new side' },
        criterion: { ru: 'после подъёма', en: 'after the getup' },
      },
    ],
  },
};

/** Fullness guard for callers that receive a lesson id from outside the catalog. */
export function lessonGuide(id: LessonId): LessonGuide {
  return lessonGuides[id];
}

/** Every lesson has support metadata; keeps the record exhaustive over lessonIds. */
export const guidedLessonIds: readonly LessonId[] = lessonIds;
