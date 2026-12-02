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
  dev: { showHitboxes: boolean, combatCameraEnabled: boolean },
}
```

Defaults: `locale: 'ru'`, `soundEnabled: true`, `showHitboxes: false`,
`combatCameraEnabled: true`. Прежний выбор языка из `mu-boxer.locale`
подхватывается при первом чтении; поле камеры сохраняется, даже пока у него нет
UI и потребителя.

Хранение — `localStorage['mu-boxer.settings']` с версией. Битый JSON, неизвестная
версия и неверные типы полей дают fallback на defaults (язык при этом сохраняется),
неизвестные поля игнорируются. Ошибка чтения/записи не ломает игру: значение
остаётся применённым в памяти до перезагрузки. Отдельного event bus, DI и второй
модели нет.

## Операции

Чистые (`settings.ts`, без DOM):

- `defaultSettings(locale?)` — новый снимок defaults.
- `readSettings(raw, legacyLocale?)` — разобрать одну строку хранения с fallback.
- `mergeSettings(current, patch)` — узкое изменение без потери соседних полей,
  включая `dev.combatCameraEnabled`.
- `cloneSettings(settings)`, `settingsEqual(a, b)`, `encodeSettings(settings)`.

Браузерные (`settings-store.ts`):

- `settings()` — стабильный замороженный снимок для `useSyncExternalStore`.
- `settingsSnapshot()` — независимая копия.
- `subscribeSettings(listener)` — подписка; возвращает отписку.
- `updateSettings({ locale?, soundEnabled?, dev? })` — применить и сохранить;
  смена `locale` идёт через существующий `changeLocale`, поэтому
  `mu-boxer.locale` и i18n-подписки продолжают работать без цикла записи.
- `resetSettings()` — вернуть все defaults, включая камеру, и сохранить.
- `useGameSettings()` — React-хук в `settings-react.ts`.

Потребители: игровая оболочка (`app.tsx`, `fight-screen.tsx`), экран настроек и
`fight.html` (`fight/main.ts`). Бой получает `soundEnabled` и `showHitboxes` через
`FightAppOptions`; быстрые переключатели `fight.html` пишут обратно через
`onSoundChange` / `onHitboxesChange`. Звук не запускается при чтении настроек:
значение применяется адаптерами при старте и на изменение.

## Интеграция камеры (следующая задача)

`dev.combatCameraEnabled` уже входит в модель, хранение и reset. Отдельная задача
добавляет переключатель в DEV-вкладку экрана настроек и подключает значение к
runtime-опции камеры (`cameraEnabled` в `FightAppOptions`), читая его из
`settings()`/`useGameSettings()`. Новый ключ хранения или вторая модель для этого
не нужны; менять defaults и версию формата не требуется.

## Проверки

- `tests/settings.test.ts` — defaults, версии, битые данные, миграция языка,
  сохранение соседних полей и камеры, независимые снимки.
- `tests/game-flow.test.ts` — экран `settings` в reducer и возврат фокуса.
- `tests/game-settings.spec.ts` — обе вкладки, сохранение после reload, старый
  ключ языка, reset, битый/запрещённый storage, fullscreen fallback, реальные
  хитбоксы в бою, `fight.html`, desktop/390×844/844×390.
