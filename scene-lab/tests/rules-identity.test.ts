import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, type CombatData } from '../src/fight/combat-data.ts';
import { RULES_IDENTITY_VERSION, canonicalRulesText, currentRulesData, currentRulesIdentity, rulesDigest } from '../src/fight/rules-identity.ts';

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
  assert.equal(rulesDigest(currentRulesData()), current.digest);
  assert.equal(rulesDigest(combatData), rulesDigest(cloneData()));
  assert.equal(rulesDigest(reorderKeys(currentRulesData())), current.digest);
  assert.equal(canonicalRulesText({ b: 1, a: [2, { d: 3, c: 4 }] }), canonicalRulesText({ a: [2, { c: 4, d: 3 }], b: 1 }));
});

/** The identity payload shape the mutations are written against. */
interface RulesPayload { catalog: CombatData; fighters: Record<string, Record<string, unknown>> }

test('every covered rule section changes the digest while the same values keep it', () => {
  const current = currentRulesIdentity().digest;
  assert.equal(rulesDigest(currentRulesData()), current);
  /** A typed copy of the identity payload the mutations can be written into. */
  const clonePayload = (): RulesPayload => JSON.parse(JSON.stringify(currentRulesData())) as RulesPayload;
  const sections: Array<[string, (data: RulesPayload) => void]> = [
    ['damage', data => { data.catalog.moves.jab.damage = 16; }],
    ['strike override', data => { data.catalog.moves.ram.strikes![1]!.damage = 30; }],
    ['reaction', data => { data.catalog.moves.upper.reaction = 'heavy'; }],
    ['commands', data => { data.catalog.commands.maxChain = 4; }],
    ['combo recipes', data => { (data.catalog.commands.combo.recipes[0]!.moves as unknown as string[])[0] = 'heavy'; }],
    ['difficulty', data => { data.catalog.difficulties.street.damageScale = 2; }],
    ['geometry', data => { data.catalog.geometry.standing[0]!.top = 100; }],
    ['simulation rate', data => { data.catalog.simulationHz = 60; }],
    ['arena', data => { data.catalog.arena.width = 2000; }],
    ['fighters', data => { data.catalog.fighters.player.hp = 210; }],
    ['getup policy', data => { data.catalog.getup.window = 0.4; }],
    ['fighter grants', data => { (data.fighters.officer!.grants as unknown as string[]).splice(0, 0, 'poke'); }],
    ['fighter commands', data => { (data.fighters.worker!.commands as unknown as string[]).length = 0; }],
    ['fighter geometry family', data => { data.fighters.worker!.geometry = 'boxer'; }],
    ['fighter policy', data => { data.fighters.worker!.policy = null; }],
  ];
  for (const [name, mutate] of sections) {
    const data = clonePayload();
    mutate(data);
    assert.notEqual(rulesDigest(data), current, name);
  }
});

test('presentation-only descriptor data stays outside the rules identity', () => {
  const current = currentRulesIdentity().digest;
  const data = JSON.parse(JSON.stringify(currentRulesData())) as Record<string, unknown>;
  assert.equal(rulesDigest(data), current);
  // The descriptor slice itself carries no portrait, name or clip timing to mutate:
  // the rule-bearing projection only names what moves the simulation.
  const fighter = (data.fighters as Record<string, Record<string, unknown>>).officer!;
  assert.deepEqual(Object.keys(fighter).sort(), ['commands', 'control', 'geometry', 'getup', 'grants', 'policy', 'spriteSet', 'vitals']);
});
