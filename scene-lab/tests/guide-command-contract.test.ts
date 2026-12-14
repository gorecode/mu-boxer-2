import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeLocale } from '../src/i18n/index.ts';
import { FIGHTERS, fighterIds } from '../src/fight/fighters.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import {
  rowTouchActions,
  versusCommand,
  versusEntryName,
  versusGuideEntries,
  versusGuideRow,
} from '../src/game/versus-guide.ts';
import type { Seat } from '../src/fight/types.ts';
import type { PairDeviceId } from '../src/input/pair-seats.ts';

/**
 * Contract check of #723: every guide row the shared projection exposes for a
 * seated fighter names a real binding on every supported host and in both
 * locales. A migrated command that exposes an unknown button or a missing
 * translation fails here instead of printing `undefined` or a raw i18n key.
 */

const devices: readonly (PairDeviceId | null)[] = [
  null,
  { kind: 'keys', group: 'keys-p1' },
  { kind: 'keys', group: 'keys-p2' },
  { kind: 'pad', uid: 0 },
  { kind: 'touch' },
];

test('every exposed row renders a real localized command on every host (#723)', async () => {
  for (const locale of ['ru', 'en'] as const) {
    await changeLocale(locale);
    for (const character of fighterIds(FIGHTERS)) {
      for (const entry of versusGuideEntries(character, FIGHTERS)) {
        const name = versusEntryName(entry, locale);
        assert.ok(name.length > 0, `${locale} ${character} ${entry.id}: the row has a name`);
        assert.ok(!/^[a-z]+:/.test(name), `${locale} ${character} ${entry.id}: the name quotes a translation, not a key`);
        for (const device of devices) {
          for (const seat of ['p1', 'p2'] as const) {
            for (const facing of [1, -1] as const) {
              const command = versusCommand(entry, device, seat, facing, character, FIGHTERS);
              assert.ok(command.length > 0, `${locale} ${character} ${entry.id}: the command is not empty`);
              assert.ok(!command.includes('undefined'),
                `${locale} ${character} ${entry.id}: no unknown button (${command})`);
              assert.ok(!command.includes(':'),
                `${locale} ${character} ${entry.id}: the command quotes translations, not i18n keys (${command})`);
            }
          }
        }
      }
    }
  }
  await changeLocale('ru');
});

test("every row names only touch actions the fighter's panel really owns (#723)", () => {
  for (const character of fighterIds(FIGHTERS)) {
    const inputs = fighterTouchInputs(character, FIGHTERS);
    for (const entry of versusGuideEntries(character, FIGHTERS)) {
      const actions = rowTouchActions(entry, character, FIGHTERS);
      assert.ok(actions.length > 0, `${character} ${entry.id}: the row exposes its touch group`);
      for (const action of actions) {
        assert.ok(inputs.includes(action),
          `${character} ${entry.id}: ${action} exists on the fighter's panel`);
      }
    }
  }
});

test('the projection answers the route contract for the Officer commands (#723)', () => {
  const row = (move: string, seat: Seat, device: PairDeviceId | null, facing: 1 | -1): ReturnType<typeof versusGuideRow> =>
    versusGuideRow(versusGuideEntries('officer', FIGHTERS).find(entry => entry.move === move)!,
      { seat, device, facing, character: 'officer', registry: FIGHTERS, language: 'ru' });
  // The crouching baton uppercut starts from the held Down chord (#716).
  assert.equal(row('batonUpper', 'p1', { kind: 'keys', group: 'keys-p1' }, 1).command, '↓ + K');
  assert.equal(row('batonUpper', 'p2', { kind: 'keys', group: 'keys-p2' }, -1).command, '↓ + Num 9');
  // The standing launcher rides the Up hold of the light button (#674).
  assert.equal(row('batonUpperStand', 'p1', { kind: 'keys', group: 'keys-p1' }, 1).command, '↑ + J');
  // The sweep names the seat's own keycaps and needs Down, Back and Front Leg together.
  const sweep = row('officerSweep', 'p1', { kind: 'keys', group: 'keys-p1' }, 1);
  assert.equal(sweep.command, '↓ + ← + N');
  assert.deepEqual([...sweep.touchActions], ['down', 'left', 'right', 'leadKick']);
  const mirrored = row('officerSweep', 'p2', { kind: 'keys', group: 'keys-p2' }, -1);
  assert.equal(mirrored.command, '↓ + → + Num 1');
  assert.deepEqual([...mirrored.touchActions], ['down', 'left', 'right', 'leadKick']);
  // The forward double of the light button: one chord, both side actions.
  const folder = row('folder', 'p1', { kind: 'keys', group: 'keys-p1' }, 1);
  assert.equal(folder.command, '→ ×2 + J');
  assert.deepEqual([...folder.touchActions], ['left', 'right', 'light']);
  // The direct shot button replaces the chord on the Officer's own panel: the
  // row's touch group is that button whatever the seat's device is.
  const shot = row('shot', 'p1', { kind: 'touch' }, 1);
  assert.equal(shot.command, 'ВЫСТРЕЛ');
  assert.deepEqual([...shot.touchActions], ['shot']);
  const shotKeys = row('shot', 'p1', { kind: 'keys', group: 'keys-p1' }, 1);
  assert.equal(shotKeys.command, '← › → + J');
  assert.deepEqual([...shotKeys.touchActions], ['shot']);
});
