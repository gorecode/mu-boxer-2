import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's Last Dance «Последний танец» (#1188) on the real browser fight
 * surfaces at the game camera: real keyboard Down → Back + Heavy in both facings
 * with floor-level cast, closed ankle loop in front of and behind the rival,
 * visible rearward tug, detached release, same-side fall and grounded hold;
 * command precedence over #1186 Back + Heavy with #1185 neutral Heavy, #1179
 * Back → Forward + Heavy and Crouch Elbow preserved; low guard, aerial miss and
 * out-of-range whiff with punishable recovery; second roster target with
 * different proportions; remapped keyboard, emulated standard pad and real
 * multi-touch; named `angelika` CPU exchanges with block/evasion on cue on Warmup
 * and Street across Story `service` (`dressing-room`), Versus CPU and Free
 * Practice CPU; viewports, rotation, zoom and viewer scene evidence.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1188');
const clockPaused = new WeakSet<Page>();
test.use({ video: 'off' });

const KEY = 'angelikaLastDance';
const LASH = 'angelikaLashBackhand';
const OVERHEAD = 'angelikaOverheadCrack';
const START_AGAIN = 'angelikaStartAgain';
const CROUCH_ELBOW = 'angelikaCrouchElbow';

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], block: ['Digit5'], jump: ['Digit6'] };

interface SettingsOptions { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; p1Heavy?: string[] }

function settings(page: Page, options: SettingsOptions = {}): Promise<void> {
  const locale = options.locale ?? 'ru';
  const difficulty = options.difficulty ?? 'street';
  const p1 = { ...P1_KEYS, heavy: options.p1Heavy ?? P1_KEYS.heavy };
  return page.addInitScript(({ locale, difficulty, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale, difficulty, p1, p2: P2_KEYS }).then(() => undefined);
}

/** Pins the host's own per-round boundary seed draw (`roundSeed`) to 1; every other Math.random consumer stays on the real source. */
function pinRoundSeed(page: Page, seed = 1): Promise<void> {
  return page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) return seedValue / 4294967296;
      return real();
    };
  }, seed).then(() => undefined);
}

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 200 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: SettingsOptions = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  if (!clockPaused.has(page)) {
    await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
    clockPaused.add(page);
  }
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 240; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

