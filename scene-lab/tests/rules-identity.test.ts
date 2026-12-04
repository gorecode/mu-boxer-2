import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { RULES_IDENTITY_VERSION, canonicalRulesText, currentRulesIdentity, rulesDigest } from '../src/fight/rules-identity.ts';

/** A plain copy the mutations can be written into. */
const cloneData = (): Record<string, unknown> => JSON.parse(JSON.stringify(combatData)) as Record<string, unknown>;
/** Rebuilds every object with its keys reversed; the rules themselves must not change. */
function reorderKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorderKeys);
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).reverse().map(key => [key, reorderKeys(record[key])]));
  }
  return value;
}

test('the rules identity is stable across calls, copies and JSON key order', () => {
  const current = currentRulesIdentity();
  assert.equal(current.version, RULES_IDENTITY_VERSION);
  assert.match(current.digest, /^[0-9a-f]{16}$/);
  assert.equal(rulesDigest(), current.digest);
  assert.equal(rulesDigest(combatData), current.digest);
  assert.equal(rulesDigest(cloneData()), current.digest);
  assert.equal(rulesDigest(reorderKeys(combatData)), current.digest);
  assert.equal(canonicalRulesText({ b: 1, a: [2, { d: 3, c: 4 }] }), canonicalRulesText({ a: [2, { c: 4, d: 3 }], b: 1 }));
});

test('every covered rule section changes the digest while the same values keep it', () => {
  const current = currentRulesIdentity().digest;
  assert.equal(rulesDigest(combatData), current);
  const sections: Array<[string, (data: Record<string, unknown>) => void]> = [
    ['damage', data => { ((data.moves as Record<string, { damage: number }>).jab).damage = 16; }],
    ['strike override', data => { ((data.moves as Record<string, { strikes: { damage: number }[] }>).ram).strikes[1]!.damage = 30; }],
    ['reaction', data => { ((data.moves as Record<string, { reaction: string }>).upper).reaction = 'heavy'; }],
    ['commands', data => { (data.commands as { maxChain: number }).maxChain = 4; }],
    ['combo recipes', data => { ((data.commands as { combo: { recipes: { moves: string[] }[] } }).combo).recipes[0]!.moves[0] = 'heavy'; }],
    ['difficulty', data => { ((data.difficulties as Record<string, { damageScale: number }>).street).damageScale = 2; }],
    ['geometry', data => { ((data.geometry as { standing: { top: number }[] }).standing)[0]!.top = 100; }],
    ['simulation rate', data => { data.simulationHz = 60; }],
    ['arena', data => { ((data.arena as { width: number })).width = 2000; }],
    ['fighters', data => { ((data.fighters as Record<string, { hp: number }>).player).hp = 210; }],
    ['getup policy', data => { (data.getup as { window: number }).window = 0.4; }],
  ];
  for (const [name, mutate] of sections) {
    const data = cloneData();
    mutate(data);
    assert.notEqual(rulesDigest(data), current, name);
  }
});
