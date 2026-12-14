import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defineFighterRegistry, FIGHTERS } from '../src/fight/fighters.ts';
import { resolveMatchup, type MatchupSource } from '../src/fight/matchup.ts';
import { FightSession } from '../src/fight/session.ts';
import type { MatchConfig } from '../src/fight/types.ts';

const lineup = { p1: 'boxer' as const, p2: 'worker' as const };

describe('resolved matchup', () => {
  it('resolves the registered seats, the controllers and the source registry once', () => {
    const resolved = resolveMatchup({ p1: lineup.p1, p2: lineup.p2, p2Controller: 'ai' }, FIGHTERS);
    assert.equal(resolved.p1, 'boxer');
    assert.equal(resolved.p2, 'worker');
    assert.deepEqual(resolved.controllers, { p1: 'human', p2: 'ai' });
    assert.equal(resolved.fighters, FIGHTERS);
    // A missing controller answer is the two-human game; seat p1 stays human.
    assert.deepEqual(resolveMatchup({ ...lineup }, FIGHTERS).controllers, { p1: 'human', p2: 'human' });
  });

  it('rejects an unknown seat, an unsupported controller and a malformed pair before any live round changes', () => {
    assert.throws(() => resolveMatchup({ p1: 'ghost' as 'boxer', p2: 'worker' }, FIGHTERS), /Unknown round composition/);
    assert.throws(() => resolveMatchup({ p1: 'boxer', p2: 'ghost' as 'worker' }, FIGHTERS), /Unknown round composition/);
    assert.throws(
      () => resolveMatchup({ ...lineup, p2Controller: 'bot' as unknown as 'ai' }, FIGHTERS),
      /Unknown p2 controller/,
    );
    assert.throws(
      () => resolveMatchup({ ...lineup, controllers: { p1: 'human', p2: 'bot' as unknown as 'ai' } }, FIGHTERS),
      /Unknown p2 controller/,
    );
    assert.throws(
      () => resolveMatchup({ ...lineup, controllers: { p1: 'bot' as unknown as 'human', p2: 'ai' } }, FIGHTERS),
      /Unknown p1 controller/,
    );
  });

  it('freezes the resolved context: a later mutation of the registration input cannot change it', () => {
    const source: MatchupSource & { p1: string; p2: string } = { ...lineup, p2Controller: 'ai' };
    const resolved = resolveMatchup(source, FIGHTERS);
    source.p1 = 'worker';
    source.p2Controller = 'human';
    assert.equal(resolved.p1, 'boxer');
    assert.deepEqual(resolved.controllers, { p1: 'human', p2: 'ai' });
    assert.ok(Object.isFrozen(resolved));
    assert.ok(Object.isFrozen(resolved.controllers));
    assert.throws(() => { (resolved as { p1: string }).p1 = 'worker'; }, TypeError);
    assert.throws(() => { (resolved.controllers as { p2: string }).p2 = 'human'; }, TypeError);
  });

  it('reads a session through its own resolved matchup, including a custom registry', () => {
    const custom = defineFighterRegistry(FIGHTERS.ids.map(id => ({ ...FIGHTERS.descriptor(id) })));
    const config: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('street', true, undefined, undefined, config, custom);
    assert.equal(session.matchup.p1, 'boxer');
    assert.equal(session.matchup.p2, 'worker');
    assert.deepEqual(session.matchup.controllers, config.controllers);
    assert.equal(session.matchup.fighters, custom);
    assert.ok(Object.isFrozen(session.matchup));
    // The session state mirrors the same composition.
    assert.equal(session.state.match.p1, session.matchup.p1);
    assert.equal(session.fighters, session.matchup.fighters);
    session.dispose();
  });
});
