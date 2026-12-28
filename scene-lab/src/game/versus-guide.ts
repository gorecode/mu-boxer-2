import type { PairDeviceId } from '../input/pair-seats.ts';
import { i18n } from '../i18n/index.ts';
import type { FighterRegistry } from '../fight/fighters.ts';
import {
  guideCopy,
  guideEntries,
  guideEntryById,
  keyboardLabels,
  padLabels,
  seriesRecipeMoves,
  type GuideButton,
  type GuideDirection,
  type GuideEntry,
  type GuideStep,
  type RecipeLabels,
} from '../fight/move-guide.ts';
import { TOUCH_BUTTON_KEYS, fighterTouchInputs } from '../fight/shell.ts';
import { keyboardButtonLabels, padButtonLabels } from './controls.ts';
import { settings } from './settings-store.ts';
import type { CharacterId, Seat } from '../fight/types.ts';

const blank = (label: string): GuideEntry['copy'] => ({
  ru: { label, use: '', limit: '' },
  en: { label, use: '', limit: '' },
});

/** The shared catalog's localized copy: the worker block and dash are the same moves. */
const sharedCopy = (id: string): GuideEntry['copy'] => guideEntryById(id)!.copy;

/**
 * Human Worker profile only: shovel and shaft, no Boxer kicks or specials.
 * Buttons are the shared four plus block; the label is the worker move.
 * The granted shot rides the shared catalog's card (#573): the grant filter
 * keeps it only for a seat that owns the move, so the Worker's own list
 * prunes it and the Officer's keeps exactly that one row.
 */
