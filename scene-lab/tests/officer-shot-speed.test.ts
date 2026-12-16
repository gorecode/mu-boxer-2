import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createFightState, idleInput, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight, FightEvent, Fighter, MatchConfig } from '../src/fight/types.ts';

const dt = 1 / 120;
const holdDown = (): ReturnType<typeof idleInput> => ({ ...idleInput(), down: true });

/**
 * Officer (CPU, seat p2) vs Boxer (human, seat p1) at a pinned spacing: the
 * production Officer policy drives the AI seat, the Boxer holds the requested
 * legacy input on the human seat, and `session.step` applies exactly that input,
 * so the staged stance and the gap stay where the fixture put them.
 */
function officerFight(gap: number, officerOnLeft = true):
  { state: Fight; session: FightSession; officer: Fighter; opponent: Fighter } {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  const officer = state[seatSlot['p2']], opponent = state[seatSlot['p1']];
  // The story openings keep both bodies inside the arena at every staged gap:
  // the left shooter opens at 430, the right one at 1170.
  officer.x = officerOnLeft ? 430 : 1170;
  opponent.x = officerOnLeft ? officer.x + gap : officer.x - gap;
  officer.facing = officerOnLeft ? 1 : -1; opponent.facing = officerOnLeft ? -1 : 1;
  state.shot.ammo[seatSlot['p2']] = combatData.shot.magazine;
  state.cooldowns.dogSummon[seatSlot['p2']] = Number.POSITIVE_INFINITY;
  return { state, session: new FightSession('street', false, state), officer, opponent };
}

/**
 * The human release route at a pinned spacing: the seat's own request starts the
 * shared clip, and the flight is measured across one continuous step clock from
 * its release step to its own resolution step.
 */
function measureFlight(kind: 'shot' | 'shotDown', gap: number, officerOnLeft = true,
  target: 'stand' | 'crouch' = 'stand'): { ticks: number; outcome: string; reason: string | null } {
  const f = officerFight(gap, officerOnLeft);
  const input = target === 'crouch' ? holdDown : idleInput;
  assert.equal(kind === 'shot' ? f.session.requestShot('p2') : f.session.requestShotDown('p2'), true,
    `the ${kind} request starts at the pinned ${gap} spacing`);
  let releaseAt = -1, resolvedAt = -1, outcome: string | null = null, reason: string | null = null;
  for (let i = 1; i <= 400 && resolvedAt < 0; i++) {
    f.session.step(input(), dt);
    for (const event of f.state.events as FightEvent[]) {
      if (releaseAt < 0 && event.type === 'shot' && event.shot?.phase === 'release' && event.shot.kind === kind) releaseAt = i;
      if (releaseAt > 0 && event.type === 'shot' && (event.shot?.phase === 'contact' || event.shot?.phase === 'expire')) {
        resolvedAt = i; outcome = event.shot.outcome!; reason = event.shot.reason ?? null;
      }
    }
  }
  assert.ok(releaseAt > 0 && resolvedAt > releaseAt, 'the flight resolved after its own release');
  f.session.dispose();
  return { ticks: resolvedAt - releaseAt, outcome: outcome!, reason };
}

test('the #827 playtest speed crosses the identical pinned spacings in the recorded flight time', () => {
  assert.equal(combatData.shot.speed, 1650, 'the shared flight speed ships the #827 playtest value');
  // The same pinned spacings measured at the authored 1100 px/s before #827:
  // straight 7/55 ticks at near/medium, down 7/19. The 50% faster flight records
  // these numbers, identical spacings and both aims, from either facing.
  for (const onLeft of [true, false]) {
    assert.deepEqual(measureFlight('shot', 300, onLeft), { ticks: 5, outcome: 'hit', reason: null },
      `the near straight flight lands in 5 ticks (${onLeft ? 'right' : 'left'} facing)`);
    assert.deepEqual(measureFlight('shot', 740, onLeft), { ticks: 37, outcome: 'hit', reason: null },
      `the mid-range straight flight lands in 37 ticks (${onLeft ? 'right' : 'left'} facing)`);
    assert.deepEqual(measureFlight('shotDown', 300, onLeft, 'crouch'), { ticks: 5, outcome: 'hit', reason: null },
      `the near descending flight lands in 5 ticks (${onLeft ? 'right' : 'left'} facing)`);
    assert.deepEqual(measureFlight('shotDown', 415, onLeft, 'crouch'), { ticks: 13, outcome: 'hit', reason: null },
      `the preview descending flight lands in 13 ticks (${onLeft ? 'right' : 'left'} facing)`);
  }
});