/** Relative Down → Back + Heavy through the real keyboard recognizer. */
async function lastDanceChord(
  page: Page,
  keys: { down?: string; back?: string; heavy?: string; holdBack?: boolean } = {},
): Promise<void> {
  const downKey = keys.down ?? 'KeyS', backKey = keys.back ?? 'KeyA', heavyKey = keys.heavy ?? 'KeyK';
  await page.keyboard.down(downKey);
  await page.clock.runFor(48);
  await page.keyboard.up(downKey);
  await page.clock.runFor(40);
  await page.keyboard.down(backKey);
  await page.clock.runFor(48);
  if (keys.holdBack !== false) {
    await page.keyboard.down(heavyKey);
    await page.clock.runFor(30);
    await page.keyboard.up(heavyKey);
    await page.clock.runFor(24);
    await page.keyboard.up(backKey);
  } else {
    await page.keyboard.up(backKey);
    await page.clock.runFor(32);
    await page.keyboard.down(heavyKey);
    await page.clock.runFor(30);
    await page.keyboard.up(heavyKey);
  }
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 12): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 420; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs(await gap(page) - target) <= tolerance + 10) return gap(page);
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(20);
    await page.keyboard.up(key);
    await page.clock.runFor(32);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 40);
  return g;
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
      || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string): Promise<void> {
  for (let i = 0; i < 140; i++) {
    if ((await attr(page, `${slot}-action`)) === value) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`), `slot=${slot} phase=${await attr(page, 'phase')} reaction=${await attr(page, `${slot}-reaction`)} x=${await attr(page, `${slot}-x`)} y=${await attr(page, `${slot}-y`)}`).toBe(value);
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 360 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 700): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

interface CanvasStrokeOp { kind: 'stroke'; lineWidth: number; strokeStyle: string; points: Array<[number, number]> }
interface CanvasImageOp { kind: 'image'; source: string; x: number; y: number }
type CanvasTraceOp = CanvasStrokeOp | CanvasImageOp;
interface LoopTraceState {
  ops: CanvasTraceOp[];
  ringEvents: Array<{ frame: number; points: number; first: [number, number]; last: [number, number] }>;
  frames: number;
}

/** Records the arena's own ordered Canvas 2D stroke and drawImage operations for the latest frame. */
async function traceArenaCanvas(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = {
      ops: [] as Array<
        | { kind: 'stroke'; lineWidth: number; strokeStyle: string; points: Array<[number, number]> }
        | { kind: 'image'; source: string; x: number; y: number }
      >,
      ringEvents: [] as Array<{ frame: number; points: number; first: [number, number]; last: [number, number] }>,
      frames: 0,
    };
    (window as unknown as { __loopTrace: typeof state }).__loopTrace = state;
    const proto = CanvasRenderingContext2D.prototype as unknown as Record<string, (this: CanvasRenderingContext2D, ...args: unknown[]) => unknown>;
    const paths = new WeakMap<CanvasRenderingContext2D, Array<[number, number]>>();
    const isArena = (ctx: CanvasRenderingContext2D): boolean => ctx.canvas instanceof HTMLCanvasElement && ctx.canvas.id === 'arena';
    const point = (ctx: CanvasRenderingContext2D, x: number, y: number): [number, number] => {
      const m = ctx.getTransform();
      return [Math.round((m.a * x + m.c * y + m.e) * 100) / 100, Math.round((m.b * x + m.d * y + m.f) * 100) / 100];
    };
    const clearRect = proto.clearRect!;
    proto.clearRect = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (isArena(this) && args[0] === 0 && args[1] === 0) { state.ops = []; state.frames++; }
      return clearRect.apply(this, args);
    };
    const beginPath = proto.beginPath!;
    proto.beginPath = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      paths.set(this, []);
      return beginPath.apply(this, args);
    };
    const moveTo = proto.moveTo!;
    proto.moveTo = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (isArena(this)) {
        const list = paths.get(this) ?? [];
        list.push(point(this, Number(args[0]), Number(args[1])));
        paths.set(this, list);
      }
      return moveTo.apply(this, args);
    };
    const lineTo = proto.lineTo!;
    proto.lineTo = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (isArena(this)) {
        const list = paths.get(this) ?? [];
        list.push(point(this, Number(args[0]), Number(args[1])));
        paths.set(this, list);
      }
      return lineTo.apply(this, args);
    };
    const stroke = proto.stroke!;
    proto.stroke = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (isArena(this)) {
        const points = (paths.get(this) ?? []).map(p => [p[0], p[1]] as [number, number]);
        state.ops.push({ kind: 'stroke', lineWidth: this.lineWidth, strokeStyle: String(this.strokeStyle), points });
        if (this.lineWidth === 4.5 && String(this.strokeStyle) === '#2a1b15' && points.length >= 20 && points.length <= 30) {
          state.ringEvents.push({ frame: state.frames, points: points.length, first: points[0]!, last: points[points.length - 1]! });
        }
      }
      return stroke.apply(this, args);
    };
    const drawImage = proto.drawImage!;
    proto.drawImage = function(this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (isArena(this)) {
        const image = args[0];
        const source = image instanceof HTMLImageElement
          ? new URL(image.src, document.baseURI).pathname
          : image instanceof HTMLCanvasElement ? 'canvas-warp' : 'other';
        const m = this.getTransform();
        state.ops.push({ kind: 'image', source, x: Math.round(m.e * 100) / 100, y: Math.round(m.f * 100) / 100 });
      }
      return drawImage.apply(this, args);
    };
  });
}

async function loopTrace(page: Page): Promise<LoopTraceState> {
  return page.evaluate(() => JSON.parse(JSON.stringify(
    (window as unknown as { __loopTrace: LoopTraceState }).__loopTrace,
  )) as LoopTraceState);
}

async function resetLoopTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const trace = (window as unknown as { __loopTrace: { ops: unknown[]; ringEvents: unknown[] } }).__loopTrace;
    trace.ops = [];
    trace.ringEvents = [];
  });
}

const ringStrokes = (trace: LoopTraceState): CanvasStrokeOp[] =>
  trace.ops.filter((op): op is CanvasStrokeOp =>
    op.kind === 'stroke' && op.lineWidth === 4.5 && op.strokeStyle === '#2a1b15' && op.points.length >= 20 && op.points.length <= 30);

const lashStrokes = (trace: LoopTraceState): CanvasStrokeOp[] =>
  trace.ops.filter((op): op is CanvasStrokeOp =>
    op.kind === 'stroke' && op.lineWidth === 4.5 && op.strokeStyle === '#2a1b15' && op.points.length > 90);

/** The victim sprite sits between exactly one far-half stroke and one near-half stroke; the free lash stays with the caster. */
function expectCaughtSeatLoop(trace: LoopTraceState, victimSprite: RegExp, context: string): void {
  const rings = ringStrokes(trace);
  expect(rings, `${context}: exactly one far and one near loop stroke`).toHaveLength(2);
  const far = rings.filter(stroke => stroke.points.length === 26);
  const near = rings.filter(stroke => stroke.points.length === 25);
  expect(far, `${context}: one 26-point far half`).toHaveLength(1);
  expect(near, `${context}: one 25-point near half`).toHaveLength(1);
  const farIndex = trace.ops.indexOf(far[0]!);
  const nearIndex = trace.ops.indexOf(near[0]!);
  expect(farIndex, `${context}: far half is present`).toBeGreaterThanOrEqual(0);
  expect(nearIndex, `${context}: near half follows the far half`).toBeGreaterThan(farIndex);
  expect(far[0]!.points.at(-1), `${context}: the two halves meet at the ring cut`).toEqual(near[0]!.points[0]);
  const between = trace.ops.slice(farIndex + 1, nearIndex);
  expect(between.length, `${context}: the victim sprite is drawn between the two halves`).toBeGreaterThan(0);
  for (const op of between) {
    expect(op.kind, `${context}: only the victim sprite sits between the loop halves`).toBe('image');
    if (op.kind === 'image') expect(op.source, `${context}: the sprite between the halves is the caught victim`).toMatch(victimSprite);
  }
  expect(trace.ops[farIndex + 1]?.kind, `${context}: the far half immediately precedes the victim sprite`).toBe('image');
  expect(trace.ops[nearIndex - 1]?.kind, `${context}: the near half immediately follows the victim sprite`).toBe('image');
  const lash = lashStrokes(trace);
  expect(lash, `${context}: one free lash stroke stays attached to the caster`).toHaveLength(1);
  const lashIndex = trace.ops.indexOf(lash[0]!);
  expect(trace.ops.slice(0, lashIndex).some(op => op.kind === 'image' && op.source === 'canvas-warp'),
    `${context}: the free lash is drawn with the caster's sprite`).toBe(true);
}

/** Waits on the fake clock until a HUD predicate holds, leaving the frame that matched in the trace. */
async function waitForArena(page: Page, predicate: () => Promise<boolean>, context: string, maxSteps = 700): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) return;
    await page.clock.runFor(4);
  }
  expect(await predicate(), context).toBe(true);
}