const workerEntries: readonly GuideEntry[] = [
  {
    id: 'angelikaNearPalm', group: 'punches', move: 'angelikaNearPalm', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Кыш!', use: 'Стоячий лёгкий шлапок-«Кыш!» ближней ладонью: видимое плечо подаётся вперёд с малым переносом веса, а дальняя рука встречно остаётся у груди; ладонь из ближнего рукава проходит поперёк груди — один близкий средний контакт.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с дальней рукой наотмашь «За дверь!»; блок, промах и прерывание связку не начинают.' },
      en: { label: 'Shoo!', use: 'A short standing light open-palm swat with the near hand: the visible shoulder turns forward with a small weight shift while the far hand counter-moves, and the palm crosses the chest from the near sleeve — one close standing mid contact.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. Alternates with the far-hand backhand «Out the door!»; a block, a whiff or an interrupt never starts a chain.' },
    },
  },
  {
    id: 'angelikaFarBackhand', group: 'punches', move: 'angelikaFarBackhand', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'За дверь!', use: 'Стоячий лёгкий удар дальней рукой наотмашь — «За дверь!»: дальний рукав проходит поперёк груди при явном встречном развороте корпуса, а ближняя рука остаётся у талии — одно короткое среднее касание на уровне груди.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с ближним шлапком «Кыш!»; блок, промах и прерывание связку не начинают.' },
      en: { label: 'Out the door!', use: 'A short standing light far-arm backhand — «out the door!» — sends the far sleeve across the front of the robe with a clear opposing torso turn while the near hand stays held back at the waist: one short chest-high standing mid contact.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. Alternates with the near-hand slap «Shoo!»; a block, a whiff or an interrupt never starts a chain.' },
    },
  },
  {
    id: 'banditNearStraight', group: 'punches', move: 'banditNearStraight', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Короткий прямой', use: 'Стоячий короткий прямой ближней рукой: рукав проходит поперёк груди у ближней стороны пиджака, кулак выходит вперёд на средней высоте, дальняя рука остаётся низко, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с ответным дальним прямым; блок, промах и прерывание связку не начинают.' },
      en: { label: 'Short Straight', use: 'A short standing straight with the near hand: the sleeve crosses the near side of the jacket, the fist reaches forward at mid height while the far hand stays low and the root stays planted.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. The near-hand straight alternates with the far-hand straight; a block, a whiff or an interrupt never starts a chain.' },
    },
  },
  {
    id: 'banditFarStraight', group: 'punches', move: 'banditFarStraight', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Ответный прямой', use: 'Стоячий прямой дальней рукой: дальнее плечо доворачивается к удару, рукав выходит вперёд на средней высоте, рука с кольцом остаётся у пиджака, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Чередуется с коротким прямым ближней рукой; блок, промах и прерывание связку не начинают.' },
      en: { label: 'Counter Straight', use: 'A standing far-hand straight: the far shoulder turns into the strike, the sleeve reaches forward at mid height while the ring hand stays close to the coat and the root stays planted.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. The far-hand straight alternates with the near-hand straight; a block, a whiff or an interrupt never starts a chain.' },
    },
  },
  {
    id: 'banditHeavyDrop', group: 'punches', move: 'banditHeavyDrop', steps: [{ button: 'heavy' }],
    copy: {
      ru: { label: 'Сверху вниз', use: 'Стоячий тяжёлый удар сверху вниз: плечи наклоняются за ударом, опорная нога остаётся на месте, рабочая рука опускается на средней высоте и пробивает один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Heavy; один контакт, без связки. Долгая подготовка и возврат держат обязательство дольше лёгких прямых, небольшой довод ограничен телом и краем арены; Heavy не двигает выбор стороны лёгкой руки.' },
      en: { label: 'Heavy Drop', use: 'A standing downward heavy: the shoulders tilt through the strike while the planted partner foot stays on the ground and the working arm drops at mid height for one blockable mid contact.', limit: 'Grounded and standing only, on the neutral Heavy press; one contact and no chain. The long preparation and recovery commit longer than the light straights, the small follow-through stays bounded by the body and the arena wall, and Heavy never moves the light-hand selection.' },
    },
  },
  {
    id: 'banditShoeNudge', group: 'kicks', move: 'banditShoeNudge', steps: [{ button: 'leadKick' }],
    copy: {
      ru: { label: 'Короткий удар ногой', use: 'Стоячий короткий удар ногой: поднятый ботинок выходит вперёд на низкой высоте корпуса, опорная нога остаётся на земле, корень на месте, и один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Lead Kick; один контакт, без шага и связки. Подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом.' },
      en: { label: 'Short Kick', use: 'A standing short kick: the raised shoe reaches forward at low-body height while the supporting sole stays grounded and the root stays planted for one blockable mid contact.', limit: 'Grounded and standing only, on the neutral Lead Kick press; one contact and no step or chain. The preparation and return stay inactive, and a crouch, guard or airborne press is refused.' },
    },
  },
  {
    id: 'banditShoePress', group: 'kicks', move: 'banditShoePress', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Тяжёлый удар ногой', use: 'Стоячий тяжёлый удар ногой: поднятое колено и высокий силуэт ботинка выносят носок вперёд на средней высоте, опорная нога остаётся на земле, корпус подаётся за ударом, и один блокируемый средний контакт.', limit: 'Только из стойки на земле по нейтральному Rear Kick; один контакт, без связки. Долгая подготовка и возврат отличают его от короткого Lead Kick, небольшой довод ограничен телом и краем арены; присед, блок и воздух отвечают отказом.' },
      en: { label: 'Heavy Kick', use: 'A standing heavy kick: the raised knee and high shoe silhouette drive the toe forward at mid height while the supporting sole stays grounded and the torso engages for one blockable mid contact.', limit: 'Grounded and standing only, on the neutral Rear Kick press; one contact and no chain. The long preparation and recovery distinguish it from the short Lead Kick, the small follow-through stays bounded by the body and the arena wall, and a crouch, guard or airborne press is refused.' },
    },
  },
  {
    id: 'angelikaRehearsalKick', group: 'kicks', move: 'angelikaRehearsalKick', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Раз, два!', use: 'Стоячий удар задней ногой из стойки: колено собирается в заметной подготовке, затем тапочка коротко выходит вперёд на высоте пояса и проводит один блокируемый средний контакт, пока передняя опорная тапочка держит пол, а корпус подаётся назад для противовеса.', limit: 'Только из стойки на земле по нейтральному Rear Kick; один контакт, без шага и связки. Подготовка и возврат не наносят урон, присед, блок, удержанные направления и воздух отвечают отказом; удар длиннее и тяжелее переднего и оставляет заметное восстановление.' },
      en: { label: 'One, Two!', use: 'A standing rear-leg kick: the knee chambers in a deliberate beat of preparation, then the slipper extends forward at waist height for one blockable mid contact while the front supporting slipper holds the floor and the torso counterbalances back.', limit: 'Grounded and standing only, on the neutral Rear Kick press; one contact and no step or chain. The preparation and return deal no damage, and a crouch, guard, held direction or airborne press is refused; the kick commits longer and heavier than the lead leg and leaves a readable recovery.' },
    },
  },
  {
    id: 'banditLowStraight', group: 'punches', move: 'banditLowStraight', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'Прямой из приседа', use: 'Прямой из приседа: дальняя рука выходит из согнутого корпуса вперёд на средней высоте, ближний кулак остаётся у пояса, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячее чередование лёгких рук не сдвигается.' },
      en: { label: 'Crouching Straight', use: 'A crouching straight: the far arm extends forward from the bent body at mid height while the near fist stays by the belt, both supports stay planted, and the return settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Light press; one contact and no step or chain. Either guard holds the mid band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, and the standing Light hand alternation stays untouched.' },
    },
  },
  {
    id: 'banditLowRising', group: 'punches', move: 'banditLowRising', steps: [{ hold: ['down'], button: 'heavy' }],
    copy: {
      ru: { label: 'Снизу вверх', use: 'Восходящий тяжёлый удар из приседа: колени остаются согнуты, кулак поднимается снизу вверх на средней высоте и проводит один блокируемый средний контакт, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Heavy. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячий нейтральный Heavy сохраняет свой маршрут.' },
      en: { label: 'Rising Heavy', use: 'A rising crouching heavy: the knees stay bent while the fist drives upward at mid height for one blockable mid contact, both supports stay planted, and the return settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Heavy press; one contact and no step or chain. Either guard holds the mid band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, and the neutral standing Heavy keeps its own route.' },
    },
  },
  {
    id: 'banditLowShoe', group: 'kicks', move: 'banditLowShoe', steps: [{ hold: ['down'], button: 'leadKick' }],
    copy: {
      ru: { label: 'Низкий удар ногой', use: 'Низкий удар ногой из приседа: рабочий ботинок выходит вперёд у самого пола, опорная нога и корень остаются на месте, корпус держит присед, и один блокируемый низкий контакт.', limit: 'Только с земли из приседа: вниз + Lead Kick. Один контакт, без шага и связки; низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячий Lead Kick сохраняет свой маршрут.' },
      en: { label: 'Low Kick', use: 'A crouching low kick: the working shoe extends forward near the floor while the supporting foot and root stay planted and the body holds the crouch for one blockable low contact.', limit: 'Grounded and crouched only, on the held Down + Lead Kick press; one contact and no step or chain. Only a crouching guard holds the low band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, and the standing Lead Kick keeps its own route.' },
    },
  },
  {
    id: 'banditLowSweep', group: 'kicks', move: 'banditLowSweep', steps: [{ hold: ['down'], button: 'rearKick' }],
    copy: {
      ru: { label: 'Подсечка', use: 'Подсечка из приседа задней ногой: рабочий силуэт подаётся вперёд вместе с выносом ноги у пола, корпус держит присед, и один блокируемый низкий контакт сбивает стоящую цель с ног.', limit: 'Только с земли из приседа: вниз + Rear Kick. Один контакт с обычным нокдауном и подъёмом, без связки; низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон, короткий довод ограничен телом и краем арены; стоячий Rear Kick сохраняет свой маршрут.' },
      en: { label: 'Sweep', use: 'A crouching rear-leg sweep: the body carries forward with the working leg at floor height while the body holds the crouch, and one blockable low contact knocks a standing target down.', limit: 'Grounded and crouched only, on the held Down + Rear Kick press; one contact with the ordinary knockdown and wake-up and no chain. Only a crouching guard holds the low band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, the short advance stays bounded by the body and the arena wall, and the standing Rear Kick keeps its own route.' },
    },
  },
  {
    id: 'banditBellyShove', group: 'punches', move: 'banditBellyShove', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }],
    copy: {
      ru: { label: 'Пузом вперёд', use: 'Бандит уходит в короткую подготовку, надув живот, и вкатывает корпус с животом вперёд маленьким шагом: рубашка живота наносит один блокируемый средний контакт, руки заведены назад и удар не обозначают.', limit: 'Только с земли из стойки: назад → вперёд + Light. Один контакт, без переноса сторон и нокдауна; чистое попадание даёт умеренную отдачу, блок — меньшую, короткий шаг останавливается телом соперника и стеной. Близкий замах прерываем, после промаха и блока остаётся окно для наказания, нейтральный Light сохраняет выбор обычной руки.' },
      en: { label: 'Belly Shove', use: 'Bandit plants and puffs up, then rolls his hips and shirted belly forward in a small step: the shirted belly lands one blockable mid contact while his hands stay back and never mark the hit.', limit: 'Grounded and standing only, on Back → Forward + Light. One contact, no crossing and no knockdown; a clean hit pushes moderately, guard pushes less, and the small step stops at body separation and the wall. The close startup is interruptible and a miss or block leaves a punish window; neutral Light keeps its ordinary hand selection.' },
    },
  },
  {
    id: 'banditSideThrow', group: 'punches', move: 'banditSideThrow', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'light' }],
    copy: {
      ru: { label: 'На другую сторону', use: 'Бандит раскрывает руки коротким замахом, ловит стоящую цель перед собой и перебрасывает её через себя на другую сторону: удержание привязано к кисти, урон проходит один раз в момент броска, а цель падает обычным нокдауном.', limit: 'Только с земли из стойки: вперёд → назад + Light. Ловит только наземную активную цель впереди и пробивает стоячий и низкий блок; шаг назад, воздух, нокдаун и раннее прерывание оставляют его в промахе. У стены, где не помещается честный перенос на другую сторону, бросок кладёт цель на своей стороне; после броска и промаха остаётся окно для ответа.' },
      en: { label: 'Side Throw', use: 'Bandit opens his arms in a short tell, catches a grounded opponent in front of him and throws them over to the other side: the hold follows the hand socket, damage lands once at the release, and the victim falls with an ordinary knockdown.', limit: 'Grounded and standing only: Forward → Back + Light. Catches only a grounded active opponent in front and beats held standing or low guard; a back step, airborne target, knockdown or early interrupt makes it miss. Near a wall where a fair side swap cannot fit, the throw lands the victim on the same side; a miss or resolved throw leaves a readable response window.' },
    },
  },
  {
    id: 'angelikaBackToMark', group: 'punches', move: 'angelikaBackToMark', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }],
    copy: {
      ru: { label: 'На своё место', use: 'Анжелика раскрывает две ладони неактивным приглашением, одним коротким окном ловит наземную активную цель перед собой сквозь любой удержанный блок, связывает обе фигуры через разворот и отпускает один раз лёгким уроном и коротким стоячим оглушением: цель оказывается на другой стороне, обе стороны разворачиваются в момент отпускания.', limit: 'Только с земли из стойки: вперёд → вперёд + Light. Ловит только наземную активную цель впереди; шаг назад, воздух, нокдаун, защита и раннее прерывание оставляют в промахе с видимыми раскрытыми ладонями. У стены, где не помещается честная смена сторон, отпускает на своей стороне в открытое место с понятным разворотом; урон проходит один раз, нокдауна и запуска нет, после отпускания управление возвращается сразу.' },
      en: { label: 'Back to Your Mark', use: 'Angelika opens two palms in an inactive invitation, takes a grounded active rival in front of her through either held guard in one short catch window, links both figures through the pivot and releases once with light damage and a brief standing stumble: the rival ends on the opposite side and both fighters update their facing at release.', limit: 'Grounded and standing only: Forward → Forward + Light. Catches only a grounded active rival in front; a back step, airborne target, knockdown, protection and early interrupt leave a visible hands-extended miss. Near a wall where a legal side swap cannot fit, the release stays on the same side in open space with readable facing; damage resolves once, there is no knockdown and no launcher, and control returns right after the release.' },
    },
  },
  {
    id: 'angelikaStarlight', group: 'punches', move: 'angelikaStarlight', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'rearKick' }],
    copy: {
      ru: { label: 'Звёздный выход', use: 'Анжелика берётся за лацканы, распахивает халат на непрозрачном поле звёзд и выпускает одну короткую вспышку вперёд: открытая цель в зоне вспышки получает временную слепоту без урона.', limit: 'Только с земли из стойки: назад → вперёд + Rear Kick. Вспышка бьёт один раз и только вперёд; законный блок в момент контакта даёт только визуальный ответ, цель вне зоны и позади не задевается. Замах прерываем, а перезарядка не даёт повторять вспышку без паузы.' },
      en: { label: 'Starlight Entrance', use: 'Angelika grips her lapels, opens the robe on an opaque field of stars and releases one short flash forward: an open target inside the flash volume is temporarily blinded and takes no damage.', limit: 'Grounded and standing only: Back → Forward + Rear Kick. The flash resolves once and only forward; a legal guard at contact takes the visual block response only, and a target outside the volume or behind her is untouched. The grip is interruptible and the reuse cooldown prevents back-to-back flashes.' },
    },
  },
  {
    id: 'angelikaLastDance', group: 'punches', move: 'angelikaLastDance', steps: [{ seq: [{ dir: 'down' }, { dir: 'back' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Последний танец', use: 'Анжелика посылает плеть низом, петля обхватывает ведущую лодыжку соперника и она тянет на себя: соперник теряет опору, падает на спину и остаётся на своей стороне.', limit: 'Только с земли из стойки: вниз → назад + Heavy. Полная история нажатий важнее простого «назад + Heavy». Ловит только наземную активную цель в зоне лодыжки впереди; низкий блок даёт обычный ответ без захвата, прыжок, нокдаун, защита и дальняя дистанция оставляют промах с наказываемым возвратом плети.' },
      en: { label: 'Last Dance', use: 'Angelika sends the whip out low, the loop closes around the rival\'s leading ankle and she pulls back: the rival loses their footing, falls on their back and stays on the same side.', limit: 'Grounded and standing only: Down → Back + Heavy. The complete history takes the press before the simple Back + Heavy binding. It catches only a grounded active rival in forward ankle range; a low guard gives the ordinary block answer without a latch, and a jump, a knockdown, protection or an out-of-range rival leaves a whiff with a punishable retract.' },
    },
  },
  {
    id: 'banditHeadlong', group: 'punches', move: 'banditHeadlong', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }],
    copy: {
      ru: { label: 'С разбега', use: 'Бандит собирается в наклоне и с разбега несётся вперёд по выбранному направлению на ограниченную дистанцию, а в конце бега бьёт один раз лбом: в подготовке и раннем беге зоны удара нет, бьёт только лоб на средней высоте.', limit: 'Только с земли из стойки: вперёд → вперёд + Heavy. Один контакт, без переноса сторон и нокдауна; чистое попадание отталкивает, стена или упор в тело останавливают бег в явное торможение. Блок или раннее прерывание гасят разбег и оставляют окно для наказания, нейтральный Heavy сохраняет удар сверху.' },
      en: { label: 'Running Headbutt', use: 'Bandit coils low and charges forward on his committed heading within a finite travel budget, then delivers one forehead headbutt at the end of the run: the load and early run have no hit zone, and only the forehead strikes at mid height.', limit: 'Grounded and standing only: Forward → Forward + Heavy. One contact, no crossing and no knockdown; a clean hit pushes away, and a wall or forced body separation stops the run into explicit braking recovery. A block or early interrupt kills momentum and opens a punish window; neutral Heavy keeps the overhead drop.' },
    },
  },
  {
    id: 'banditGroundWave', group: 'punches', move: 'banditGroundWave', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Взрывная волна', use: 'Бандит упирается обеими ногами и поднимает оба кулака над головой, затем бьёт ими в пол — когда кулаки касаются пола, вперёд по земле уходит одна низкая ударная волна.', limit: 'Только с земли из стойки: назад → вперёд + Heavy. Сами кулаки удара не дают: бьёт только одна волна, один раз. Низкую волну держит только присевший блок, стоячий блок её не держит; прыжок уходит над ней без урона. Прерывание до касания пола не выпускает волну, выпущенная волна живёт своё время даже если Бандита ударили, а нокаут и повтор её сбрасывают.' },
      en: { label: 'Ground Wave', use: 'Bandit plants both feet and raises both fists overhead, then slams them to the floor: once both knuckles touch floor, one low shockwave travels forward along the ground.', limit: 'Grounded and standing only: Back → Forward + Heavy. The fists themselves never strike: one wave deals a single contact. Only crouching low guard blocks the low wave, standing guard does not; jumping carries the target over it unharmed. Interrupting before floor contact prevents emission, an emitted wave finishes its own lifecycle even if Bandit is hit, and KO or retry clears it.' },
    },
  },
  {
    id: 'banditTumble', group: 'kicks', move: 'banditTumble', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Кувырком', use: 'Бандит группируется в плотный клубок, прокатывается вперёд через один оборот с неизменным масштабом и бьёт один раз корпусом по среднему уровню. На чистом попадании цель перелетает через него на другую сторону и падает с обычным нокдауном и естественным подъёмом.', limit: 'Только с земли из стойки: вперёд → вперёд + Lead Kick. Один контакт на кувырок, без связок и повторного удара на кадрах переката. Любой блок держит средний удар, останавливает перекат перед защитником и переводит в устойчивый присед-возврат с окном для ответа. Промах или прерывание не переносят никого; у стены без места для обоих приземлений остаётся обычный нокдаун на своей стороне.' },
      en: { label: 'Tumble', use: 'Bandit tucks into a tight ball, rolls forward through one full turn at unchanged scale and lands one mid body hit. On a clean hit the target flies over Bandit to the other side into ordinary knockdown and natural wake-up.', limit: 'Grounded and standing only: Forward → Forward + Lead Kick. One contact per roll: standard guard blocks the mid hit, stops the roll in front and opens a planted crouch recovery punish window. A whiff or interrupt never transfers either fighter; near a wall where both landing slots do not fit, a clean hit knocks down on the same side instead.' },
    },
  },
  {
    id: 'banditFloorTile', group: 'kicks', move: 'banditFloorTile', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'rearKick' }],
    copy: {
      ru: { label: 'Кусок пола', use: 'Бандит наклоняется к трещине в полу, вырывает и поднимает каменную плиту к запястьям, затем раскрывает пальцы и выпускает её вперёд по низкой дуге: плита летит неизменного размера и направления и наносит один средний контакт.', limit: 'Только с земли из стойки: назад → вперёд + Rear Kick. Сам подъём не бьёт: бьёт только выпущенная плита, один раз. Средний уровень держит любой обращённый блок (стоячий или присевший), а движение из-под дуги уводит от неё. Прерывание подъёма до открытых ладоней не выпускает плиту; одновременно у Бандита живёт не больше одной плиты, после блока остаётся читаемое окно для ответа, а нейтральный Rear Kick сохраняет обычный удар ногой.' },
      en: { label: 'Floor Slab', use: 'Bandit bends to a crack in the floor, rips out and lifts a stone slab to his wrists, then opens his fingers and releases it forward in a low arc: the slab keeps its dimensions and direction and lands one mid contact.', limit: 'Grounded and standing only: Back → Forward + Rear Kick. The lift itself never strikes: only the released slab deals one contact. Its mid level is held by any facing guard, standing or crouching, and movement out of its arc also beats it. Interrupting the lift before the open palms releases nothing; at most one slab of Bandit is live at once, a block leaves a readable response window, and neutral Rear Kick keeps its ordinary kick.' },
    },
  },
  {
    id: 'banditNineCan', group: 'punches', move: 'banditNineCan', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Красная девятка', use: 'Бандит достаёт из пиджака красную банку с девяткой, рвёт её зубами и опускает помятую банку: на кадре завершения разово восстанавливает 8% максимального здоровья (не выше максимума). Одна банка на раунд, заряд тратится при показе банки.', limit: 'Только с земли из стойки: вперёд → назад + Heavy, и только когда здоровье ниже максимума и банка ещё не потрачена — на полном здоровье приём отказывает без траты банки. Защиты во время банки нет: удар до кадра завершения прерывает приём без лечения, а показанная банка уже потрачена. Повтор в раунде невозможен; после Retry банка снова есть.' },
      en: { label: 'Red 9 Can', use: 'Bandit pulls a red can marked 9 from his jacket, tears it in a mouth gag and lowers the dented can: at the completion frame he recovers 8% of max health once, capped at max HP. One can charge per round, spent as soon as the can is revealed.', limit: 'Grounded and standing only: Forward → Back + Heavy, and only below max HP with an unspent charge — full HP refuses without spending it. No defensive coverage during the sequence: a hit before completion prevents healing while the revealed can stays spent. Cannot repeat within the round; Retry restores a fresh charge.' },
    },
  },
  {
    id: 'banditSkyBelly', group: 'kicks', move: 'banditSkyBelly', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'rearKick' }],
    copy: {
      ru: { label: 'Пузом с потолка', use: 'Бандит приседает и взмывает вверх целиком за край экрана, оставляя на полу светлую метку приземления, затем падает животом вниз на отмеченное место и бьёт один раз при приземлении.', limit: 'Только с земли из стойки: вперёд → назад + Rear Kick. Точка падения фиксируется при выходе из экрана и больше не двигается: уйти за пределы метки — главный ответ. Сверху бьёт только над землёй: её держит обычный стоячий блок, а присед под ударом не спасает. Подъём можно сбить ударом, на земле над экраном контакта нет, после посадки и блока остаётся ответное окно.' },
      en: { label: 'Sky Belly Drop', use: 'Bandit crouches and vaults completely above the top of the screen, leaving a bright floor marker at the landing spot, then drops belly-first onto that spot with one landing impact.', limit: 'Grounded and standing only: Forward → Back + Rear Kick. The landing X locks as the sprite exits and never moves afterwards: stepping outside the marker is the main answer. Standard standing guard blocks the overhead, while crouching guard fails. Takeoff is interruptible, the hidden phase has no contact, and landing or blocking leaves a punish window.' },
    },
  },
  {
    id: 'angelikaToeNudge', group: 'kicks', move: 'angelikaToeNudge', steps: [{ button: 'leadKick' }],
    copy: {
      ru: { label: 'Подвинься', use: 'Стоячий короткий толчок носком тапка: передний тапок выходит вперёд на высоте голени, задняя опора принимает вес, корень на месте, корпус чуть отдаётся назад, и один блокируемый низкий контакт.', limit: 'Только из стойки на земле по нейтральному Lead Kick; один контакт, без шага и связки. Низкую полосу держит только присевший блок, подготовка и возврат не наносят урон; присед, блок и воздух отвечают отказом.' },
      en: { label: 'Toe Nudge', use: 'A standing short slipper nudge: the leading slipper reaches forward at shin height while the rear slipper takes the weight and the root stays planted, the upper body recoils subtly, for one blockable low contact.', limit: 'Grounded and standing only, on the neutral Lead Kick press; one contact and no step or chain. Only a crouching guard holds the low band, the preparation and the return deal no damage, and a crouch, guard or airborne press is refused.' },
    },
  },
  {
    id: 'angelikaCrouchShoo', group: 'punches', move: 'angelikaCrouchShoo', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'Не мешай', use: 'Короткий толчок раскрытой ладонью из приседа: плечо и колени чуть подаются вперёд, свободная рука висит у опорного колена, обе стопы остаются на полу, а вытянутая ладонь встречает один блокируемый средний контакт перед ней; возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; нейтральный Light сохраняет свой стоячий маршрут.' },
      en: { label: 'Move Along', use: 'A short open-palm shove from the crouch: the shoulder and knees feed forward slightly while the other hand hangs by the supporting knee, both soles stay planted, and the outstretched palm meets one blockable mid contact in front of her; the return settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Light press; one contact and no step or chain. Either guard holds the mid band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, and the neutral Light keeps its standing route.' },
    },
  },
  {
    id: 'angelikaCrouchElbow', group: 'punches', move: 'angelikaCrouchElbow', steps: [{ hold: ['down'], button: 'heavy' }],
    copy: {
      ru: { label: 'В очередь', use: 'Восходящий локоть из приседа: согнутая рука выбрасывается вверх перед ней через приоткрываемое плечо с небольшим раскрутом веса, опорные стопы и корень остаются на месте, и внешняя точка локтя встречает один блокируемый средний контакт, а вторая рука остаётся ниже удара; возврат ложится обратно в глубокий присед.', limit: 'Только с земли из приседа: вниз + Heavy. Один контакт, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; нейтральный Heavy сохраняет свой стоячий маршрут, и Heavy не двигает выбор стороны лёгкой руки.' },
      en: { label: 'To the Queue', use: "A rising elbow from the crouch: the folded arm swings up in front of her through an opening shoulder with a slight uncoiling of the weight, the planted soles and root stay in place, and the elbow's outer point meets one blockable mid contact while the other hand stays below the attack; the return settles back into the deep crouch.", limit: 'Grounded and crouched only, on the held Down + Heavy press; one contact and no step or chain. Either guard holds the mid band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, the neutral Heavy keeps its standing shoulder bump route, and Heavy never moves the standing Light side selection.' },
    },
  },
  {
    id: 'angelikaCrouchSlipNudge', group: 'kicks', move: 'angelikaCrouchSlipNudge', steps: [{ hold: ['down'], button: 'leadKick' }],
    copy: {
      ru: { label: 'Ноги убери', use: 'Короткий тычок носком тапка из приседа: рабочий тапок сдвигается вперёд у самого пола, видимый задний тапок остаётся на земле и держит вес, корпус подаётся вперёд, а один блокируемый низкий контакт приходится на носок перед ней; возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Lead Kick. Один контакт, без шага, подсечки и связки. Низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; стоячий Lead Kick сохраняет свой маршрут.' },
      en: { label: 'Move Your Legs', use: 'A short slipper flick from the crouch: the working slipper nudges forward near the floor while the visible rear slipper stays planted and takes the weight, the upper body counters, and one blockable low contact lands on the toe in front of her; the return settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Lead Kick press; one contact and no step, sweep or chain. Only a crouching guard holds the low band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, and the standing Lead Kick keeps its own route.' },
    },
  },
  {
    id: 'angelikaCrouchSweep', group: 'kicks', move: 'angelikaCrouchSweep', steps: [{ hold: ['down'], button: 'rearKick' }],
    copy: {
      ru: { label: 'Сцена закрыта', use: 'Медленная низкая подсечка задней ногой из приседа: передняя нога принимает вес, корпус скручивается на заднюю опору, задний тапок проходит у самого пола и возвращается обратно, и один низкий контакт сбивает стоящую цель с ног обычным нокдауном; опора остаётся под согнутым коленом, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Rear Kick. Один контакт, без шага и связки. Низкую полосу держит только присевший блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон; нейтральный Rear Kick пока отвечает отказом, и kick-кнопка не двигает выбор стороны лёгкой руки.' },
      en: { label: 'Scene Closed', use: 'A slow low rear-leg sweep from the crouch: the leading leg takes her weight while the torso twists over the rear support, the rear slipper passes near the floor and returns, and one low contact takes a standing target down with the ordinary knockdown; the support stays under the folded knee and the return settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Rear Kick press; one contact and no step or chain. Only a crouching guard holds the low band, the crouch never releases before the recovery ends, the preparation and the return deal no damage, the neutral Rear Kick is refused for now, and the kick button never moves the standing Light side selection.' },
    },
  },
  {
    id: 'angelikaOverheadCrack', group: 'punches', move: 'angelikaOverheadCrack', steps: [{ button: 'heavy' }],
    copy: {
      ru: { label: 'Хлопок сверху', use: 'Стоячий тяжёлый хлопок плетью сверху: передняя нога ставится чуть дальше, рукоять поднимается за голову, и плеть постоянной длины ведёт высокую дугу и щёлкает кончиком по верхней линии соперника, а задняя опора остаётся на месте.', limit: 'Только из стойки на земле по нейтральному Heavy; один контакт кончиком, без шага и связки. Кончик активен один раз на щелчке; промах и блок оставляют наказуемое восстановление, а присевшая цель ниже полосы кончика не задевается.' },
      en: { label: 'Overhead Crack', use: 'A standing heavy whip crack from above: the lead foot plants slightly farther forward, the handle rises behind her head, and the fixed-length lash sweeps a high arc and cracks at the rival\'s upper line while the rear support stays planted.', limit: 'Grounded and standing only, on the neutral Heavy press; one tip contact, no step and no chain. The tip is active once at the crack; a whiff or a block leaves a punishable recovery, and a crouching target below the tip band is never touched.' },
    },
  },
  {
    id: 'angelikaHotSet', group: 'kicks', move: 'angelikaHotSet', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Горячая укладка', use: 'Стоячий спецприём «Горячая укладка»: Анжелика переносит вес назад, из её локонов показываются острые кончики, затем короткий кивок головой выпускает веер из двенадцати отдельных шипов вперёд на средней высоте. Каждый шип — самостоятельный снаряд со своими зарегистрированными размерами, направлением и траекторией.', limit: 'Только с земли из стойки: назад → вперёд + Lead Kick. Читаемая подготовка и выпуск прерываются ударом до выпуска; стоячий блок удерживает отдельные шипы, а присед под полным веером на верной дистанции избегает урона, низкий блок также держит средний веер. Каждый шип даёт не больше одного попадания или блока и исчезает независимо у стены или по времени жизни, пока остальные продолжают лететь; короткое оглушение оставляет окно для ответа.' },
      en: { label: 'Hot Set', use: 'A standing special: Angelika shifts her weight back, sharp points appear among her curls, then a short head flick fires a high fan of twelve individual spikes forward at medium range. Each spike is an independent projectile with its registered size, heading and trajectory.', limit: 'Grounded and standing only, on the relative Back → Forward + Lead Kick chord. The readable reveal and release are interruptible before the launch; a standing guard blocks the individual spikes, or a crouch under the complete fan at the right spacing avoids damage, and either guard holds the mid band. Each spike resolves at most one hit or block and expires independently at the wall or after its finite lifetime while the others keep flying; the short hitstun leaves a response window.' },
    },
  },
  {
    id: 'angelikaLashBackhand', group: 'punches', move: 'angelikaLashBackhand', steps: [{ hold: ['back'], button: 'heavy' }],
    copy: {
      ru: { label: 'Наотмашь', use: 'Стоячий тяжёлый удар плетью наотмашь: рукоять уходит к бедру, плечи разворачиваются в загрузку, а рука проходит вперёд на уровне пояса и плеть постоянной длины догоняет её и щёлкает кончиком по корпусу соперника; обе опоры остаются на месте.', limit: 'Только из стойки на земле по назад + Heavy; один контакт кончиком по линии корпуса, без шага и связки. Кончик активен один раз на щелчке и неактивен в отдаче; промах и блок оставляют наказуемое восстановление, присед, блок, вперёд и воздух отвечают отказом.' },
      en: { label: 'Lash Backhand', use: "A standing heavy whip backhand across the torso: the handle draws to the hip, the shoulders turn into the load, and the hand passes forward at waist height while the fixed-length lash catches up and cracks the tip across the rival's torso; both supports stay planted.", limit: 'Grounded and standing only, on Back + Heavy; one tip contact on the body line, no step and no chain. The tip is active once at the crack and inert during recoil; a whiff or a block leaves a punishable recovery, and crouch, guard, forward or air presses are refused.' },
    },
  },
  {
    id: 'angelikaStartAgain', group: 'punches', move: 'angelikaStartAgain', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Сначала', use: 'Фирменный спецприём Анжелики: после видимой ладони «стоп» она делает один короткий шаг назад в загрузку, затем возвращается одним обязательным шагом вперёд с одним блокируемым средним контактом открытой ладони. Короткий джеб проходит мимо на отступе, пока настоящий корень и обычная геометрия тела уводят её назад.', limit: 'Только с земли из стойки по назад → вперёд + Heavy; один контакт, без переноса стороны и нокдауна. Во время отступа и входа она уязвима для достающей длинной атаки, а промах или блок оставляют заметный интервал для ответа. Нейтральный Heavy сохраняет «Мы закрыты!», вниз + Heavy — восходящий локоть, а чередование лёгкой руки не меняется.' },
      en: { label: 'Take It from the Top', use: 'Angelika\'s signature special: after a visible stop palm she takes one short backward step into a load, then returns with one committed forward step and one blockable mid open-palm contact. A short jab misses on the retreat because her real root and ordinary hurt geometry move back.', limit: 'Grounded standing stance only on Back → Forward + Heavy; one contact, no side swap and no knockdown. Longer reachable attacks interrupt throughout retreat and entry, and a whiff or block leaves a readable, usable response interval. Neutral Heavy keeps We Are Closed!, Down + Heavy keeps the rising elbow, and light-hand alternation is unchanged.' },
    },
  },
  {
    id: 'grandmaDoublePalm', group: 'punches', move: 'grandmaDoublePalm', steps: [{ button: 'heavy' }],
    copy: {
      ru: { label: 'Я занимала', use: 'Стоячий тяжёлый удар двумя раскрытыми ладонями: обе руки открываются вместе, корпус подаётся вперёд с заметным наклоном и маленьким шагом веса, дальняя ладонь достаёт дальше ближней.', limit: 'Только из стойки на земле по нейтральному Heavy; обе ладони — один контакт, блок или промах. Долгая подготовка и возврат держат обязательство дольше лёгкой ладони; Heavy не двигает выбор стороны лёгкой руки.' },
      en: { label: 'I Was Here First', use: 'A standing heavy with both palms opening together: the body leans in with a small committed weight shift while the far palm reaches past the near one.', limit: 'Grounded and standing only, on the neutral Heavy press; both palms are one contact, block or whiff. The long preparation and return commit longer than the light palm; Heavy never moves the light-hand selection.' },
    },
  },
  {
    id: 'grandmaNearPalm', group: 'punches', move: 'grandmaNearPalm', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Тише', use: 'Стоячий лёгкий шлапок ближней рукой: рукав проходит поперёк перед пальто на самой близкой дистанции, дальняя рука остаётся внизу, корень на месте.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Пока дальняя ладонь не установлена, установленная ближняя сторона повторяется; блок, промах и прерывание связку не начинают.' },
      en: { label: 'Quiet', use: 'A standing light palm with the near hand: the sleeve crosses in front of the coat at point-blank range while the far hand stays low and the root stays planted.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. Until the far-hand palm is installed, the eligible near side repeats; a block, a whiff or an interrupt never starts a chain.' },
    },
  },
  {
    id: 'sliderJabLeft', group: 'punches', move: 'sliderJabLeft', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Левый джеб рогами', use: 'Стоячий короткий джеб дальней левой рукой: корпус чуть поворачивается, контакт приходится в голову на ближней дистанции.', limit: 'Только из стойки на земле по нейтральному Light; один контакт, без шага. Следующее изолированное нажатие чередует руку. Блок, промах и прерывание связку не начинают.' },
      en: { label: 'Left Rock-Horns Jab', use: 'A short standing jab with the far left hand: the torso turns slightly and the contact meets the head at close range.', limit: 'Grounded and standing only, on the neutral Light press; one contact and no step. The next isolated press alternates the hand. A block, a whiff or an interrupt never starts the chain.' },
    },
  },
  {
    id: 'sliderJabRight', group: 'punches', move: 'sliderJabRight', steps: [{ button: 'light' }, { button: 'light' }],
    copy: {
      ru: { label: 'Правый джеб рогами', use: 'Стоячий короткий джеб ближней правой рукой через грудь. После попавшего левого второе нажатие Light продолжает правой; после восстановления левого то же нажатие начинает правый одиночный джеб.', limit: 'Только из стойки на земле; один контакт, без шага. Связка требует попадания первой руки. Третьего удара нет, после пары руки снова чередуются с левой.' },
      en: { label: 'Right Rock-Horns Jab', use: 'A short standing jab with the near right hand across the chest. After a landed left, the second Light press continues with the right; after the left recovers, the same press starts a standalone right jab.', limit: 'Grounded and standing only; one contact and no step. The chain needs the first hand to hit. There is no third strike, and after the pair the hands alternate from the left again.' },
    },
  },
  {
    id: 'sliderEncore', group: 'punches', move: 'sliderEncore', steps: [{ button: 'heavy' }],
    copy: {
      ru: { label: 'На бис', use: 'Стоячий тяжёлый удар двумя ладонями: короткое слушающее замахивание, подшаг вперёд и одновременный контакт обеих ладоней — верхняя в голову, нижняя в корпус; корень доезжает до нарисованного шага и остаётся на нём.', limit: 'Только из стойки на земле по нейтральному Heavy; одна зона на две ладони — один исход на приём. Блок стоя держит его, присед уходит из-под полосы; шаг ограничен телом и краем арены, промах оставляет долгое читаемое восстановление.' },
      en: { label: 'Encore («Na Bis»)', use: 'A standing heavy blow with both palms: a short listening windup, a committed step forward and one simultaneous double-palm contact — the high palm meets the head, the low one the chest; the root travels the drawn step and stays there.', limit: 'Grounded and standing only, on the neutral Heavy press; one zone for both palms — one outcome per attack. A standing guard holds it and a crouch slips under the band; the step stays bounded by the body and the arena wall, and a whiff leaves a long readable recovery.' },
    },
  },
  {
    id: 'sliderCrouchJab', group: 'punches', move: 'sliderCrouchJab', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'Джеб рогами из приседа', use: 'Из приседа правая рука выбрасывает прямой джеб «козой»: обе опоры стоят на месте, рога проходят по линии груди цели; возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Один контакт на рогах, без шага; блок стоя держит его, а присевшая цель ниже рогов уходит из-под удара. Подготовка и возврат неактивны, присед не отпускается.' },
      en: { label: 'Crouching Rock-Horns Jab', use: 'From the crouch the right arm throws a straight rock-horns jab: both supports stay planted and the horns pass through the target\'s chest line before the recovery settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Light press; one horn contact and no step. A standing guard holds it, while a crouched target below the horn line ducks under it. The windup and the recovery stay inactive, and the crouch is never released.' },
    },
  },
  {
    id: 'sliderScream', group: 'punches', move: 'sliderScream', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Кошмар Нормисы', use: 'Стоячий крик-спешиал: открытая грудь с рогами на вдохе, затем крик вперёд с руками, отведёнными назад — от рта расходятся три растущие дуги звука, собранные из перевёрнутых крестов.', limit: 'Только из стойки на земле: назад → вперёд + Heavy. Одна волна — один исход на цель: чистое попадание даёт короткий стоячий шат, блок стоя держит его, присед уходит под полосу. Замах прерывается уроном, промах и ближний блок оставляют наказуемое восстановление, и второй крик не зацикливает тот же шат.' },
      en: { label: 'Normie Nightmare', use: 'A standing scream special: the open-chest rock-horns inhale, then the forward scream with both arms thrown back — three growing sound-wave arcs made of upside-down crosses spread out from the mouth.', limit: 'Grounded and standing only: back → forward + Heavy. One wave resolves one outcome per target: a clean hit staggers the standing defender briefly, a standing guard holds it and a crouch slips under the band. The windup is interrupted by damage, a whiff or a nearby block leaves the punishable recovery, and a second scream cannot loop the same stagger.' },
    },
  },
  {
    id: 'sliderKneeSlide', group: 'kicks', move: 'sliderKneeSlide', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Под колено', use: 'Стоячий подкат на обоих наколенниках: ведущая подушка бьёт низко, при чистом попадании цель перелетает через скользящего и падает сзади. Искры идут с обеих скользящих подушек.', limit: 'Только из стойки на земле: назад → вперёд + передняя нога. Один низкий контакт, один перелёт. Низкий блок, промах и прерывание до контакта стороны не меняют. После подъёма можно развернуться и скользить обратно.' },
      en: { label: 'Underfoot', use: 'A standing slide on both kneepads: the leading pad hits low, and a clean hit sends the opponent over the moving Slider to land behind him. Sparks trail from both scraping pads.', limit: 'Grounded and standing only: Back → Forward + Lead Kick. One low contact and one transfer. A low block, a whiff or an interrupt before contact leaves the sides intact. After wake-up the Slider can turn and slide back.' },
    },
  },
  {
    id: 'sliderManeWindmill', group: 'punches', move: 'sliderManeWindmill', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }],
    copy: {
      ru: { label: 'Вертушка гривой', use: 'Стоячая серия хедбэнгов: Slider упирается ладонями в бёдра и три раза прокручивает голову, и на каждом переднем взмахе вытянутая грива бьёт вперёд. Наклоны, отмахи и финальный спад неактивны, ботинки стоят на месте.', limit: 'Только из стойки на земле: вперёд ×2 + Heavy. Три отдельных средних контакта — свой взмах, свой блок, свой промах; первый промах или блок не отменяет следующие окна. Хитстун короче шага серии, поэтому попавший взмах не запирает защиту до следующего, а промах всей серии оставляет долгое наказуемое восстановление.' },
      en: { label: 'Mane Windmill', use: 'A standing headbang series: the Slider braces his hands on his thighs and circles his head three times, and the extended mane lashes forward on every forward swing. The downward passes, the backswings and the final settle stay inactive, and the boots stay planted.', limit: 'Grounded and standing only: forward ×2 + Heavy. Three separate mid strikes — one lash, one block or miss each; a missed or guarded early swing leaves the following windows live. The hitstun stays shorter than the lash spacing, so a landed swing never locks the guard through the next one, and a fully whiffed series leaves a long punishable recovery.' },
    },
  },
  {
    id: 'sliderHairWhirl', group: 'punches', move: 'sliderHairWhirl', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Раскрутка', use: 'Стоячий захват волосами: прядь вытягивается вперёд, смыкается на плечах цели и одним рывком раскручивает её на месте. Волосы возвращаются, а цель остаётся без управления до конца конечного вращения.', limit: 'Только из стойки на земле: вперёд → назад + Heavy. Один стоячий контакт, один рывок, без смены сторон. Блок, промах, присед и прерывание до контакта захват не начинают.' },
      en: { label: 'Hair Whirl', use: 'A standing hair grab: the lock extends forward, closes around the opponent\'s shoulders and one yank sets them spinning in place. The hair retracts and the opponent stays unable to act until the finite spin ends.', limit: 'Grounded and standing only: Forward → Back + Heavy. One standing contact, one yank and no side exchange. A guard, a whiff, a crouch or an interrupt before contact never starts the grab.' },
    },
  },
  {
    id: 'sliderKnee', group: 'kicks', move: 'sliderKnee', steps: [{ button: 'leadKick' }],
    copy: {
      ru: { label: 'Колено с места', use: 'Стоячее колено на ближней дистанции: короткая подготовка-присед, подъём переднего колена к корпусу цели и опускание обратно в стойку; опорная нога остаётся на месте.', limit: 'Только из стойки на земле по нейтральному передней-ноге; одно колено — один исход на приём. Блок стоя держит его, присед уходит из-под полосы; подготовка и опускание неактивны, промах оставляет короткое восстановление.' },
      en: { label: 'Standing Knee', use: 'A close-range standing knee: a short dip preparation, the front knee raised into the target\'s chest line and a lowering back into the stance while the supporting boot stays planted.', limit: 'Grounded and standing only, on the neutral Lead Kick press; one knee — one outcome per attack. A standing guard holds it and a crouch slips under the band. The preparation and the lowering stay inactive, and a whiff leaves a short recovery.' },
    },
  },
  {
    id: 'sliderKneeJump', group: 'kicks', move: 'sliderKneeJump', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Колено в прыжке', use: 'Прыжковое колено: короткая подготовка-присед, отрыв и короткая дуга вперёд с одним контактом колена в воздухе у вершины дуги, затем отдельный кадр приземления.', limit: 'Только из стойки на земле по нейтральному задней-ноге; одно колено в воздухе — один исход на приём, без расширения обычного прыжка. Блок стоя держит контактную полосу, присед уходит из-под неё; промах приземляется и оставляет восстановление с окном для ответа. Стены и тела ограничивают дугу.' },
      en: { label: 'Jumping Knee', use: 'A jumping knee: a short dip preparation, the takeoff and a short forward arc with one airborne knee contact near the arc peak, followed by a distinct landing.', limit: 'Grounded and standing only, on the neutral Rear Kick press; one airborne knee — one outcome per attack, and the ordinary jump grant stays untouched. A standing guard holds the contact band and a crouch slips under it; a clean whiff lands and leaves a recovery with room to answer. Walls and bodies bound the arc.' },
    },
  },
  {
    id: 'sliderDoublePlunge', group: 'kicks', move: 'sliderDoublePlunge', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Двойной удар сверху', use: 'Стоячий прыжковый спешиал: подготовка на земле, взлёт, прицел обоими кинжалами обратным хватом в полёте и одновременный удар двумя руками, пока обе подошвы ещё в воздухе. Руки возвращаются, и приземление идёт отдельно без удара.', limit: 'Только из стойки на земле: вперёд → вперёд + передняя нога. Один воздушный контакт, один исход на цель. Блок стоя держит удар; подготовка, прицел и приземление неактивны. Назад → вперёд остаётся Под колено.' },
      en: { label: 'Double Plunge', use: 'A standing airborne special: the Slider prepares on the ground, takes off, aims both reverse-grip daggers in flight and thrusts with both hands together while both boots are still clear of the floor. The arms retract and the landing is a separate harmless plant.', limit: 'Grounded and standing only: Forward → Forward + Lead Kick. One airborne contact and one outcome per target. A standing guard holds the thrust; preparation, aiming and the landing stay inactive. Back → Forward still routes Underfoot.' },
    },
  },
  { id: 'lightLeft', group: 'punches', move: 'lightLeft', steps: [{ button: 'light' }], copy: blank('lightLeft') },
  { id: 'lightRight', group: 'punches', move: 'lightRight', steps: [{ button: 'light' }, { button: 'light' }], copy: blank('lightRight') },
  { id: 'officerLeadKick', group: 'punches', move: 'officerLeadKick', steps: [{ button: 'leadKick' }], copy: blank('officerLeadKick') },
  { id: 'officerCrouchPunch', group: 'punches', move: 'officerCrouchPunch', steps: [{ hold: ['down'], button: 'light' }], copy: blank('officerCrouchPunch') },
  { id: 'officerSweep', group: 'punches', move: 'officerSweep', steps: [{ hold: ['down', 'back'], button: 'leadKick' }], copy: blank('officerSweep') },
  { id: 'poke', group: 'punches', move: 'poke', steps: [{ button: 'light' }], copy: blank('poke') },
  { id: 'shove', group: 'punches', move: 'shove', steps: [{ button: 'heavy' }], copy: blank('shove') },
  { id: 'baton', group: 'punches', move: 'baton', steps: [{ button: 'heavy' }], copy: blank('baton') },
  { id: 'batonUpper', group: 'punches', move: 'batonUpper', steps: [{ hold: ['down'], button: 'heavy' }], copy: blank('batonUpper') },
  { id: 'batonUpperStand', group: 'punches', move: 'batonUpperStand', steps: [{ hold: ['up'], button: 'light' }], copy: blank('batonUpperStand') },
  { id: 'batonLunge', group: 'punches', move: 'batonLunge', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }], copy: blank('batonLunge') },
  {
    id: 'folder', group: 'punches', move: 'folder', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }],
    copy: {
      ru: { label: 'Дело закрыто', use: 'Папка летит вперёд по высокой линии и достаёт стоящего на средней дистанции; листы разлетаются на контакте.', limit: 'Одна живая папка на место: присевший уходит из-под линии, встречный стоячий блок принимает удар без урона. Патроны и вызов собаки не расходуются.' },
      en: { label: 'Case Closed', use: 'The folder flies forward on a high line and reaches a standing target at medium range; the papers scatter at contact.', limit: 'One live folder per seat: a crouching target slips below the line and a facing standing guard takes it without health damage. Cartridges and the dog cadence stay untouched.' },
    },
  },
  { id: 'officerCrouchKick', group: 'punches', move: 'officerCrouchKick', steps: [{ hold: ['down'], button: 'leadKick' }], copy: blank('officerCrouchKick') },
  { id: 'animatorCrouchKick', group: 'kicks', move: 'animatorCrouchKick', steps: [{ hold: ['down'], button: 'leadKick' }], copy: blank('animatorCrouchKick') },
  {
    id: 'animatorHighKick', group: 'kicks', move: 'animatorHighKick', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Высокий удар двумя ногами', use: 'Встань и ударь обеими ногами в голову с дистанции.', limit: 'Под ударом можно присесть. Промах оставляет время для ответа.' },
      en: { label: 'Two-foot high kick', use: 'From standing, kick high with both feet at range.', limit: 'The opponent can duck under the kick and punish a miss.' },
    },
  },
  { id: 'animatorAirWheel', group: 'kicks', move: 'animatorAirWheel', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }], copy: blank('animatorAirWheel') },
  { id: 'animatorClawPounce', group: 'punches', move: 'animatorClawPounce', steps: [{ hold: ['up'], button: 'light' }], copy: blank('animatorClawPounce') },
  {
    id: 'animatorEdgeReturn', group: 'punches', move: 'animatorEdgeReturn', steps: [{ hold: ['forward'], button: 'heavy' }],
    copy: {
      ru: { label: 'Прыжок за спину', use: 'Аниматор прыгает за экран в сторону, куда смотрит противник, и возвращается с противоположного края за его спину с занесёнными лапами; ближний контакт бьёт один раз, без контакта удар ставится на приземлении.', limit: 'Стартует с земли из стойки или приседа, пока посадка за спиной цели остаётся в стенах: из центра арены и из угла. Поворот противника посреди прыжка превращает удар в промах. Обычные блок, прерывание и наказание после посадки работают как у всех приёмов.' },
      en: { label: 'Edge Return Claw Jump', use: 'The Animator jumps off-screen toward the edge the opponent is looking at and returns from the opposite edge behind their back with both paws raised; one close contact commits the strike, and with no contact it swings once on the landing.', limit: 'Starts from the ground in stance or crouch whenever the landing behind the target stays inside the walls, including the open arena and the corner. An opponent turning mid-jump turns the strike into a whiff. Ordinary guard, interruption and the punishable landing all apply.' },
    },
  },
  {
    id: 'animatorHopDart', group: 'kicks', move: 'animatorHopDart', steps: [{ hold: ['down', 'forward'], button: 'rearKick' }],
    copy: {
      ru: { label: 'Бросок вперёд с укусом', use: 'Из приседа Аниматор прыгает низко вперёд по широкой дуге и у края смыкает пасть на корпусе цели: дальний укус закрывает горизонтальную дистанцию, после укуса Аниматор приземляется в присед.', limit: 'Только с земли из приседа: вниз + вперёд + задняя нога. Одна зона смыкания у самого края дуги, один исход на приём; присед под прыжком уходит из-под укуса, блок стоя держит его. Стены и тела ограничивают прыжок, подготовка и возврат не наносят урон.' },
      en: { label: 'Forward Dart Bite', use: 'From the crouch the Animator hops low and wide across the gap and closes his jaw on the target\'s body near the arc\'s far end: the long bite covers the horizontal distance, and the hop lands back in the crouch.', limit: 'Grounded and crouched only: Down + Forward + Rear Kick. One closing zone near the arc\'s end, one resolution per bite; a crouching target slips under the jump and a standing guard holds it. Walls and bodies cap the hop, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'animatorHopRise', group: 'kicks', move: 'animatorHopRise', steps: [{ hold: ['down'], button: 'rearKick' }],
    copy: {
      ru: { label: 'Укус на подъёме', use: 'Из приседа Аниматор прыгает круто вверх и смыкает пасть ещё на подъёме, в высокой полосе: укус достаёт голову стоящей цели, после контакта прыжок продолжает подъём к высшей точке и обычный спуск.', limit: 'Только с земли из приседа при нейтральных направлениях: вниз + задняя нога. Одна зона смыкания на подъёме, один исход на приём; присед уходит из-под высокой полосы, блок стоя держит укус. Горизонтальный проезд меньше, чем у броска вперёд.' },
      en: { label: 'Rising Snap Bite', use: 'From the crouch the Animator hops steeply upward and snaps his jaw shut while still rising, in the higher band: the bite reaches a standing target\'s head, and after the contact the hop continues its climb to the apex and the ordinary descent.', limit: 'Grounded and crouched only, with the directions neutral: Down + Rear Kick. One closing zone on the ascent, one resolution per bite; a crouching target slips under the higher band and a standing guard holds it. The horizontal travel stays shorter than the forward dart.' },
    },
  },
  { id: 'animatorLightLeft', group: 'punches', move: 'animatorLightLeft', steps: [{ button: 'heavy' }], copy: blank('animatorLightLeft') },
  { id: 'animatorLightRight', group: 'punches', move: 'animatorLightRight', steps: [{ button: 'heavy' }, { button: 'heavy' }], copy: blank('animatorLightRight') },
  {
    id: 'grandmaFarPalm', group: 'punches', move: 'grandmaFarPalm', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Я сказала', use: 'Стоячая ладонь дальней руки: противоположное плечо подаётся вперёд, раскрытая ладонь читается в силуэте, ближняя рука остаётся у пальто, обе опоры стоят на месте.', limit: 'Только с земли из стойки по нейтральному Light; одна ладонь — один исход на приём, без шага и связки. Блок стоя держит удар, подготовка и возврат не наносят урон.' },
      en: { label: 'I Said So', use: 'A standing far-hand palm: the opposite shoulder feeds forward, the open palm reads in silhouette, the near hand stays by the coat, and both supports stay planted.', limit: 'Grounded and standing only, on the neutral Light press; one palm, one resolution per move, with no step and no links. A standing guard holds it and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'grandmaScuff', group: 'kicks', move: 'grandmaScuff', steps: [{ button: 'leadKick' }],
    copy: {
      ru: { label: 'За черту', use: 'Короткий носок по полу: поднятая стопа проходит низко вперёд у самой земли, опорная нога и корень остаются на месте, возврат поднимает подготовку и отпускает носок обратно в стойку.', limit: 'Только с земли из стойки по нейтральному передней-ноге; один носок — один исход на приём, без шага и связки. Низкую полосу держит только присевший блок, подготовка и возврат не наносят урон.' },
      en: { label: 'Behind the Line', use: 'A short shoe scuff near the floor: the lifted foot sweeps low forward at floor level, the supporting foot and the root stay planted, and the return lifts the preparation and lowers the shoe back into the stance.', limit: 'Grounded and standing only, on the neutral Lead Kick press; one scuff, one resolution per move, with no step and no links. Only a crouching guard holds the low band, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'grandmaBoot', group: 'kicks', move: 'grandmaBoot', steps: [{ button: 'rearKick' }],
    copy: {
      ru: { label: 'Освободите проход', use: 'Стоячий удар задней ногой: поднятый ботинок читается выше пояса, корпус подаётся за ним небольшим проводом, опорный ботинок и корень остаются на месте, возврат поднимает подготовку и ставит ботинок обратно в стойку.', limit: 'Только с земли из стойки по нейтральному задней-ноге; один ботинок — один исход на приём, без шага и связки. Среднюю полосу держит блок стоя, подготовка и возврат не наносят урон; восстановление дольше носка «За черту».' },
      en: { label: 'Clear the Way', use: 'A standing rear-foot kick: the raised boot reads above the belt with a small body follow-through behind it, the supporting boot and the root stay planted, and the return lifts the preparation and plants the boot back into the stance.', limit: 'Grounded and standing only, on the neutral Rear Kick press; one boot, one resolution per move, with no step and no links. A standing guard holds the mid band, and the preparation and the recovery deal no damage; the recovery outlasts the Behind the Line scuff.' },
    },
  },
  {
    id: 'grandmaLowPalm', group: 'punches', move: 'grandmaLowPalm', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'Подвиньтесь', use: 'Короткая ладонь из приседа: бабушка подаётся вперёд из приседа и выталкивает раскрытую ладонь на высоте колена цели, обе опоры стоят на месте, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Light. Одна ладонь — один исход на приём, без шага и связки. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
      en: { label: 'Move Over', use: 'A short crouching palm: Grandma feeds forward out of the crouch and shoves the open palm at the target\'s knee height, both supports stay planted, and the recovery settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Light press; one palm, one resolution per move, with no step and no links. Either guard holds the mid band, the crouch never releases before the recovery ends, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'grandmaLowNudge', group: 'kicks', move: 'grandmaLowNudge', steps: [{ hold: ['down'], button: 'leadKick' }],
    copy: {
      ru: { label: 'Ногу уберите', use: 'Короткий пинок из приседа: бабушка поднимает задний ботинок под полой пальто и толкает его вперёд на высоте подъёма, опорная нога и корень остаются на месте, возврат ставит ботинок обратно в присед.', limit: 'Только с земли из приседа: вниз + Lead Kick. Один пинок — один исход на приём, без шага и связки. Низкую полосу держит присед, как у носка «За черту», присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
      en: { label: 'Move Your Foot', use: 'A short crouching kick: Grandma lifts her rear boot under the coat hem and nudges it forward at instep height, the supporting foot and the root stay planted, and the return plants the boot back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Lead Kick press; one nudge, one resolution per move, with no step and no links. A crouching guard holds the low band like the Behind the Line scuff, the crouch never releases before the recovery ends, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'grandmaLowRise', group: 'punches', move: 'grandmaLowRise', steps: [{ hold: ['down'], button: 'heavy' }],
    copy: {
      ru: { label: 'Кто последний?', use: 'Восходящая ладонь из приседа: бабушка поднимается из приседа и выталкивает раскрытую ладонь вверх перед собой, обе стопы остаются на полу, наклон читается до самого контакта, возврат ложится обратно в присед.', limit: 'Только с земли из приседа: вниз + Heavy. Одна ладонь — один исход на приём, без шага и связки, цель не подбрасывается. Среднюю полосу держит любой блок, присед не отпускается до конца возврата, подготовка и возврат не наносят урон.' },
      en: { label: 'Who Is Last?', use: 'A rising crouching palm: Grandma rises out of the crouch and shoves the open palm upward in front of her, both soles stay on the floor, the bend stays visible through the contact, and the recovery settles back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Heavy press; one palm, one resolution per move, with no step, no links and no launch. Either guard holds the mid band, the crouch never releases before the recovery ends, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'grandmaQueue', group: 'punches', move: 'grandmaQueue', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }],
    copy: {
      ru: { label: 'Здесь очередь', use: 'Бабушка подзывает очередь: показывает рукой, и на полу перед ней загорается разметка, а затем короткий комический барьер очереди. Один блокируемый импульс отталкивания, затем он исчезает.', limit: 'Только с земли из стойки: вперёд → вперёд + Heavy. Один барьер — один исход на приём; жест каста сам не наносит урона. Среднюю полосу держит любой блок, за краем арены или по времени барьер исчезает.' },
      en: { label: 'The Queue Starts Here', use: 'Grandma beckons the queue: she points her hand, and a floor mark appears in front of her, then a short comic queue barrier lights up. One blockable repulsion pulse, then it fades.', limit: 'Grounded and standing only, on the Forward → Forward + Heavy chord; one barrier, one resolution per cast; the cast itself deals no damage. Either guard holds the mid band, and the barrier fades at the arena edge or by its own time.' },
    },
  },
  {
    id: 'grandmaUmbrellaPop', group: 'punches', move: 'grandmaUmbrellaPop', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'light' }],
    copy: {
      ru: { label: 'Раскрыть зонт', use: 'Бабушка держит сложенный зонт прямо перед собой на высоте груди и раскрывает купол вперёд через пространство перед собой: один короткий блокируемый средний импульс с отталкиванием и заметным складыванием зонта обратно.', limit: 'Только с земли из стойки: вперёд → назад + Light. Один контакт на раскрытие, без замаха по воздуху, боковой волны, оставшегося барьера или отражения снарядов. Среднюю полосу держит любой блок; после раскрытия зонт складывается, оставляя окно для ответа.' },
      en: { label: 'Umbrella Pop', use: 'Grandma holds the closed umbrella straight ahead at chest height and opens the canopy sideways through the space immediately in front of her: one short blockable mid pulse with push and a clear fold-away recovery.', limit: 'Grounded and standing only, on the relative Forward → Back + Light chord. One contact per opening, with no anti-air-only targeting, lateral wave, lingering barrier or projectile reflection. Either guard holds the mid band, and after the bloom the umbrella folds away leaving a punish window.' },
    },
  },
  {
    id: 'grandmaUmbrellaPoke', group: 'punches', move: 'grandmaUmbrellaPoke', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Укол зонтом', use: 'Стоячий спецприём «Укол зонтом»: бабушка поднимает сложенный зонт, делает подшаг и выносит остриё вперёд на средней высоте — один блокируемый средний контакт остриём.', limit: 'Только с земли из стойки: назад → вперёд + Lead Kick. Один контакт на выпад; древко за остриём не бьёт, среднюю полосу держит любой блок. Промах оставляет заметное восстановление, а тот же зонт недоступен, пока занят другим приёмом с зонтом.' },
      en: { label: 'Umbrella Poke', use: 'A standing special: Grandma raises the closed umbrella, steps in and extends its tip forward at mid height for one blockable mid contact with the tip only.', limit: 'Grounded and standing only, on the relative Back → Forward + Lead Kick chord. One contact per thrust; the shaft behind the tip does not hit and either guard holds the mid band. A whiff leaves a readable recovery, and the single umbrella is unavailable while away on another umbrella action.' },
    },
  },
  {
    id: 'grandmaUmbrellaFlight', group: 'punches', move: 'grandmaUmbrellaFlight', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'rearKick' }],
    copy: {
      ru: { label: 'Перелёт на зонте', use: 'Бабушка раскрывает зонт над головой и взлетает, держась за ручку: в ограниченном полёте направления выбирают точку на арене по горизонтали и высоте, в том числе за спиной соперника. Отпускание задней кнопки, удерживаемой с взлёта, или предел времени опускает её на текущее место; полёт не наносит урона.', limit: 'Только с земли из стойки: вперёд → назад + Rear Kick. Старт и приземление уязвимы, зонт один и недоступен, пока занят другим приёмом с зонтом; после посадки и складывания управление возвращается, включая Талон №111 в сторону соперника. Короткое нажатие пролетает весь ограниченный полёт, удержание Rear Kick со взлёта и отпускание сажает раньше.' },
      en: { label: 'Umbrella Flight', use: 'Grandma opens the umbrella above her head and lifts off while visibly holding its handle: during the bounded flight the directions choose a horizontal and vertical point in the arena, including behind the rival. Releasing the Rear Kick command held since lift-off or reaching the airtime cap lowers her at the current horizontal destination; the flight deals no contact damage.', limit: 'Grounded and standing only, on the relative Forward → Back + Rear Kick chord. Startup and landing are vulnerable, and the one owned umbrella is unavailable to the other umbrella moves while away; after landing and folding, control returns, including Ticket No. 111 facing the rival. A quick tap flies the full bounded airtime; holding Rear Kick past lift-off and releasing lands her early.' },
    },
  },
  {
    id: 'grandmaUmbrellaBoomerang', group: 'punches', move: 'grandmaUmbrellaBoomerang', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'rearKick' }],
    copy: {
      ru: { label: 'Зонт-бумеранг', use: 'Стоячий спецприём «Зонт-бумеранг»: бабушка замахивается и бросает сложенный зонт по пологой дуге вперёд; зонт разворачивается в высшей обратной дуге и возвращается к её руке. Вылет и возврат дают по одному читаемому блокируемому контакту, а сама бабушка может идти после восстановления броска.', limit: 'Только с земли из стойки: назад → вперёд + Rear Kick. Пока зонт летит, остальные приёмы с зонтом недоступны; каждый отрезок даёт не больше одного контакта, обратная дуга выше и читается заранее, а возврат ловит зонт в руку.' },
      en: { label: 'Umbrella Boomerang', use: 'A standing special: Grandma winds up and throws the folded umbrella along a shallow outbound arc; it reverses on a visibly higher return path and comes back to her hand. Outbound and inbound each offer one readable blockable contact, and Grandma can move again after the release recovery.', limit: 'Grounded and standing only, on the relative Back → Forward + Rear Kick chord. While the umbrella flies the other umbrella moves are unavailable; each leg lands at most one contact, the higher return lane is readable before it reaches the target, and the route catches the umbrella back in her hand.' },
    },
  },
  {
    id: 'grandmaTrolleyRide', group: 'kicks', move: 'grandmaTrolleyRide', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }],
    copy: {
      ru: { label: 'Наезд на тележке', use: 'Бабушка выкатывает клетчатую тележку, встаёт на подножку и едет на ней вперёд: обе ноги на платформе, низкий передний контакт тележкой сбивает стоящую цель с ног обычным нокдауном.', limit: 'Только с земли из стойки: вперёд → вперёд + Lead Kick. Один контакт; езда останавливается на контакте, низком блоке, стене или пределе разгона, затем бабушка сходит с тележки с заметным восстановлением.' },
      en: { label: 'Trolley Ride', use: 'Grandma draws her tartan trolley, steps onto the chassis and rides it forward: both feet on the deck and one low front contact with the cart trips a standing target into the ordinary knockdown.', limit: 'Grounded and standing only, on the relative Forward → Forward + Lead Kick chord. One contact; the ride stops on contact, low guard, wall or its travel cap, then Grandma steps off with a readable recovery.' },
    },
  },
  {
    id: 'grandmaTrolleyWrap', group: 'punches', move: 'grandmaTrolleyWrap', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Тележка кругом', use: 'Бабушка двумя руками толкает клетчатую тележку вперёд: тележка едет по полу, проходит или задевает цель, полностью уходит за дальний край экрана и после заметной паузы выезжает с противоположного края по той же линии. Бабушка ловит её рядом с собой; управление возвращается после толчка, а занятая тележка блокирует оба приёма с ней.', limit: 'Только с земли из стойки: назад → вперёд + Heavy. Один низкий контакт на выезде, его держит присевший блок; попадание или блок не обрывают маршрут, обратный путь безвреден. Тележка недоступна, пока не вернётся или не истечёт время.' },
      en: { label: 'Trolley Wrap', use: 'Grandma pushes her tartan trolley free with both hands: it rolls along the floor on its bearing, passes or contacts the target, exits fully at the far screen edge and after a readable delay rolls in from the opposite edge on the same bearing. She catches it near herself; control returns after the push while the busy trolley blocks both trolley moves until it is back.', limit: 'Grounded and standing only, on the relative Back → Forward + Heavy chord. One low outbound contact, answered by a crouching low guard; hit or guard never cuts the route short and the return is harmless. The shared trolley is unavailable until it returns or safely expires.' },
    },
  },
  {
    id: 'grandmaTicket', group: 'punches', move: 'grandmaTicket', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }],
    copy: {
      ru: { label: 'Талон №111', use: 'Бабушка подзывает к себе: подносит ладонь к лицу и показывает пальцем, и на высоте указки появляется талон с номером 111, который летит почти горизонтально до цели или до края арены.', limit: 'Только с земли из стойки: назад → вперёд + Light. Один талон — один исход на приём; жест каста сам не наносит урона. Талон читается на средней полосе, его держит блок, за краем арены или по времени он исчезает.' },
      en: { label: 'Ticket No. 111', use: 'Grandma beckons: she raises her hand to her face and points, and at the pointing height a comic ticket marked 111 appears and flies nearly horizontally until it reaches the target or the arena edge.', limit: 'Grounded and standing only, on the relative Back → Forward + Light chord; the cast itself deals no damage. One ticket, one resolution per projectile: a crouching guard holds the mid band, and the flight expires at the arena edge or by its own time.' },
    },
  },
  {
    id: 'grandmaStoolBackflip', group: 'punches', move: 'grandmaStoolBackflip', steps: [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'heavy' }],
    copy: {
      ru: { label: 'Табуретка и сальто', use: 'Бабушка ставит табуретку, запрыгивает на неё обеими ногами и с места сальто назад выбивает её вперёд: кувыркающаяся табуретка летит по короткой низкой дуге, а сам сальто урона не наносит.', limit: 'Только с земли из стойки: вперёд → назад + Heavy. Табуретка — один блокируемый снаряд с одним исходом; перед выпуском прерывание убирает табуретку без выстрела, приземление оставляет наказуемый возврат, нейтральный Heavy и «Здесь очередь» сохраняют свои команды.' },
      en: { label: 'Stool Backflip', use: 'Grandma places a short stool, hops onto it with both feet on the seat and kicks it forward as she backflips away: the tumbling stool flies on a short low arc as one projectile while the backward flip itself deals no damage.', limit: 'Grounded and standing only, on the relative Forward → Back + Heavy chord. The stool is one blockable projectile with one outcome; an interruption before launch removes it without a throw, landing leaves punishable recovery, and neutral Heavy and The Queue Starts Here keep their own commands.' },
    },
  },
  {
    id: 'grandmaLowTumble', group: 'punches', move: 'grandmaLowTumble', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }],
    copy: {
      ru: { label: 'Кувырок под ноги', use: 'Низкий кувырок вперёд под ударом: бабушка приседает, отталкивается носками и складывается в плотный клубок, прокатываясь на одном обороте по полу под высокой дугой к ногам противника. Один низкий контакт сбивает с ног, после чего она разворачивается в короткое восстановление на своей стороне.', limit: 'Только с земли из стойки: вперёд → вперёд + Light. Один блокируемый низкий контакт на кувырок: его держит только присевший блок, высокие удары проходят над клубком, а низкие и достающие средние останавливают. Без неуязвимости и без перехода на другую сторону; после контакта или промаха следует наказуемое восстановление.' },
      en: { label: 'Low Tumble', use: 'A low forward somersault under the strike: Grandma crouches, pushes off her toes into a tight ball and rolls along the floor through one progressive turn beneath high strikes to the opponent\'s feet. One low contact knocks down, then she uncoils into a short recovery on her own side.', limit: 'Grounded and standing only, on the relative Forward → Forward + Light chord. One blockable low contact per roll: only a crouching guard holds it, high geometry passes over the curled ball, and lows and reaching mids can stop it. No invulnerability and no side transfer; contact, block or whiff all leave punishable recovery.' },
    },
  },
  {
    id: 'grandmaLowSweep', group: 'kicks', move: 'grandmaLowSweep', steps: [{ hold: ['down'], button: 'rearKick' }],
    copy: {
      ru: { label: 'В хвост', use: 'Подсечка из приседа: бабушка подаётся всем корпусом вперёд и проносит поднятую стопу низко над полом перед собой, наклон читается до контакта, возврат поднимает подготовку и ставит стопу обратно в присед.', limit: 'Только с земли из приседа: вниз + Rear Kick. Одна подсечка — один исход на приём; короткий провод корпуса объявлен, без связки. Низкую полосу держит только присевший блок, чистое попадание сбивает с ног, промах и блок оставляют позицию и окно для ответа, подготовка и возврат не наносят урон.' },
      en: { label: 'To the Back', use: 'A crouching sweep: Grandma feeds her whole body forward and carries the raised foot low over the floor in front of her, the bend stays visible through the contact, and the recovery lifts the preparation and settles the foot back into the crouch.', limit: 'Grounded and crouched only, on the held Down + Rear Kick press; one sweep, one resolution per move, with the declared short body shift and no links. Only a crouching guard holds the low band, a clean hit takes the ordinary knockdown, a whiff or a blocked contact keeps the position and leaves the punish window, and the preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'animatorStandingBite', group: 'punches', move: 'animatorStandingBite', steps: [{ button: 'light' }],
    copy: {
      ru: { label: 'Укус стоя', use: 'Аниматор раскрывает пасть и смыкает её на корпусе стоящей цели: короткий укус в верхнюю часть тела без шага.', limit: 'Только с земли из стойки по нейтральному Light; один контакт на смыкание, присевший уходит из-под укуса, стоячий блок держит его. Подготовка и возврат не наносят урон.' },
      en: { label: 'Standing Bite', use: 'The Animator opens his jaw and snaps it shut on a standing target\'s body: a short bite into the upper body with no step.', limit: 'Grounded and standing only, on the neutral Light press; one contact per snap, a crouching target slips under it and a standing guard holds it. The preparation and the recovery deal no damage.' },
    },
  },
  {
    id: 'animatorCrouchingBite', group: 'punches', move: 'animatorCrouchingBite', steps: [{ hold: ['down'], button: 'light' }],
    copy: {
      ru: { label: 'Укус из приседа', use: 'Из приседа Аниматор раскрывает пасть и смыкает её низко, на высоте голени: укус достаёт и стоящего, и присевшего.', limit: 'Только с земли из приседа: вниз + Light. Низкий укус держит только присевший блок, стоячий блок его не останавливает; присед не отпускается до конца возврата.' },
      en: { label: 'Crouching Bite', use: 'From the crouch the Animator opens his jaw and snaps it shut low, at shin height: the bite reaches a standing and a crouching target alike.', limit: 'Grounded and crouched only: Down + Light. Only a crouching guard holds the low bite and a standing guard does not stop it; the crouch stays held through the whole recovery.' },
    },
  },
  {
    id: 'animatorBrickPocket', group: 'punches', move: 'animatorBrickPocket', steps: [{ hold: ['back'], button: 'heavy' }],
    copy: {
      ru: { label: 'Бросок кирпича', use: 'Аниматор достаёт кирпич из кармана и бросает его по долгой пологой дуге в голову стоящей цели; в полёте кирпич не следит за противником.', limit: 'Один живой кирпич на место и перезарядка после выпуска: присевший уходит из-под дуги, встречный блок принимает бросок без урона. Свинцованная подготовка прерывается уроном или станом.' },
      en: { label: 'Brick Toss', use: 'The Animator digs one brick out of his pocket and throws it along a long shallow arc into a standing target\'s head; the brick never tracks its target in flight.', limit: 'One live brick per seat with a reuse wait after the release: a crouching target slips under the arc and a facing guard takes the throw without health damage. The staged windup is removed by a hit or a stun.' },
    },
  },
  { id: 'officerRearKick', group: 'kicks', move: 'officerRearKick', steps: [{ button: 'rearKick' }], copy: blank('officerRearKick') },
  { id: 'lowHigh', group: 'punches', move: 'lowHigh', steps: [{ hold: ['down'], button: 'heavy' }], copy: blank('lowHigh') },
  { id: 'thrust', group: 'punches', move: 'thrust', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }], copy: blank('thrust') },
  { id: 'dirtFlick', group: 'punches', move: 'dirtFlick', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }], copy: blank('dirtFlick') },
  { id: 'spin', group: 'punches', move: 'spin', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }], copy: blank('spin') },
  { id: 'sweep', group: 'punches', move: 'sweep', steps: [{ button: 'leadKick' }], copy: blank('sweep') },
  { id: 'overhead', group: 'punches', move: 'overhead', steps: [{ button: 'rearKick' }], copy: blank('overhead') },
  guideEntryById('shot')!,
  guideEntryById('shotDown')!,
  guideEntryById('dogSummon')!,
  { id: 'block', group: 'defense', alternatives: true, steps: [{ button: 'block' }, { hold: ['down'], button: 'block' }], copy: sharedCopy('block') },
  { id: 'dash', group: 'defense', steps: [{ hold: ['forward'], button: 'dodge' }], copy: sharedCopy('dash') },
];