test('the production policy starts both aims and the faster flight resolves each once', () => {
  for (const onLeft of [true, false]) {
    // A standing target in the band: the gun route opens with the straight aim,
    // and the faster swept flight still lands exactly one clean contact.
    const stand = officerFight(700, onLeft);
    let release: string | null = null, contacts = 0, hits = 0;
    for (let i = 0; i < 400 && hits === 0; i++) {
      stand.session.step(idleInput(), dt);
      for (const event of stand.state.events as FightEvent[]) {
        if (event.type === 'shot' && event.shot?.phase === 'release') release = event.shot.kind;
        if (event.type === 'shot' && event.shot?.phase === 'contact') contacts++;
        if (event.type === 'hit') hits++;
      }
    }
    assert.equal(release, 'shot', `the production policy opens with the straight aim (${onLeft ? 'right' : 'left'} facing)`);
    assert.equal(contacts, 1, 'the flight resolves exactly one contact');
    assert.equal(hits, 1, 'exactly one hit applies');
    assert.equal(stand.opponent.hp, stand.opponent.maxHp - 50, 'the swept contact lands the full share once');
    stand.session.dispose();

    // A held crouch: the same policy answers with the descending aim, which the
    // faster flight still walks into the grounded silhouette exactly once.
    const crouch = officerFight(415, onLeft);
    let downRelease: string | null = null, downContacts = 0, downHits = 0;
    for (let i = 0; i < 400 && downHits === 0; i++) {
      crouch.session.step(holdDown(), dt);
      for (const event of crouch.state.events as FightEvent[]) {
        if (event.type === 'shot' && event.shot?.phase === 'release') downRelease = event.shot.kind;
        if (event.type === 'shot' && event.shot?.phase === 'contact') downContacts++;
        if (event.type === 'hit') downHits++;
      }
    }
    assert.equal(downRelease, 'shotDown', `the held crouch draws the descending aim (${onLeft ? 'right' : 'left'} facing)`);
    assert.equal(downContacts, 1, 'the descending flight resolves exactly one contact');
    assert.equal(downHits, 1, 'the descending hit applies once');
    assert.equal(crouch.opponent.hp, crouch.opponent.maxHp - 50, 'the crouch takes the share once');
    crouch.session.dispose();
  }
});

test('a duck that starts on the production muzzle flash still evades the straight shot', () => {
  // The human target holds idle until the release, then ducks: the faster flight
  // still gives the duck the whole crossing, and the line ends without contact.
  const f = officerFight(700, true);
  let releaseAt = -1, resolvedAt = -1, outcome: string | null = null;
  for (let i = 1; i <= 400 && resolvedAt < 0; i++) {
    f.session.step(releaseAt < 0 ? idleInput() : holdDown(), dt);
    for (const event of f.state.events as FightEvent[]) {
      if (releaseAt < 0 && event.type === 'shot' && event.shot?.phase === 'release') {
        releaseAt = i;
        assert.equal(event.shot.kind, 'shot', 'the production policy released the straight aim');
      }
      if (releaseAt > 0 && event.type === 'shot' && (event.shot?.phase === 'contact' || event.shot?.phase === 'expire')) {
        resolvedAt = i; outcome = event.shot.outcome!;
      }
    }
  }
  assert.ok(releaseAt > 0 && resolvedAt > releaseAt, 'the flight resolved after its release');
  assert.equal(outcome, 'miss', 'the ducked target takes nothing');
  assert.equal(f.opponent.hp, f.opponent.maxHp, 'the evasion keeps the full health');
  assert.equal(f.state.shot.active.length, 0, 'the flight ends at its own bound');
  f.session.dispose();
});
