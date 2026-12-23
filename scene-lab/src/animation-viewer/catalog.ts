import { moves, type Attack } from '../fight/moves.ts';
import { combatData } from '../fight/combat-data.ts';
import { formatRecipe, guideCopy, guideEntryById, guideEntryByMove, keyboardLabels, type GuideCopy } from '../fight/move-guide.ts';
import { keyboardButtonLabels } from '../game/controls.ts';
import { settings } from '../game/settings-store.ts';
import { fighterName } from '../fight/presentation.ts';
import { type FighterRegistry, type RegisteredFighter, type VoluntaryAbility } from '../fight/fighters.ts';
import type { CharacterId, Seat } from '../fight/types.ts';
import { FIGHTERS } from '../fight/fighters.ts';

export type OutcomeId = 'hit' | 'block' | 'whiff';
export type SceneKind = 'attack' | 'state' | 'summon';

export interface SceneMeta {
  id: string;
  label: string;
  kind: SceneKind;
  move?: Attack;
  hand?: 'left' | 'right';
  /**
   * Finite series demonstrated link by link with the move's own plain button
   * presses (#666): the viewer stages the same catalog recipe combat resolves,
   * so the second hand starts from the position the first reached. The tail
   * link is `move`, which owns the reaction and card copy.
   */
  series?: readonly Attack[];
  group: 'Удары' | 'Состояния';
  /** Outcomes the configured scenario supports: hit and whiff always, block while the guarding seat declares it (#514). */
  outcomes: readonly OutcomeId[];
}

/**
 * Where the viewed fighter sits in every scene session of this character:
 * the seat is the registry's control-family seat (Boxer moves left, worker
 * family moves right), and the partner is the opposing registered fighter.
 */
export interface SceneMatchup {
  readonly actorSeat: Seat;
  readonly partner: CharacterId;
}

export interface CharacterCatalog {
  id: CharacterId;
  label: string;
  scenes: SceneMeta[];
  statesNote: string;
  matchup: SceneMatchup;
  /** Canvas reference cards exist for the control family with hybrid art and guide commands. */
  canvasPreviews: boolean;
}

export const outcomeLabels: Record<OutcomeId, string> = { hit: 'Попадание', block: 'Блок', whiff: 'Промах' };