/**
 * Pause reference for the fighter on that seat, derived from capabilities
 * (#512): the recipe book follows the seat's declared control path, and the
 * fighter's grants keep exactly the rows they own. A fighter with no attack
 * grants keeps no move rows and no series cards — an idle-only fighter shows
 * a valid empty repertoire, no borrowed entries (#580). The granted shot card
 * is the worker catalog's own row: the Officer's seat keeps it, the Worker's
 * prunes it (#573). The seat resolves
 * through the registry the host supplies: the resolved matchup of the live
 * match answers for its fighters (#715), and an id
 * the registry does not declare stays the named error.
 */
export function versusGuideEntries(character: CharacterId, source: FighterRegistry): readonly GuideEntry[] {
  const fighter = source.descriptor(character);
  const grants = new Set<string>(fighter.grants);
  return (fighter.control === 'worker' ? workerEntries : guideEntries).filter(entry => {
    if (entry.move) return grants.has(entry.move);
    if (entry.id === 'block') return grants.has('block');
    if (entry.id === 'dash') return grants.has('dash');
    if (entry.id === 'dogSummon') return grants.has('dogSummon');
    // A series card teaches a boxer combination: it stays only while the
    // fighter grants every attack the recipe executes (#580).
    const recipe = seriesRecipeMoves[entry.id];
    return !!recipe && recipe.every(move => grants.has(move));
  });
}