test('DEV stand at game camera: real keyboard Down → Back + Heavy shows cast, loop, tug, release, fall and grounded hold (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });

  const manifest = JSON.parse(readFileSync(path.resolve(process.cwd(), 'public/art/fight/manifest.json'), 'utf8'));
  expect(manifest[KEY]).toHaveLength(3);
  expect(manifest[KEY][0], 'slot 0 is the exact reused idle-a registration (no scale or size jump on stance return)').toEqual(manifest.angelika[0]);
  expect(manifest[KEY][2], 'slot 2 is the exact approved b-load tug drawing reused from Overhead Crack').toEqual(manifest.angelikaOverheadCrack[3]);
  expect(manifest[KEY][1].height * manifest[KEY][1].scale, 'low cast drawing is a reduced stance height, not fighter scaling')
    .toBeLessThan(manifest[KEY][0].height * manifest[KEY][0].scale);

  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  const hpBefore = await hpNow(page, 'worker');

  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await expect(page.locator('#player-technique')).toContainText('ПОСЛЕДНИЙ ТАНЕЦ');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-pose')) === '1'
    && Number(await attr(page, 'player-action-time')) < 0.21,
  'last-dance-cast-low-1366x768-ru.png');

  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'player>worker'
    && (await attr(page, 'last-dance-stage')) === 'latched',
  'last-dance-latch-loop-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'latch draws the closed-loop cast key pose 1').toBe('1');
  const workerAtCatch = Number(await attr(page, 'worker-x'));
  const angelikaAtCatch = Number(await attr(page, 'player-x'));
  expect(workerAtCatch, 'caught rival starts on Angelika facing side').toBeGreaterThan(angelikaAtCatch);

  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging',
  'last-dance-tug-pull-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'committed tug draws the approved b-load gather key (pose 2)').toBe('2');

  let releaseX = workerAtCatch, sawRelease = false;
  for (let i = 0; i < 240 && !sawRelease; i++) {
    releaseX = Number(await attr(page, 'worker-x'));
    sawRelease = (await attr(page, 'last-dance-stage')) === 'released';
    if (!sawRelease) await page.clock.runFor(4);
  }
  expect(sawRelease, 'committed tug reaches the release boundary').toBe(true);
  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'released',
  'last-dance-release-loop-off-before-floor-1366x768-ru.png', 40);
  // Loop has detached at release: data-last-dance-stage stays released and never returns to latched/tugging.
  expect(await attr(page, 'last-dance-stage'), 'loop is released before floor impact').toBe('released');
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === ''
    && (await attr(page, 'worker-reaction')) === 'down' && Number(await attr(page, 'worker-y')) > 8,
  'last-dance-detached-fall-1366x768-ru.png', 120);
  const pull = workerAtCatch - releaseX;
  expect(pull, `tug pulls the caught ankle toward Angelika (${pull.toFixed(1)} world px)`).toBeGreaterThan(20);
  expect(pull, 'tug displacement stays inside LAST_DANCE_MAX_PULL (220 world px)').toBeLessThanOrEqual(222);
  expect(releaseX - Number(await attr(page, 'player-x')), 'no side switch at release').toBeGreaterThan(0);

  // Grounded hold after floor landing (past the transfer fall), with the rival lying on the floor and no whip loop attached.
  for (let i = 0; i < 200 && (await attr(page, 'worker-reaction')) !== 'down'; i++) await page.clock.runFor(8);
  await page.clock.runFor(380);
  expect(await attr(page, 'worker-reaction'), 'rival remains in the grounded downed hold after landing').toBe('down');
  expect(await attr(page, 'last-dance'), 'no live loop remains during the grounded hold').toBe('');
  await page.screenshot({ path: path.join(shots(), 'last-dance-grounded-hold-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(hpBefore - await hpNow(page, 'worker'), 'the confirmed tug resolves exactly 12 HP damage once on human Street input').toBe(12);
  await waitFightersIdle(page);
  expect(Number(await attr(page, 'worker-y')), 'rival rises naturally back to the floor').toBe(0);
  expect(errors).toEqual([]);
});

test('real keyboard preserves every sibling heavy route on DEV stand and keeps command priority (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard precedence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });

  // Plain Back + Heavy without Down history stays #1186 Lash Backhand.
  await positionAtGap(page, 400, 'p1');
  await waitFightersIdle(page);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'simple Back + Heavy stays Lash Backhand (#1186)').toBe(LASH);
  await page.keyboard.up('KeyA');
  await actionClears(page, 'player');
  await page.clock.runFor(600);

  // Newer Back → Forward + Heavy closes the history and keeps #1179 Take It from the Top.
  await positionAtGap(page, 320, 'p1');
  await waitFightersIdle(page);
  await tap(page, 'KeyA', 40, 40);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(30);
  expect(await attr(page, 'player-action'), 'Back → Forward + Heavy keeps Take It from the Top (#1179)').toBe(START_AGAIN);
  await page.keyboard.up('KeyD');
  await actionClears(page, 'player');
  await page.clock.runFor(600);

  // Neutral Heavy stays #1185 Overhead Crack.
  await positionAtGap(page, 500, 'p1', 20);
  await waitFightersIdle(page);
  await tap(page, 'KeyK', 30, 30);
  expect(await attr(page, 'player-action'), 'neutral Heavy keeps Overhead Crack (#1185)').toBe(OVERHEAD);
  await actionClears(page, 'player');
  await page.clock.runFor(600);

  // Held Down + Heavy keeps Crouch Elbow.
  await positionAtGap(page, 200, 'p1', 20);
  await waitFightersIdle(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(30);
  expect(await attr(page, 'player-action'), 'held Down + Heavy keeps Crouch Elbow').toBe(CROUCH_ELBOW);
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');

  // Complete Down → Back + Heavy with Back released before the press also starts Last Dance.
  await page.clock.runFor(600);
  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  await lastDanceChord(page, { holdBack: false });
  await actionBecomes(page, 'player', KEY);
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public two-human Versus: low guard block on cue, aerial miss and out-of-range whiff punish on real rival input (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus two-human defensive outcomes on desktop');
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await openVersusTwoHuman(page, 'angelika', 'boxer');

  // Low guard (ArrowDown + Digit5 on seat p2 in two-human Versus) blocks the low cast without latch.
  await positionAtGap(page, 380, 'p1');
  await waitFightersIdle(page);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const lowHp = await hpNow(page, 'worker');
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active' && (await attr(page, 'worker-blocking')) === 'true',
  'versus-low-guard-blocks-last-dance-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'last-dance'), 'low guard never starts the loop attachment').toBe('');
  expect(await hpNow(page, 'worker'), 'a legal low guard takes no HP damage from Last Dance').toBe(lowHp);
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(600);

  // Aerial rival jumps on cue with Digit6 (seat p2 jump): the floor-level cast misses and never latches.
  await waitFightersIdle(page);
  await positionAtGap(page, 380, 'p1');
  await waitFightersIdle(page);
  const airHp = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(24);
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyA');
  await actionBecomes(page, 'player', KEY);
  await page.keyboard.down('Digit6');
  await page.clock.runFor(40);
  await page.keyboard.up('Digit6');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active' && Number(await attr(page, 'worker-y')) > 0,
  'versus-last-dance-aerial-miss-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'last-dance')).toBe('');
  expect(await hpNow(page, 'worker'), 'an airborne rival takes no tug damage').toBe(airHp);
  await page.clock.runFor(500);

  // Out-of-range whiff beyond the forward ankle band leaves a punishable recovery.
  await waitFightersIdle(page);
  await positionAtGap(page, 610, 'p1', 18);
  await waitFightersIdle(page);
  const farHp = await hpNow(page, 'worker');
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active',
  'versus-last-dance-out-of-range-whiff-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'last-dance'), 'out-of-range whiff never latches').toBe('');
  expect(await hpNow(page, 'worker'), 'out-of-range whiff deals no damage to Boxer').toBe(farHp);
  await page.clock.runFor(600);

  // Inner out-of-range miss (too close for the floor loop): whiffs cleanly and the rival punishes inside the live recovery on real Light presses.
  await waitFightersIdle(page);
  await positionAtGap(page, 170, 'p1', 10);
  await waitFightersIdle(page);
  const innerGap = await gap(page);
  expect(innerGap, 'inner whiff spacing sits below the loop overlap band').toBeLessThanOrEqual(195);
  const innerHp = await hpNow(page, 'worker');
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active',
  'versus-last-dance-inner-whiff-active-1366x768-ru.png');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) === KEY && Number(await attr(page, 'player-action-time')) < 0.45; i++) {
    await page.clock.runFor(8);
  }
  expect(await attr(page, 'last-dance'), 'inner whiff never latches').toBe('');
  expect(await hpNow(page, 'worker'), 'inner whiff deals no damage to Boxer').toBe(innerHp);
  let punishedInsideAction = false;
  for (let i = 0; i < 150 && !punishedInsideAction; i++) {
    const hadCastAtStart = (await attr(page, 'player-action')) === KEY;
    if (!hadCastAtStart) break;
    const hpA = await hpNow(page, 'player');
    await page.keyboard.down('ArrowLeft');
    await page.clock.runFor(16);
    await page.keyboard.up('ArrowLeft');
    await tap(page, 'Digit1', 24, 12);
    if (hadCastAtStart && (await hpNow(page, 'player')) < hpA) punishedInsideAction = true;
  }
  await page.screenshot({ path: path.join(shots(), 'versus-last-dance-whiff-punish-recovery-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(punishedInsideAction, 'the whiffed lash leaves recovery short enough for a real rival punish').toBe(true);
  expect(errors).toEqual([]);
});

test('public two-human Versus: both facings catch and pull once on Boxer and a different-proportion target (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // P1 Angelika facing right vs Boxer.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  const hpBox0 = await hpNow(page, 'worker');
  await lastDanceChord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging',
  'versus-p1-last-dance-tug-boxer-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'P1 Last Dance lands its single 12-damage tug on Boxer').toBe(hpBox0 - 12);
  await waitFightersIdle(page);

  // Second active roster target with different proportions: Bandit.
  await page.goto(`${origin}/game.html?lang=ru`);
  await openVersusTwoHuman(page, 'angelika', 'bandit');
  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  const hpBandit = await hpNow(page, 'worker');
  await lastDanceChord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging'
    || (await attr(page, 'last-dance-stage')) === 'latched',
  'versus-p1-last-dance-bandit-loop-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'Bandit with different proportions is caught and tugged once').toBe(hpBandit - 12);
  await waitFightersIdle(page);

  // P2 Angelika facing left vs Boxer: relative Back is ArrowRight, Heavy is Digit2.
  await page.goto(`${origin}/game.html?lang=ru`);
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 395, 'p2');
  await waitFightersIdle(page);
  const facingBefore = await attr(page, 'worker-facing');
  expect(facingBefore, 'P2 Angelika starts facing left on P1 Boxer').toBe('-1');
  const hpBox1 = await hpNow(page, 'player');
  await lastDanceChord(page, { down: 'ArrowDown', back: 'ArrowRight', heavy: 'Digit2' });
  await actionBecomes(page, 'worker', KEY);
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'worker>player'
    && (await attr(page, 'last-dance-stage')) === 'tugging',
  'versus-p2-facing-left-last-dance-tug-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-reaction')) === 'down' && Number(await attr(page, 'player-y')) === 0,
  'versus-p2-facing-left-last-dance-down-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'left-facing P2 Last Dance pulls and lands one 12-damage tug').toBe(hpBox1 - 12);
  expect(errors).toEqual([]);
});

