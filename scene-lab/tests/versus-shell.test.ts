import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveEventSound } from '../src/audio/synth.ts';
import { arenaSlotPlan } from '../src/fight/slot-draw.ts';
import { guideEntryById, type GuideEntry } from '../src/fight/move-guide.ts';
import { legacyMatch } from '../src/fight/state.ts';
import { i18n } from '../src/i18n/index.ts';
import { createFlowState, reduceFlow } from '../src/game/flow.ts';
import { versusCommand, versusEntryName, versusGuideEntries } from '../src/game/versus-guide.ts';
import type { CharacterId, Getup } from '../src/fight/types.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';

const getup = (): Getup => ({ policy: null, state: null });

test('story drawing stays boxer-left and worker-right', () => {
  const plan = arenaSlotPlan({
    worker: { action: null },
    match: legacyMatch(),
    brain: { stageTime: 0.2 },
    getup: { policy: { window: 1, max: 1, getup: 1 }, state: { phase: 'getup', armed: false, landing: 0, deadline: 0, progress: 0.4 } },
    p2: { getup: getup() },
    transfer: null,
  });
  assert.deepEqual(plan.order.map(slot => [slot.slot, slot.worker, slot.changing, slot.rise]), [
    ['worker', true, true, undefined],
    ['player', false, false, 0.4],
  ]);
  assert.deepEqual(plan.cues, ['worker']);
});

test('a mirrored versus lineup draws each character in its seat', () => {
  const plan = arenaSlotPlan({
    worker: { action: null },
    match: { p1: 'worker', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } },
    brain: { stageTime: 3 },
    getup: getup(),
    p2: { getup: { policy: { window: 1, max: 1, getup: 1 }, state: { phase: 'getup', armed: false, landing: 0, deadline: 0, progress: 0.25 } } },
    transfer: { victim: 'player' },
  });
  assert.deepEqual(plan.order.map(slot => slot.slot), ['worker', 'player'], 'the thrown p1 slot stays in front');
  assert.equal(plan.order[1].worker, true);
  assert.equal(plan.order[1].changing, false, 'a human worker does not use the AI pose timer');
  assert.equal(plan.order[0].worker, false);
  assert.equal(plan.order[0].rise, 0.25);
  assert.deepEqual(plan.cues, ['player']);
});

test('swapped characters swap fist and shovel sounds', () => {
  const swapped = { player: 'worker' as const, worker: 'boxer' as const };
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', attack: 'poke', power: 8 }, swapped).material, 'shaft');
  assert.equal(resolveEventSound({ type: 'hit', target: 'player', attack: 'sweep', power: 8 }, swapped).material, 'boot');
  assert.equal(resolveEventSound({ type: 'block', target: 'worker', attack: 'poke', power: 8 }, swapped).material, 'glove');
  assert.equal(resolveEventSound({ type: 'block', target: 'player', attack: 'jab', power: 8 }, swapped).material, 'wood');
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', attack: 'jab', power: 8 }).material, 'fist');
});

