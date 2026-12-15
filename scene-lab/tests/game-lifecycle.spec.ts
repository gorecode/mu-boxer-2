import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';
import {
  buildRunRecord,
  CycleBudget,
  parseLifecyclePlan,
  writeLifecycleRunReport,
  type LifecyclePlan,
  type LifecycleRunRecord,
} from './lifecycle-soak.ts';

/**
 * Повторяемый lifecycle-прогон настоящей игровой страницы (production preview):
 * маршруты, которые проходит игрок, по несколько раз за один документ, с
 * измерением активных ресурсов страницы после каждого выхода и входа.
 *
 * Маршруты и наблюдения — по ТЗ issue #247:
 * - «Предыстория»: меню → интро → выход назад; «Новая игра»: интро → завязка →
 *   Рабочий → бой → пауза → поражение → «В меню»; вход в непрерывную практику
 *   и возврат — отдельным тестом с настоящими переходами страниц;
 * - часть попыток выходит до завершения загрузки: поздний callback старого
 *   launch token не переключает текущий экран и не заканчивает загрузку
 *   поверх следующего входа;
 * - измеритель считает активные (незавершённые) кадры анимации и слушателей
 *   window/document для watched-типов, учитывая AbortSignal и removeEventListener:
 *   корректный abort не считается утечкой; AudioContext сравниваются как
 *   «созданные когда-то» против «ещё живые»; незавершённые загрузки видны
 *   тесту через удержанные маршруты.
 *
 * Чего тест сознательно не делает: никаких абсолютных heap bytes, времени GC
 * и требований нуля для общих ресурсов браузера. Singleton-ресурсы страницы
 * (например, прогрев GSAP) покрывает baseline одного и того же экрана, поэтому
 * growing-счётчики не маскируются: baseline фиксируется один раз и не двигается.
 * Таймеры экрана пишутся в отчёт как диагностика: на замороженных часах снимок
 * стабилен, но жёсткий гейт даёт flakes на переходных задачах приложения —
 * контракт «закрытый экран не досылает таймеры» доказывают поведенческие
 * проверки ниже (поздний callback/дедлайн не меняет экран, нет pageerror).
 * StrictMode-ремонты стенда уже покрывают react-lifecycle и game-cutscene на
 * dev-сервере; этот спек намеренно гоняет production-сборку.
 *
 * Короткий прогон (значения по умолчанию) входит в обычный CI. Длинный режим —
 * локальная команда `npm run soak:game-lifecycle` с лимитом циклов/времени;
 * cron или другой планировщик для неё не создаётся.
 */

const plan: LifecyclePlan = parseLifecyclePlan(process.env);
const origin = harness.previewBase;
const gameUrl = `${origin}/game.html?renderScale=0.25`;
const menuUrl = `${origin}/game.html`;
const cueList = (id: string) => scenes.find((scene) => scene.id === id)!.cues;
const nextCue = (sceneId: string, cueId: string): string => {
  const cues = cueList(sceneId);
  return cues[Math.min(cues.findIndex((cue) => cue.id === cueId) + 1, cues.length - 1)].id;
};

const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const arena = (page: Page) => page.locator('#arena');

interface LifecycleProbe {
  /** Кадры, запланированные и ещё не исполненные/отменённые. */
  rafActive: number;
  /** Незавершённые таймеры страницы; диагностика, не гейт. */
  timers: number;
  /** Активные слушатели window/document по watched-типам. */
  listeners: [string, number][];
  /** Контексты звука, созданные за жизнь документа, с их текущим состоянием. */
  audio: string[];
}
type ProbeWindow = Window & { lifecycleProbe(): LifecycleProbe };