test('Last Dance schedules one far and one near loop stroke around the caught seat in Canvas draw order (#1198)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus Canvas draw order on desktop');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const loopShots = verificationDirectory(test.info(), 'issue-1198');
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await traceArenaCanvas(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  const boxerSprite = /\/art\/fight\/boxer-\d+\.webp$/;
  const banditSprite = /\/art\/fight\/bandit-proportions\/hurt\.webp$/;
  const matchups: ReadonlyArray<{
    p1: string; p2: string; caster: 'p1' | 'p2'; victimSprite: RegExp; label: string;
  }> = [
    { p1: 'angelika', p2: 'boxer', caster: 'p1', victimSprite: boxerSprite, label: 'boxer-p2' },
    { p1: 'boxer', p2: 'angelika', caster: 'p2', victimSprite: boxerSprite, label: 'boxer-p1' },
    { p1: 'angelika', p2: 'bandit', caster: 'p1', victimSprite: banditSprite, label: 'bandit-p2' },
    { p1: 'bandit', p2: 'angelika', caster: 'p2', victimSprite: banditSprite, label: 'bandit-p1' },
  ];
  for (const matchup of matchups) {
    await openVersusTwoHuman(page, matchup.p1, matchup.p2);
    const casterSlot = matchup.caster === 'p1' ? 'player' : 'worker';
    const victimSlot = matchup.caster === 'p1' ? 'worker' : 'player';
    const keys = matchup.caster === 'p1'
      ? { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' }
      : { down: 'ArrowDown', back: 'ArrowRight', heavy: 'Digit2' };
    await positionAtGap(page, 395, matchup.caster);
    await waitFightersIdle(page);
    const hpBefore = await hpNow(page, victimSlot);
    await resetLoopTrace(page);
    await lastDanceChord(page, keys);
    await actionBecomes(page, casterSlot, KEY);
    await waitForArena(page, async () => (await attr(page, 'last-dance')) === `${casterSlot}>${victimSlot}`
      && (await attr(page, 'last-dance-stage')) === 'latched',
    `${matchup.label}: latch reached`);
    expectCaughtSeatLoop(await loopTrace(page), matchup.victimSprite, `${matchup.label} latch`);
    await page.screenshot({ path: path.join(loopShots, `${matchup.label}-latch-1366x768-ru.png`) });

    await waitForArena(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging',
      `${matchup.label}: tug reached`, 300);
    expectCaughtSeatLoop(await loopTrace(page), matchup.victimSprite, `${matchup.label} tug`);
    await page.screenshot({ path: path.join(loopShots, `${matchup.label}-tug-1366x768-ru.png`) });

    await waitForArena(page, async () => (await attr(page, 'last-dance-stage')) === 'released',
      `${matchup.label}: release reached`, 120);
    const releaseTrace = await loopTrace(page);
    expect(ringStrokes(releaseTrace), `${matchup.label} release: both loop halves disappear`).toHaveLength(0);
    expect(lashStrokes(releaseTrace), `${matchup.label} release: the free lash stays on the caster`).toHaveLength(1);
    if (matchup.label === 'boxer-p2') {
      await page.screenshot({ path: path.join(loopShots, `${matchup.label}-release-1366x768-ru.png`) });
    }
    await resetLoopTrace(page);
    await actionClears(page, casterSlot);
    expect((await loopTrace(page)).ringEvents, `${matchup.label}: no loop stroke returns after release`).toHaveLength(0);
    expect(hpBefore - await hpNow(page, victimSlot), `${matchup.label}: the confirmed tug lands its one 12-damage hit`).toBe(12);
    await waitFightersIdle(page);
  }

  // Guard and whiff never draw either loop half on any frame through the cast.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 380, 'p1');
  await waitFightersIdle(page);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const guardHp = await hpNow(page, 'worker');
  await resetLoopTrace(page);
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await waitForArena(page, async () => (await attr(page, 'player-cel')) === 'active' && (await attr(page, 'worker-blocking')) === 'true',
    'low guard: active cast meets the guard', 240);
  expect((await loopTrace(page)).ringEvents, 'low guard active: never draws a loop stroke').toHaveLength(0);
  await page.screenshot({ path: path.join(loopShots, 'guard-no-loop-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect((await loopTrace(page)).ringEvents, 'low guard recovery: never draws a loop stroke').toHaveLength(0);
  expect(await hpNow(page, 'worker'), 'low guard takes no Last Dance damage').toBe(guardHp);
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(600);

  await waitFightersIdle(page);
  await positionAtGap(page, 610, 'p1', 18);
  await waitFightersIdle(page);
  const whiffHp = await hpNow(page, 'worker');
  await resetLoopTrace(page);
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await waitForArena(page, async () => (await attr(page, 'player-cel')) === 'active',
    'out-of-range whiff: active cast window reached', 240);
  expect((await loopTrace(page)).ringEvents, 'out-of-range whiff active: never draws a loop stroke').toHaveLength(0);
  await page.screenshot({ path: path.join(loopShots, 'whiff-no-loop-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect((await loopTrace(page)).ringEvents, 'out-of-range whiff recovery: never draws a loop stroke').toHaveLength(0);
  expect(await hpNow(page, 'worker'), 'out-of-range whiff deals no Last Dance damage').toBe(whiffHp);
  expect(errors).toEqual([]);
});

test('remapped Heavy, emulated standard pad, guide and English HUD run Last Dance on the shared route (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'remapped keyboard, emulated pad and guide on desktop');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  // Remapped Heavy KeyH: unbound default KeyK never starts; Down → Back + KeyH starts Last Dance.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' }, { p1Heavy: ['KeyH'] });
  await positionAtGap(page, 395, 'p1');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(50);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(50);
  await tap(page, 'KeyK');
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'unbound default KeyK never starts Last Dance').toBe('');
  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  const remapHp = await hpNow(page, 'worker');
  await lastDanceChord(page, { heavy: 'KeyH' });
  await actionBecomes(page, 'player', KEY);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'remapped Down → Back + KeyH lands the same single tug').toBe(remapHp - 12);
  await waitFightersIdle(page);

  // Guide and EN HUD names.
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Последний танец' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('H');
  await expect(guide.locator('.guide-item').filter({ hasText: 'Наотмашь' })).toHaveCount(1);

  const en = await page.context().newPage();
  try {
    await en.setViewportSize({ width: 1366, height: 768 });
    await loadStand(en, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
    await positionAtGap(en, 395, 'p1');
    await lastDanceChord(en);
    await actionBecomes(en, 'player', KEY);
    await expect(en.locator('#player-technique')).toContainText('LAST DANCE');
    await shotWhen(en, async () => (await attr(en, 'last-dance')) === 'player>worker',
    'last-dance-latch-1366x768-en.png');
    await actionClears(en, 'player');
  } finally {
    await en.close();
  }

  // Fresh page with an API-emulated standard pad: D-pad Down (13) → D-pad Left (14) + Heavy (2).
  const padPage = await page.context().newPage();
  try {
    await padPage.addInitScript(() => {
      const make = (id: string, index: number) => ({
        id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      });
      const pads = [make('Xbox Wireless Controller', 0)];
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: () => pads.filter(pad => pad.connected),
      });
      (window as unknown as { __pads: unknown }).__pads = {
        setButton(slot: number, index: number, pressed: boolean) {
          const pad = pads[slot]!;
          pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
          pad.timestamp += 1;
        },
      };
    });
    await loadStand(padPage, { p1: 'angelika', p2: 'boxer' });
    const setPad = (button: number, pressed: boolean): Promise<void> => padPage.evaluate(({ button, pressed }) => {
      (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, button, pressed);
    }, { button, pressed });
    for (let attempt = 0; attempt < 3 && !(await padPage.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
      await setPad(0, true);
      await padPage.clock.runFor(80);
      await setPad(0, false);
      await padPage.clock.runFor(80);
    }
    await positionAtGap(padPage, 395, 'p1');
    await waitFightersIdle(padPage);
    const padHp0 = await hpNow(padPage, 'worker');
    await setPad(13, true);
    await padPage.clock.runFor(48);
    await setPad(13, false);
    await padPage.clock.runFor(40);
    await setPad(14, true);
    await padPage.clock.runFor(48);
    await setPad(2, true);
    await padPage.clock.runFor(30);
    await setPad(2, false);
    await actionBecomes(padPage, 'player', KEY);
    await padPage.clock.runFor(40);
    await setPad(14, false);
    await shotWhen(padPage, async () => (await attr(padPage, 'last-dance')) === 'player>worker',
    'pad-last-dance-latch-1366x768-ru.png');
    await actionClears(padPage, 'player');
    expect(await hpNow(padPage, 'worker'), 'pad Down → Back + Heavy lands one Last Dance tug').toBe(padHp0 - 12);
  } finally {
    await padPage.close();
  }
  expect(errors).toEqual([]);
});

test('the body-line Last Dance loop and tug stay framed across required viewports, orientation change and 200% zoom (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on desktop');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewports: ReadonlyArray<readonly [number, number]> = [
    [320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080],
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 395, 'p1');
    await waitFightersIdle(page);
    await lastDanceChord(page);
    await actionBecomes(page, 'player', KEY);
    await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'player>worker',
    `last-dance-loop-${width}x${height}-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena box`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    expect(box!.x, `${width}x${height}: arena left edge is inside the viewport`).toBeGreaterThanOrEqual(-2);
    expect(box!.x + box!.width, `${width}x${height}: arena right edge is inside the viewport`).toBeLessThanOrEqual(width + 2);
    await actionClears(page, 'player');
    await waitFightersIdle(page);
    await page.clock.runFor(400);
  }
  // 200% zoom equivalent on the same open page (1366x768 at 200%).
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await positionAtGap(page, 395, 'p1');
  await waitFightersIdle(page);
  await lastDanceChord(page);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'player>worker',
  'last-dance-loop-683x384-200pct-zoom-ru.png');
  await actionClears(page, 'player');

  expect(errors).toEqual([]);
});