test('the worker pause guide does not promise boxer kicks', () => {
  const worker = versusGuideEntries('worker', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.deepEqual(worker, ['poke', 'shove', 'lowHigh', 'thrust', 'dirtFlick', 'spin', 'sweep', 'overhead', 'block', 'dash']);
  const boxer = versusGuideEntries('boxer', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(boxer.includes('leadKick'));
  assert.ok(boxer.includes('heelSlide'));
});

test('the Officer pause guide shows both lights, the granted baton pair, both shots and the guards on both seats (#573, #599, #654, #675, #651)', () => {
  const entries = versusGuideEntries('officer', FIGHTERS);
  assert.deepEqual(entries.map(entry => entry.move ?? entry.id), ['lightLeft', 'lightRight', 'officerLeadKick', 'officerCrouchPunch', 'officerSweep', 'baton', 'batonUpper', 'batonUpperStand', 'batonLunge', 'folder', 'officerCrouchKick', 'officerRearKick', 'shot', 'shotDown', 'dogSummon', 'block'], 'both lights, the standing kick, the crouch punch, the grounded sweep, the baton pair, the closing lunge, the folder throw, the crouch kick, the rear kick, both shots, the dog call and the guards are the Officer guide’s rows');
  const left = entries[0]!, right = entries[1]!, lead = entries[2]!, punch = entries[3]!, sweep = entries[4]!, baton = entries[5]!, upper = entries[6]!, standingUpper = entries[7]!, lunge = entries[8]!, folderRow = entries[9]!, kick = entries[10]!, rear = entries[11]!, shot = entries[12]!, down = entries[13]!, dog = entries[14]!;
  // The plain Light button starts the approved standalone punches (#651); the
  // right's row teaches the chained double (#652): a second Light follows the landed left.
  assert.equal(versusEntryName(left, 'ru'), 'ЛЕВЫЙ ЛЁГКИЙ');
  assert.equal(versusEntryName(right, 'ru'), 'ПРАВЫЙ ЛЁГКИЙ');
  assert.equal(versusCommand(left, null, 'p1', 1, 'officer', FIGHTERS), 'J');
  assert.equal(versusCommand(right, null, 'p2', -1, 'officer', FIGHTERS), 'Num 7 → Num 7');
  // The standing kick row prints the plain declared Lead Kick (#678).
  assert.equal(versusEntryName(lead, 'ru'), 'ПРЯМОЙ ПЕРЕДНЕЙ НОГОЙ');
  assert.equal(versusCommand(lead, null, 'p1', 1, 'officer', FIGHTERS), 'N');
  assert.equal(versusCommand(lead, null, 'p2', -1, 'officer', FIGHTERS), 'Num 1');
  // The crouch punch row prints its Down + Light chord (#677).
  assert.equal(versusEntryName(punch, 'ru'), 'ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА');
  assert.equal(versusCommand(punch, null, 'p1', 1, 'officer', FIGHTERS), '↓ + J');
  assert.equal(versusCommand(punch, null, 'p2', -1, 'officer', FIGHTERS), '↓ + Num 7');
  // The grounded sweep row prints its held directions with the declared Lead Kick (#681).
  assert.equal(versusEntryName(sweep, 'ru'), 'ПОДСЕЧКА С ОПОРОЙ');
  assert.equal(versusCommand(sweep, null, 'p1', 1, 'officer', FIGHTERS), '↓ + ← + N');
  assert.equal(versusCommand(sweep, null, 'p2', -1, 'officer', FIGHTERS), '↓ + → + Num 1');
  // The rows are the shared catalog's cards, not parallel copies.
  assert.equal(shot, guideEntryById('shot'));
  assert.equal(down, guideEntryById('shotDown'));
  i18n.changeLanguage('ru');
  assert.equal(versusEntryName(baton, 'ru'), 'ДУБИНКА');
  assert.equal(versusEntryName(upper, 'ru'), 'ДУБИНКА СНИЗУ ВВЕРХ');
  assert.equal(versusEntryName(shot, 'ru'), 'ВЫСТРЕЛ');
  assert.equal(versusEntryName(down, 'ru'), 'ВЫСТРЕЛ ВНИЗ');
  // Plain Heavy starts the baton on both seats; the chord stays the shots' command.
  assert.equal(versusCommand(baton, null, 'p1', 1, 'officer', FIGHTERS), 'K');
  assert.equal(versusCommand(baton, null, 'p2', -1, 'officer', FIGHTERS), 'Num 9');
  // Down + Heavy starts the crouching launcher on every device (#675).
  assert.equal(versusCommand(upper, null, 'p1', 1, 'officer', FIGHTERS), '↓ + K');
  assert.equal(versusCommand(upper, null, 'p2', -1, 'officer', FIGHTERS), '↓ + Num 9');
  // Up + Light starts the standing launcher on every device (#674).
  assert.equal(versusEntryName(standingUpper, 'ru'), 'АППЕРКОТ ДУБИНКОЙ СТОЯ');
  assert.equal(versusCommand(standingUpper, null, 'p1', 1, 'officer', FIGHTERS), '↑ + J');
  assert.equal(versusCommand(standingUpper, null, 'p2', -1, 'officer', FIGHTERS), '↑ + Num 7');
  // Forward, forward + Heavy starts the closing baton lunge on every device (#734).
  assert.equal(versusEntryName(lunge, 'ru'), 'ПРОЙДЁМТЕ');
  assert.equal(versusCommand(lunge, null, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + K');
  assert.equal(versusCommand(lunge, null, 'p2', -1, 'officer', FIGHTERS), '← ×2 + Num 9');
  // Forward, forward + Light starts Case Closed on every device (#733).
  assert.equal(versusEntryName(folderRow, 'ru'), 'ДЕЛО ЗАКРЫТО');
  assert.equal(versusCommand(folderRow, null, 'p1', 1, 'officer', FIGHTERS), '→ ×2 + J');
  assert.equal(versusCommand(folderRow, null, 'p2', -1, 'officer', FIGHTERS), '← ×2 + Num 7');
  // Down + Lead Kick starts the crouch kick on every device (#680).
  assert.equal(versusEntryName(kick, 'ru'), 'ПРЯМОЙ ИЗ ПРИСЕДА');
  assert.equal(versusCommand(kick, null, 'p1', 1, 'officer', FIGHTERS), '↓ + N');
  assert.equal(versusCommand(kick, null, 'p2', -1, 'officer', FIGHTERS), '↓ + Num 1');
  // The Rear Kick button starts the standing rear kick as its own command (#679).
  assert.equal(versusEntryName(rear, 'ru'), 'ПРЯМОЙ ЗАДНЕЙ НОГОЙ');
  assert.equal(versusCommand(rear, null, 'p1', 1, 'officer', FIGHTERS), 'M');
  assert.equal(versusCommand(rear, null, 'p2', -1, 'officer', FIGHTERS), 'Num 3');
  // Each seat prints the chord with its own bindings, mirrored by its facing.
  assert.equal(versusCommand(shot, null, 'p1', 1, 'officer', FIGHTERS), '← › → + J');
  assert.equal(versusCommand(shot, null, 'p2', -1, 'officer', FIGHTERS), '→ › ← + Num 7');
  // The mirrored chord of the downward aim (#522).
  assert.equal(versusCommand(down, null, 'p1', 1, 'officer', FIGHTERS), '→ › ← + J');
  assert.equal(versusCommand(down, null, 'p2', -1, 'officer', FIGHTERS), '← › → + Num 7');
  // The other fighters keep their own repertoire without a shot row.
  // The dog row prints the direct touch button and the down + heavy chord elsewhere.
  assert.equal(versusEntryName(dog, 'ru'), 'Вызов овчарки');
  assert.equal(versusCommand(dog, null, 'p1', 1, 'officer', FIGHTERS), '↑ + K');
  for (const character of ['boxer', 'worker'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.id === 'dogSummon'), `${character} keeps no dog row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'shot' || entry.move === 'shotDown'), `${character} keeps no shot row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'baton'), `${character} keeps no baton row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'batonUpper'), `${character} keeps no crouching launcher row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'batonUpperStand'), `${character} keeps no standing launcher row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerCrouchPunch'), `${character} keeps no crouch-punch row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerCrouchKick'), `${character} keeps no crouch-kick row`);
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerLeadKick'), `${character} keeps no standing-kick row`);
  }
});

test('the pause guide names the dash row after the move, never the block label', () => {
  const row = (character: CharacterId, id: string): GuideEntry => versusGuideEntries(character, FIGHTERS).find(candidate => candidate.id === id)!;
  for (const language of ['ru', 'en'] as const) {
    i18n.changeLanguage(language);
    for (const character of ['boxer', 'worker'] as const) {
      const dash = versusEntryName(row(character, 'dash'), language);
      const block = versusEntryName(row(character, 'block'), language);
      assert.notEqual(dash, block, `the dash row must not reuse the block label (${language}, ${character})`);
      // The names are the story guide catalog's localized names (#449).
      assert.equal(dash, versusEntryName(guideEntryById('dash')!, language));
      assert.equal(block, versusEntryName(guideEntryById('block')!, language));
    }
    i18n.changeLanguage('en');
    assert.equal(versusEntryName(guideEntryById('dash')!, 'en'), 'Side-change dash');
    assert.equal(versusEntryName(guideEntryById('block')!, 'en'), 'Block');
    i18n.changeLanguage('ru');
    assert.equal(versusEntryName(guideEntryById('dash')!, 'ru'), 'Рывок со сменой сторон');
    assert.equal(versusEntryName(guideEntryById('block')!, 'ru'), 'Блок');
  }
  i18n.changeLanguage('en');
  // Attack rows keep their hud names, and every row of both catalogs has a label.
  assert.equal(versusEntryName(row('boxer', 'jab'), 'en'), 'JAB');
  assert.equal(versusEntryName(row('worker', 'poke'), 'en'), 'POKE');
  for (const character of ['boxer', 'worker'] as const) {
    for (const entry of versusGuideEntries(character, FIGHTERS)) {
      assert.ok(versusEntryName(entry, 'ru').length > 0, `${character} row ${entry.id} renders an empty ru label`);
      assert.ok(versusEntryName(entry, 'en').length > 0, `${character} row ${entry.id} renders an empty en label`);
    }
  }
});

test('versus leaves the menu on its own item and does not start the story', () => {
  const select = reduceFlow(createFlowState(), { type: 'open-versus' });
  assert.equal(select.screen.kind, 'versus-select');
  const launched = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'human' });
  assert.equal(launched.screen.kind, 'versus');
  if (launched.screen.kind !== 'versus') return;
  assert.deepEqual(launched.screen.lineup, { p1: 'boxer', p2: 'worker' });
  assert.equal(launched.screen.p2Controller, 'human');
  const ready = reduceFlow(launched, { type: 'versus-ready', token: launched.screen.token });
  const back = reduceFlow(ready, { type: 'versus-quit', token: launched.screen.token });
  assert.deepEqual(back.screen, { kind: 'menu', focus: 'versus' });
  const again = reduceFlow(back, { type: 'open-versus' });
  assert.equal(reduceFlow(again, { type: 'versus-exit' }).screen.kind === 'menu' && reduceFlow(again, { type: 'versus-exit' }).screen.kind, 'menu');
  assert.equal(reduceFlow(createFlowState(), { type: 'new-game' }).screen.kind, 'intro');
});

