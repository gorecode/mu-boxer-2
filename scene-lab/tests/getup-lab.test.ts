import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GETUP_DEFAULTS, STEP, arena, observe, observeAll, scenarios, type Observation } from '../src/getup-lab/scenarios.ts';
import { missingRequirements, type LabLineup } from '../src/lab-common/scenario-script.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor } from '../src/fight/fighters.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { moves } from '../src/fight/moves.ts';
import { stepFight } from '../src/fight/model.ts';

const near = (actual: number | null, expected: number, label: string): void => assert.ok(actual !== null && Math.abs(actual - expected) < .015, `${label}: ${actual} vs ${expected}`);
const row = (rows: Observation[], variant: Observation['variant']): Observation => rows.find(row => row.variant === variant)!;

test('the technical stand reads its defaults from the fight catalog', () => {
  assert.deepEqual(GETUP_DEFAULTS, { window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup });
  assert.deepEqual(GETUP_DEFAULTS, { window: .5, max: .8, getup: .25 });
  assert.equal(combatData.getup.enabled, true, 'the mechanic is on in ordinary fights');
});

test('scenarios are reproducible and every variant ends with a real answer', () => {
  assert.equal(new Set(scenarios.map(s => s.id)).size, scenarios.length);
  for (const scenario of scenarios.filter(s => s.id !== 'preview')) {
    assert.ok(scenario.note.length > 40 && scenario.label.length > 0, scenario.id);
    const first = observeAll(scenario, GETUP_DEFAULTS);
    assert.deepEqual(observeAll(scenario, GETUP_DEFAULTS), first, scenario.id);
    for (const row of first) {
      assert.ok(row.knockdownAt !== null && row.readyAt !== null, `${scenario.id}/${row.variant} reaches a knockdown and a wake-up`);
      assert.notEqual(row.answer, 'none', `${scenario.id}/${row.variant} answers`);
      assert.equal(row.hits, row.variant === 'delayed' && (scenario.id === 'meaty' || scenario.id === 'forced') ? 2 : 1, `${scenario.id}/${row.variant} hits`);
    }
  }
});

test('the neutral preview stages nothing: any lineup walks, the counters stay quiet', () => {
  const preview = scenarios.find(s => s.id === 'preview')!;
  assert.deepEqual(preview.requires, {}, 'the preview declares no capability conditions');
  for (const lineup of [{ p1: 'boxer', p2: 'worker' }, { p1: 'officer', p2: 'officer' }] as const) {
    const pair: LabLineup = { p1: lineup.p1, p2: lineup.p2 };
    const lab = preview.run('delayed', GETUP_DEFAULTS, pair);
    assert.equal(lab.fight.match.p1, pair.p1);
    assert.equal(lab.fight.match.p2, pair.p2);
    let steps = 0, moved = false;
    for (let tick = 0; tick < Math.round(preview.duration / STEP); tick++) {
      const x = lab.fight.player.x;
      stepFight(lab.fight, lab.tick(), STEP);
      if (lab.fight.player.x !== x) moved = true;
      assert.equal(lab.fight.events.length, 0, 'the preview stages no contact');
      steps++;
    }
    assert.equal(steps, Math.round(preview.duration / STEP));
    assert.equal(moved, true, 'the preview walks the selected fighter for real: every shipped fighter owns the walk grant');
    assert.equal(lab.fight.player.action, null, 'the preview stages no voluntary action');
    for (const variant of ['approved', 'normal', 'delayed'] as const) {
      const row = observe(preview, variant, GETUP_DEFAULTS, Math.round(preview.duration / STEP), pair);
      assert.equal(row.knockdownAt, null, 'no scenario pressure means no knockdown');
    }
  }
});

test('every pressure scenario declares the capabilities its script relies on', () => {
  const expected: Record<string, { p1: string[]; p2: string[]; brain: boolean }> = {
    wake: { p1: ['block', 'jab'], p2: ['sweep', 'poke'], brain: false },
    meaty: { p1: ['block', 'rearKick'], p2: ['sweep', 'overhead'], brain: false },
    forced: { p1: ['block', 'rearKick'], p2: ['sweep', 'overhead'], brain: false },
    ai: { p1: ['block', 'rearKick'], p2: ['sweep'], brain: true },
    wall: { p1: ['block', 'rearKick', 'heelSlide'], p2: ['sweep', 'poke'], brain: false },
  };
  for (const scenario of scenarios.filter(s => s.id !== 'preview')) {
    const declared = scenario.requires;
    assert.deepEqual({ p1: declared.p1 ?? [], p2: declared.p2 ?? [], brain: declared.workerBrain ?? false }, expected[scenario.id]!, scenario.id);
    assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'worker' }, declared), [], 'the shipped lineup stages the authored script');
    assert.ok(missingRequirements({ p1: 'officer', p2: 'worker' }, declared).length > 0, `${scenario.id} is declared unavailable for the idle-only hero`);
  }
});