/** The panel label keys of one fighter's buttons: an i18n key of the shared touch vocabulary. */
type TouchButtonKey = typeof TOUCH_BUTTON_KEYS[keyof typeof TOUCH_BUTTON_KEYS][GuideButton];

/**
 * The two leg buttons print `NAME · keycap` on the panel; the guide command
 * quotes the bare name, so the label part before the keycap separator is what
 * both render (#463).
 */
const panelButtonName = (key: TouchButtonKey): string => i18n.t(key).split(' · ')[0]!;

/**
 * Label-key row of one fighter: the shared vocabulary names the shipping ids;
 * a registered fighter without its own row prints the labels of its declared
 * control path (#580), and the shared Boxer core stays the last resort.
 */
const touchKeys = (character: CharacterId, source: FighterRegistry): typeof TOUCH_BUTTON_KEYS[keyof typeof TOUCH_BUTTON_KEYS] => {
  const own = TOUCH_BUTTON_KEYS[character as keyof typeof TOUCH_BUTTON_KEYS];
  if (own) return own;
  const control = source.has(character) ? source.descriptor(character).control : 'boxer';
  return TOUCH_BUTTON_KEYS[control];
};

/** Touch button names of one fighter: the active panel's own labels (#463). */
const touchLabels = (character: CharacterId, facing: 1 | -1, source: FighterRegistry): RecipeLabels => {
  const keys = touchKeys(character, source);
  return {
    directions: keyboardLabels(facing).directions,
    buttons: {
      light: i18n.t(keys.light),
      heavy: i18n.t(keys.heavy),
      block: i18n.t(keys.block),
      dodge: i18n.t(keys.dodge),
      leadKick: panelButtonName(keys.leadKick),
      rearKick: panelButtonName(keys.rearKick),
    },
  };
};