test('the versus launch carries the CPU seat and the retry keeps it', () => {
  const select = reduceFlow(createFlowState(), { type: 'open-versus' });
  const cpu = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai' });
  assert.equal(cpu.screen.kind, 'versus');
  if (cpu.screen.kind !== 'versus') return;
  assert.equal(cpu.screen.p2Controller, 'ai');
  const errored = reduceFlow(cpu, { type: 'versus-error', token: cpu.screen.token });
  const retried = reduceFlow(errored, { type: 'versus-retry' });
  assert.equal(retried.screen.kind, 'versus');
  if (retried.screen.kind !== 'versus') return;
  assert.equal(retried.screen.p2Controller, 'ai');
  assert.deepEqual(retried.screen.lineup, { p1: 'boxer', p2: 'worker' });
});

test('the versus launch rejects CPU kinds and unknown fighters the match contract would decline', () => {
  const select = reduceFlow(createFlowState(), { type: 'open-versus' });
  // Any registered fighter may sit the CPU seat (#512); an unknown one never does.
  const boxerCpu = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai' });
  assert.equal(boxerCpu.screen.kind, 'versus');
  const ghostCpu = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai' });
  assert.equal(ghostCpu.screen.kind, 'versus-select');
  const ghostHuman = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'ghost' as 'boxer', p2: 'worker' }, p2Controller: 'human' });
  assert.equal(ghostHuman.screen.kind, 'versus-select');
  const unknown = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'robot' as never });
  assert.equal(unknown.screen.kind, 'versus-select');
});

