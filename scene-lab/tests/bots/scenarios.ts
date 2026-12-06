/**
 * Таблица сценариев ботов проверки: все семейства команд ГГ, timing-случаи,
 * боевые упражнения и набор смены сторон (подкат из #46).
 *
 * Ожидания объявлены здесь, а не вычислены из таблицы приёмов во время
 * прогона: Судья не может сверять бой той же функцией, чей дефект ловит.
 */
import type { Attack } from '../../src/fight/moves.ts';
import { Technician, type FixtureSpec, type Scenario } from './technician.ts';

interface Definition {
  id: string;
  group: Scenario['group'];
  title: string;
  fixture: (facing: 1 | -1) => FixtureSpec;
  mirror: boolean;
  timeout: number;
  script: (t: Technician, facing: 1 | -1) => void;
}

const idle = (distance: number) => (facing: 1 | -1): FixtureSpec => ({ id: 'training-idle', distance, facing });
const attackFixture = (attack: Attack, distance: number) => (facing: 1 | -1): FixtureSpec =>
  ({ id: 'worker-attack', attack, distance, facing });

/** Короткий тап направления: нажатие, пауза, отпускание. */
function tapForward(t: Technician, seconds = .03): void {
  t.holdRelative({ forward: true });
  t.run(seconds);
  t.holdRelative({ forward: false });
  t.run(seconds);
}

function tapBack(t: Technician, seconds = .03): void {
  t.holdRelative({ back: true });
  t.run(seconds);
  t.holdRelative({ back: false });
  t.run(seconds);
}

/** Подкат: назад → вперёд + N. */
function heelSlide(t: Technician): void {
  tapBack(t);
  t.holdRelative({ forward: true });
  t.run(.03);
  t.press('leadKick', 'heelSlide', { within: .15, activeBudgetMs: 80 });
}

