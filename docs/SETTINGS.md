# Настройки игры

Один валидируемый снимок настроек для игровой страницы и отдельного `fight.html`.
Реализация: `scene-lab/src/game/settings.ts` (чистая модель) и
`scene-lab/src/game/settings-store.ts` (браузерное хранение и язык). Экран —
`settings-screen.tsx`, вход из главного меню («Настройки»).

## Модель

```ts
{
  version: 1,
  locale: 'ru' | 'en',
  soundEnabled: boolean,
  difficulty: 'street' | 'warmup',
  dev: { showHitboxes: boolean, combatCameraEnabled: boolean },
  controls: { keyboard: { p1: KeyboardProfile, p2: KeyboardProfile } },
}
```

Defaults: `locale: 'ru'`, `soundEnabled: true`, `difficulty: 'street'`,
`showHitboxes: false`, `combatCameraEnabled: true`, клавиатурные профили из
`game/controls.ts` (P1 — WASD/J/K/L/U/N/M/Space, P2 — стрелки плюс NumPad и
верхнерядные aliases). Прежний выбор языка из `mu-boxer.locale` подхватывается
при первом чтении.

## Клавиатурные профили

`controls.keyboard.p1/p2` — раскладки двух клавиатурных групп, на физическом
`KeyboardEvent.code`: RU/EN и NumLock не меняют назначение. Профиль —
`действие → коды`, первый код первичный, остальные — допустимые aliases.
Одиночная игра, практика и `fight.html` используют профиль P1 (стрелки остаются
одиночными aliases, пока код не занят действием); локальный PvP читает обе
группы через `pair-input`. Смена применяется без перезапуска: адаптеры
получают таблицы из снимка на каждое нажатие, а смена профиля сбрасывает
зажатые клавиши.

Раздел «Клавиши» экрана настроек (`settings-controls.tsx`) держит один профиль
в фокусе: захват следующего нового нажатия, отмена (Esc/Tab/уход фокуса),
восстановление стандартной раскладки выбранного профиля. Конфликт внутри
профиля и между группами PvP показывается с держателем и действует только
через явное «Переопределить»; отнимать последнюю клавишу действия нельзя.
`Escape`, `KeyP` и `KeyR` зарезервированы за паузой, выходом и перезапуском.
Разметку подсказок (справочник боя, PvP, практика, предпросмотры) печатает
общий resolver подписей из снимка — отдельного второго каталога рецептов нет.

Хранение — `localStorage['mu-boxer.settings']` с версией. Битый JSON, неизвестная
версия и неверные типы полей дают fallback на defaults (язык при этом сохраняется),
неизвестные поля игнорируются, снимок без секции `controls` получает стандартные
профили. Ошибка чтения/записи не ломает игру: значение
остаётся применённым в памяти до перезагрузки. Отдельного event bus, DI и второй
модели нет.

## Операции

Чистые (`settings.ts`, без DOM):

- `defaultSettings(locale?)` — новый снимок defaults.
- `readSettings(raw, legacyLocale?)` — разобрать одну строку хранения с fallback.
- `mergeSettings(current, patch)` — узкое изменение без потери соседних полей,
  включая `difficulty`, `dev.combatCameraEnabled`, `controls.keyboard.*` и
  sibling-секции других устройств (`controls.gamepad` проходит насквозь до
  своей задачи).
- `cloneSettings(settings)`, `settingsEqual(a, b)`, `encodeSettings(settings)`.

Чистые (`controls.ts`): `normalizeKeyboardProfile`, `keyboardCodeMap`,
`soloKeyBindings`, `seatKeyGroups`, `assignmentConflict`,
`applyKeyboardAssignment`, `keyLabel`, `keyboardButtonLabels`.

Браузерные (`settings-store.ts`):

- `settings()` — стабильный замороженный снимок для `useSyncExternalStore`.
- `settingsSnapshot()` — независимая копия.
- `subscribeSettings(listener)` — подписка; возвращает отписку.
- `updateSettings({ locale?, soundEnabled?, difficulty?, dev?, controls? })` —
  применить и сохранить; смена `locale` идёт через существующий `changeLocale`,
  поэтому `mu-boxer.locale` и i18n-подписки продолжают работать без цикла записи.
- `resetSettings()` — вернуть все defaults, включая камеру и клавиши, и сохранить.
- `useGameSettings()` — React-хук в `settings-react.ts`.

Потребители: игровая оболочка (`app.tsx`, `fight-screen.tsx`), экран настроек и
`fight.html` (`fight/main.ts`). Бой получает `soundEnabled`, `showHitboxes` и
`cameraEnabled` через `FightAppOptions`; быстрые переключатели `fight.html` пишут
обратно через `onSoundChange` / `onHitboxesChange`. Звук не запускается при
чтении настроек: значение применяется адаптерами при старте и на изменение.
Клавиатурные таблицы адаптеры читают прямо из снимка: `fight/app.ts` передаёт
`soloKeyBindings` в `createDeviceInput`, PvP-хосты — `keyGroupsOfProfiles` в
`createPairInput`; изменение профиля сбрасывает зажатые клавиши действующего
адаптера.

## Сложность сюжета

`difficulty` — один выбор профиля Рабочего (`warmup`/`street` из
`fight/difficulty.ts`) для сюжетного боя. Экран настроек показывает компактный
выбор на вкладке «Игра»; значение читается при каждом запуске боя
(`fight-screen.tsx` передаёт его в `FightAppOptions`), поэтому retry и следующий
бой берут актуальный выбор, а идущий бой не пересоздаётся. Standalone
`fight.html` показывает то же значение в существующем select и пишет смену
обратно через `onDifficultyChange`; второго источника сложности нет. PvP двух
людей и фиксированные учебные сценарии сохраняют собственные правила. Битое или
старое значение без поля даёт `street`, не сбрасывая остальных настроек;
«Вернуть по умолчанию» возвращает `street` вместе со всеми полями.

## Боевая камера

Переключатель «Боевая камера» во вкладке DEV читает и меняет
`dev.combatCameraEnabled`. Игровая оболочка и `fight.html` передают значение в
`FightAppOptions.cameraEnabled` при каждом запуске боя; выбор действует на
следующий бой без перезагрузки страницы. `true` включает follow/zoom обычного
боя, `false` оставляет identity baseline. Редактор с покадровыми превью,
упражнения и reduced motion остаются на baseline независимо от сохранённого
значения. Новый ключ хранения или вторая модель для этого не нужны; defaults и
версия формата не менялись.

## Проверки

- `tests/settings.test.ts` — defaults, версии, битые данные, миграция языка,
  оба профиля сложности и fallback, сохранение соседних полей и камеры,
  независимые снимки.
- `tests/controls.test.ts` — стандартные раскладки, нормализация полных,
  частичных и битых профилей, конфликты и aliases, зарезервированные коды,
  узкое переназначение и подписи клавиш.
- `tests/pair-input.test.ts` — группы клавиатуры, включая живое переназначение
  через `keys`-провайдер адаптера.
- `tests/game-flow.test.ts` — экран `settings` в reducer и возврат фокуса.
- `tests/game-settings.spec.ts` — вкладки, сохранение после reload, старый
  ключ языка, reset, битый/запрещённый storage, fullscreen fallback, реальные
  хитбоксы и камера в бою, выбор сложности и её проводка в сюжетный бой и
  `fight.html`, пауза PvP, шесть приёмочных viewport.
- `tests/game-settings-controls.spec.ts` — раздел «Клавиши»: захват, отмена,
  конфликты с переопределением, reset, новые клавиши в solo и PvP, актуальные
  keycaps справочников, мёртвая старая раскладка.
