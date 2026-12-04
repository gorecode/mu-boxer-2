import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import type { PairSeatStatus } from '../src/input/pair-input.ts';

/** The fixture lives in the dev server only. */
const hostUrl = harness.devUrl('/tests/fixtures/pair-host.html');

/**
 * Controlled `navigator.getGamepads`: this is API emulation, not a physical
 * gamepad. Hardware keyboard rollover/ghosting and same-model pads that swap
 * indexes are outside what the public API can express; the adapter contract
 * below covers mixed devices and distinct uids instead.
 */
interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
    setIndex(slot: number, index: number): void;
  };
}

interface PairWindow extends Window {
  pairHost: {
    state: { joins: string[]; declines: string[]; losts: string[]; pauses: number };
    seats(): PairSeatStatus[];
    input(seat: 'p1' | 'p2'): FightInput;
    poll(): void;
    drain(): void;
    clear(): void;
    setActive(value: boolean): void;
    dispose(): void;
  };
}

type PadSlot = 0 | 1;

const pressList = (result: FightInput): (string | undefined)[] =>
  result.events.filter(event => event.type === 'press').map(event => event.type === 'press' ? event.button : undefined);

const setButton = (page: Page, slot: PadSlot, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed), { slot, index, pressed });
const connect = (page: Page, slot: PadSlot, connected: boolean): Promise<void> =>
  page.evaluate(({ slot, connected }) => (window as unknown as PadsWindow).__pads.connect(slot, connected), { slot, connected });
const setIndex = (page: Page, slot: PadSlot, index: number): Promise<void> =>
  page.evaluate(({ slot, index }) => (window as unknown as PadsWindow).__pads.setIndex(slot, index), { slot, index });
const poll = (page: Page): Promise<void> => page.evaluate(() => (window as unknown as PairWindow).pairHost.poll());
const drain = (page: Page): Promise<void> => page.evaluate(() => (window as unknown as PairWindow).pairHost.drain());
const stateOf = (page: Page): Promise<PairWindow['pairHost']['state']> =>
  page.evaluate(() => (window as unknown as PairWindow).pairHost.state);
const seatsOf = (page: Page): Promise<ReturnType<PairWindow['pairHost']['seats']>> =>
  page.evaluate(() => (window as unknown as PairWindow).pairHost.seats());
const inputs = (page: Page): Promise<{ p1: ReturnType<PairWindow['pairHost']['input']>; p2: ReturnType<PairWindow['pairHost']['input']> }> =>
  page.evaluate(() => {
    const pairHost = (window as unknown as PairWindow).pairHost;
    return { p1: pairHost.input('p1'), p2: pairHost.input('p2') };
  });

async function installPads(page: Page, ids: string[]): Promise<void> {
  await page.addInitScript((padIds: string[]) => {
    const make = (id: string, index: number) => ({
      id,
      index,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = padIds.map(make);
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      connect(slot, connected) { pads[slot]!.connected = connected; },
      setIndex(slot, index) { pads[slot]!.index = index; },
    };
  }, ids);
}

async function open(page: Page): Promise<void> {
  await page.goto(hostUrl);
  await expect.poll(async () => page.evaluate(() => Boolean((window as unknown as PairWindow).pairHost))).toBe(true);
  await poll(page); // the pads are seen holding nothing: later presses are deliberate
}

test('two keyboard seats join with real keys and play simultaneously without mixing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await open(page);

  await page.keyboard.press('j'); // the P1 group joins; the join key itself must not strike
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 1);
  let both = await inputs(page);
  expect((await stateOf(page)).joins).toEqual(['p1:keys-p1']);
  expect(both.p1.events).toEqual([]);

  await page.keyboard.press('1'); // the P2 group takes the second seat
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 2);
  expect((await stateOf(page)).joins[1]).toBe('p2:keys-p2');

  // Held directions and presses of both players run in the same instant.
  await page.keyboard.down('d');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('j');
  await page.keyboard.down('2');
  await drain(page);
  both = await inputs(page);
  expect(both.p1.held.right).toBe(true);
  expect(both.p1.held.left).toBe(false);
  const pressOf = (result: FightInput): (string | undefined)[] =>
    result.events.filter(event => event.type === 'press').map(event => event.type === 'press' ? event.button : undefined);
  expect(pressOf(both.p1)).toEqual(['light']);
  expect(both.p2.held.right).toBe(true);
  expect(pressOf(both.p2)).toEqual(['heavy']);

  // Arrows never reach P1: the alias stays P2-only while two keyboard seats play.
  for (const key of ['d', 'ArrowRight', 'j', '2']) await page.keyboard.up(key);
  await page.keyboard.down('ArrowUp');
  both = await inputs(page);
  expect(both.p1.held.up).toBeFalsy();
  expect(both.p2.held.up).toBe(true);
  await page.keyboard.up('ArrowUp');
});