const definitions: Definition[] = [
  // --- Таблица команд: одиночные, обе руки, обе ориентации ---
  {
    id: 'commands-jab', group: 'commands', title: 'neutral J resolves to the lead jab', mirror: true, timeout: 4,
    fixture: idle(260),
    script: t => {
      t.press('light', 'jab', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(.5);
    },
  },
  {
    id: 'commands-heavy-first-press', group: 'commands', title: 'neutral K resolves to the heavy', mirror: true, timeout: 4,
    fixture: idle(220),
    script: t => {
      t.press('heavy', 'heavy', { within: .1, activeBudgetMs: 250 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.run(.7);
    },
  },
  {
    id: 'commands-hands-jk', group: 'commands', title: 'J/K alternate both hands and both hands land', mirror: true, timeout: 6,
    fixture: idle(190),
    script: t => {
      t.press('light', 'jab', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(.4);
      t.press('light', 'cross', { within: .15 });
      t.contacts('hit', 1, 'cross', { within: .5 });
      t.run(.6);
      t.press('heavy', 'heavy', { within: .15 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.until(() => !t.fight.player.action, 'first heavy recovery ends', 1);
      t.holdRelative({ forward: true });
      t.run(.16);
      t.holdRelative({ forward: false });
      t.run(.05);
      t.press('heavy', 'heavy', { within: .15 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.run(.6);
      const hands = t.actions.filter(action => action.kind === 'heavy').map(action => action.hand);
      t.expectState(`two heavies alternate hands, got ${hands.join(',')}`, () =>
        hands.length >= 2 && hands.at(-2) !== hands.at(-1));
    },
  },
  {
    id: 'commands-low', group: 'commands', title: 'down + J resolves to the low', mirror: true, timeout: 4,
    fixture: idle(380),
    script: t => {
      t.holdRelative({ down: true });
      t.press('light', 'low', { within: .1, activeBudgetMs: 170 });
      t.contacts('hit', 1, 'low', { within: .5 });
      t.holdRelative({ down: false });
      t.run(.5);
    },
  },
  {
    id: 'commands-upper', group: 'commands', title: 'down + K resolves to the uppercut and launches', mirror: true, timeout: 5,
    fixture: idle(250),
    script: t => {
      t.holdRelative({ down: true });
      t.press('heavy', 'upper', { within: .1, activeBudgetMs: 200 });
      t.contacts('hit', 1, 'upper', { within: .5 });
      t.expectState('uppercut lifts the worker', () => t.fight.worker.y > 0);
      t.holdRelative({ down: false });
      t.until(() => t.fight.worker.y === 0, 'worker lands', 1.5);
      t.run(.3);
    },
  },
  {
    id: 'commands-overhand', group: 'commands', title: 'up + K resolves to the overhand', mirror: true, timeout: 5,
    fixture: idle(270),
    script: t => {
      t.holdRelative({ up: true });
      t.press('heavy', 'overhand', { within: .1, activeBudgetMs: 380 });
      t.contacts('hit', 1, 'overhand', { within: .7 });
      t.holdRelative({ up: false });
      t.run(.8);
    },
  },
  {
    id: 'commands-rising', group: 'commands', title: 'up + J resolves to the rising hook', mirror: true, timeout: 5,
    fixture: idle(210),
    script: t => {
      t.holdRelative({ up: true });
      t.press('light', 'rising', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'rising', { within: .5 });
      t.holdRelative({ up: false });
      t.until(() => t.fight.player.y === 0 && !t.fight.player.action, 'player lands from the hop', 1);
      t.run(.3);
    },
  },
  {
    id: 'commands-backfist', group: 'commands', title: 'held back + K resolves to the backfist', mirror: true, timeout: 5,
    fixture: idle(260),
    script: t => {
      t.holdRelative({ back: true });
      t.press('heavy', 'backfist', { within: .1, activeBudgetMs: 200 });
      t.contacts('hit', 1, 'backfist', { within: .6 });
      t.holdRelative({ back: false });
      t.run(.7);
    },
  },
  {
    id: 'commands-long', group: 'commands', title: 'forward double tap + K resolves to the long straight', mirror: true, timeout: 5,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.press('heavy', 'long', { within: .15, activeBudgetMs: 230 });
      t.contacts('hit', 1, 'long', { within: .6 });
      t.run(.7);
    },
  },
  {
    id: 'commands-ram', group: 'commands', title: 'forward double tap + J resolves to the ram with two independent contacts', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.press('light', 'ram', { within: .15 });
      t.contacts('hit', 2, 'ram', { within: 1 });
      t.run(.6);
    },
  },
  {
    id: 'commands-counter', group: 'commands', title: 'back tap then forward + J resolves to the counter duo', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      tapBack(t);
      t.holdRelative({ forward: true });
      t.run(.03);
      t.press('light', 'counter', { within: .15 });
      t.contacts('hit', 2, 'counter', { within: 1 });
      t.holdRelative({ forward: false });
      t.run(.6);
    },
  },
  {
    id: 'commands-lead-kick', group: 'commands', title: 'N resolves to the lead kick', mirror: true, timeout: 4,
    fixture: idle(240),
    script: t => {
      t.press('leadKick', 'leadKick', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'leadKick', { within: .5 });
      t.run(.6);
    },
  },
  {
    id: 'commands-rear-kick', group: 'commands', title: 'M resolves to the rear kick', mirror: true, timeout: 4,
    fixture: idle(380),
    script: t => {
      t.press('rearKick', 'rearKick', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'rearKick', { within: .5 });
      t.run(.7);
    },
  },
  {
    id: 'commands-double-piston', group: 'commands', title: 'forward double tap + N resolves to the piston duo', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.press('leadKick', 'doublePiston', { within: .15, activeBudgetMs: 80 });
      t.contacts('hit', 2, 'doublePiston', { within: 1 });
      t.run(.8);
    },
  },
  {
    id: 'commands-heel-slide', group: 'commands', title: 'back → forward + N resolves to the heel slide', mirror: true, timeout: 6,
    fixture: idle(280),
    script: t => {
      heelSlide(t);
      t.contacts('hit', 1, 'heelSlide', { within: .8 });
      t.until(() => t.fight.transfer !== null, 'slide transfer starts', .6);
      t.until(() => t.fight.transfer === null, 'worker lands behind', 1.2);
      t.expectState('worker is down behind the player', () =>
        t.fight.transfer === null && t.fight.worker.reaction === 'down');
      t.holdRelative({ forward: false });
      t.run(.4);
    },
  },
  {
    id: 'commands-crouch-kick', group: 'commands', title: 'down + N resolves to the crouch kick', mirror: true, timeout: 4,
    fixture: idle(300),
    script: t => {
      t.holdRelative({ down: true });
      t.press('leadKick', 'crouchKick', { within: .1, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'crouchKick', { within: .5 });
      t.holdRelative({ down: false });
      t.run(.6);
    },
  },
  {
    id: 'commands-crouch-sweep', group: 'commands', title: 'down + back + N resolves to the sweep and floors the worker', mirror: true, timeout: 5,
    fixture: idle(350),
    script: t => {
      t.holdRelative({ down: true, back: true });
      t.press('leadKick', 'crouchSweep', { within: .1, activeBudgetMs: 150 });
      t.contacts('hit', 1, 'crouchSweep', { within: .5 });
      t.expectState('sweep knocks the worker down', () => t.fight.worker.reaction === 'down');
      t.holdRelative({ down: false, back: false });
      t.run(.8);
    },
  },
  {
    id: 'commands-chain-jjk', group: 'commands', title: 'J → J → K chains jab, cross and heavy', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      const jabHit = t.expectEvent('hit', 1, 'jab', { within: .8 });
      const crossHit = t.expectEvent('hit', 1, 'cross', { within: 1 });
      const heavyHit = t.expectEvent('hit', 1, 'heavy', { within: 1.2 });
      t.press('light', 'jab', { within: .1, activeBudgetMs: 80 });
      t.press('light', 'cross', { within: .5 });
      t.press('heavy', 'heavy', { within: .6 });
      for (const id of [jabHit, crossHit, heavyHit]) {
        t.until(() => t.judge.isResolved(id), 'chain contact observed', 1.5);
      }
      t.run(.7);
      const kinds = t.actions.slice(-3).map(action => action.kind);
      t.expectState(`chain resolves jab → cross → heavy, got ${kinds.join(',')}`, () =>
        kinds.join(',') === 'jab,cross,heavy');
    },
  },

  // --- Timing-сценарии ---
  {
    id: 'timing-transport', group: 'timing', title: 'repeated presses are each recognized within 25 ms', mirror: false, timeout: 8,
    fixture: idle(260),
    script: t => {
      const first = t.expectEvent('hit', 1, 'jab', { within: .6 });
      for (let round = 0; round < 4; round++) {
        const kind = round % 2 === 0 ? 'jab' : 'cross';
        t.press('light', kind, { within: .03, recognitionBudgetMs: 25 });
        t.run(.55);
      }
      t.until(() => t.judge.isResolved(first), 'first transport press lands a real jab', 1);
      t.expectState('transport measured on four presses', () =>
        t.judge.latencies.filter(latency => latency.activeMs !== undefined).length >= 4);
    },
  },
  {
    id: 'timing-hold-no-repeat', group: 'timing', title: 'holding the button does not repeat the strike', mirror: true, timeout: 5,
    fixture: idle(260),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(1.2);
      const strikes = t.actions.filter(action => action.kind === 'jab' || action.kind === 'cross');
      t.expectState(`one press yields one action, got ${strikes.length}`, () => strikes.length === 1);
    },
  },
  {
    id: 'timing-release-repress', group: 'timing', title: 'release and re-press yields the second hand', mirror: true, timeout: 5,
    fixture: idle(260),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(.5);
      t.press('light', 'cross', { within: .15 });
      t.contacts('hit', 1, 'cross', { within: .5 });
      t.run(.5);
    },
  },
  {
    id: 'timing-double-expiry', group: 'timing', title: 'a forward tap older than 0.28 s does not complete the double', mirror: true, timeout: 5,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      t.run(.26);
      tapForward(t);
      t.press('heavy', 'heavy', { within: .1 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.run(.6);
    },
  },
  {
    id: 'timing-modifier-latch', group: 'timing', title: 'a released down modifier latches for 0.14 s only', mirror: true, timeout: 7,
    fixture: idle(250),
    script: t => {
      t.holdRelative({ down: true });
      t.run(.05);
      t.holdRelative({ down: false });
      t.press('heavy', 'upper', { within: .1 });
      t.contacts('hit', 1, 'upper', { within: .5 });
      t.until(() => !t.fight.player.action, 'uppercut recovery ends', 1);
      t.run(.4);
      t.holdRelative({ down: true });
      t.run(.05);
      t.holdRelative({ down: false });
      t.run(.2);
      t.press('light', 'jab', { within: .1 });
      t.run(.4);
    },
  },
  {
    id: 'timing-window-edges', group: 'timing', title: 'command windows accept input inside and refuse stale halves outside', mirror: true, timeout: 9,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.run(.12);
      t.press('heavy', 'long', { within: .1 });
      t.contacts('hit', 1, 'long', { within: .6 });
      t.until(() => !t.fight.player.action, 'long recovery ends', 1);
      t.holdRelative({ forward: true });
      t.run(.2);
      t.holdRelative({ forward: false });
      t.run(.05);
      t.press('heavy', 'heavy', { within: .1 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.until(() => !t.fight.player.action, 'heavy recovery ends', 1);
      t.run(.2);
      tapBack(t);
      t.holdRelative({ forward: true });
      t.run(.27);
      t.press('light', 'jab', { within: .1 });
      t.holdRelative({ forward: false });
      t.run(.5);
    },
  },
  {
    id: 'timing-hitstop-buffer', group: 'timing', title: 'a press during hitstop is buffered and fires when the stop ends', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.expectState('contact puts the player into hitstop', () => t.fight.player.stop > 0);
      t.press('heavy', 'heavy', { within: .3 });
      t.contacts('hit', 1, 'heavy', { within: .8 });
      t.run(.6);
    },
  },
  {
    id: 'timing-recovery-buffer', group: 'timing', title: 'a late press inside the buffer fires after recovery, an early queued cancel is dropped', mirror: true, timeout: 8,
    fixture: idle(360),
    script: t => {
      const miss = t.expectEvent('miss', 1, undefined, { target: 'player', within: .8 });
      t.press('light', 'jab', { within: .1 });
      t.run(.03);
      t.pressRefusal('light', 'cancel queued out of a whiffed jab is dropped', .45);
      t.until(() => t.judge.isResolved(miss), 'jab miss observed', .8);
      t.run(.1);
      const crossMiss = t.expectEvent('miss', 1, undefined, { target: 'player', within: .8 });
      t.press('light', 'cross', { within: .4 });
      t.until(() => t.judge.isResolved(crossMiss), 'cross miss observed', .8);
      t.run(.3);
    },
  },
  {
    id: 'timing-stun-early', group: 'timing', title: 'an early press during stun is lost, a fresh press works afterwards', mirror: false, timeout: 8,
    fixture: attackFixture('poke', 300),
    script: t => {
      t.until(() => t.fight.player.stun > 0, 'worker poke lands', 1);
      t.pressRefusal('heavy', 'no command from a press during stun', .5);
      t.holdRelative({ forward: true });
      t.run(.5);
      t.holdRelative({ forward: false });
      t.run(.1);
      t.press('heavy', 'heavy', { within: .3 });
      t.contacts('hit', 1, 'heavy', { within: .8 });
      t.run(.6);
    },
  },
  {
    id: 'timing-pause-clears', group: 'timing', title: 'pause clears the command history, a stale double does not survive', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.pause();
      t.resume();
      t.expectState('fight resumed', () => t.fight.phase === 'fighting');
      tapForward(t);
      t.press('heavy', 'heavy', { within: .1 });
      t.contacts('hit', 1, 'heavy', { within: .6 });
      t.run(.6);
    },
  },

  // --- Боевые упражнения ---
  {
    id: 'exercise-block-sweep-needs-crouch', group: 'exercises', title: 'a standing block does not stop the low sweep', mirror: true, timeout: 5,
    fixture: attackFixture('sweep', 300),
    script: t => {
      t.holdRelative({ block: true });
      t.contacts('hit', 1, 'sweep', { target: 'player', within: 1 });
      t.expectState('wrong block level lets the damage through', () => t.fight.player.hp < t.fight.player.maxHp);
      t.holdRelative({ block: false });
      t.run(.6);
    },
  },
  {
    id: 'exercise-block-sweep-crouch-blocks', group: 'exercises', title: 'a crouching block stops the low sweep', mirror: true, timeout: 5,
    fixture: attackFixture('sweep', 300),
    script: t => {
      t.holdRelative({ block: true, down: true });
      t.contacts('block', 1, 'sweep', { target: 'player', within: 1 });
      t.expectState('crouch block keeps the player unharmed', () => t.fight.player.hp === t.fight.player.maxHp);
      t.holdRelative({ block: false, down: false });
      t.run(.6);
    },
  },
  {
    id: 'exercise-block-overhead-beats-crouch', group: 'exercises', title: 'a crouching block does not stop the overhead', mirror: true, timeout: 5,
    fixture: attackFixture('overhead', 380),
    script: t => {
      t.holdRelative({ block: true, down: true });
      t.contacts('hit', 1, 'overhead', { target: 'player', within: 1.2 });
      t.expectState('overhead punishes the crouch block', () => t.fight.player.hp < t.fight.player.maxHp);
      t.holdRelative({ block: false, down: false });
      t.run(.6);
    },
  },
  {
    id: 'exercise-block-poke-high-blocks', group: 'exercises', title: 'a standing block stops the high poke', mirror: true, timeout: 5,
    fixture: attackFixture('poke', 280),
    script: t => {
      t.holdRelative({ block: true });
      t.contacts('block', 1, 'poke', { target: 'player', within: 1 });
      t.expectState('high block keeps the player unharmed', () => t.fight.player.hp === t.fight.player.maxHp);
      t.holdRelative({ block: false });
      t.run(.6);
    },
  },
  {
    id: 'exercise-guard-break', group: 'exercises', title: 'repeated heavies break the guard and the guard recovers', mirror: false, timeout: 12,
    fixture: (): FixtureSpec => ({ id: 'guard-dummy', distance: 200, facing: 1 }),
    script: t => {
      for (let round = 0; round < 3; round++) {
        t.press('heavy', 'heavy', { within: .5 });
        t.contacts('block', 1, 'heavy', { within: 1 });
        t.until(() => !t.fight.player.action, 'heavy recovery ends', 1);
        t.run(.15);
      }
      t.press('heavy', 'heavy', { within: .5 });
      t.contacts('break', 1, 'heavy', { within: 1 });
      t.expectState('guard break stuns the worker', () => t.fight.worker.stun > 0);
      t.run(1.4);
      t.expectState('worker guard recovers after the break', () => t.fight.worker.guard > 0);
    },
  },
  {
    id: 'exercise-whiff-boundary-hit', group: 'exercises', title: 'a jab just inside the boundary lands exactly one contact', mirror: true, timeout: 4,
    fixture: idle(260),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(.5);
    },
  },
  {
    id: 'exercise-whiff-boundary-miss', group: 'exercises', title: 'a jab just outside the boundary whiffs without contact', mirror: true, timeout: 4,
    fixture: idle(360),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('miss', 1, undefined, { target: 'player', within: .6 });
      t.expectState('whiff leaves the worker unharmed', () => t.fight.worker.hp === t.fight.worker.maxHp);
      t.run(.5);
    },
  },
  {
    id: 'exercise-startup-interrupt', group: 'exercises', title: 'a counter-hit during startup cancels the heavy', mirror: false, timeout: 6,
    fixture: attackFixture('poke', 300),
    script: t => {
      t.press('heavy', 'heavy', { within: .15 });
      t.contacts('hit', 1, 'poke', { target: 'player', within: .8 });
      t.expectState('interrupted heavy never lands and leaves no action', () =>
        t.fight.player.action === null && t.fight.player.reaction === 'light');
      t.contacts('hit', 0, 'heavy', { within: .6 });
      t.run(.6);
    },
  },
  {
    id: 'exercise-series-blocked-no-cancel', group: 'exercises', title: 'a blocked jab cannot cancel into the cross, a fresh press can', mirror: false, timeout: 8,
    fixture: (): FixtureSpec => ({ id: 'guard-dummy', distance: 220, facing: 1 }),
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('block', 1, 'jab', { within: .6 });
      t.pressRefusal('light', 'cross cancelled out of a blocked jab', .5);
      t.expectState('blocked jab yields no hit contacts', () => t.fight.worker.hp === t.fight.worker.maxHp);
      t.press('light', 'cross', { within: .3 });
      t.contacts('block', 1, 'cross', { within: .6 });
      t.run(.7);
    },
  },
  {
    id: 'exercise-series-whiff-no-cancel', group: 'exercises', title: 'a whiffed jab cannot cancel into the cross, a later press can', mirror: false, timeout: 8,
    fixture: idle(360),
    script: t => {
      const jabMiss = t.expectEvent('miss', 1, undefined, { target: 'player', within: .8 });
      t.press('light', 'jab', { within: .1 });
      t.run(.03);
      t.pressRefusal('light', 'cross cancelled out of a whiffed jab', .45);
      t.until(() => t.judge.isResolved(jabMiss), 'jab miss observed', .8);
      t.run(.15);
      const crossMiss = t.expectEvent('miss', 1, undefined, { target: 'player', within: .8 });
      t.press('light', 'cross', { within: .4 });
      t.until(() => t.judge.isResolved(crossMiss), 'cross miss observed', .8);
      t.run(.4);
    },
  },
  {
    id: 'exercise-two-hit-strike2-only', group: 'exercises', title: 'piston duo at long range lands only the second strike', mirror: true, timeout: 6,
    fixture: idle(400),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.press('leadKick', 'doublePiston', { within: .15, activeBudgetMs: 80 });
      t.contacts('hit', 1, 'doublePiston', { within: 1 });
      t.expectState('first strike whiffed at long range', () => t.fight.worker.hp === 221);
      t.run(.8);
    },
  },
  {
    id: 'exercise-two-hit-both-strikes', group: 'exercises', title: 'piston duo at close range lands both strikes independently', mirror: true, timeout: 6,
    fixture: idle(260),
    script: t => {
      tapForward(t);
      tapForward(t);
      t.press('leadKick', 'doublePiston', { within: .15, activeBudgetMs: 80 });
      t.contacts('hit', 2, 'doublePiston', { within: 1 });
      t.run(.8);
    },
  },
  {
    id: 'exercise-knockdown-wakeup', group: 'exercises', title: 'sweep knocks down, the worker wakes up and takes a fresh kick', mirror: false, timeout: 9,
    fixture: idle(350),
    script: t => {
      t.holdRelative({ down: true, back: true });
      t.press('leadKick', 'crouchSweep', { within: .1 });
      t.contacts('hit', 1, 'crouchSweep', { within: .5 });
      t.holdRelative({ down: false, back: false });
      t.until(() => t.fight.worker.reaction === null && t.fight.worker.stun <= 0, 'worker wakes up', 1.6);
      t.expectState('worker guard recovers during the wakeup', () => t.fight.worker.guard > 0);
      t.press('rearKick', 'rearKick', { within: .2 });
      t.contacts('hit', 1, 'rearKick', { within: .6 });
      t.run(.6);
    },
  },
  {
    id: 'exercise-final-ko', group: 'exercises', title: 'heavies fight through the worker guard into fall, K.O. and a win screen', mirror: false, timeout: 60,
    fixture: (): FixtureSpec => ({ id: 'duel-frozen', distance: 220, facing: 1, difficulty: 'warmup' }),
    script: t => {
      // Живой Рабочий отвечает: блок после каждого контакта, контр-удары — объявленный пропуск.
      // 240 HP Рабочего и 20 урона тяжёлого: ровно 12 отдельных контактов, последний — сам K.O.
      t.allow('player', 'poke');
      t.allow('player', 'shove');
      const sixHeavyHits = t.expectEvent('hit', 12, 'heavy', { within: 40 });
      const finish = t.expectEvent('finish', 1, undefined, { within: 55 });
      let rounds = 0;
      while (t.fight.worker.hp > 0 && rounds < 40) {
        t.until(() => t.fight.player.stun <= 0 && !t.fight.player.action && t.fight.player.reaction === null,
          'player ready to strike', 1.5);
        t.press('heavy', 'heavy', { within: .4 });
        t.until(() => !t.fight.player.action, 'heavy resolves', 1);
        t.holdRelative({ forward: true });
        t.until(() => Math.abs(t.fight.worker.x - t.fight.player.x) <= 230, 'walking back into range', 1.2);
        t.holdRelative({ forward: false });
        t.run(.05);
        rounds++;
      }
      t.expectState(`heavies emptied the worker health in ${rounds} rounds`, () => t.fight.worker.hp === 0);
      t.until(() => t.judge.isResolved(sixHeavyHits), 'twelve separate heavy contacts', 3);
      t.until(() => t.fight.phase === 'win', 'fall, K.O. and fade resolve to a win', 3.5);
      t.until(() => t.judge.isResolved(finish), 'finish emitted at the K.O. stage', 1);
      const hands = t.actions.filter(action => action.kind === 'heavy').map(action => action.hand);
      t.expectState('finishing heavies alternate hands', () =>
        hands.length >= 6 && new Set(hands).size === 2);
    },
  },

  // --- Смена сторон (подкат из #46) ---
  {
    id: 'sideswap-hit-center', group: 'side-swap', title: 'a landed heel slide swaps sides at center arena', mirror: true, timeout: 9,
    fixture: idle(280),
    script: (t, facing) => {
      heelSlide(t);
      t.contacts('hit', 1, 'heelSlide', { within: .8 });
      t.until(() => t.fight.transfer === null, 'worker lands behind the player', 1.4);
      t.expectState('order flipped behind the attacker', () =>
        t.fight.transfer === null && (t.fight.worker.x - t.fight.player.x) * facing < 0);
      t.until(() => t.fight.worker.reaction === null && t.fight.worker.stun <= 0, 'worker wakes up', 1.6);
      t.holdRelative({ forward: false });
      t.press('rearKick', 'rearKick', { within: .2 });
      t.contacts('hit', 1, 'rearKick', { within: .6 });
      t.run(.5);
    },
  },
  {
    id: 'sideswap-hit-far-wall', group: 'side-swap', title: 'the slide transfer stays inside the band at the far wall', mirror: true, timeout: 9,
    fixture: (facing: 1 | -1): FixtureSpec => ({ id: 'training-idle', distance: 280, facing, wall: 'far' }),
    script: (t, facing) => {
      heelSlide(t);
      t.contacts('hit', 1, 'heelSlide', { within: .8 });
      t.until(() => t.fight.transfer === null, 'worker lands behind the player', 1.4);
      t.expectState('worker lands inside the composition band and the order flips', () =>
        t.fight.worker.x >= 350 && t.fight.worker.x <= 1250
        && (t.fight.worker.x - t.fight.player.x) * facing < 0);
      t.until(() => t.fight.worker.reaction === null && t.fight.worker.stun <= 0, 'worker wakes up', 1.6);
      t.holdRelative({ forward: false });
      t.press('rearKick', 'rearKick', { within: .2 });
      t.contacts('hit', 1, 'rearKick', { within: .6 });
      t.run(.5);
    },
  },
  {
    id: 'sideswap-hit-near-wall', group: 'side-swap', title: 'the slide transfer clears the victim near the start wall', mirror: true, timeout: 9,
    fixture: (facing: 1 | -1): FixtureSpec => ({ id: 'training-idle', distance: 280, facing, wall: 'near' }),
    script: (t, facing) => {
      heelSlide(t);
      t.contacts('hit', 1, 'heelSlide', { within: .8 });
      t.until(() => t.fight.transfer === null, 'worker lands behind the player', 1.4);
      t.expectState('worker stays inside the walls and the order flips', () =>
        t.fight.worker.x >= 215 && t.fight.worker.x <= 1385
        && (t.fight.worker.x - t.fight.player.x) * facing < 0);
      t.until(() => t.fight.worker.reaction === null && t.fight.worker.stun <= 0, 'worker wakes up', 1.6);
      t.holdRelative({ forward: false });
      t.press('rearKick', 'rearKick', { within: .2 });
      t.contacts('hit', 1, 'rearKick', { within: .6 });
      t.run(.5);
    },
  },
  {
    id: 'sideswap-block-break-no-transfer', group: 'side-swap', title: 'blocked slides and a guard break never transfer the victim', mirror: false, timeout: 12,
    fixture: (): FixtureSpec => ({ id: 'guard-dummy', distance: 280, facing: 1 }),
    script: t => {
      for (let round = 0; round < 3; round++) {
        heelSlide(t);
        t.contacts('block', 1, 'heelSlide', { within: 1.2 });
        t.until(() => !t.fight.player.action, 'slide recovery ends', 1.2);
        t.expectState('a blocked slide keeps the order', () =>
          t.fight.transfer === null && (t.fight.worker.x - t.fight.player.x) > 0);
        t.holdRelative({ forward: false });
        t.run(.2);
      }
      heelSlide(t);
      t.contacts('break', 1, 'heelSlide', { within: 1.2 });
      t.expectState('a guard break keeps the order and harms no health', () =>
        t.fight.transfer === null && (t.fight.worker.x - t.fight.player.x) > 0 && t.fight.worker.hp === t.fight.worker.maxHp);
      t.holdRelative({ forward: false });
      t.run(.6);
    },
  },
  {
    id: 'sideswap-whiff-no-transfer', group: 'side-swap', title: 'a whiffed slide never transfers the victim', mirror: true, timeout: 6,
    fixture: (facing: 1 | -1): FixtureSpec => ({ id: 'training-idle', distance: 700, facing, wall: 'near' }),
    script: (t, facing) => {
      heelSlide(t);
      t.contacts('miss', 1, undefined, { target: 'player', within: 1.4 });
      t.expectState('order unchanged after the whiff', () =>
        t.fight.transfer === null && (t.fight.worker.x - t.fight.player.x) * facing > 0);
      t.holdRelative({ forward: false });
      t.run(.4);
    },
  },
  {
    id: 'sideswap-stale-history', group: 'side-swap', title: 'held direction re-anchors after the swap and a fresh double works from the new side', mirror: true, timeout: 12,
    fixture: idle(280),
    script: t => {
      t.holdRelative({ forward: true });
      t.run(.04);
      t.holdRelative({ forward: false });
      t.run(.03);
      heelSlide(t);
      t.contacts('hit', 1, 'heelSlide', { within: .8 });
      t.holdRelative({ forward: true });
      t.until(() => t.fight.transfer === null, 'worker lands behind the player', 1.4);
      t.until(() => !t.fight.player.action && t.fight.worker.reaction === null, 'slide recovery and wakeup end', 1.8);
      t.press('heavy', 'backfist', { within: .4 });
      t.contacts('hit', 1, 'backfist', { within: .6 });
      t.until(() => !t.fight.player.action, 'backfist recovery ends', 1);
      t.hold({ left: false, right: false });
      t.run(.15);
      tapForward(t);
      tapForward(t);
      t.press('heavy', 'long', { within: .15 });
      t.contacts('hit', 1, 'long', { within: .6 });
      t.run(.6);
    },
  },
];

/** Развертка определений: зеркальные сценарии получают обе ориентации. */
export function scenarios(): Scenario[] {
  const list: Scenario[] = [];
  for (const def of definitions) {
    const facings: (1 | -1)[] = def.mirror ? [1, -1] : [1];
    for (const facing of facings) {
      list.push({
        id: def.mirror ? `${def.id}-f${facing === 1 ? 'r' : 'l'}` : def.id,
        group: def.group,
        title: `${def.title} [facing ${facing === 1 ? 'right' : 'left'}]`,
        fixture: def.fixture(facing),
        timeout: def.timeout,
        script: t => def.script(t, facing),
      });
    }
  }
  return list;
}