test('the versus launch carries P1 CPU with human P2 and keeps it through retry', () => {
  const select = reduceFlow(createFlowState(), { type: 'open-versus' });
  const inverse = reduceFlow(select, {
    type: 'versus-launch',
    lineup: { p1: 'angelika', p2: 'boxer' },
    p1Controller: 'ai',
    p2Controller: 'human',
  });
  assert.equal(inverse.screen.kind, 'versus');
  if (inverse.screen.kind !== 'versus') return;
  assert.equal(inverse.screen.p1Controller, 'ai');
  assert.equal(inverse.screen.p2Controller, 'human');
  assert.equal(inverse.screen.arena, 'courtyard');
  const errored = reduceFlow(inverse, { type: 'versus-error', token: inverse.screen.token });
  const retried = reduceFlow(errored, { type: 'versus-retry' });
  assert.equal(retried.screen.kind, 'versus');
  if (retried.screen.kind !== 'versus') return;
  assert.equal(retried.screen.p1Controller, 'ai');
  assert.equal(retried.screen.p2Controller, 'human');
  assert.deepEqual(retried.screen.lineup, { p1: 'angelika', p2: 'boxer' });

  // The p2-only Worker policy, both-CPU seats and an unknown p1 kind are refused.
  const workerP1 = reduceFlow(select, {
    type: 'versus-launch', lineup: { p1: 'worker', p2: 'boxer' }, p1Controller: 'ai', p2Controller: 'human',
  });
  assert.equal(workerP1.screen.kind, 'versus-select');
  const bothCpu = reduceFlow(select, {
    type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p1Controller: 'ai', p2Controller: 'ai',
  });
  assert.equal(bothCpu.screen.kind, 'versus-select');
  const badP1 = reduceFlow(select, {
    type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p1Controller: 'robot' as never, p2Controller: 'human',
  });
  assert.equal(badP1.screen.kind, 'versus-select');
});

test('both low palms stay in front of the reacting Boxer, with no change to throws or other poses', () => {
  const view = {
    match: { ...legacyMatch(), p2: 'grandma' as const }, brain: { stageTime: 0 },
    getup: getup(), p2: { getup: getup() }, transfer: null,
  };
  const top = (s: Parameters<typeof arenaSlotPlan>[0]) => arenaSlotPlan(s).order.at(-1)?.slot;
  for (const kind of ['grandmaLowRise', 'grandmaLowPalm'] as const) {
    const stroke = { ...view, worker: { action: { kind } } };
    assert.equal(top(stroke), 'worker');
    assert.equal(top({ ...stroke, transfer: { victim: 'player' } }), 'player');
    assert.equal(top({ ...stroke, transfer: { victim: 'worker' } }), 'worker');
    assert.equal(top({ ...stroke, match: { ...view.match, p1: 'grandma' } }), 'player');
  }
  assert.equal(top({ ...view, worker: { action: null } }), 'player');
  assert.equal(top({ ...view, worker: { action: { kind: 'grandmaLowSweep' } } }), 'player');
});
