import assert from 'node:assert/strict';
import { test } from 'node:test';
import { characterWalkSpeed } from '../src/fight/character.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, UnknownFighterError, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { officerApproachAbove, officerRetreatBelow } from '../src/fight/officer-brain.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { Fight, MatchConfig } from '../src/fight/types.ts';

/**
 * The Officer policy reads its seat from the session's descriptor registry (#532).
 * A named policy is reusable by any descriptor that declares it, so the brain must
 * resolve the seat's walk speed and walk grant through `CombatContext.fighters`
 * instead of the shipping registry: a session-only fighter that the global registry
 * never declares has to approach, hold and retreat on its own session vitals.
 */
const PATROL_ID = 'patrol';
const SENTRY_ID = 'sentry';

/** A test-only walker of the Officer policy whose id the shipping registry never declares. */
const officerPolicyFighter = (id: string, over: Partial<FighterDescriptor> = {}): FighterDescriptor => ({
  id,
  // The Boxer vitals slot: its catalog walk speed differs from the Officer's own,
  // so the measured ground proves which descriptor the policy read.
  vitals: 'player',
  control: 'worker',
  geometry: 'officer',
  art: {
    spriteSet: 'officer',
    idle: { poses: [0], durationsMs: [1000] },
    walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 },
    reactions: 'idle',
  },
  commands: [],
  grants: ['walk'],
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
  ...over,
});

/** A live session past the countdown, staged at the given positions. */
function staged(match: MatchConfig, fighters: FighterRegistry, p1X: number, p2X: number): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, match, fighters);
  const session = new FightSession('street', false, s, undefined, undefined, fighters);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = p1X; s.worker.x = p2X;
  return { session, s };
}
const idle = (): FightInput => idleFightInput();
const steps = (session: FightSession, count: number, input: FightInput = idle()): void => {
  for (let i = 0; i < count; i++) session.stepFrame(input);
};

test('the Officer policy resolves its walk speed and grant from the session registry', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), officerPolicyFighter(PATROL_ID)]);
  // The reported crash: a global lookup of this id is a named registry error, so a
  // session that steps at all proves the policy read the session's own registry.
  assert.equal(FIGHTERS.has(PATROL_ID), false, 'the shipping registry declares no such fighter');
  assert.throws(() => characterWalkSpeed(PATROL_ID), UnknownFighterError);
  const speed = characterWalkSpeed(PATROL_ID, registry);
  assert.equal(speed, 355, 'the session descriptor names its own vitals slot');
  assert.notEqual(speed, characterWalkSpeed('officer'), 'the campaign Officer speed would hide a global lookup');

  const match: MatchConfig = { p1: 'boxer', p2: PATROL_ID, controllers: { p1: 'human', p2: 'ai' } };
  const ground = speed * 30 * STEP_SECONDS;

  // Approach: beyond the outer edge of the band he closes the gap at his own speed.
  const far = staged(match, registry, 400, 400 + officerApproachAbove + 380);
  steps(far.session, 30);
  assert.ok(Math.abs((400 + officerApproachAbove + 380) - far.s.worker.x - ground) < 1e-6,
    `the approach covers his own declared ground (${(400 + officerApproachAbove + 380) - far.s.worker.x} vs ${ground})`);
  assert.equal(far.s.worker.velocity, -speed, 'the approach direction points at the opponent');
  assert.equal(far.s.worker.facing, -1, 'he keeps facing the opponent');
  assert.ok(far.s.worker.walk !== null && Math.abs(far.s.worker.walk - ground) < 1e-6, 'the granted walk phases the cycle');
  // The policy asks for the shot first: the gate refuses a fighter that grants none,
  // and the refused request spends nothing.
  assert.equal(far.s.worker.action, null, 'a refused shot starts no action');
  assert.equal(far.session.shotOf('p2').ammo, 6, 'a refused shot spends no cartridge');
  far.session.dispose();

  // Hold: inside the band the wide middle keeps him where he stands.
  const middle = staged(match, registry, 400, 400 + (officerApproachAbove + officerRetreatBelow) / 2);
  steps(middle.session, 30);
  assert.equal(middle.s.worker.x, 400 + (officerApproachAbove + officerRetreatBelow) / 2, 'the middle band holds');
  assert.equal(middle.s.worker.walk, null, 'a hold starts no cycle');
  assert.equal(middle.s.worker.velocity, 0);
  middle.session.dispose();

  // Retreat: below the inner edge he backs off, still facing the opponent.
  const near = staged(match, registry, 400, 400 + officerRetreatBelow - 100);
  steps(near.session, 30);
  assert.ok(Math.abs(near.s.worker.x - (400 + officerRetreatBelow - 100) - ground) < 1e-6, 'the retreat covers his own declared ground');
  assert.equal(near.s.worker.velocity, speed, 'the retreat direction points away from the opponent');
  assert.equal(near.s.worker.facing, -1, 'the retreat keeps the facing');
  assert.ok(near.s.worker.walk !== null, 'the granted walk rewinds the cycle');
  near.session.dispose();
});