/** Ставит измеритель ресурсов до кода приложения на каждой странице документа. */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const watched = new Set([
      'keydown', 'keyup', 'pointerdown', 'blur', 'focus',
      'pagehide', 'pageshow', 'visibilitychange', 'fullscreenchange', 'resize',
    ]);
    const tracked = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const keyOf = (target: EventTarget, type: string): string | null => {
      if (target !== window && target !== document) return null;
      if (!watched.has(type)) return null;
      return `${target === window ? 'window' : 'document'}:${type}`;
    };
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (this: EventTarget, type, listener, options) {
      const key = keyOf(this, type);
      if (key && typeof listener === 'function') {
        let bucket = tracked.get(key);
        if (!bucket) tracked.set(key, bucket = new Set());
        bucket.add(listener);
        // Слушатель с AbortSignal браузер снимает при abort без вызова
        // removeEventListener: измеритель следует за abort, иначе сообщит
        // ложную утечку после корректной очистки.
        const signal = typeof options === 'object' && options !== null ? options.signal : undefined;
        if (signal) {
          if (signal.aborted) bucket.delete(listener);
          else signal.addEventListener('abort', () => { bucket!.delete(listener); }, { once: true });
        }
      }
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (this: EventTarget, type, listener, options) {
      const key = keyOf(this, type);
      if (key && listener) tracked.get(key)?.delete(listener);
      return remove.call(this, type, listener, options);
    };

    const rafPending = new Map<number, FrameRequestCallback>();
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const nativeCaf = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = ((callback: FrameRequestCallback): number => {
      const id = nativeRaf((now) => { rafPending.delete(id); return callback(now); });
      rafPending.set(id, callback);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      rafPending.delete(id);
      return nativeCaf(id);
    }) as typeof window.cancelAnimationFrame;

    let timers = 0;
    const cancelled = new Set<number>();
    const schedule = (native: (handler: TimerHandler, timeout?: number, ...rest: unknown[]) => number, repeating: boolean) =>
      (handler: TimerHandler, timeout?: number, ...rest: unknown[]): number => {
        let id = 0;
        const wrapped: TimerHandler = typeof handler === 'function'
          ? (...args: unknown[]) => {
            if (!repeating && !cancelled.has(id)) timers -= 1;
            return handler(...args);
          }
          : handler;
        id = native(wrapped, timeout, ...rest);
        timers += 1;
        return id;
      };
    const cancel = (native: (id?: number) => void) => (id?: number): void => {
      if (id !== undefined) cancelled.add(id);
      native(id);
    };
    window.setTimeout = schedule(window.setTimeout.bind(window), false) as typeof window.setTimeout;
    window.clearTimeout = cancel(window.clearTimeout.bind(window)) as typeof window.clearTimeout;
    window.setInterval = schedule(window.setInterval.bind(window), true) as typeof window.setInterval;
    window.clearInterval = cancel(window.clearInterval.bind(window)) as typeof window.clearInterval;

    const contexts: AudioContext[] = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() { super(); contexts.push(this); }
    };
    Object.assign(window, {
      lifecycleProbe: (): LifecycleProbe => ({
        rafActive: rafPending.size,
        timers,
        // Типы, у которых слушатели когда-то были, но сейчас сняты, — не ресурс.
        listeners: [...tracked].filter(([, listeners]) => listeners.size > 0)
          .map(([key, listeners]) => [key, listeners.size]),
        audio: contexts.map((context) => context.state),
      }),
    });
  });
}

const probe = (page: Page): Promise<LifecycleProbe> =>
  page.evaluate(() => (window as unknown as ProbeWindow).lifecycleProbe());
const sortedListeners = (snapshot: LifecycleProbe): [string, number][] =>
  [...snapshot.listeners].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * Эталон одного экрана: снимок фиксируется при первом входе и дальше не
 * двигается, поэтому рост счётчиков между циклами всегда виден. Сравниваются
 * только кадры и слушатели; звук и таймеры проверяются отдельными правилами.
 */
class StageReferences {
  private readonly known = new Map<string, { rafActive: number; listeners: [string, number][] }>();

  async check(page: Page, stage: string): Promise<LifecycleProbe> {
    const current = await probe(page);
    const listeners = sortedListeners(current);
    const reference = this.known.get(stage);
    if (!reference) {
      this.known.set(stage, { rafActive: current.rafActive, listeners });
      return current;
    }
    expect(current.rafActive, `${stage}: pending animation frames`).toBe(reference.rafActive);
    expect(listeners, `${stage}: active listeners`).toEqual(reference.listeners);
    return current;
  }
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) errors.push(message.text());
  });
  return errors;
}

/** Созданные когда-то контексты звука: все предыдущие запуски закрыты. */
async function expectFreshScreenAudio(page: Page): Promise<void> {
  const audio = (await probe(page)).audio;
  expect(audio.length, 'the screen owns a sound context').toBeGreaterThanOrEqual(1);
  expect(audio.slice(0, -1).every((state) => state === 'closed')).toBe(true);
}
const expectLiveAudio = (page: Page): Promise<void> =>
  expect.poll(async () => (await probe(page)).audio.at(-1)).toBe('running');
const expectAllAudioClosed = async (page: Page): Promise<void> => {
  const audio = (await probe(page)).audio;
  expect(audio.every((state) => state === 'closed'), `${audio.join()} all closed`).toBe(true);
};