/**
 * Labels of the device that currently owns the seat: a pad prints the seat's
 * saved pad profile, the touch panel prints the panel's own button names for
 * the fighter sitting in the seat, and a keyboard seat prints its saved
 * profile's primary keycaps (the empty seat shows its keyboard group). Every
 * call reads the live settings snapshot, so a rebind reaches the pause
 * reference at the next render. The seated fighter resolves through
 * the registry the host's resolved matchup supplies (#580, #715).
 */
export function versusRecipeLabels(device: PairDeviceId | null, seat: Seat, facing: 1 | -1, character: CharacterId, source: FighterRegistry): RecipeLabels {
  if (device?.kind === 'pad') return padLabels(facing, padButtonLabels(settings().controls.gamepad[seat]));
  if (device?.kind === 'touch') return touchLabels(character, facing, source);
  const profile = settings().controls.keyboard[seat];
  return keyboardLabels(facing, keyboardButtonLabels(profile));
}

function stepText(step: GuideStep, labels: RecipeLabels, facing: 1 | -1): string {
  const parts: string[] = [];
  if (step.hold?.length) parts.push(step.hold.map(dir => labels.directions[dir](facing)).join(' + '));
  if (step.seq?.length) parts.push(step.seq.map(tap => labels.directions[tap.dir](facing) + (tap.taps === 2 ? ' ×2' : '')).join(' › '));
  if (step.button) parts.push(labels.buttons[step.button]);
  return parts.join(' + ');
}

