import type { ScenarioCondition } from '../lab-common/scenario-script.ts';

/**
 * Readable Russian names of the declared scenario capabilities for the DEV
 * lab compatibility notes (#515). The lab pages keep their hardcoded Russian
 * chrome, so this stays a plain map instead of an i18n key: the labs have no
 * language switcher, and `practice` keeps its own localized picker labels.
 */
const LABELS: Readonly<Record<ScenarioCondition, string>> = {
  walk: 'ходьба', crouch: 'присед', block: 'блок', jump: 'прыжок', dodge: 'отскок', dash: 'рывок',
  jab: 'джеб', cross: 'второй лёгкий', heavy: 'тяжёлый', low: 'удар по ногам', upper: 'апперкот',
  leadKick: 'прямой передней ногой', rearKick: 'прямой задней ногой',
  crouchKick: 'прямой из приседа', crouchSweep: 'подсечка с опорой',
  doublePiston: 'двойной поршень', heelSlide: 'подкат пяткой', rising: 'апперкот стоя',
  long: 'длинный прямой', overhand: 'удар сверху', backfist: 'бэкфист', ram: 'таранный прямой', counter: 'двойка после подшага',
  poke: 'тычок', sweep: 'подсечка', thrust: 'выпад', spin: 'вертушка', overhead: 'удар сверху', shove: 'отбой древком',
  lowHigh: 'подсечка → удар сверху', dirtFlick: 'подброс земли', shot: 'выстрел', shotDown: 'выстрел вниз', folder: 'папка «Дело закрыто»', baton: 'удар дубинкой', batonReturn: 'обратный удар дубинкой', batonUpper: 'апперкот дубинкой из приседа', batonUpperStand: 'апперкот дубинкой стоя', batonLunge: 'выпад дубинкой «Пройдёмте»',
  lightLeft: 'левый лёгкий', lightRight: 'правый лёгкий', officerCrouchKick: 'прямой из приседа', officerCrouchPunch: 'прямой рукой из приседа', officerSweep: 'подсечка с опорой', officerRearKick: 'прямой задней ногой', officerLeadKick: 'прямой передней ногой',
  animatorLightLeft: 'левый взмах когтями', animatorLightRight: 'правый взмах когтями',
  animatorCrouchKick: 'толчок двумя ногами',
  animatorHighKick: 'высокий удар двумя ногами',
  animatorAirWheel: 'воздушная вертушка',
  animatorBrickPocket: 'бросок кирпича',
  animatorClawPounce: 'прыжок двумя лапами',
  animatorStandingBite: 'укус стоя',
  animatorCrouchingBite: 'укус из приседа',
  animatorEdgeReturn: 'прыжок за спину',
  animatorHopDart: 'бросок вперёд с укусом',
  animatorHopRise: 'укус на подъёме',
  sliderJabLeft: 'левый джеб рогами',
  sliderJabRight: 'правый джеб рогами',
  sliderEncore: 'на бис (тяжёлый двумя ладонями)',
  sliderScream: 'кошмар нормисы (крик)',
  sliderCrouchJab: 'джеб рогами из приседа',
  sliderKneeSlide: 'подкат под колено',
  sliderManeWindmill: 'вертушка гривой',
  sliderHairWhirl: 'раскрутка волосами',
  sliderDoublePlunge: 'двойной удар сверху',
  sliderKnee: 'колено с места',
  sliderKneeJump: 'колено в прыжке',
  grandmaNearPalm: 'тише (ладонь ближней рукой)',
  grandmaFarPalm: 'дальняя ладонь',
  grandmaDoublePalm: 'я занимала (две ладони)',
  grandmaScuff: 'за черту (носком по полу)',
  grandmaBoot: 'освободите проход (задней ногой)',
  grandmaLowPalm: 'подвиньтесь (ладонь из приседа)',
  grandmaLowNudge: 'ногу уберите (пинок из приседа)',
  grandmaLowRise: 'кто последний (восходящая ладонь из приседа)',
  grandmaLowSweep: 'в хвост (подсечка из приседа)',
  grandmaTicket: 'талон №111 (бросок талона)',
  grandmaQueue: 'здесь очередь (барьер очереди)',
  banditNearStraight: 'короткий прямой (ближней рукой)',
  banditFarStraight: 'ответный прямой (дальней рукой)',
  banditHeavyDrop: 'сверху вниз (тяжёлый удар сверху вниз)',
  banditShoeNudge: 'короткий удар ногой (стоячий Lead Kick)',
  banditShoePress: 'тяжёлый удар ногой (стоячий Rear Kick)',
  banditLowStraight: 'прямой из приседа (вниз + Light)',
  banditLowRising: 'снизу вверх (вниз + Heavy)',
  banditLowShoe: 'низкий удар ногой (вниз + Lead Kick)',
  banditLowSweep: 'подсечка (вниз + Rear Kick)',
  angelikaToeNudge: 'подвинься (носком тапка, стоячий Lead Kick)',
  angelikaCrouchShoo: 'не мешай (ладонь из приседа, вниз + Light)',
  dogSummon: 'вызов собаки',
  scoring: 'результативный приём',
  workerBrain: 'ИИ Рабочего',
};

/** The label one missing condition is named by in the lab notes. */
export const abilityLabel = (ability: ScenarioCondition): string => LABELS[ability];