test('P2 joins and fights on the physical numpad while the key values say Home, Clear or Delete', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await open(page);

  // Journal what the browser actually sends for these presses. Playwright's
  // synthetic numpad keys carry the NumLock-off key values (`Home`, `Clear`,
  // `Delete`, location 3); a physical NumLock toggle stays outside browser
  // automation, and recognition by `code` alone is what keeps both flavors equal.
  await page.evaluate(() => {
    const seen: { code: string; key: string; location: number }[] = [];
    (window as unknown as { __pairKeys: typeof seen }).__pairKeys = seen;
    document.addEventListener('keydown', event => {
      seen.push({ code: event.code, key: event.key, location: event.location });
    }, { capture: true });
  });

  await page.keyboard.press('j'); // the P1 group joins
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 1);
  await page.keyboard.press('Numpad7'); // P2 joins although Chromium reports key='Home'
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 2);
  expect((await stateOf(page)).joins[1]).toBe('p2:keys-p2');
  const numpadEvents = await page.evaluate(() =>
    (window as unknown as { __pairKeys: { code: string; key: string; location: number }[] }).__pairKeys
      .filter(event => event.code.startsWith('Numpad')));
  expect(numpadEvents).toEqual([{ code: 'Numpad7', key: 'Home', location: 3 }]);

  // Both seats play at once: P1 letters against P2 arrows and numpad.
  await page.keyboard.down('d');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('Numpad7');
  await drain(page);
  let both = await inputs(page);
  expect(both.p1.held.right).toBe(true);
  expect(pressList(both.p1)).toEqual([]); // numpad presses never reach P1
  expect(both.p2.held.right).toBe(true);
  expect(pressList(both.p2)).toEqual(['light']);
  await page.keyboard.up('d');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('Numpad7');

  for (const [code, button] of [['Numpad9', 'heavy'], ['Numpad1', 'leadKick'], ['Numpad3', 'rearKick']] as const) {
    await page.keyboard.press(code);
    await drain(page);
    expect(pressList((await inputs(page)).p2)).toEqual([button]);
  }

  // Block holds through both physical aliases until the last one releases.
  await page.keyboard.down('Numpad5');
  await drain(page);
  expect((await inputs(page)).p2.held.block).toBe(true);
  await page.keyboard.down('Digit5');
  await page.keyboard.up('Numpad5');
  await drain(page);
  expect((await inputs(page)).p2.held.block).toBe(true); // releasing one alias keeps the block held
  await page.keyboard.up('Digit5');
  await drain(page);
  expect((await inputs(page)).p2.held.block).toBeFalsy();

  await page.keyboard.press('Numpad0');
  await page.keyboard.press('NumpadDecimal'); // key='Delete' must not act as a page shortcut
  await drain(page);
  both = await inputs(page);
  expect(both.p2.jump).toBe(true);
  expect(both.p2.dodge).toBe(true);

  // Unbound numpad keys move and press nothing, whatever their key value is
  // (Chromium reports ArrowLeft for Numpad4, Clear for Numpad5 and so on).
  for (const code of ['Numpad2', 'Numpad4', 'Numpad6', 'Numpad8']) {
    await page.keyboard.down(code);
    await page.keyboard.up(code);
  }
  await drain(page);
  both = await inputs(page);
  expect(both.p2.held.left).toBeFalsy();
  expect(both.p2.held.right).toBeFalsy();
  expect(both.p2.held.up).toBeFalsy();
  expect(both.p2.held.down).toBeFalsy();
  expect(both.p2.events).toEqual([]);

  // Blur clears a held numpad alias like any other held input.
  await page.keyboard.down('Numpad5');
  await drain(page);
  expect((await inputs(page)).p2.held.block).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect((await inputs(page)).p2.held.block).toBeFalsy();
  await page.keyboard.up('Numpad5');
});

test('two identical pads are two devices, each drives only its own seat and a reorder moves nobody', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await installPads(page, ['HJZ-045 Gamepad', 'HJZ-045 Gamepad']);
  await open(page);

  await setButton(page, 0, 0, true);
  await poll(page);
  await setButton(page, 0, 0, false);
  await poll(page);
  await setButton(page, 1, 2, true);
  await poll(page);
  await setButton(page, 1, 2, false);
  await poll(page);

  const seats = await seatsOf(page);
  expect(seats.map(seat => seat.device?.kind)).toEqual(['pad', 'pad']);
  expect(seats[0]!.device).not.toEqual(seats[1]!.device); // equal id strings, different uids

  await setButton(page, 0, 14, true);
  await setButton(page, 1, 15, true);
  await poll(page);
  const both = await inputs(page);
  expect(both.p1.held.left).toBe(true);
  expect(both.p1.held.right).toBeFalsy();
  expect(both.p2.held.right).toBe(true);
  expect(both.p2.held.left).toBeFalsy();
  expect((await stateOf(page)).joins).toHaveLength(2); // pressed assigned pads never join again

  // Same-model index swap: the tracker keeps each seat on its device. Two identical
  // models trading physical places are indistinguishable through the public API.
  await setButton(page, 0, 14, false);
  await setButton(page, 1, 15, false);
  await setIndex(page, 0, 1);
  await setIndex(page, 1, 0);
  await poll(page);
  const after = { seats: await seatsOf(page), state: await stateOf(page) };
  expect(after.state.joins).toHaveLength(2);
  expect(after.state.losts).toEqual([]);
  expect(after.seats[0]!.device).toEqual(seats[0]!.device);
  expect(after.seats[1]!.device).toEqual(seats[1]!.device);
});