test('the ai scenario refuses an opponent that cannot run the Worker brain or the sweep (#551)', () => {
  const ai = scenarios.find(s => s.id === 'ai')!;
  // Neither shipped opponent owns the sweep nor the Worker brain: both gaps are named in declaration order.
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'officer' }, ai.requires),
    [{ seat: 'p2', ability: 'sweep' }, { seat: 'p2', ability: 'workerBrain' }]);
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'boxer' }, ai.requires),
    [{ seat: 'p2', ability: 'sweep' }, { seat: 'p2', ability: 'workerBrain' }]);
  // A sweep owner without the Worker brain still cannot stage the provocation: the brain gap is named on its own.
  const quiet = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'),
    fixtureFighter('sweeper', { grants: ['walk', 'sweep'] })]);
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'sweeper' }, ai.requires, quiet), [{ seat: 'p2', ability: 'workerBrain' }]);
  // The brain alone is not enough either: the knockdown needs the granted sweep.
  const harmless = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'),
    fixtureFighter('tame', { vitals: 'worker', control: 'worker', grants: ['walk', 'block'], policy: 'worker' })]);
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'tame' }, ai.requires, harmless), [{ seat: 'p2', ability: 'sweep' }]);
  // The declared gap is real: without the brain and the sweep the opponent never
  // provokes the knockdown. An inert fourth fighter keeps every other attack out
  // of the observation (the campaign Officer now owns its own shot and dog call).
  const inert = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), fixtureFighter('inert')]);
  for (const variant of ['approved', 'normal', 'delayed'] as const) {
    const row = observe(ai, variant, GETUP_DEFAULTS, undefined, { p1: 'boxer', p2: 'inert' }, inert);
    assert.equal(row.knockdownAt, null, `${variant}: no provoked sweep means no knockdown`);
    assert.equal(row.hits, 0, `${variant}: the brainless opponent never touches the hero`);
    assert.equal(row.answer, 'none', `${variant}: no knockdown leaves nothing to answer`);
  }
  // The default Boxer–Worker preset keeps its knockdown and follow-up.
  for (const row of observeAll(ai, GETUP_DEFAULTS)) {
    assert.ok(row.knockdownAt !== null && row.answer === 'hit', `${row.variant}: the Worker brain runs the authored script`);
  }
});

/** A minimal fourth-fighter descriptor like the registration proof's scout (#517). */
function fixtureFighter(id: string, over: Partial<FighterDescriptor> = {}): FighterDescriptor {
  return {
    id,
    vitals: 'player',
    control: 'boxer',
    geometry: 'officer',
    art: { spriteSet: 'officer', idle: { poses: [1], durationsMs: [1000] }, walk: null, reactions: 'idle' },
    commands: [],
    grants: [],
    getup: 'natural',
    publication: { state: 'released' },
    roster: true,
    name: { key: id },
    portrait: 'art/fight/officer-0.webp',
    ...over,
  };
}

test('sweep → poke → poke: the normal wake-up guards both pokes, the delay turns the first into a whiff', () => {
  const rows = observeAll(scenarios[0]!, GETUP_DEFAULTS);
  for (const row of rows) { near(row.knockdownAt, .8, 'knockdown'); assert.equal(row.damage, moves.sweep.damage); assert.equal(row.answer, 'hit'); assert.equal(row.forced, false); }
  assert.equal(row(rows, 'approved').riseAt, null); near(row(rows, 'approved').readyAt, 1.45, 'approved wake');
  near(row(rows, 'normal').riseAt, 1.45, 'normal rise'); near(row(rows, 'normal').readyAt, 1.825, 'normal ready after the guarded poke');
  near(row(rows, 'delayed').riseAt, 2.058, 'delayed rise after the first poke'); near(row(rows, 'delayed').readyAt, 2.308, 'delayed ready');
  assert.deepEqual([row(rows, 'approved').blocks, row(rows, 'approved').whiffs], [2, 0]);
  assert.deepEqual([row(rows, 'normal').blocks, row(rows, 'normal').whiffs], [2, 0]);
  assert.deepEqual([row(rows, 'delayed').blocks, row(rows, 'delayed').whiffs], [1, 1]);
  assert.ok(row(rows, 'delayed').readyAt! - row(rows, 'approved').readyAt! > .8, 'the delay costs more than 800 ms of control');
});

test('a predictable delay and the forced limit are free hits for a timed overhead', () => {
  const meaty = observeAll(scenarios[1]!, GETUP_DEFAULTS), forced = observeAll(scenarios[2]!, GETUP_DEFAULTS);
  for (const rows of [meaty, forced]) for (const variant of ['approved', 'normal'] as const) {
    assert.deepEqual([row(rows, variant).hits, row(rows, variant).blocks], [1, 1], `${variant} guards the overhead`);
  }
  for (const rows of [meaty, forced]) {
    assert.deepEqual([row(rows, 'delayed').hits, row(rows, 'delayed').blocks], [2, 0], 'the rising hero is hit without control');
    assert.deepEqual(row(rows, 'delayed').hitAt.map(at => Math.round(at * 100)), [80, rows === meaty ? 206 : 231]);
    assert.equal(row(rows, 'delayed').forced, rows === forced);
  }
});