async function openGame(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

/** Меню после выхода: закрытый мир не шагает, звук закрыт, токен не меняется сам. */
async function expectMenuAtRest(page: Page, stages: StageReferences, errors: string[]): Promise<void> {
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene(page)).toHaveCount(0);
  await expect(arena(page)).toHaveCount(0);
  const before = await stages.check(page, 'menu');
  await expectAllAudioClosed(page);
  const token = await body(page).getAttribute('data-token');
  // Двадцать пять виртуальных секунд: дедлайн незакрытой загрузки (20 с)
  // успел бы сработать; это должно остаться без последствий.
  await page.clock.runFor(25_000);
  const after = await probe(page);
  expect(after.rafActive).toBe(before.rafActive);
  expect(after.timers).toBeLessThanOrEqual(before.timers);
  expect(after.audio.every((state) => state === 'closed')).toBe(true);
  expect(await body(page).getAttribute('data-token')).toBe(token);
  expect(errors).toEqual([]);
}

/** Маршрут «Новая игра» до настоящего боя: интро и обе кат-сцены штатными жестами. */
async function newGameThroughScenes(page: Page, stages: StageReferences): Promise<void> {
  await page.locator('#new-game').click();
  // Прогресс прежнего запуска заменяется только после подтверждения.
  if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await stages.check(page, 'intro');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await stages.check(page, 'cutscene');
  // Ровно одно нажатие — ровно один кадр: короткий Space листает сцену один раз.
  const cue = await cutscene(page).getAttribute('data-cue');
  await page.keyboard.press('Space');
  await expect(cutscene(page)).toHaveAttribute('data-cue', nextCue('prologue', cue!));
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
}

/** Пауза → продолжение → поражение → «В меню»: штатный выход из активного боя. */
async function fightThroughQuit(page: Page, stages: StageReferences): Promise<number> {
  await expect(arena(page)).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await stages.check(page, 'fight');
  await expectFreshScreenAudio(page);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectLiveAudio(page);
  for (let round = 0; round < 12 && await arena(page).getAttribute('data-phase') === 'fighting'; round += 1) {
    await page.clock.runFor(2000);
  }
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#fight-quit')).toBeVisible();
  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#fight-quit').click();
  return token;
}

/** Держит первый подходящий ответ; поздние проходят. Возвращает засов. */
async function holdFirstRoute(page: Page, pattern: string): Promise<{ started: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const hit = new Promise<void>((resolve) => { started = resolve; });
  let first = true;
  await page.route(pattern, async (route) => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    started();
    await gate;
    await route.continue().catch(() => undefined);
  });
  return { started: hit, release };
}

function recordResult(name: string, route: string, cycles: string[], extraCycles = 0): LifecycleRunRecord {
  const record = buildRunRecord(route, plan, cycles, extraCycles);
  void test.info().attach(`${name}.json`, {
    body: JSON.stringify(record, null, 2),
    contentType: 'application/json',
  });
  const dir = process.env.GAME_LIFECYCLE_REPORT;
  if (dir) writeLifecycleRunReport(dir, `${name}.json`, record);
  return record;
}

test('repeated game routes keep the page at its first-launch resources', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop lifecycle smoke');
  test.setTimeout(Math.max(240_000, plan.cycles * 60_000));
  const errors = collectErrors(page);
  await installProbe(page);
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const stages = new StageReferences();
  const budget = new CycleBudget(plan.budgetMs);
  const cycles: string[] = [];

  for (let cycle = 1; cycle <= plan.cycles && budget.start(); cycle += 1) {
    // «Предыстория»: вход в интро и выход назад в меню.
    await page.locator('#backstory').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'intro');
    await expect(body(page)).toHaveAttribute('data-context', 'backstory');
    await stages.check(page, 'intro');
    await expectLiveAudio(page);
    await skipIntro(page);
    await expectMenuAtRest(page, stages, errors);

    // «Новая игра»: бой после паузы и поражения уходит в меню штатным выходом.
    await newGameThroughScenes(page, stages);

    // Бой: пауза и возврат из активной арены, поражение, «В меню».
    const fightToken = await fightThroughQuit(page, stages);
    await expectMenuAtRest(page, stages, errors);

    // Новый вход принимает ровно одно новое действие: токен растёт на единицу.
    await page.locator('#backstory').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'intro');
    expect(Number(await body(page).getAttribute('data-token'))).toBe(fightToken + 1);
    await skipIntro(page);
    await expectMenuAtRest(page, stages, errors);
    cycles.push(`game-session #${cycle}`);
  }

  expect(cycles.length, 'at least one full cycle actually ran').toBeGreaterThanOrEqual(1);
  recordResult('game-session-routes', 'game-session-routes', cycles);
});

