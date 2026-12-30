import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scenarios } from './bots/scenarios.ts';
import { runScenario } from './bots/technician.ts';

// Captured from main@4e7fc69 before moving simulation responsibilities.
// Re-captured for the #182 balance catalog and #192's finite series: the catalog numbers and the
// series behavior are pinned against the current component model, scenario for scenario.
// Re-captured `exercise-final-ko` for #407: the worker now recognizes the repeated heavy and
// defends it, so the same scripted exercise ends with more blocks and a faster final KO.
// Re-captured the two `commands-upper` and two `timing-modifier-latch` scenarios for #817:
// a landed `upper` keeps its approved recovery pose through the authored clean-hit tail.
// The new guard reward changes exercise-final-ko. The same inputs win in 12 hits with 146 HP.
const expected = JSON.parse(readFileSync(new URL('./fixtures/combat-before-components.json', import.meta.url), 'utf8')) as Record<string, string>;
test('component migration preserves pre-migration command, contact, phase and motion traces', () => {
  for (const scenario of scenarios()) {
    const run = runScenario(scenario);
    const digest = createHash('sha256').update(JSON.stringify({ trace: run.trace, filmstrip: run.filmstrip })).digest('hex');
    assert.equal(digest, expected[scenario.id], scenario.id);
  }
  assert.equal(Object.keys(expected).length, scenarios().length);
});