/**
 * The direct button name of the panel row that owns one (#573, #522): the name
 * part of the panel label, the way the leg buttons print in a guide command.
 */
const shotButtonName = (key: 'hud:touch.officerShot' | 'hud:touch.officerShotDown'): string => i18n.t(key).split(' · ')[0]!;

export function versusCommand(entry: GuideEntry, device: PairDeviceId | null, seat: Seat, facing: 1 | -1, character: CharacterId, source: FighterRegistry): string {
  // A touch panel with the direct Shot buttons (#573, #522) fires each granted
  // aim on that tap alone: the guide quotes the button, not the keyboard chord.
  if (device?.kind === 'touch' && (entry.move === 'shot' || entry.move === 'shotDown') &&
    fighterTouchInputs(character, source).includes(entry.move)) {
    return shotButtonName(entry.move === 'shot' ? 'hud:touch.officerShot' : 'hud:touch.officerShotDown');
  }
  // The touch panel's direct dog button (#569) sends the call on that tap alone.
  if (device?.kind === 'touch' && entry.id === 'dogSummon' && fighterTouchInputs(character, source).includes('dogSummon')) {
    return i18n.t('hud:touch.officerDog').split(' · ')[0]!;
  }
  const labels = versusRecipeLabels(device, seat, facing, character, source);
  return entry.steps.map(step => stepText(step, labels, facing)).join(entry.alternatives ? ' / ' : ' → ');
}

