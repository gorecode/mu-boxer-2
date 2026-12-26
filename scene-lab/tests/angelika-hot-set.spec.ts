import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Angelika's Hot Set special (#1180) on the real browser hosts at the game
 * camera: real keyboard relative Back → Forward + Lead Kick with a remapped
 * Lead Kick key, the readable reveal and release, the 12-spike fan and single
 * −16 contact; ordinary Lead Kick independence; the pause guide entry; Versus
 * two-human P1 hit, P2 facing-left hit, standing block and crouch pass; and the
 * Animation Viewer hit/block/whiff outcomes in both facings.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1180');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  return Number((await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim());
};
const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['Space'], dodge: ['KeyU'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'] };
const settings = (page: Page, options: { locale?: 'ru' | 'en'; leadKick?: string[]; stage?: string } = {}): Promise<void> =>
  page.addInitScript(({ locale, p1, p2, stage }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
    if (stage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
    else localStorage.removeItem('mu-boxer.campaign');
  }, { locale: options.locale ?? 'ru', p1: options.leadKick ? { ...P1_KEYS, leadKick: options.leadKick } : P1_KEYS, p2: P2_KEYS, stage: options.stage }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 150 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}
async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; leadKick?: string[] } = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 30_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}
async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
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
  for (let i = 0; i < 180; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}
async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 12): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 220; i++) {
    const meX = await num(page, `${meSlot}-x`), otherX = await num(page, `${otherSlot}-x`);
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) { await page.clock.runFor(80); return gap(page); }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key); await page.clock.runFor(24); await page.keyboard.up(key); await page.clock.runFor(40);
  }
  return gap(page);
}
async function chord(page: Page, seat: 'p1' | 'p2', leadKickKey?: string): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing) : ((await num(page, `${otherSeat}-x`)) >= (await num(page, `${meSeat}-x`)) ? 1 : -1);
  const back = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const forward = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kick = leadKickKey ?? (seat === 'p1' ? 'KeyN' : 'Digit3');
  await page.keyboard.down(back); await page.clock.runFor(36); await page.keyboard.up(back); await page.clock.runFor(36);
  await page.keyboard.down(forward); await page.clock.runFor(36); await page.keyboard.up(forward); await page.clock.runFor(28);
  await page.keyboard.down(kick); await page.clock.runFor(30); await page.keyboard.up(kick);
}
async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(12);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}
async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 320 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}
interface LiveHotSet { age: number; spikes: number; hits: number; blocks: number; suppressed: number }
const parseLiveHotSet = (value: string): LiveHotSet | null => {
  const m = /^live@([0-9.]+):(\d+):(\d+):(\d+):(\d+)$/.exec(value);
  return m ? { age: Number(m[1]), spikes: Number(m[2]), hits: Number(m[3]), blocks: Number(m[4]), suppressed: Number(m[5]) } : null;
};
interface LastHotSet { result: 'hit' | 'block' | 'whiff'; hits: number; blocks: number; suppressed: number }
const parseLastHotSet = (value: string): LastHotSet | null => {
  const m = /^(hit|block|whiff)@(\d+):(\d+):(\d+)$/.exec(value);
  return m ? { result: m[1] as LastHotSet['result'], hits: Number(m[2]), blocks: Number(m[3]), suppressed: Number(m[4]) } : null;
};
const observeHotSet = async (page: Page, seat: 'player' | 'worker', predicate: (value: string, state: LiveHotSet) => boolean, max = 500): Promise<{ value: string; state: LiveHotSet }> => {
  for (let i = 0; i < max; i++) {
    const value = await attr(page, `${seat}-hot-set`);
    const state = parseLiveHotSet(value);
    if (state && predicate(value, state)) return { value, state };
    await page.clock.runFor(8);
  }
  throw new Error(`Hot Set state never matched for ${seat} (${await attr(page, `${seat}-hot-set`)})`);
};
const waitHotSetLast = async (page: Page, seat: 'player' | 'worker', predicate: (last: LastHotSet) => boolean, max = 700): Promise<LastHotSet> => {
  for (let i = 0; i < max; i++) {
    const last = parseLastHotSet(await attr(page, `${seat}-hot-set-last`));
    if (last && predicate(last)) return last;
    await page.clock.runFor(8);
  }
  throw new Error(`Hot Set last result never matched for ${seat} (${await attr(page, `${seat}-hot-set-last`)})`);
};
const waitHotSetClear = async (page: Page, seat: 'player' | 'worker', max = 500): Promise<void> => {
  for (let i = 0; i < max && (await attr(page, `${seat}-hot-set`)) !== ''; i++) await page.clock.runFor(8);
  expect(await attr(page, `${seat}-hot-set`), 'the independent spike volley clears when its last spike ends').toBe('');
  expect(await attr(page, `${seat}-hot-set-spikes`)).toBe('');
};