test('against the production AI the delay buys nothing: the same two guards and answer, 790 ms later', () => {
  const rows = observeAll(scenarios[3]!, GETUP_DEFAULTS);
  near(rows[0]!.knockdownAt, 1.15, 'AI sweep');
  for (const row of rows) { assert.deepEqual([row.hits, row.blocks, row.whiffs, row.answer], [1, 2, 0, 'hit']); assert.equal(row.forced, false); }
  near(row(rows, 'approved').readyAt, 1.8, 'approved'); near(row(rows, 'normal').readyAt, 2.05, 'normal'); near(row(rows, 'delayed').readyAt, 2.592, 'delayed');
});

test('after the heel-slide side swap the mirrored hero delays with the same screen-space down near the wall', () => {
  const rows = observeAll(scenarios[4]!, GETUP_DEFAULTS);
  for (const row of rows) { near(row.knockdownAt, 1.783, 'knockdown after the slide'); assert.equal(row.answer, 'hit'); }
  assert.deepEqual([row(rows, 'approved').blocks, row(rows, 'approved').whiffs], [2, 0]);
  assert.deepEqual([row(rows, 'normal').blocks, row(rows, 'normal').whiffs], [2, 0]);
  assert.deepEqual([row(rows, 'delayed').blocks, row(rows, 'delayed').whiffs], [1, 1]);
  const lab = scenarios[4]!.run('delayed', GETUP_DEFAULTS);
  let mirrored = false, order = 1, inside = true;
  for (let tick = 0; tick < Math.round(3.3 / STEP); tick++) {
    stepFight(lab.fight, lab.tick(), STEP);
    if (lab.fight.getup.state?.phase === 'delay') {
      order = Math.sign(lab.fight.worker.x - lab.fight.player.x);
      mirrored ||= lab.fight.player.facing === -1;
      inside &&= lab.fight.player.x <= 1385 && lab.fight.player.x >= 215;
    }
  }
  assert.equal(order, -1, 'the slide swapped the sides'); assert.equal(mirrored, true, 'the delayed hero faces left'); assert.equal(inside, true);
});

test('the parameters change the outcomes: a shorter rise slips the timed overhead, a shorter limit is forced earlier', () => {
  const meaty = scenarios[1]!, forced = scenarios[2]!;
  const quick = observe(meaty, 'delayed', { ...GETUP_DEFAULTS, getup: .1 });
  assert.deepEqual([quick.hits, quick.blocks, quick.answer], [1, 1, 'hit'], 'a 100 ms rise is over before the overhead turns active');
  const shortLimit = observe(forced, 'delayed', { ...GETUP_DEFAULTS, max: .3 });
  assert.equal(shortLimit.forced, true); near(shortLimit.riseAt, 1.75, 'forced at natural + 300 ms');
  assert.deepEqual([shortLimit.hits, shortLimit.blocks], [1, 1], 'an early forced rise is up and guarding before the overhead');
  const lateWindow = observe(scenarios[0]!, 'delayed', { ...GETUP_DEFAULTS, window: .02 });
  assert.equal(lateWindow.forced, false, 'the script holds from the knockdown, inside any window');
  assert.deepEqual([lateWindow.blocks, lateWindow.whiffs], [1, 1]);
});

test('scripted fights render with the existing frames only and never leave the arena', () => {
  const manifest = { boxer: [{ width: 1, height: 1, anchorX: 0, anchorY: 0, scale: 1 }], worker: [], jab: [], cross: [], walk: [] } as unknown as Parameters<typeof fighterSprites>[2];
  for (const scenario of scenarios.filter(s => s.id !== 'preview')) for (const variant of ['normal', 'delayed'] as const) {
    const lab = scenario.run(variant, GETUP_DEFAULTS);
    let rise = false;
    for (let tick = 0; tick < Math.round(scenario.duration / STEP); tick++) {
      stepFight(lab.fight, lab.tick(), STEP);
      const p = lab.fight.player;
      assert.ok(p.x >= 215 && p.x <= 1385 && p.y >= 0, `${scenario.id}/${variant} inside the arena`);
      if (p.reaction === 'getup') {
        rise = true;
        assert.ok(fighterSprites(p, false, manifest, 0, null, false, false, undefined, lab.fight.getup.state!.progress).every(sprite => sprite.category === 'boxer' && [0, 6, 11].includes(sprite.index)));
      }
      if (p.reaction === 'down') assert.equal(lab.fight.phase, 'fighting');
    }
    assert.equal(rise, true, `${scenario.id}/${variant} shows the rise`);
  }
  const approved = arena('approved', GETUP_DEFAULTS);
  assert.equal(approved.getup.policy, null); assert.equal(approved.training.enabled, true); assert.equal(approved.training.dummy, 'idle');
  const officer = arena('delayed', GETUP_DEFAULTS, { p1: 'officer', p2: 'worker' });
  assert.equal(officer.match.p1, 'officer', 'the arena stages the declared lineup');
  assert.equal(officer.worker.maxHp, combatData.fighters.worker.hp, 'the opponent seat keeps its registry vitals');
  assert.equal(officer.player.maxHp, combatData.fighters.worker.hp, 'the Officer rides the worker vitals slot');
});
