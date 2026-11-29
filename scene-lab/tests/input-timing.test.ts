import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, stepFight, type Input, type PressButton } from '../src/fight/model.ts';
import { strikeAt } from '../src/fight/moves.ts';

const step = 1 / 120, render = 1 / 60;
function ready() {
  const s = createFight('street', true); s.phase = 'fighting'; s.training.dummy = 'idle'; s.worker.stop = 999;
  return s;
}

test('a neutral press is accepted on the first model step after a 60 Hz frame, within 25 ms', () => {
  const expected: Record<PressButton, string> = { light: 'jab', heavy: 'heavy', leadKick: 'leadKick', rearKick: 'rearKick' };
  let samples = 0, worst = 0;
  for (const button of Object.keys(expected) as PressButton[]) {
    for (const offsetMs of [.1, 2, 4, 6, 8, 10, 12, 14, 16.5]) {
      const s = ready();
      let accumulator = 0, delivered = false, latency: number | undefined;
      for (let n = 0; n < 8 && latency === undefined; n++) {
        const wall = n * render;
        accumulator += render;
        while (accumulator >= step - 1e-12) {
          const deliver: boolean = !delivered && wall >= offsetMs / 1000;
          const input: Input = { ...idleInput() };
          if (deliver) input.events = [{ type: 'press', button }];
          stepFight(s, input, step);
          delivered ||= deliver;
          accumulator -= step;
          if (deliver) {
            assert.equal(s.player.action?.kind, expected[button], `${button} at ${offsetMs} ms`);
            assert.equal(s.player.action?.time, 0);
            latency = wall - offsetMs / 1000;
            break;
          }
        }
      }
      assert.ok(latency !== undefined && latency >= 0 && latency <= .025, `${button} at ${offsetMs} ms: ${latency}`);
      samples++; worst = Math.max(worst, latency!);
    }
  }
  assert.equal(samples, 36);
  assert.ok(worst > .014, 'a press just after a frame waits for the next one');
});

test('neutral startup stays inside the iteration budgets within one model step', () => {
  const budgets: [NonNullable<Input['attackPressed']>, number, number][] = [['jab', 80, 80], ['cross', 100, 120], ['heavy', 250, 250]];
  for (const [kind, min, max] of budgets) {
    const s = ready();
    stepFight(s, { ...idleInput(), attackPressed: kind }, step);
    let active: number | undefined;
    for (let tick = 1; tick <= 60; tick++) {
      if (strikeAt(kind, s.player.action?.time ?? 0) >= 0) { active = (tick - 1) * step * 1000; break; }
      stepFight(s, idleInput(), step);
    }
    assert.ok(active !== undefined, `${kind} became active`);
    assert.ok(active >= min - 1000 / 120 && active <= max + 1000 / 120, `${kind}: ${active} ms`);
  }
});