test('Animation Viewer renders Last Dance on canvas with the closed ankle loop on desktop and phone viewports (#1188)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer scene evidence on desktop runner');
  test.setTimeout(180_000);
  const latchStep = Math.round((0.21 + 0.04) * 120); // 0.25 s: inside the active latch loop step
  const tugStep = Math.round(0.42 * 120); // 0.42 s: inside the committed pull loop step
  for (const [w, h] of [[1366, 768], [390, 844]] as const) {
    const vp = await browser.newPage({ viewport: { width: w, height: h } });
    try {
      const vpErrors: string[] = [];
      vp.on('pageerror', error => vpErrors.push(error.message));
      await vp.goto(`${origin}/animations.html?char=angelika&id=${KEY}`);
      await expect(vp.locator('#viewer-scene')).toHaveValue(KEY);
      await expect(vp.locator('#viewer-load')).toHaveText('', { timeout: 60_000 });
      const canvas = vp.locator('#viewer-canvas');
      await expect(canvas).toHaveAttribute('data-main-draws', /^[1-9]\d*$/, { timeout: 30_000 });
      for (const [label, step] of [['latch', latchStep], ['tug', tugStep]] as const) {
        await vp.locator('#viewer-range').evaluate((el, value) => {
          (el as HTMLInputElement).value = String(value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }, step);
        await vp.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const colors = await vp.locator('#viewer-canvas').evaluate(el => {
          const c = (el as HTMLCanvasElement).getContext('2d')!;
          const data = c.getImageData(0, 0, (el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height).data;
          const set = new Set<string>();
          for (let i = 0; i < data.length; i += 400) set.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
          return set.size;
        });
        expect(colors, `${w}x${h} ${label}: viewer canvas paints real non-blank artwork`).toBeGreaterThan(40);
        await vp.screenshot({ path: path.join(shots(), `viewer-last-dance-${label}-${w}x${h}-ru.png`) });
      }
      expect(vpErrors).toEqual([]);
    } finally {
      await vp.close();
    }
  }
});

