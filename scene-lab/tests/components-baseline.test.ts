import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scenarios } from './bots/scenarios.ts';
import { runScenario } from './bots/technician.ts';

// Captured from main@4e7fc69 before moving simulation responsibilities.
// Re-captured for the #182 balance catalog: the pre-migration model with the
// new combat-data numbers reproduces these digests, and the current component
// model matches them scenario for scenario.
const expected = JSON.parse(readFileSync(new URL('./fixtures/combat-before-components.json', import.meta.url), 'utf8')) as Record<string, string>;
test('component migration preserves pre-migration command, contact, phase and motion traces', () => {
  for (const scenario of scenarios()) {
    const run = runScenario(scenario);
    const digest = createHash('sha256').update(JSON.stringify({ trace: run.trace, filmstrip: run.filmstrip })).digest('hex');
    assert.equal(digest, expected[scenario.id], scenario.id);
  }
  assert.equal(Object.keys(expected).length, scenarios().length);
});