/**
 * Row label of the pause reference: attack moves print their hud name, the
 * composition cards (series, block, dash) print the shared catalog's localized
 * name — the story guide's wording — so the dash is not the block label.
 */
export function versusEntryName(entry: GuideEntry, language: string): string {
  return entry.move ? i18n.t(`hud:moves.${entry.move}`) : guideCopy(entry, language).label;
}

/**
 * The live state one guide row resolves against (#723): the seated fighter of
 * that seat, the device that currently owns it, the fighter's facing and the
 * resolved registry — read at the same moment the active controls are.
 */
export interface GuideRowContext {
  readonly seat: Seat;
  readonly device: PairDeviceId | null;
  readonly facing: 1 | -1;
  readonly character: CharacterId;
  readonly registry: FighterRegistry;
  readonly language: string;
}

/** One projected guide row: the localized name, the device command and the row's touch group. */
export interface GuideRow {
  readonly entry: GuideEntry;
  readonly name: string;
  readonly command: string;
  /**
   * Touch panel actions the row's command needs available at the same time
   * (#723): held and tapped directions map to their panel buttons — a relative
   * forward or back needs both side buttons — and a direct shot, down shot or
   * shepherd call quotes that button alone. The group is the touch panel's own
   * vocabulary for this fighter, whatever device the seat currently uses;
   * panel layout consumers compose the groups from these (#726).
   */
  readonly touchActions: readonly string[];
}