test('mobile touch panel performs Down → Back + Heavy with real multi-touch fingers at the game camera (#1188)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  await expect(control('heavy')).toBeVisible();
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(({ x, y, input }) => !!document.elementFromPoint(x, y)?.closest(`[data-input="${input}"]`), {
      x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, input: inputName,
    }), `${inputName} is reachable at its center`).toBe(true);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };

  for (let i = 0; i < 80; i++) {
    const g = await gap(page);
    if (Math.abs(g - 395) <= 14) break;
    const meX = Number(await attr(page, 'player-x')), otherX = Number(await attr(page, 'worker-x'));
    const c = await center(otherX > meX ? 'right' : 'left', 100 + i);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
  }
  await page.clock.runFor(300);
  await waitFightersIdle(page);

  const backName = Number(await attr(page, 'player-facing')) === -1 ? 'right' : 'left';
  const downPoint = await center('down', 401);
  const backPoint = await center(backName, 402);
  const heavyPoint = await center('heavy', 403);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(56);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint] });
  await page.clock.runFor(48);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint, heavyPoint] });
  await page.clock.runFor(32);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [backPoint] });
  await page.clock.runFor(24);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'player>worker',
  'touch-last-dance-loop-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'touch Down → Back + Heavy lands one 12-damage tug').toBe(hp0 - 12);
  expect(errors).toEqual([]);
});