test('a launch abandoned before its art arrives never finishes over the next screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop lifecycle smoke');
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await installProbe(page);
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const stages = new StageReferences();
  const budget = new CycleBudget(plan.budgetMs);
  const cycles: string[] = [];

  for (let attempt = 1; attempt <= plan.cycles && budget.start(); attempt += 1) {
    // Выход из интро, пока каждая иллюстрация ещё удержана: поздний callback
    // этого запуска не должен переключить меню.
    const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
    await page.route('**/art/*.webp', (route) => { held.push(route); });
    await page.locator('#backstory').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'intro');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'loading');
    await stages.check(page, 'intro');
    // Пока арт удержан: живого контекста звука у загрузки нет, а созданные
    // ранними запусками остались закрытыми.
    await expectAllAudioClosed(page);
    const abandonedToken = Number(await body(page).getAttribute('data-token'));
    await skipIntro(page);
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    for (const route of held) await route.continue().catch(() => undefined);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await expectMenuAtRest(page, stages, errors);

    // Повторный вход получает ровно один новый launch и доигрывает штатно.
    await page.locator('#backstory').click();
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    expect(Number(await body(page).getAttribute('data-token'))).toBe(abandonedToken + 1);
    await skipIntro(page);
    await expectMenuAtRest(page, stages, errors);
    cycles.push(`abandoned-intro #${attempt}`);
  }

  // Бой, брошенный на удержанном манифесте до дедлайна: выход в меню, отпускание
  // маршрута и немедленный новый запуск — старая попытка не завершается поверх.
  const manifest = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await newGameThroughScenes(page, stages);
  await expect(arena(page)).toBeVisible();
  await manifest.started;
  await page.clock.runFor(20_500);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await page.locator('#quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  manifest.release();
  await expectMenuAtRest(page, stages, errors);

  await newGameThroughScenes(page, stages);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await stages.check(page, 'fight');
  await fightThroughQuit(page, stages);
  await expectMenuAtRest(page, stages, errors);
  cycles.push('abandoned-fight');

  expect(cycles.length, 'at least one delayed attempt actually ran').toBeGreaterThanOrEqual(1);
  // Фиксированный сценарий брошенного боя идёт поверх циклов интро, поэтому
  // planned маршрута — план циклов плюс этот единственный прогон.
  recordResult('delayed-launches', 'delayed-launches', cycles, 1);
});

test('continuous practice enters and returns repeatedly without carrying the old session', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop lifecycle smoke');
  test.setTimeout(Math.max(180_000, plan.cycles * 60_000));
  const errors = collectErrors(page);
  await installProbe(page);
  await page.goto(menuUrl);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const stages = new StageReferences();
  await stages.check(page, 'menu');
  const budget = new CycleBudget(plan.budgetMs);
  const cycles: string[] = [];

  for (let cycle = 1; cycle <= plan.cycles && budget.start(); cycle += 1) {
    // Вход: первый цикл кликает пункт меню, следующие — Enter на возвращённом
    // в фокус пункте: ровно одно действие открывает ровно одну практику.
    if (cycle === 1) await page.locator('#practice').click();
    else {
      await expect(page.locator('#practice')).toBeFocused();
      await page.keyboard.press('Enter');
    }
    await page.waitForURL(/practice\.html\?from=menu$/);
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
    await stages.check(page, 'practice');
    // Чётные попытки выходят из поставленной на паузу арены через выход в
    // паузной карте, нечётные — из активной через шапку страницы.
    if (cycle % 2 === 0) {
      await page.keyboard.press('Escape');
      await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
      await page.locator('#pause-card [data-practice-exit]').click();
    } else {
      await page.locator('.masthead [data-practice-exit]').click();
    }
    await page.waitForURL(/index\.html\?focus=practice$/);
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#practice')).toBeFocused();
    const rest = await stages.check(page, 'menu');
    expect(rest.audio).toEqual([]);
    expect(errors).toEqual([]);
    cycles.push(`practice-roundtrip #${cycle}`);
  }

  expect(cycles.length, 'at least one practice round trip actually ran').toBeGreaterThanOrEqual(1);
  recordResult('practice-routes', 'practice-routes', cycles);
});
