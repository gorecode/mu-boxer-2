import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, type CombatData } from '../src/fight/combat-data.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, ruleBearingFighterData, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import type { Fight } from '../src/fight/model.ts';
import { RULES_IDENTITY_VERSION, canonicalRulesText, currentRulesData, currentRulesIdentity, rulesDigest } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';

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
    ['fighter walk stride', data => { (data.fighters.worker!.walk as { stride: number }).stride = 60; }],
    ['fighter policy', data => { data.fighters.worker!.policy = null; }],
    ['fighter state poses', data => { (data.fighters.officer!.states as Record<string, number>).crouch = 12; }],
    ['fighter pose contact', data => {
      const poses = data.fighters.officer!.poses as { base: { contact: { table: string; entry?: number } }[] };
      poses.base[11]!.contact = { table: 'officer' };
    }],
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
  // The descriptor slice itself carries no portrait, name or idle clip timing to
  // mutate: the rule-bearing projection only names what moves the simulation.
  const fighter = (data.fighters as Record<string, Record<string, unknown>>).officer!;
  assert.deepEqual(Object.keys(fighter).sort(), ['commands', 'control', 'geometry', 'getup', 'grants', 'policy', 'poses', 'spriteSet', 'states', 'vitals', 'walk']);
});

/** The identity payload of a registry: the catalog plus that registry's rule-bearing descriptor slice. */
const payloadOf = (registry: FighterRegistry): Record<string, unknown> => ({ catalog: combatData, fighters: ruleBearingFighterData(registry) });
/** The shipping declarations with one fighter's descriptor patched; every other declaration stays the shipped one. */
function registryWith(id: string, patch: Partial<FighterDescriptor>): FighterRegistry {
  return defineFighterRegistry(FIGHTERS.ids.map(entry =>
    entry === id ? { ...FIGHTERS.descriptor(entry), ...patch } as FighterDescriptor : FIGHTERS.descriptor(entry)));
}

test('the walk data that phases a cycle and carries pose geometry joins the rules identity (#533)', () => {
  const current = currentRulesIdentity().digest;
  assert.equal(rulesDigest(payloadOf(FIGHTERS)), current);
  const worker = FIGHTERS.descriptor('worker');
  const clips: Array<[string, FighterDescriptor['art']['walk']]> = [
    ['stride', { poses: [21, 22, 23, 24, 25, 26], stride: 60 }],
    ['drawing indices', { poses: [21, 22, 23, 24, 25], stride: 376 }],
    ['sprite set', { set: 'officer', poses: [0, 1], stride: 376 }],
    ['no clip', null],
  ];
  for (const [name, walk] of clips) {
    assert.notEqual(rulesDigest(payloadOf(registryWith('worker', { art: { ...worker.art, walk } }))), current, name);
  }
});

test('portrait, localized name, roster flag and idle clip timing stay outside the rules identity (#533)', () => {
  const current = currentRulesIdentity().digest;
  const cosmetic = defineFighterRegistry(FIGHTERS.ids.map(id => {
    const d = FIGHTERS.descriptor(id);
    return {
      ...d,
      // The roster flag is a campaign picker setting, so flipping it moves no
      // rules; a declaration that is not released cannot carry roster: true
      // (#876), so the flip stays on the released declarations.
      roster: d.publication.state === 'released' ? !d.roster : d.roster,
      name: { key: `renamed-${d.name.key}` },
      portrait: `art/fight/renamed-${d.id}.webp`,
      // The registered idle drawings share one contact envelope, so their order
      // and the breathing durations are presentation; a drawing that moved the
      // collision would be a registration error, not cosmetic data.
      art: { ...d.art, idle: { poses: [...d.art.idle.poses].reverse(), durationsMs: d.art.idle.durationsMs.map(() => 500) } },
    } as FighterDescriptor;
  }));
  assert.equal(rulesDigest(payloadOf(cosmetic)), current);
});

test('a walk stride change that moves the resolved walk geometry changes the rules identity (#533)', () => {
  /** Walks a human Worker seat 60 identical steps under one stride and reads the phase, the hurt boxes and the identity. */
  const walked = (stride: number): { phase: number; hurt: unknown; digest: string } => {
    const worker = FIGHTERS.descriptor('worker');
    const registry = registryWith('worker', { art: { ...worker.art, walk: { ...worker.art.walk!, stride } } });
    const session = new FightSession('street', false, createFightState('street', false, {
      p1: 'worker', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' },
    }, registry), undefined, undefined, registry);
    session.start();
    for (let i = 0; i < 400 && session.state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
    assert.equal(session.state.phase, 'fighting');
    const right = { ...idleFightInput(), held: { left: false, right: true, down: false, up: false, block: false } };
    for (let i = 0; i < 60; i++) session.stepFrame(right);
    const s = session.state as unknown as Fight;
    const hurt = fighterGeometry(s.player, true, undefined, 'worker', registry).hurt;
    const phase = s.player.walk;
    session.dispose();
    return { phase: phase ?? -1, hurt, digest: rulesDigest(payloadOf(registry)) };
  };
  const wide = walked(376), narrow = walked(60);
  assert.ok(Math.abs(wide.phase - 160) < 1e-6, `the 376 px stride keeps the walked 160 px (got ${wide.phase})`);
  assert.ok(Math.abs(narrow.phase - 40) < 1e-6, `the 60 px stride wraps the same ground to 40 px (got ${narrow.phase})`);
  assert.notDeepEqual(wide.hurt, narrow.hurt, 'the same movement resolves another walk drawing and its own hurt boxes');
  assert.notEqual(wide.digest, narrow.digest, 'the two rule sets carry different identities');
  assert.equal(wide.digest, currentRulesIdentity().digest, 'the shipped stride keeps the shipped identity');
});