/**
 * Keeps the human rival standing calm and unguarded — or crouching unguarded on
 * the lure pass — inside the ankle corridor the production policy reads for Last
 * Dance, and only observes when the CPU starts the cast. Never injects a state.
 */
async function driveCpuLastDance(page: Page, cpuSlot: 'worker' | 'player', maxSteps = 5200, lureCrouch = true): Promise<{ started: boolean; startGap: number }> {
  const humanSlot = cpuSlot === 'worker' ? 'player' : 'worker';
  const leftKey = humanSlot === 'player' ? 'KeyA' : 'ArrowLeft';
  const rightKey = humanSlot === 'player' ? 'KeyD' : 'ArrowRight';
  const downKey = humanSlot === 'player' ? 'KeyS' : 'ArrowDown';
  try {
    for (let i = 0; i < maxSteps; i++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if ((await attr(page, `${cpuSlot}-action`)) === KEY) return { started: true, startGap: await gap(page) };
      const meX = Number(await attr(page, `${humanSlot}-x`)), cpuX = Number(await attr(page, `${cpuSlot}-x`));
      const g = Math.abs(cpuX - meX);
      const humanBusy = (await attr(page, `${humanSlot}-action`)) !== '' || (await attr(page, `${humanSlot}-reaction`)) !== ''
        || Number(await attr(page, `${humanSlot}-y`)) > 0;
      if (humanBusy) {
        await page.keyboard.up(leftKey); await page.keyboard.up(rightKey); await page.keyboard.up(downKey);
        await page.clock.runFor(24);
        continue;
      }
      const towardKey = cpuX > meX ? rightKey : leftKey;
      const awayKey = cpuX > meX ? leftKey : rightKey;
      if (g < 335) {
        await page.keyboard.up(downKey); await page.keyboard.up(towardKey);
        await page.keyboard.down(awayKey);
        await page.clock.runFor(28);
        await page.keyboard.up(awayKey);
        await page.clock.runFor(28);
      } else if (g > 410) {
        await page.keyboard.up(downKey); await page.keyboard.up(awayKey);
        await page.keyboard.down(towardKey);
        await page.clock.runFor(24);
        await page.keyboard.up(towardKey);
        await page.clock.runFor(24);
      } else {
        await page.keyboard.up(leftKey); await page.keyboard.up(rightKey);
        if (lureCrouch) await page.keyboard.down(downKey);
        else await page.keyboard.up(downKey);
        await page.clock.runFor(20);
      }
    }
    return { started: (await attr(page, `${cpuSlot}-action`)) === KEY, startGap: await gap(page) };
  } finally {
    await page.keyboard.up(leftKey);
    await page.keyboard.up(rightKey);
    await page.keyboard.up(downKey);
  }
}