const assertLike = (value: number, min: number, max: number): void => { expect(value).toBeGreaterThanOrEqual(min); expect(value).toBeLessThanOrEqual(max); };

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test('DEV stand game camera: remapped Lead Kick chord starts Hot Set, shows reveal/release/fan, resolves independent spike hits and recovers (#1180)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' }, { leadKick: ['KeyH'] });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat starts in the standing stance facing right').toHaveAttribute('data-player-facing', '1');
  expect(await gap(page), 'the default pair starts inside the medium Hot Set band').toBeGreaterThanOrEqual(420);

  // The old Lead Kick binding no longer resolves the chord with the remapped control.
  await chord(page, 'p1', 'KeyN');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'old Lead Kick key refuses the Hot Set chord after remap').not.toBe('angelikaHotSet');
  expect(await attr(page, 'player-hot-set')).toBe('');

  const hp0 = await hpNow(page, 'worker');
  await page.clock.runFor(300);
  await chord(page, 'p1', 'KeyH');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  // Readable startup: load cel before the reveal points appear.
  for (let i = 0; i < 120 && Number(await attr(page, 'player-action-time')) < 0.08; i++) await page.clock.runFor(4);
  await expect(arena(page)).toHaveAttribute('data-player-cel', 'windup');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '1');
  await page.screenshot({ path: path.join(shots, 'hot-set-startup-load-1366x768-ru.png') });
  for (let i = 0; i < 120 && Number(await attr(page, 'player-action-time')) < 0.26; i++) await page.clock.runFor(4);
  await page.screenshot({ path: path.join(shots, 'hot-set-reveal-armed-1366x768-ru.png') });
  // Release and the twelve-spike fan are live at the registered release key.
  const live = await observeHotSet(page, 'player', (_value, state) => state.spikes === 12);
  expect(live.state.spikes, `twelve individual spikes are live (${live.value})`).toBe(12);
  const tracks = (await attr(page, 'player-hot-set-spikes')).split(';').filter(Boolean).map(entry => entry.split('@')[0]);
  expect(tracks).toEqual(['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
  await page.screenshot({ path: path.join(shots, 'hot-set-release-fan-1366x768-ru.png') });
  // One spike resolves while others stay active, then the same volley lands further independent hits.
  const firstHit = await observeHotSet(page, 'player', (_value, state) => state.hits >= 1 && state.spikes > 0);
  expect(firstHit.state.hits).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: path.join(shots, 'hot-set-hit-1366x768-ru.png') });
  const lastHit = await waitHotSetLast(page, 'player', last => last.result === 'hit' && last.hits >= 2 && last.blocks === 0 && last.suppressed === 0);
  assertLike(lastHit.hits, 2, 12);
  await waitHotSetClear(page, 'player');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), `the volley deals ${lastHit.hits} independent spike hits of 2`).toBe(hp0 - lastHit.hits * 2);
  await page.screenshot({ path: path.join(shots, 'hot-set-aftermath-1366x768-ru.png') });

  // Ordinary Lead Kick keeps its standing route after the recovered special.
  await page.clock.runFor(300);
  await page.keyboard.down('KeyH'); await page.clock.runFor(28); await page.keyboard.up('KeyH');
  await page.clock.runFor(120);
  expect(['angelikaToeNudge', 'angelikaHotSet']).toContain(await attr(page, 'player-action'));
  expect(await attr(page, 'player-action')).toBe('angelikaToeNudge');
  await actionClears(page, 'player');

  // Pause guide names «Горячая укладка» with the remapped Lead Kick key.
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'Горячая укладка' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('H');
  await page.screenshot({ path: path.join(shots, 'hot-set-pause-guide-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Versus two-human: P1 hit, standing guard and crouch pass, then P2 facing-left hit at game camera (#1180)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  const p1Hp0 = await hpNow(page, 'worker');
  await chord(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  const p1Fan = await observeHotSet(page, 'player', (_value, state) => state.spikes === 12);
  expect(p1Fan.state.spikes, 'P1 releases all twelve independent spikes').toBe(12);
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p1-fan-1366x768-ru.png') });
  const p1Hit = await waitHotSetLast(page, 'player', last => last.result === 'hit' && last.hits >= 2);
  await waitHotSetClear(page, 'player');
  await actionClears(page, 'player');
  expect(p1Hp0 - await hpNow(page, 'worker'), `P1 clean fan lands ${p1Hit.hits} independent spike hits`).toBe(p1Hit.hits * 2);

  // Standing guard blocks the individual spikes for zero HP damage and spends guard meter.
  await page.clock.runFor(900);
  await positionAtGap(page, 720, 'p1');
  await page.keyboard.down('Digit5'); await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const blockedHp0 = await hpNow(page, 'worker');
  const guardBefore = Number(await attr(page, 'worker-guard'));
  await chord(page, 'p1', 'KeyN');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  const firstBlock = await observeHotSet(page, 'player', (_value, state) => state.blocks >= 1 && state.spikes > 0);
  expect(firstBlock.state.blocks, 'first guarded spike resolves while others remain active').toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-guard-1366x768-ru.png') });
  const blocked = await waitHotSetLast(page, 'player', last => last.result === 'block' && last.blocks >= 2 && last.hits === 0);
  await page.keyboard.up('Digit5');
  await waitHotSetClear(page, 'player');
  await actionClears(page, 'player');
  expect(blocked.hits, 'a blocked Hot Set fan deals zero HP damage').toBe(0);
  expect(await hpNow(page, 'worker'), 'a blocked Hot Set fan keeps full HP').toBe(blockedHp0);
  expect(Number(await attr(page, 'worker-guard')), 'blocked spikes still spend guard meter').toBeLessThan(guardBefore);

  // Crouching under the complete fan at medium spacing passes without a contact or HP loss.
  await page.clock.runFor(900);
  await positionAtGap(page, 720, 'p1');
  await page.keyboard.down('ArrowDown'); await page.clock.runFor(80);
  const crouchHp0 = await hpNow(page, 'worker');
  await chord(page, 'p1', 'KeyN');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  const crouchFan = await observeHotSet(page, 'player', (_value, state) => state.spikes === 12);
  expect(crouchFan.state.spikes).toBe(12);
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-crouch-pass-1366x768-ru.png') });
  const crouchLast = await waitHotSetLast(page, 'player', last => last.result === 'whiff' && last.hits === 0 && last.blocks === 0);
  await page.keyboard.up('ArrowDown');
  await waitHotSetClear(page, 'player');
  expect(crouchLast.hits + crouchLast.blocks, 'a crouching target passes below the complete fan').toBe(0);
  expect(await hpNow(page, 'worker'), 'a crouching target takes no HP damage').toBe(crouchHp0);

  // Real close keyboard light interrupts P1 Angelika's readable startup before release.
  await page.clock.runFor(900);
  await positionAtGap(page, 170, 'p1');
  const p1InterruptLast = await attr(page, 'player-hot-set-last');
  await chord(page, 'p1', 'KeyN');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  for (let i = 0; i < 60 && Number(await attr(page, 'player-action-time')) < 0.12; i++) await page.clock.runFor(4);
  await expect(arena(page)).toHaveAttribute('data-player-cel', 'windup');
  const p1HpBeforeInterrupt = await hpNow(page, 'player');
  await page.keyboard.press('Digit1');
  for (let i = 0; i < 100 && (await hpNow(page, 'player')) === p1HpBeforeInterrupt; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'player'), 'the real P2 Boxer light lands during the P1 startup').toBeLessThan(p1HpBeforeInterrupt);
  expect(await attr(page, 'player-action'), 'the interrupted startup cancels the P1 action').toBe('');
  expect(await attr(page, 'player-hot-set'), 'the interrupted P1 startup spawns no volley').toBe('');
  expect(await attr(page, 'player-hot-set-spikes')).toBe('');
  expect(await attr(page, 'player-hot-set-last'), 'an interrupted startup records no new volley result').toBe(p1InterruptLast);

  // P2 Angelika facing left mirrors the chord, reveals within the hair and lands independent hits on P1.
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  const p2Hp0 = await hpNow(page, 'player');
  await chord(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaHotSet');
  for (let i = 0; i < 120 && Number(await attr(page, 'worker-action-time')) < 0.26; i++) await page.clock.runFor(4);
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p2-facing-left-reveal-1366x768-ru.png') });
  const p2Fan = await observeHotSet(page, 'worker', (_value, state) => state.spikes === 12);
  expect(p2Fan.state.spikes, 'P2 facing left releases all twelve independent spikes').toBe(12);
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p2-facing-left-fan-1366x768-ru.png') });
  for (let i = 0; i < 160 && (await attr(page, 'worker-action')) === 'angelikaHotSet' && (await attr(page, 'worker-cel')) !== 'recovery'; i++) await page.clock.runFor(4);
  await expect(arena(page)).toHaveAttribute('data-worker-cel', 'recovery');
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p2-facing-left-recovery-1366x768-ru.png') });
  const p2Hit = await waitHotSetLast(page, 'worker', last => last.result === 'hit' && last.hits >= 2);
  await actionClears(page, 'worker');
  await waitHotSetClear(page, 'worker');
  expect(p2Hp0 - await hpNow(page, 'player'), `P2 facing-left fan lands ${p2Hit.hits} independent spike hits`).toBe(p2Hit.hits * 2);

  // P2 facing-left block: P1 Boxer holds guard and absorbs every independent spike with meter cost only.
  await page.clock.runFor(900);
  await positionAtGap(page, 720, 'p2');
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-blocking', 'true');
  const p2BlockHp0 = await hpNow(page, 'player');
  const p2Guard0 = Number(await attr(page, 'player-guard'));
  await chord(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaHotSet');
  await observeHotSet(page, 'worker', (_value, state) => state.blocks >= 1 && state.spikes > 0);
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p2-facing-left-guard-1366x768-ru.png') });
  const p2Block = await waitHotSetLast(page, 'worker', last => last.result === 'block' && last.blocks >= 2 && last.hits === 0);
  await page.keyboard.up('KeyL');
  await actionClears(page, 'worker');
  await waitHotSetClear(page, 'worker');
  expect(p2Block.hits, 'P2 facing-left guarded fan deals zero damage').toBe(0);
  expect(await hpNow(page, 'player')).toBe(p2BlockHp0);
  expect(Number(await attr(page, 'player-guard'))).toBeLessThan(p2Guard0);

  // P2 facing-left crouch pass: P1 Boxer ducks under the complete fan.
  await page.clock.runFor(900);
  await positionAtGap(page, 720, 'p2');
  await page.keyboard.down('KeyS'); await page.clock.runFor(80);
  const p2CrouchHp0 = await hpNow(page, 'player');
  await chord(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaHotSet');
  await observeHotSet(page, 'worker', (_value, state) => state.spikes === 12);
  await actionClears(page, 'worker');
  await page.screenshot({ path: path.join(shots, 'hot-set-versus-p2-facing-left-crouch-pass-1366x768-ru.png') });
  const p2Crouch = await waitHotSetLast(page, 'worker', last => last.result === 'whiff' && last.hits === 0 && last.blocks === 0);
  await page.keyboard.up('KeyS');
  await waitHotSetClear(page, 'worker');
  expect(p2Crouch.hits + p2Crouch.blocks).toBe(0);
  expect(await hpNow(page, 'player')).toBe(p2CrouchHp0);

  // Real close keyboard light interrupts P2 Angelika's startup before release.
  await page.clock.runFor(900);
  await positionAtGap(page, 170, 'p2');
  const p2InterruptLast = await attr(page, 'worker-hot-set-last');
  const p2HpBeforeInterrupt = await hpNow(page, 'worker');
  await chord(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaHotSet');
  for (let i = 0; i < 60 && Number(await attr(page, 'worker-action-time')) < 0.12; i++) await page.clock.runFor(4);
  await expect(arena(page)).toHaveAttribute('data-worker-cel', 'windup');
  await page.keyboard.press('KeyJ');
  for (let i = 0; i < 100 && (await hpNow(page, 'worker')) === p2HpBeforeInterrupt; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker'), 'the real P1 Boxer light lands during the P2 startup').toBeLessThan(p2HpBeforeInterrupt);
  expect(await attr(page, 'worker-action'), 'the interrupted P2 startup cancels the action').toBe('');
  expect(await attr(page, 'worker-hot-set'), 'the interrupted P2 startup spawns no volley').toBe('');
  expect(await attr(page, 'worker-hot-set-spikes')).toBe('');
  expect(await attr(page, 'worker-hot-set-last')).toBe(p2InterruptLast);
  expect(errors).toEqual([]);
});

test('Animation Viewer stages Hot Set hit, block and whiff in both facings (#1180)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.clock.resume();
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=angelika&id=angelikaHotSet&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `angelika:angelikaHotSet:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      await scrub(Math.round(0.26 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaHotSet-1');
      await page.screenshot({ path: path.join(shots, `hot-set-viewer-armed-${outcome}-side-${side}-1366x768-ru.png`) });
      await scrub(Math.round(0.42 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaHotSet-2');
      await page.screenshot({ path: path.join(shots, `hot-set-viewer-release-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') {
        expect(hp, `viewer hit side=${side} resolves independent spike damage`).toBeLessThan(maxHp);
        expect((maxHp - hp) % 2, `viewer hit side=${side} is a whole number of 2-damage spikes`).toBe(0);
        expect(maxHp - hp).toBeGreaterThanOrEqual(2);
        expect(maxHp - hp).toBeLessThanOrEqual(24);
      }
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
    }
  }
  expect(errors).toEqual([]);
});

test('Free Practice host: human Angelika starts Hot Set by keyboard and lands independent spike hits on the idle dummy (#1180)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice browser host checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#practice-lesson')).toBeAttached({ timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await arena(page).focus();
  const resumePractice = async (): Promise<void> => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'fighting'; i++) {
      const resumeBtn = page.locator('#resume');
      if (await resumeBtn.isVisible()) await resumeBtn.click({ timeout: 5_000 });
      else await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 8_000 });
  };
  const pausePractice = async (): Promise<void> => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'paused'; i++) {
      await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused', { timeout: 8_000 });
  };
  await pausePractice();
  if ((await arena(page).getAttribute('data-practice-mode')) !== 'free') {
    await page.locator('#pause-card button[data-practice-mode="free"]').first().click({ timeout: 5_000 });
    await pausePractice();
  }
  await expect(page.locator('#practice-free-setup')).toBeVisible({ timeout: 5_000 });
  await page.locator('#practice-free-setup button[data-player="angelika"]').click({ timeout: 5_000 });
  await page.locator('#practice-free-setup button[data-dummy="boxer"]').click({ timeout: 5_000 });
  await page.locator('#practice-free-setup button[data-mode="idle"]').click({ timeout: 5_000 });
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
  await expect(arena(page)).toHaveAttribute('data-free-player', 'angelika', { timeout: 5_000 });
  await resumePractice();
  await arena(page).focus();
  // Make medium-range spacing from the practice marks with real keyboard walking.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 200 && (await gap(page)) < 680; i++) await page.clock.runFor(24);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(150);
  expect(await gap(page), 'practice human walks back into the medium Hot Set band').toBeGreaterThanOrEqual(600);
  const hp0 = await hpNow(page, 'worker');
  await chord(page, 'p1', 'KeyN');
  await actionBecomes(page, 'player', 'angelikaHotSet');
  await observeHotSet(page, 'player', (_value, state) => state.spikes === 12);
  const multi = await observeHotSet(page, 'player', (_value, state) => state.hits >= 2 && state.spikes > 0);
  const hpAtContact = await hpNow(page, 'worker');
  await page.screenshot({ path: path.join(shots, 'hot-set-free-practice-hit-1366x768-ru.png') });
  expect(hp0 - hpAtContact, `human Free Practice Hot Set lands ${multi.state.hits} independent hits`).toBe(multi.state.hits * 2);
  let maxHits = multi.state.hits;
  for (let i = 0; i < 400; i++) {
    const state = parseLiveHotSet(await attr(page, 'player-hot-set'));
    if (!state) break;
    maxHits = Math.max(maxHits, state.hits);
    await page.clock.runFor(8);
  }
  expect(maxHits, 'the practice volley resolves further independent hits before its safe boundary').toBeGreaterThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('production Story service and Versus CPU P2 select Hot Set through their real hosts (#1180)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'production CPU host routes on desktop');
  test.setTimeout(420_000);

  const health = async (page: Page, seat: 'player' | 'worker'): Promise<number> => Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));
  const waitFighting = async (page: Page, arena: ReturnType<Page['locator']>): Promise<void> => {
    for (let i = 0; i < 220 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(50);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
    await arena.focus();
  };

  // 1. Production Story route: the shipped service chapter in the dressing room.
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await settings(page, { locale: 'en', stage: 'service' });
      await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await page.goto(`${origin}/game.html?lang=en&renderScale=0.25`);
      await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await expect(page.locator('#continue')).toBeVisible({ timeout: 30_000 });
      await page.locator('#continue').click();
      await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
      await skipIntro(page);
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
      await expect(page.locator('body')).toHaveAttribute('data-stage', 'service');
      await expect(page.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
      const arena = page.locator('#arena');
      await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await waitFighting(page, arena);
      const hp0 = await health(page, 'player');
      const toward = Number(await attr(page, 'worker-x')) >= Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
      await page.keyboard.down(toward);
      let started = false;
      for (let i = 0; i < 160 && !started; i++) {
        await page.clock.runFor(16);
        started = (await attr(page, 'worker-action')) === 'angelikaHotSet';
        const gapNow = Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
        if (gapNow < 470) await page.keyboard.up(toward);
      }
      await page.keyboard.up(toward);
      expect(started, 'the production Story service CPU selects Hot Set against a closing standing Boxer').toBe(true);
      const fan = await observeHotSet(page, 'worker', (_value, state) => state.spikes === 12);
      expect(fan.state.spikes).toBe(12);
      await page.screenshot({ path: path.join(shots, 'hot-set-story-service-cpu-fan-1366x768-en.png') });
      const hit = await waitHotSetLast(page, 'worker', last => last.result === 'hit' && last.hits >= 2);
      expect(await health(page, 'player'), `Story CPU Hot Set lands ${hit.hits} independent hits`).toBeLessThan(hp0);
      await waitHotSetClear(page, 'worker');
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }

  // 2. Production Versus route: P2 CPU Angelika responds to a closing standing Boxer.
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await settings(page, { locale: 'en' });
      await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await page.goto(`${origin}/game.html?lang=en&renderScale=0.25`);
      await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await page.locator('#versus').click();
      await page.locator('#versus-mode-cpu').click();
      await page.locator('#versus-seat-p1').click();
      await page.locator('#versus-card-boxer').click();
      await page.locator('#versus-ready-p1').click();
      await page.locator('#versus-edit-p2').click();
      await page.locator('#versus-card-angelika').click();
      await page.locator('#arena-start').click();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
      await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-angelika');
      await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
      const arena = page.locator('#arena');
      await waitFighting(page, arena);
      const hp0 = await health(page, 'player');
      const toward = Number(await attr(page, 'worker-x')) >= Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
      await page.keyboard.down(toward);
      let started = false;
      for (let i = 0; i < 160 && !started; i++) {
        await page.clock.runFor(16);
        started = (await attr(page, 'worker-action')) === 'angelikaHotSet';
      }
      await page.keyboard.up(toward);
      expect(started, 'the Versus CPU P2 Angelika selects Hot Set against a closing standing Boxer').toBe(true);
      await observeHotSet(page, 'worker', (_value, state) => state.spikes === 12);
      await page.screenshot({ path: path.join(shots, 'hot-set-versus-cpu-p2-fan-1366x768-en.png') });
      const hit = await waitHotSetLast(page, 'worker', last => last.result === 'hit' && last.hits >= 2);
      expect(await health(page, 'player'), `Versus CPU Hot Set lands ${hit.hits} independent hits`).toBeLessThan(hp0);
      await waitHotSetClear(page, 'worker');
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }

});

test('mobile touch panel runs Back → Forward + Lead Kick as real fingers for Hot Set (#1180)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44 px`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const back = await center('left', 2), forward = await center('right', 3), kick = await center('leadKick', 4);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kick] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await actionBecomes(page, 'player', 'angelikaHotSet');
  const touchFan = await observeHotSet(page, 'player', (_value, state) => state.spikes === 12);
  expect(touchFan.state.spikes).toBe(12);
  await page.screenshot({ path: path.join(shots, 'hot-set-touch-360x800-game-camera-ru.png') });
  const hp0 = await hpNow(page, 'worker');
  const touchHit = await waitHotSetLast(page, 'player', last => last.result === 'hit' && last.hits >= 2);
  await actionClears(page, 'player');
  await waitHotSetClear(page, 'player');
  expect(hp0 - await hpNow(page, 'worker'), `touch Hot Set lands ${touchHit.hits} independent spike hits`).toBe(touchHit.hits * 2);
  expect(errors).toEqual([]);
});