test('a lost pad frees that seat, a reconnect needs an explicit press and held buttons stay swallowed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await installPads(page, ['Xbox Wireless Controller', 'DualSense Wireless Controller']);
  await open(page);

  await setButton(page, 0, 0, true);
  await poll(page);
  await setButton(page, 0, 0, false);
  await poll(page);
  await setButton(page, 1, 2, true);
  await poll(page);
  await setButton(page, 1, 2, false);
  await poll(page);
  expect((await stateOf(page)).joins).toHaveLength(2);

  // P2's pad vanishes while its button is held.
  await setButton(page, 1, 3, true);
  await poll(page);
  await connect(page, 1, false);
  await poll(page);
  expect((await stateOf(page)).losts).toEqual(['p2']);
  expect((await stateOf(page)).pauses).toBe(0); // the host pauses on seatLost; the adapter sends no pause itself
  let seats = await seatsOf(page);
  expect(seats[1]).toMatchObject({ device: null, lost: true });
  expect(seats[0]!.lost).toBe(false);
  let both = await inputs(page);
  expect(both.p2.events).toEqual([]);
  expect(both.p2.held.left).toBeFalsy();

  // The pad returns holding the button: no takeover and no phantom press.
  await connect(page, 1, true);
  await poll(page);
  seats = await seatsOf(page);
  expect(seats[1]).toMatchObject({ device: null, lost: true });
  expect((await stateOf(page)).joins).toHaveLength(2);

  await setButton(page, 1, 3, false);
  await poll(page);
  await setButton(page, 1, 3, true);
  await poll(page);
  const state = await stateOf(page);
  expect(state.joins).toHaveLength(3);
  expect(state.joins[2]).toMatch(/^p2:pad\d+$/);
  both = await inputs(page);
  expect(both.p2.events).toEqual([]);
  await setButton(page, 1, 3, false);
  await poll(page);
});

test('a pad pause is one common request and blur clears held input without resuming anything', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await installPads(page, ['Xbox Wireless Controller']);
  await open(page);

  await page.keyboard.press('j'); // the keyboard takes p1 first
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 1);
  await setButton(page, 0, 0, true);
  await poll(page);
  await setButton(page, 0, 0, false);
  await poll(page); // the pad takes p2
  expect((await stateOf(page)).joins).toHaveLength(2);

  await page.keyboard.down('d');
  await setButton(page, 0, 14, true);
  await poll(page);
  let both = await inputs(page);
  expect(both.p1.held.right).toBe(true); // the keyboard side of p1
  expect(both.p2.held.left).toBe(true); // the pad side of p2

  // Losing focus drops every held button; focus return alone does nothing.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  both = await inputs(page);
  expect(both.p1.held.right).toBeFalsy();
  expect(both.p2.held.left).toBeFalsy();
  expect((await stateOf(page)).joins).toHaveLength(2);
  await page.keyboard.up('d');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await drain(page);
  expect((await stateOf(page)).joins).toHaveLength(2);
  expect((await stateOf(page)).pauses).toBe(0);

  // A still-held pad direction needs a release before it acts again.
  await poll(page);
  expect((await inputs(page)).p2.held.left).toBeFalsy();
  await setButton(page, 0, 14, false);
  await poll(page);
  await setButton(page, 0, 14, true);
  await poll(page);
  expect((await inputs(page)).p2.held.left).toBe(true);
  await setButton(page, 0, 14, false);

  // The pad pause collapses into one common request whatever the seat.
  await setButton(page, 0, 9, true);
  await poll(page);
  expect((await stateOf(page)).pauses).toBe(1);
  await setButton(page, 0, 9, false);
  await poll(page);
});

test('a third device is declined and closing the host stops joins and input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent adapter contract on the dev fixture');
  await installPads(page, ['Xbox Wireless Controller']);
  await open(page);

  await page.keyboard.press('j');
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 1);
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as unknown as PairWindow).pairHost.state.joins.length === 2);

  await setButton(page, 0, 0, true);
  await poll(page);
  const declined = await stateOf(page);
  expect(declined.declines).toEqual(['pad:full']);
  expect(declined.joins).toHaveLength(2);
  await setButton(page, 0, 0, false);
  await poll(page);

  await page.evaluate(() => (window as unknown as PairWindow).pairHost.dispose());
  await page.keyboard.down('d');
  await page.keyboard.press('n'); // a bound key still joins nothing after dispose
  await page.keyboard.up('d');
  await setButton(page, 0, 0, true);
  await poll(page);
  const closed = await page.evaluate(() => {
    const pairHost = (window as unknown as PairWindow).pairHost;
    return { state: pairHost.state, seats: pairHost.seats(), p1: pairHost.input('p1') };
  });
  expect(closed.state.joins).toHaveLength(2);
  expect(closed.state.declines).toEqual(['pad:full']);
  expect(closed.seats.map(seat => seat.device)).toEqual([null, null]);
  expect(closed.p1.held.right).toBeFalsy();
});