test('named production angelika CPU starts Last Dance and plays exchanges with block or evasion on cue on Story, Versus and Practice (#1188)', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU entry points on desktop');
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  // 1. Story service at dressing-room on Warmup and Street: deterministic start, multiple actual exchanges (clean catch, then low-guard block on Street / jump evasion on Warmup).
  const openStoryCpuPage = async (difficulty: 'warmup' | 'street'): Promise<Page> => {
    const story = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await pinRoundSeed(story, 1);
    await story.addInitScript(({ diff, p1, p2 }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1, p2 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
    }, { diff: difficulty, p1: P1_KEYS, p2: P2_KEYS });
    await story.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
    await story.goto(`${origin}/game.html?lang=ru&renderScale=0.5`);
    await story.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
    await story.locator('#continue').click();
    await expect(story.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
    await skipIntro(story);
    await expect(story.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(story.locator('body')).toHaveAttribute('data-stage', 'service');
    await expect(story.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
    await expect(story.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
    await expect(arena(story)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(arena(story)).toHaveAttribute('data-arena', 'dressing-room');
    await story.locator('#arena').focus();
    await waitPhase(story, 'fighting');
    return story;
  };

  for (const difficulty of ['warmup', 'street'] as const) {
    const expectedCpuDamage = difficulty === 'warmup' ? 8 : 12;

    // Exchange A: deterministic production-angelika start on a crouching ankle-band lure and a clean catch/tug.
    const storyCatch = await openStoryCpuPage(difficulty);
    try {
      const first = await driveCpuLastDance(storyCatch, 'worker', 3600, true);
      expect(first.started, `Story ${difficulty}: production angelika CPU starts Last Dance`).toBe(true);
      expect(first.startGap).toBeGreaterThanOrEqual(280);
      expect(first.startGap).toBeLessThanOrEqual(470);
      await shotWhen(storyCatch, async () => (await attr(storyCatch, 'last-dance')) === 'worker>player',
      `story-service-${difficulty}-cpu-last-dance-latch-1366x768-ru.png`, 500);
      const hpBeforeTug = await hpNow(storyCatch, 'player');
      for (let i = 0; i < 300 && (await attr(storyCatch, 'worker-action')) !== ''; i++) await storyCatch.clock.runFor(20);
      expect(hpBeforeTug - await hpNow(storyCatch, 'player'), `Story ${difficulty}: CPU Last Dance tug lands its one scaled damage`).toBe(expectedCpuDamage);
      await shotWhen(storyCatch, async () => (await attr(storyCatch, 'player-reaction')) === 'down',
      `story-service-${difficulty}-cpu-last-dance-down-1366x768-ru.png`, 200);
    } finally {
      await storyCatch.close();
    }

    // Exchange B (second actual exchange on a fresh exchange entry): answered on cue with low guard or jump evasion.
    const storyAnswer = await openStoryCpuPage(difficulty);
    try {
      const second = await driveCpuLastDance(storyAnswer, 'worker', 3600, true);
      expect(second.started, `Story ${difficulty}: CPU offers the follow-up Last Dance exchange`).toBe(true);
      const hpAtCast = await hpNow(storyAnswer, 'player');
      if (difficulty === 'street') {
        await storyAnswer.keyboard.down('KeyS');
        await storyAnswer.keyboard.down('KeyL');
        let latchedInBlock = false, shotTaken = false;
        for (let i = 0; i < 200 && (await attr(storyAnswer, 'worker-action')) !== ''; i++) {
          await storyAnswer.clock.runFor(12);
          if (!shotTaken && (await attr(storyAnswer, 'worker-cel')) === 'active') {
            await storyAnswer.screenshot({ path: path.join(shots(), 'story-service-street-cpu-last-dance-low-block-1366x768-ru.png') });
            shotTaken = true;
          }
          if ((await attr(storyAnswer, 'last-dance')) !== '') latchedInBlock = true;
        }
        await storyAnswer.keyboard.up('KeyL');
        await storyAnswer.keyboard.up('KeyS');
        if (!shotTaken) await storyAnswer.screenshot({ path: path.join(shots(), 'story-service-street-cpu-last-dance-low-block-1366x768-ru.png') });
        expect(shotTaken, 'Story Street: CPU cast reached its active window while the player held low guard').toBe(true);
        expect(latchedInBlock, 'Story Street: low guard on cue never latches against the CPU cast').toBe(false);
        expect(await hpNow(storyAnswer, 'player'), 'Story Street: low guard on cue takes no HP damage from the CPU cast').toBe(hpAtCast);
      } else {
        await storyAnswer.keyboard.down('KeyI');
        await storyAnswer.clock.runFor(40);
        await storyAnswer.keyboard.up('KeyI');
        await shotWhen(storyAnswer, async () => (await attr(storyAnswer, 'worker-action')) === KEY
          && Number(await attr(storyAnswer, 'player-y')) > 0,
        'story-service-warmup-cpu-last-dance-evasion-1366x768-ru.png', 120);
        let latchedInAir = false;
        for (let i = 0; i < 200 && (await attr(storyAnswer, 'worker-action')) !== ''; i++) {
          await storyAnswer.clock.runFor(12);
          if ((await attr(storyAnswer, 'last-dance')) !== '') latchedInAir = true;
        }
        expect(latchedInAir, 'Story Warmup: jumped rival is not caught by the answered cast').toBe(false);
        expect(await hpNow(storyAnswer, 'player'), 'Story Warmup: evaded cast deals no HP damage').toBe(hpAtCast);
      }
    } finally {
      await storyAnswer.close();
    }
  }

  // 2. Public Versus Against CPU on Street (Angelika as CPU opponent).
  await pinRoundSeed(page, 1);
  await settings(page, { difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await waitPhase(page, 'fighting');
  await arena(page).focus();

  const versus = await driveCpuLastDance(page, 'worker', 3600, true);
  expect(versus.started, 'public Versus CPU Angelika starts Last Dance').toBe(true);
  await page.keyboard.up('KeyS');
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'worker>player',
  'versus-cpu-last-dance-latch-1366x768-ru.png', 500);
  for (let i = 0; i < 300 && (await attr(page, 'worker-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'last-dance'), 'Versus CPU loop releases cleanly').toBe('');
  await waitFightersIdle(page);

  // 3. Active Free Practice CPU dummy Angelika on practice.html (seed 0 default session still reaches the move).
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));
  if ((await attr(page, 'practice-mode')) !== 'free') {
    await page.keyboard.press('Escape');
    await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
    for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
    await page.clock.runFor(50);
  }
  if (await page.locator('#practice-free-setup').isHidden()) {
    await page.keyboard.press('Escape');
    await expect(page.locator('#practice-free-setup')).toBeVisible();
  }
  const setup = page.locator('#practice-free-setup');
  await setup.locator('[data-player="boxer"]').click();
  await setup.locator('[data-dummy="angelika"]').click();
  await setup.locator('[data-mode="cpu"]').click();
  await page.clock.runFor(60);
  if (await page.locator('#practice-free-setup').isVisible()) await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await arena(page).focus();

  const free = await driveCpuLastDance(page, 'worker', 3600, true);
  expect(free.started, 'active Free Practice CPU Angelika starts Last Dance without a round-seed gate').toBe(true);
  await page.keyboard.up('KeyS');
  await shotWhen(page, async () => (await attr(page, 'last-dance')) === 'worker>player',
  'free-practice-cpu-last-dance-latch-1366x768-ru.png', 500);
  for (let i = 0; i < 300 && (await attr(page, 'worker-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'last-dance'), 'Free Practice CPU loop releases cleanly').toBe('');
  expect(errors).toEqual([]);
});