export const outcomeNote: Record<OutcomeId, string> = {
  hit: 'Манекен стоит и не блокирует.',
  block: 'Манекен держит защитную стойку по реальным правилам блока; исход контакта решают правила игры.',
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
  banditNearStraight: { label: 'Короткий прямой', command: '', use: 'Стоячий короткий прямой ближней рукой: рукав проходит поперёк груди у ближней стороны пиджака, кулак выходит вперёд на средней высоте, дальняя рука остаётся низко, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с ответным дальним прямым; блок, промах и прерывание связку не начинают.' },
  banditFarStraight: { label: 'Ответный прямой', command: '', use: 'Стоячий прямой дальней рукой: дальнее плечо доворачивается к удару, рукав выходит вперёд на средней высоте, рука с кольцом остаётся у пиджака, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с коротким прямым ближней рукой; блок, промах и прерывание связку не начинают.' },
  banditHeavyDrop: { label: 'Сверху вниз', command: '', use: 'Стоячий тяжёлый удар сверху вниз: плечи наклоняются за ударом, опорная нога остаётся на месте, рабочая рука опускается на средней высоте и пробивает один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Heavy; один контакт, без связки. Долгая подготовка и возврат держат обязательство дольше лёгких прямых, небольшой довод ограничен телом и краем арены; Heavy не двигает выбор стороны лёгкой руки.' },
  banditShoeNudge: { label: 'Короткий удар ногой', command: '', use: 'Стоячий короткий удар ногой: поднятый ботинок выходит вперёд на низкой высоте корпуса, опорная нога остаётся на земле, корень на месте, и один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Lead Kick; один контакт, без шага и связки. Подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом.' },
  banditLowStraight: { label: 'Прямой из приседа', command: '', use: 'Прямой из приседа: дальняя рука выходит из согнутого корпуса вперёд на средней высоте, ближний кулак остаётся у пояса, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячее чередование лёгких рук не сдвигается.' },
  banditLowRising: { label: 'Снизу вверх', command: '', use: 'Восходящий тяжёлый удар из приседа: колени остаются согнуты, кулак поднимается снизу вверх на средней высоте и проводит один блокируемый средний контакт, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Heavy. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячий нейтральный Heavy сохраняет свой маршрут.' },
  banditLowShoe: { label: 'Низкий удар ногой', command: '', use: 'Низкий удар ногой из приседа: рабочий ботинок выходит вперёд у самого пола, опорная нога и корень остаются на месте, корпус держит присед, и один блокируемый низкий контакт.', limit: 'Только с земли из приседа: вниз + Lead Kick. Один контакт, без шага и связки; низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячий Lead Kick сохраняет свой маршрут.' },
  banditLowSweep: { label: 'Подсечка', command: '', use: 'Подсечка из приседа задней ногой: рабочий силуэт подаётся вперёд вместе с выносом ноги у пола, корпус держит присед, и один блокируемый низкий контакт сбивает стоящую цель с ног.', limit: 'Только с земли из приседа: вниз + Rear Kick. Один контакт с обычным нокдауном и подъёмом, без связки; низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон, короткий довод ограничен телом и краем арены; стоячий Rear Kick сохраняет свой маршрут.' },
  angelikaToeNudge: { label: 'Подвинься', command: '', use: 'Стоячий короткий толчок носком тапка: передний тапок выходит вперёд на высоте голени, задняя опора принимает вес, корень на месте, корпус чуть отдаётся назад, и один блокируемый низкий контакт.', limit: 'Только из стойки на земле по нейтральному Lead Kick; один контакт, без шага и связки. Низкую полосу держит только присевший блок, подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом.' },
  angelikaCrouchShoo: { label: 'Не мешай', command: '', use: 'Короткий толчок раскрытой ладонью из приседа: плечо и колени чуть подаются вперёд, свободная рука висит у опорного колена, обе стопы остаются на полу, а вытянутая ладонь встречает один блокируемый средний контакт перед ней; возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; нейтральный Light сохраняет свой стоячий маршрут.' },
  banditShoePress: { label: 'Тяжёлый удар ногой', command: '', use: 'Стоячий тяжёлый удар ногой: поднятое колено и высокий силуэт ботинка выносят носок вперёд на средней высоте, опорная нога остаётся на земле, корпус подаётся за ударом, и один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Rear Kick; один контакт, без связки. Долгая подготовка и возврат отличают его от короткого Lead Kick, небольшой довод ограничен телом и краем арены; присед, блок и воздух отвечают отказом.' },
  grandmaDoublePalm: { label: 'Я занимала', command: '', use: 'Стоячий тяжёлый удар двумя раскрытыми ладонями: обе руки открываются вместе, корпус подаётся вперёд с заметным наклоном и маленьким шагом веса, дальняя ладонь достаёт дальше ближней.', limit: 'Только из стойки на земле по нейтральному Heavy; обе ладони — один контакт, блок или промах. Долгая подготовка и возврат держат обязательство дольше лёгкой ладони; Heavy не двигает выбор стороны лёгкой руки.' },
  grandmaNearPalm: { label: 'Тише', command: '', use: 'Стоячий лёгкий шлапок ближней рукой: рукав проходит поперёк перед пальто на самой близкой дистанции, дальняя рука остаётся внизу, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Пока дальняя ладонь не установлена, установленная ближняя сторона повторяется; блок, промах и прерывание связку не начинают.' },
  poke: { label: 'Тычок', command: '', use: 'Быстрая угроза на ближней дистанции.', limit: 'Блокируется стоя; под тычком можно присесть.' },
  sweep: { label: 'Подсечка', command: '', use: 'Долгий замах, сбивает с ног.', limit: 'Низкий блок или отход; заметна заранее.' },
  overhead: { label: 'Удар сверху', command: '', use: 'Достаёт присевшего, сбивает с ног.', limit: 'Блокируется стоя.' },
  thrust: { label: 'Дальний выпад', command: '', use: 'Выставляет лопату и скользит по земле на средней дистанции.', limit: 'После промаха долгий возврат — окно для ответа.' },
  spin: { label: 'Вертушка', command: '', use: 'Два контакта за оборот со сближением.', limit: 'Долгая подготовка; блок и ответ после остановки.' },
  shove: { label: 'Отбой древком', command: '', use: 'Толкает на ближней дистанции, ломает сближение.', limit: 'Короткая досягаемость.' },
  lightLeft: { label: 'Левый лёгкий', command: '', use: 'Стоячий левый прямой с коротким шагом: передняя стопа встаёт на контакте, тело проходит вперёд, задняя догоняет.', limit: 'Только из стойки на земле; блок и промах возвращают в ту же стойку, шаг ограничен телом и краем арены.' },
  lightRight: { label: 'Правый лёгкий', command: '', use: 'Стоячий правый прямой с места: входит из достигнутой левым стойки и не двигает тело. Второе нажатие лёгкой кнопки после попавшего левого продолжает правой (JJ).', limit: 'Только из стойки на земле; изолированное нажатие чередует руки, блок и промах возвращают на то же место, звено не начинается.' },
  animatorLightLeft: { label: 'Левый взмах когтями', command: '', use: 'Стоячий взмах левой рукой: грудь поворачивается к камере, короткие когти проходят по высокой линии.', limit: 'Только из стойки на земле по нейтральному Heavy; одна активная поза и один контакт, без шага и связки. Следующее изолированное нажатие Heavy использует другую руку.' },
  animatorLightRight: { label: 'Правый взмах когтями', command: '', use: 'Стоячий разворот через профиль в правый взмах: спина и освобождённая задняя пятка видны на контакте.', limit: 'Только из стойки на земле по нейтральному Heavy; одна активная поза и один контакт, без шага и связки. Подготовка и возврат не наносят урон.' },
  animatorHighKick: { label: 'Высокий удар двумя ногами', command: '', use: 'Стоячий замах с опорой на обе ладони: Аниматор откидывается назад, поднимает обе ноги и выносит их по диагонали в голову и шею цели.', limit: 'Только из стойки на земле; одна высокая зона на ботинках в контакте, один исход на приём. Присед уходит из-под удара, блок стоя держит его; корень остаётся на месте.' },
  animatorAirWheel: { label: 'Воздушная вертушка', command: '', use: 'Короткий прыжок вперёд с попеременными ударами ног: ближняя нога проходит низко, дальний ботинок бьёт выше на спуске, затем Аниматор приземляется на четыре точки.', limit: 'Только с земли из стойки: вперёд ×2 + передняя нога. Два независимых контакта, блок и промах проверяются на каждом; окна ударов заканчиваются до приземления, а посадка оставляет обычное восстановление для ответа. Стены и тела ограничивают прыжок.' },
  animatorClawPounce: { label: 'Прыжок двумя лапами', command: '', use: 'Аниматор приседает, затем прыгает вперёд по высокой дуге, держа обе лапы за спиной с полусогнутыми когтями; первый контакт или посадка выпускает полный взмах когтями.', limit: 'Только с земли из стойки: удержание «вверх» + Light. Один контакт на весь прыжок — блок или попадание расходуют его, приземление без контакта даёт промах и обычное восстановление; стены и тела ограничивают полёт.' },
  animatorBrickPocket: { label: 'Бросок кирпича', command: '', use: 'Аниматор достаёт один кирпич из кармана, держит замах над головой и выпускает его из пустой перчатки: кирпич летит вперёд по долгой пологой дуге, вращаясь, и не следит за целью.', limit: 'Только с земли из стойки: удержание «назад» + Heavy. Один живой кирпич на место и перезарядка после выпуска; присед уходит из-под дуги, встречный блок принимает бросок, подготовка прерывается уроном или станом.' },
  animatorStandingBite: { label: 'Укус стоя', command: '', use: 'Аниматор раскрывает пасть и смыкает её на корпусе стоящей цели: короткий укус в верхнюю часть тела, корень остаётся на месте.', limit: 'Только с земли из стойки по нейтральному Light; одна активная поза и один контакт на смыкание, без шага и связки. Присед уходит из-под укуса, блок стоя держит его; подготовка и возврат не наносят урон.' },
  animatorCrouchingBite: { label: 'Укус из приседа', command: '', use: 'Из приседа Аниматор раскрывает пасть и смыкает её низко, на высоте голени: укус достаёт и стоящего, и присевшего.', limit: 'Только с земли из приседа: вниз + Light. Низкий укус держит только присевший блок; присед не отпускается до конца возврата, подготовка и возврат неактивны.' },
  animatorHopDart: { label: 'Бросок вперёд с укусом', command: '', use: 'Из приседа Аниматор прыгает низко вперёд по широкой дуге и у края смыкает пасть на корпусе цели; прыжок закрывает дистанцию и приземляется в присед.', limit: 'Только с земли из приседа: вниз + вперёд + задняя нога. Одна зона смыкания у края дуги, один исход на приём; присед уходит из-под прыжка, блок стоя держит укус. Стены и тела ограничивают прыжок.' },
  animatorHopRise: { label: 'Укус на подъёме', command: '', use: 'Из приседа Аниматор прыгает круто вверх и смыкает пасть ещё на подъёме, в высокой полосе; после контакта прыжок продолжает подъём и обычный спуск.', limit: 'Только с земли из приседа при нейтральных направлениях: вниз + задняя нога. Одна зона смыкания на подъёме, один исход на приём; присед уходит из-под высокой полосы, блок стоя держит укус.' },
  sliderJabLeft: { label: 'Левый джеб рогами', command: '', use: 'Стоячий короткий джеб дальней левой рукой: корпус чуть поворачивается, контакт приходится в голову на ближней дистанции.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Следующее изолированное нажатие чередует руку.' },
  sliderJabRight: { label: 'Правый джеб рогами', command: '', use: 'Стоячий короткий джеб ближней правой рукой через грудь. После попавшего левого второе нажатие Light продолжает правой; после восстановления левого то же нажатие начинает правый одиночный джеб.', limit: 'Только из стойки на земле; один контакт, без шага. Связка требует попадания первой руки.' },
  sliderEncore: { label: 'На бис (тяжёлый)', command: '', use: 'Стоячий тяжёлый удар двумя ладонями: короткое слушающее замахивание, подшаг вперёд и одновременный контакт обеих ладоней — верхняя в голову, нижняя в корпус; корень доезжает до нарисованного шага и остаётся на нём.', limit: 'Только из стойки на земле по нейтральному Heavy; одна зона на две ладони — один исход на приём. Блок стоя держит его, присед уходит из-под полосы; шаг ограничен телом и краем арены, промах оставляет долгое читаемое восстановление.' },
  sliderScream: { label: 'Кошмар Нормисы (крик)', command: '', use: 'Стоячий крик-спешиал: открытая грудь с рогами на вдохе, затем крик вперёд с руками, отведёнными назад — от рта расходятся три растущие дуги звука, собранные из перевёрнутых крестов; волна показывает фронт и дальность удара.', limit: 'Только из стойке на земле: назад → вперёд + Heavy. Одна волна — один исход на цель: чистое попадание даёт короткий стоячий шат с окном на ближний лёгкий, блок стоя держит его, присед уходит под полосу. Замах прерывается уроном, промах и ближний блок оставляют наказуемое восстановление, второй крик не зацикливает тот же шат.' },
  sliderCrouchJab: { label: 'Джеб рогами из приседа', command: '', use: 'Из приседа правая рука выбрасывает прямой джеб «козой»: обе опоры стоят на месте, рога проходят по линии груди цели; возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт на рогах, без шага; блок стоя держит его, а присевшая цель ниже рогов уходит из-под удара. Подготовка и возврат неактивны, присед не отпускается.' },
  sliderKneeSlide: { label: 'Под колено', command: '', use: 'Стоячий подкат на обоих наколенниках: ведущая подушка бьёт низко, при чистом попадании цель перелетает через скользящего и падает сзади. Искры идут с обеих скользящих подушек.', limit: 'Только из стойки на земле: назад → вперёд + передняя нога. Один низкий контакт, один перелёт. Низкий блок, промах и прерывание до контакта стороны не меняют.' },
  sliderManeWindmill: { label: 'Вертушка гривой', command: '', use: 'Стоячая серия из трёх хедбэнгов: Slider упирается ладонями в бёдра, трижды прокручивает голову, и вытянутая грива бьёт вперёд на каждом переднем взмахе; ботинки стоят на месте.', limit: 'Только из стойки на земле: вперёд ×2 + Heavy. Три независимых средних контакта — свой блок и свой промах на каждом; промах или блок раннего взмаха оставляет следующие окна живыми, а вся серия заканчивается долгим читаемым спадом.' },
  sliderHairWhirl: { label: 'Раскрутка', command: '', use: 'Стоячий захват волосами: прядь вытягивается вперёд, смыкается на плечах цели и одним рывком раскручивает её на месте. Волосы возвращаются, а цель остаётся без управления до конца конечного вращения.', limit: 'Только из стойки на земле: вперёд → назад + Heavy. Один стоячий контакт, один рывок, без смены сторон. Блок, промах, присед и прерывание до контакта захват не начинают.' },
  sliderDoublePlunge: { label: 'Двойной удар сверху', command: '', use: 'Стоячий прыжковый спешиал: подготовка на земле, взлёт, прицел обоими кинжалами обратным хватом в полёте и одновременный удар двумя руками, пока обе подошвы ещё в воздухе. Руки возвращаются, и приземление идёт отдельно без удара.', limit: 'Только из стойки на земле: вперёд → вперёд + передняя нога. Один воздушный контакт, один исход на цель. Блок стоя держит удар; подготовка, прицел и приземление неактивны.' },
  sliderKnee: { label: 'Колено с места', command: '', use: 'Стоячее колено на ближней дистанции: короткий присед-подготовка, подъём переднего колена к корпусу цели и опускание обратно в стойку; опорная нога остаётся на месте.', limit: 'Только из стойки на земле по нейтральному передней-ноге; одно колено — один исход на приём. Блок стоя держит его, присед уходит из-под полосы; подготовка и опускание неактивны, промах оставляет короткое восстановление.' },
  sliderKneeJump: { label: 'Колено в прыжке', command: '', use: 'Прыжковое колено: короткий присед-подготовка, отрыв и короткая дуга вперёд с одним контактом колена в воздухе у вершины дуги, затем отдельный кадр приземления.', limit: 'Только из стойки на земле по нейтральному задней-ноге; одно колено в воздухе — один исход на приём, без расширения обычного прыжка. Блок стоя держит контактную полосу, присед уходит из-под неё; промах приземляется и оставляет восстановление с окном для ответа. Стены и тела ограничивают дугу.' },
  grandmaFarPalm: { label: 'Я сказала', command: '', use: 'Стоячая ладонь дальней руки: противоположное плечо подаётся вперёд, раскрытая ладонь читается в силуэте, ближняя рука остаётся у пальто, обе опоры стоят на месте.', limit: 'Только с земли из стойки по нейтральному Light; одна ладонь — один исход на приём, без шага и связки. Блок стоя держит удар, подготовка и возврат не наносят урон; пока ближняя ладонь #1027 не выдана, установленная дальняя повторяется на каждом нажатии.' },
  grandmaScuff: { label: 'За черту', command: '', use: 'Короткий носок по полу: поднятая стопа проходит низко вперёд у самой земли, опорная нога и корень остаются на месте, возврат поднимает подготовку и отпускает носок обратно в стойку.', limit: 'Только с земли из стойки по нейтральному передней-ноге; один носок — один исход на приём, без шага и связки. Низкую полосу держит только присевший блок, подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом.' },
  grandmaBoot: { label: 'Освободите проход', command: '', use: 'Стоячий задней ногой: поднятый ботинок читается выше пояса, корпус подаётся за ним небольшим проводом, опорный ботинок и корень остаются на месте, возврат поднимает подготовку и ставит ботинок обратно в стойку.', limit: 'Только с земли из стойки по нейтральному задней-ноге; один ботинок — один исход на приём, без шага и связки. Блок стоя держит среднюю полосу, подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом. Восстановление дольше носка «За черту».' },
  grandmaLowPalm: { label: 'Подвиньтесь', command: '', use: 'Короткая ладонь из приседа: бабушка подаётся вперёд из приседа и выталкивает раскрытую ладонь на высоте колена цели, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Одна ладонь — один исход на приём, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
  grandmaLowNudge: { label: 'Ногу уберите', command: '', use: 'Короткий пинок из приседа: бабушка поднимает задний ботинок под полой пальто и толкает его вперёд на высоте подъёма, опорная нога и корень остаются на месте, возврат ставит ботинок обратно в присед.', limit: 'Только с земли из приседа: вниз + Lead Kick. Один пинок — один исход на приём, без шага и связки. Низкую полосу держит присед, как у носка «За черту», присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
  officerSweep: { label: 'Подсечка с опорой', command: '', use: 'Низкая подсечка из присяда на неподвижной задней опоре: подметает стоящего и сбивает его с ног без смены сторон.', limit: 'Только с земли из присяда: вниз и назад с передней ногой; низкий блок держит её, подготовка и возврат неактивны.' },
  grandmaLowRise: { label: 'Кто последний?', command: '', use: 'Восходящая ладонь из приседа: бабушка поднимается из приседа и выталкивает раскрытую ладонь вверх перед собой, обе стопы остаются на полу, наклон читается до самого контакта, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Heavy. Одна ладонь — один исход на приём, без шага и связки, цель не подбрасывается. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
  grandmaLowSweep: { label: 'В хвост', command: '', use: 'Подсечка из приседа: бабушка подаётся всем корпусом вперёд и проносит поднятую стопу низко над полом перед собой, обе опоры остаются на своих местах, возврат поднимает подготовку и ставит стопу обратно в присед.', limit: 'Только с земли из приседа: вниз + Rear Kick. Одна подсечка — один исход на приём; короткий провод корпуса объявлен, без связки. Низкую полосу держит только присевший блок, чистое попадание сбивает с ног, промах и блок оставляют позицию и окно для ответа, подготовка и возврат не наносят урон.' },
  grandmaQueue: { label: 'Здесь очередь', command: '', use: 'Бабушка подзывает очередь: показывает рукой, и на полу перед ней загорается разметка, а затем короткий комический барьер очереди. Один блокируемый импульс отталкивания, затем он исчезает.', limit: 'Только с земли из стойки: вперёд → вперёд + Heavy. Один барьер — один исход на приём; жест каста сам не наносит урона. Среднюю полосу держит любой блок, за краем арены или по времени барьер исчезает.' },
  grandmaTicket: { label: 'Талон №111', command: '', use: 'Бабушка подзывает к себе: подносит ладонь к лицу и показывает пальцем, и на высоте указки появляется талон с номером 111, который летит почти горизонтально до цели или до края арены.', limit: 'Только с земли из стойки: назад → вперёд + Light. Один талон — один исход на приём; жест каста сам не наносит урона. Талон читается на средней полосе, его держит блок, за краем арены или по времени он исчезает.' },  officerLeadKick: { label: 'Прямой передней ногой', command: '', use: 'Быстрый стоячий прямой передней ногой в корпус на неподвижной задней опоре: один контакт, затем возврат в стойку.', limit: 'Только с земли из стойки; блок корпуса держит удар, подготовка и возврат неактивны, с ног не сбивает.' },
  baton: { label: 'Удар дубинкой', command: '', use: 'Стоячий тяжелый удар короткой дубинкой в голову: выхватывает её с дальней стороны и убирает обратно.', limit: 'Дубинка проходит высоко: присевший уходит из-под удара, блок останавливает его без урона.' },
  batonReturn: { label: 'Обратный удар дубинкой', command: '', use: 'Продолжение попавшего удара: дубинка проходит поперёк корпуса и возвращается в голову с другой стороны.', limit: 'Звено доступно только после попадания первого удара; блок, промах и опоздавшее нажатие его не начинают.' },
  batonUpper: { label: 'Апперкот дубинкой из приседа', command: '', use: 'Из приседа участковый поднимается вместе с восходящим ударом дубинкой и заканчивает стойкой: один контакт подбрасывает цель.', limit: 'Только с земли и из приседа; стоячий блок держит удар, низкий блок его не берёт. Присед можно отпустить в любой момент — подъём не прерывается.' },
  batonUpperStand: { label: 'Апперкот дубинкой стоя', command: '', use: 'Стоячий восходящий удар дубинкой: выхватывает её, проводит диагональ снизу вверх и убирает обратно — один контакт подбрасывает цель.', limit: 'Только с земли и из стойки; любой удержанный блок держит удар, присед уводит под контакт. Хваты и выстрелы сохраняют приоритет.' },
  batonLunge: { label: 'Пройдёмте (выпад дубинкой)', command: '', use: 'Закрывает среднюю дистанцию: готовит дубинку, проходит вперёд по земле скольжением и наносит один удар в корпус вытянутой рукой.', limit: 'Только из стойки на земле; блок останавливает скольжение перед защитой, промах доезжает до конца и оставляет долгое восстановление. Хорды выстрелов, собака, обычный удар дубинкой и его связка сохраняют свои маршруты.' },
  officerCrouchKick: { label: 'Прямой из приседа', command: '', use: 'Короткий низкий прямой передней ногой из присяда на неподвижной задней опоре: один контакт, затем возврат в удержанный присед.', limit: 'Только с земли из присяда; низкий блок держит удар, подготовка и возврат неактивны, с ног не сбивает.' },
  animatorCrouchKick: { label: 'Толчок двумя ногами', command: '', use: 'Из приседа Аниматор заводит обе ладони за спину и выталкивает корпус: обе ступни летят вперёд вместе и бьют разом, затем толчок возвращается через тот же присед.', limit: 'Только с земли из присяда; низкий блок держит удар, подготовка и возврат неактивны, с ног не сбивает, корень не двигается.' },
  officerCrouchPunch: { label: 'Прямой рукой из приседа', command: '', use: 'Короткий низкий прямой рукой из присяда на тех же двух опорах: один контакт, затем возврат в удержанный присед.', limit: 'Только с земли из присяда; низкий блок держит удар, подготовка и возврат неактивны, с ног не сбивает. Не сдвигает чередование стоячих лёгких.' },
  officerRearKick: { label: 'Прямой задней ногой', command: '', use: 'Стоячий прямой задней ногой на неподвижной передней опоре: сильнее переднего и длиннее в досягаемости, один контакт с дольшим восстановлением.', limit: 'Только с земли и стоя; блок держит удар, подготовка и возврат неактивны, с ног не сбивает.' },
  lowHigh: { label: 'Подсечка → сверху', command: '', use: 'Связка: низ, затем удар сверху.', limit: 'Низкий блок держит первый удар, но не второй.' },
  dirtFlick: { label: 'Подброс земли', command: '', use: 'Короткий подброс: комок летит по дуге на дальней дистанции; в лицо — короткое ослепление.', limit: 'Один комок в воздухе: следующий подброс только после его исчезновения; блок удерживает комок.' },
  shot: { label: 'Выстрел', command: '', use: 'Горизонтальный выстрел с ноги: урон по доле здоровья цели, шесть патронов на раунд.', limit: 'Только стоя, из полосы перед дулом; присевший уходит из-под высокой линии, патроны не восстанавливаются до нового раунда.' },
  shotDown: { label: 'Выстрел вниз', command: '', use: 'Диагональный выстрел вниз по земле: достаёт присевшего, которого высокая линия проходит поверх; тот же магазин на шесть патронов.', limit: 'Только стоя и с патроном; низкий блок держит половину урона, выстрел стелется по земле и гаснет у края арены.' },
  folder: { label: 'Дело закрыто (папка)', command: '', use: 'Средняя дистанция: участковый бросает папку с бумагами по высокой линии, она вращается вперёд и достаёт стоящего; на контакте листы разлетаются.', limit: 'Одна живая папка на место; присевший уходит из-под линии, встречный стоячий блок принимает её без урона. Патроны и вызов собаки не расходуются.' },
};

/**
 * Catalog recipes the viewer stages as their own selectable scene. Today only
 * the approved Officer light double (#652) is a finite series over two granted
 * singles; every ordinary move already owns its own scene (#666).
 */
const viewerSeriesRecipes: readonly string[] = ['light-double', 'slider-jab-pair-lr', 'slider-jab-pair-rl'];

/**
 * The Officer's finite light double (#652) is a catalog recipe over the two
 * standalone lights, not a move of its own, so its card reuses the approved
 * transition wording and the scene plays the recipe (#666).
 */
const officerDoubleCopy: MoveCopy = {
  label: 'Двойка лёгких (JJ)',
  command: '',
  use: 'Второе нажатие лёгкой кнопки после попавшего левого продолжает правой из достигнутой стойки: два контакта без паузы.',
  limit: 'Правая начинает из достигнутой стойки и не двигает тело; блок, промах и опоздавшее нажатие звено не начинают, третьего звена нет.',
};

const sliderPairCopy: Readonly<Record<string, MoveCopy>> = {
  'slider-jab-pair-lr': {
    label: 'Пара джебов: левый → правый',
    command: '',
    use: 'После попавшего левого второе нажатие Light продолжает правой: два контакта, затем прерываемый финиш двумя рогами в том же восстановлении.',
    limit: 'Оба джеба остаются на месте; блок, промах и опоздавшее нажатие звено не начинают, третьего удара нет.',
  },
  'slider-jab-pair-rl': {
    label: 'Пара джебов: правый → левый',
    command: '',
    use: 'После чередования рук первое нажатие начинает правый джеб; попавший правый продолжается левым тем же Light.',
    limit: 'Оба джеба остаются на месте; блок, промах и опоздавшее нажатие звено не начинают, третьего удара нет.',
  },
};

const seriesCopy = (id: string): MoveCopy => sliderPairCopy[id] ?? officerDoubleCopy;

/** Curated state labels of the two shipped characters; other fighters take the generic wording. */
const curatedStateLabels: Readonly<Record<string, Readonly<Partial<Record<string, string>>>>> = {
  boxer: {
    idle: 'Стойка', walkFwd: 'Ходьба вперёд', walkBack: 'Ходьба назад', blockStand: 'Блок стоя', blockCrouch: 'Низкий блок',
    crouch: 'Присяд', jump: 'Прыжок', dodge: 'Отскок', hurtLight: 'Получение лёгкого удара', hurtHeavy: 'Получение сильного удара',
    down: 'Падение и подъём', ko: 'Нокаут и завершение',
  },
  worker: {
    idle: 'Стойка', walkFwd: 'Подход (преследование)', walkBack: 'Отступление', guard: 'Блок лопатой', lowGuard: 'Низкий блок',
    hurtLight: 'Получение лёгкого удара', hurtHeavy: 'Получение сильного удара', launch: 'Подброс',
    down: 'Падение и подъём', ko: 'Нокаут и завершение',
  },
};

const genericStateLabels: Readonly<Record<string, string>> = {
  idle: 'Стойка', walkFwd: 'Ходьба вперёд', walkBack: 'Ходьба назад', blockStand: 'Блок стоя', blockCrouch: 'Низкий блок',
  guard: 'Блок', lowGuard: 'Низкий блок', crouch: 'Присяд', jump: 'Прыжок', dodge: 'Отскок',
  hurtLight: 'Получение лёгкого удара', hurtHeavy: 'Получение сильного удара', launch: 'Подброс',
  down: 'Падение и подъём', ko: 'Нокаут и завершение',
};

const curatedStatesNotes: Readonly<Record<string, string>> = {
  boxer: 'Прыжок и отскок есть; подброс Боксёру противник нанести не может, поэтому состояние не показано.',
  worker: 'Свободной ходьбы и прыжка у Рабочего нет: он держит позицию, подходит преследованием и отступает в тесноте. Присяд существует только как низкий блок.',
};

/**
 * The foreign move each reaction state is demonstrated with, per control
 * family. The move must be owned by the opposing seat's fighter, so the pair
 * always stages a legal attacker (#514).
 */
const foreignStateMoves: Readonly<Record<'boxer' | 'worker', Readonly<Partial<Record<string, Attack>>>>> = {
  boxer: { hurtLight: 'poke', hurtHeavy: 'thrust', down: 'sweep' },
  worker: { hurtLight: 'jab', hurtHeavy: 'heavy', launch: 'upper', down: 'crouchSweep' },
};

/** The foreign attack a reaction state is staged with, or null when the family demonstrates none. */
export function foreignMoveFor(stateId: string, family: 'boxer' | 'worker'): Attack | null {
  return foreignStateMoves[family][stateId] ?? null;
}

const attackAbilities = (grants: readonly VoluntaryAbility[]): Attack[] =>
  grants.filter((ability): ability is Attack => ability !== 'walk' && ability !== 'crouch' && ability !== 'block' &&
    ability !== 'jump' && ability !== 'dodge' && ability !== 'dash' && Object.hasOwn(moves, ability));

/** State ids the fighter's declaration supports, in catalog order. */
function stateIdsFor(descriptor: RegisteredFighter, family: 'boxer' | 'worker'): string[] {
  const posesArt = descriptor.art.reactions === 'poses';
  const ids = ['idle'];
  if (descriptor.grants.includes('walk') && descriptor.art.walk !== null) ids.push('walkFwd', 'walkBack');
  if (descriptor.grants.includes('block')) ids.push(...(family === 'boxer' ? ['blockStand', 'blockCrouch'] : ['guard', 'lowGuard']));
  if (descriptor.grants.includes('crouch')) ids.push('crouch');
  if (descriptor.grants.includes('jump')) ids.push('jump');
  if (descriptor.grants.includes('dodge')) ids.push('dodge');
  if (posesArt) {
    ids.push('hurtLight', 'hurtHeavy');
    if (family === 'worker') ids.push('launch');
    ids.push('down', 'ko');
  } else {
    // A declared reaction set rides the same demonstrations (#600): the hit
    // scenes need the hurt cel, the fall and KO scenes the fall and ground cels.
    const states = descriptor.art.states;
    if (states?.hurt !== undefined) ids.push('hurtLight', 'hurtHeavy');
    if (states?.falling !== undefined && states?.down !== undefined) ids.push('down', 'ko');
  }
  return ids;
}

/** One registered fighter becomes a viewer entry: label, matchup and every scene its declaration supports (#514). */
function characterCatalog(id: CharacterId, source: FighterRegistry): CharacterCatalog {
  const descriptor = source.descriptor(id);
  const family = descriptor.control;
  const matchup = buildMatchup(id, source);
  const partner = source.descriptor(matchup.partner);
  const outcomes: readonly OutcomeId[] = partner.grants.includes('block') ? ['hit', 'block', 'whiff'] : ['hit', 'whiff'];
  const owned = attackAbilities(descriptor.grants);
  const scenes: SceneMeta[] = [];
  for (const move of Object.keys(moves) as Attack[]) {
    if (!owned.includes(move)) continue;
    if (move === 'heavy') {
      const base = boxerCopy(move);
      const label = base?.label ?? genericMoveLabel(move);
      scenes.push(
        { id: 'heavy-left', label: `${label} · левая`, kind: 'attack', move, hand: 'left', group: 'Удары', outcomes },
        { id: 'heavy-right', label: `${label} · правая`, kind: 'attack', move, hand: 'right', group: 'Удары', outcomes },
      );
      continue;
    }
    const copy = family === 'worker' ? workerCopy[move] : boxerCopy(move);
    scenes.push({ id: move, label: copy?.label ?? genericMoveLabel(move), kind: 'attack', move, group: 'Удары', outcomes });
  }
  // A finite catalog recipe listed for the viewer becomes its own scene and
  // card, driven by the same plain presses as combat (#666): the Officer's light
  // double must not hide behind the standalone right card.
  for (const id of viewerSeriesRecipes) {
    const recipe = combatData.commands.combo.recipes.find(entry => entry.id === id);
    if (!recipe || recipe.moves.length < 2 || !recipe.moves.every(link => owned.includes(link))) continue;
    scenes.push({
      id: recipe.id, label: seriesCopy(recipe.id).label, kind: 'attack', move: recipe.moves[recipe.moves.length - 1],
      series: recipe.moves, group: 'Удары', outcomes,
    });
  }
  // The approved shepherd call (#569): the Officer's whole summon with its three
  // outcomes, staged through the real model like every move scene.
  if (descriptor.grants.includes('dogSummon')) {
    const label = guideEntryById('dogSummon')?.copy.ru.label ?? 'Вызов овчарки';
    scenes.push({ id: 'dogSummon', label, kind: 'summon', group: 'Удары', outcomes });
  }
  for (const stateId of stateIdsFor(descriptor, family)) {
    const label = curatedStateLabels[id]?.[stateId] ?? genericStateLabels[stateId] ?? stateId;
    scenes.push({ id: stateId, label, kind: 'state', group: 'Состояния', outcomes: [] });
  }
  const statesNote = curatedStatesNotes[id] ??
    'Состояния собираются из заявленных умений бойца: показано только то, что персонаж действительно умеет.';
  return { id, label: fighterName(id, source), scenes, statesNote, matchup, canvasPreviews: family === 'boxer' };
}

function buildMatchup(id: CharacterId, source: FighterRegistry): SceneMatchup {
  const actorSeat: Seat = source.descriptor(id).control === 'boxer' ? 'p1' : 'p2';
  const ownFamily = source.descriptor(id).control;
  const partner = source.ids.find(other => other !== id && source.descriptor(other).control !== ownFamily)
    ?? source.ids.find(other => other !== id) ?? id;
  return { actorSeat, partner };
}

/** A move without curated copy shows its registry id; today every shipped move carries copy. */
const genericMoveLabel = (move: Attack): string => move;

/** Catalogs derive once per registry; the declarations are immutable, so the derivation is stable. */
const catalogs = new WeakMap<FighterRegistry, CharacterCatalog[]>();

/** Every registered fighter in declaration order — the selector, deep links and the reference derive from this. */
export function viewerCharacters(source: FighterRegistry = FIGHTERS): CharacterCatalog[] {
  const cached = catalogs.get(source);
  if (cached) return cached;
  const built = source.ids.map(id => characterCatalog(id, source));
  catalogs.set(source, built);
  return built;
}

export function characterById(id: string, source: FighterRegistry = FIGHTERS): CharacterCatalog {
  const characters = viewerCharacters(source);
  return characters.find(character => character.id === id) ?? characters[0]!;
}
export function sceneById(character: CharacterCatalog, id: string): SceneMeta {
  return character.scenes.find(scene => scene.id === id) ?? character.scenes[0]!;
}
export function copyFor(character: CharacterCatalog, meta: SceneMeta): MoveCopy | null {
  if (meta.kind === 'summon') {
    const entry = guideEntryById('dogSummon');
    return entry ? toMoveCopy(guideCopy(entry, 'ru'), entry.steps) : null;
  }
  if (meta.kind !== 'attack' || !meta.move) return null;
  if (meta.series) return seriesCopy(meta.id);
  return (character.matchup.actorSeat === 'p2' ? workerCopy[meta.move] : boxerCopy(meta.move)) ?? null;
}
/** Истина, когда выбор исхода имеет смысл: у приёмов есть исходы, у состояний нет. */
export function supportsOutcome(meta: SceneMeta): boolean {
  return meta.kind === 'attack' || meta.kind === 'summon';
}

/**
 * The outcome to keep when the viewer leaves a scene and comes back.
 * A scene with no outcome controls keeps the previous choice. A scene that
 * lists outcomes keeps that choice only when it is one of its own outcomes.
 */
export function retainedOutcome(previous: OutcomeId, meta: SceneMeta): OutcomeId {
  if (!supportsOutcome(meta) || meta.outcomes.length === 0) return previous;
  return meta.outcomes.includes(previous) ? previous : meta.outcomes[0]!;
}