/** Panel actions of one command direction; the relative pair needs both sides. */
const directionActions: Record<GuideDirection, readonly string[]> = {
  forward: ['left', 'right'],
  back: ['left', 'right'],
  up: ['up'],
  down: ['down'],
};

/**
 * The touch actions one row needs together, read from the same steps the
 * command formats: the vocabulary is the panel's own semantic inputs, so a
 * layout consumer composes the group without re-parsing the printed command.
 */
export function rowTouchActions(entry: GuideEntry, character: CharacterId, source: FighterRegistry): readonly string[] {
  const inputs = fighterTouchInputs(character, source);
  // A direct touch command replaces the chord: the row needs that button alone.
  if (entry.move === 'shot' && inputs.includes('shot')) return ['shot'];
  if (entry.move === 'shotDown' && inputs.includes('shotDown')) return ['shotDown'];
  if (entry.id === 'dogSummon' && inputs.includes('dogSummon')) return ['dogSummon'];
  const actions = new Set<string>();
  for (const step of entry.steps) {
    for (const dir of step.hold ?? []) for (const action of directionActions[dir]) actions.add(action);
    for (const tap of step.seq ?? []) for (const action of directionActions[tap.dir]) actions.add(action);
    if (step.button) actions.add(step.button);
  }
  return [...actions];
}

/**
 * One guide row projected from the same resolved bindings the active controls
 * use (#723): the entry's localized name, the device command of the seat's own
 * labels, and the touch actions the command needs simultaneously. Versus and
 * Free Practice render this projection; neither re-derives labels through its
 * own lookup path.
 */
export function versusGuideRow(entry: GuideEntry, context: GuideRowContext): GuideRow {
  return {
    entry,
    name: versusEntryName(entry, context.language),
    command: versusCommand(entry, context.device, context.seat, context.facing, context.character, context.registry),
    touchActions: rowTouchActions(entry, context.character, context.registry),
  };
}

/**
 * Panel actions the repertoire needs together with another action (#726): a
 * row whose touch group holds two or more actions pins every button it names,
 * because that group must stay co-visible inside the gameplay area. Rows that
 * quote a single direct button (the shots, the shepherd call, a lone leg)
 * leave their button free to join the independently scrolled techniques.
 */
export function versusChordActions(entries: readonly GuideEntry[], character: CharacterId, source: FighterRegistry): ReadonlySet<string> {
  const actions = new Set<string>();
  for (const entry of entries) {
    const group = rowTouchActions(entry, character, source);
    if (group.length > 1) for (const action of group) actions.add(action);
  }
  return actions;
}