test('the same policy without the walk grant never leaves the spot', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), officerPolicyFighter(SENTRY_ID, { grants: [] })]);
  assert.deepEqual([...registry.descriptor(SENTRY_ID).grants], [], 'the descriptor grants nothing');
  const match: MatchConfig = { p1: 'boxer', p2: SENTRY_ID, controllers: { p1: 'human', p2: 'ai' } };
  for (const gap of [officerApproachAbove + 380, officerRetreatBelow - 100]) {
    const { session, s } = staged(match, registry, 400, 400 + gap);
    steps(session, 60);
    assert.equal(s.worker.x, 400 + gap, `no ground without the walk grant at gap ${gap}`);
    assert.equal(s.worker.walk, null);
    assert.equal(s.worker.velocity, 0);
    assert.equal(s.worker.action, null, 'the policy starts nothing else');
    session.dispose();
  }
});

test('the same session-only fighter acts from the p1 CPU seat as well', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), officerPolicyFighter(PATROL_ID)]);
  const match: MatchConfig = { p1: PATROL_ID, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const { session, s } = staged(match, registry, 400 + officerApproachAbove + 380, 400);
  for (let i = 0; i < 30; i++) session.stepRound({ p1: idle(), p2: idle() });
  const ground = characterWalkSpeed(PATROL_ID, registry) * 30 * STEP_SECONDS;
  assert.ok(Math.abs((400 + officerApproachAbove + 380) - s.player.x - ground) < 1e-6, 'the p1 policy seat walks on its own descriptor');
  assert.equal(s.worker.x, 400, 'the human p2 seat stays where its own sample leaves it');
  session.dispose();
});

test('the campaign Officer keeps his own band and catalog speed', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const speed = characterWalkSpeed('officer');
  assert.equal(speed, 320, 'the campaign Officer keeps the Worker vitals slot');
  // The walk contract runs on a spent magazine and a parked dog call, exactly as
  // the campaign walk tests stage it: neither interruption touches the cycle.
  const walker = (p2X: number): { session: FightSession; s: Fight } => {
    const staged_ = staged(match, FIGHTERS, 400, p2X);
    staged_.s.shot.ammo.worker = 0; staged_.s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
    return staged_;
  };
  const far = walker(400 + officerApproachAbove + 380);
  steps(far.session, 30);
  assert.ok(Math.abs((400 + officerApproachAbove + 380) - far.s.worker.x - speed * 30 * STEP_SECONDS) < 1e-6, 'he approaches at his own speed');
  far.session.dispose();
  const middle = walker(400 + (officerApproachAbove + officerRetreatBelow) / 2);
  steps(middle.session, 30);
  assert.equal(middle.s.worker.x, 400 + (officerApproachAbove + officerRetreatBelow) / 2, 'the band still holds him');
  middle.session.dispose();
});
