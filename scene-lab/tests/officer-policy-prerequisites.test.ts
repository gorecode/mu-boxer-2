import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import {
  createVersusMatch,
  reduceVersusMatch,
  resolveVersusMatchup,
  type VersusLineup,
  type VersusMatchEvent,
  type VersusMatchState,
} from '../src/game/versus-match.ts';
import type { ControllerKind } from '../src/fight/types.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { OFFICER_POLICY_ABILITIES } from '../src/fight/officer-brain.ts';
import { continuesRecipe } from '../src/fight/commands.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { Fight } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';

/**
 * A fighter whose only granted attack is reached through another grant the
 * fixture withholds, or the same fighter with the starter/stance unlocked
 * (#709). The Officer policy is the production brain; the fixture changes only
 * the declaration, so the tied-round rule has to read the policy's paths.
 */
const BASE: FighterDescriptor = {
  id: 'base',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: {
    spriteSet: 'officer',
    idle: { poses: [0, 1], durationsMs: [400, 600] },
    walk: null,
    reactions: 'idle',
    states: { crouch: 11, blockHigh: 12, blockLow: 13 },
  },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
};
/** A scoreless human: it can hold the crouch but owns no attack or command. */
const CROUCHER: FighterDescriptor = { ...BASE, id: 'croucher', commands: [], grants: ['crouch'] };
const BATON_RETURN_ONLY: FighterDescriptor = { ...BASE, id: 'baton-return-only', grants: ['walk', 'batonReturn'], policy: 'officer' };
const BATON_CAPABLE: FighterDescriptor = { ...BASE, id: 'baton-capable', grants: ['walk', 'baton', 'batonReturn'], policy: 'officer' };
const CROUCH_PUNCH_ONLY: FighterDescriptor = { ...BASE, id: 'crouch-punch-only', grants: ['walk', 'officerCrouchPunch'], policy: 'officer' };
const CROUCH_PUNCH_CAPABLE: FighterDescriptor = { ...BASE, id: 'crouch-punch-capable', grants: ['walk', 'crouch', 'officerCrouchPunch'], policy: 'officer' };
const FIXTURES = defineFighterRegistry([CROUCHER, BATON_RETURN_ONLY, BATON_CAPABLE, CROUCH_PUNCH_ONLY, CROUCH_PUNCH_CAPABLE]);

const dt = STEP_SECONDS;
const neutral = () => ({ left: false, right: false, down: false, up: false, block: false });
const frameOf = (held: Partial<ReturnType<typeof neutral>> = {}): FightInput =>
  ({ held: { ...neutral(), ...held }, events: [], jump: false, dodge: false });

interface Host {
  state: VersusMatchState;
  round: PvPRound | null;
  launchId: number | null;
  apply(event: VersusMatchEvent): void;
}
/** The minimum a versus host does: resolve the matchup once, own the reducer, build each launched round, report its fade. */
function hostMatch(config: { lineup: VersusLineup; p2Controller?: ControllerKind }, fighters: FighterRegistry = FIXTURES): Host {
  let matchup = resolveVersusMatchup({ lineup: config.lineup, p2Controller: config.p2Controller, fighters });
  let match = createVersusMatch(matchup);
  let round: PvPRound | null = null;
  let launchId: number | null = null;
  const apply = (event: VersusMatchEvent): void => {
    const step = reduceVersusMatch(match, event, matchup);
    match = step.state;
    if (step.intent?.type === 'launch') {
      matchup = step.intent.matchup;
      round?.dispose();
      round = createPvPRound({ p1: matchup.lineup.p1, p2: matchup.lineup.p2, p2Controller: matchup.p2Controller }, matchup.fighters);
      round.start();
      launchId = step.intent.launchId;
    }
  };
  return {
    get state() { return match; },
    get round() { return round; },
    get launchId() { return launchId; },
    apply,
  };
}

function skipCountdown(round: PvPRound, sample: () => FightInput = () => frameOf()): void {
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 300 && s.phase === 'countdown'; i++) round.stepCpuRound(sample());
  assert.equal(s.phase, 'fighting');
}

/** A legal close fixture at the requested gap: the CPU specials are independently unavailable. */
function stage(round: PvPRound, gap: number): Fight {
  const s = round.state as unknown as Fight;
  const p1 = s.player, p2 = s.worker;
  p1.x = 800; p2.x = 800 + gap;
  p1.facing = 1; p2.facing = -1;
  s.shot.ammo.worker = 0;
  s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  return s;
}

/** Run the whole fixed-step round; return the distinct action kinds the CPU seat actually started. */
function runTimeout(round: PvPRound, s: Fight, sample: () => FightInput): string[] {
  const kinds = new Set<string>();
  for (let i = 0; i < 13000 && s.ending === null; i++) {
    round.stepCpuRound(sample());
    if (s.worker.action) kinds.add(s.worker.action.kind);
  }
  assert.ok(s.ending, 'the round reaches its clock');
  for (let i = 0; i < Math.round(2.8 / dt); i++) round.stepCpuRound(frameOf());
  return [...kinds];
}

/** The finished round's fade, reported the way the host reports it. */
function reportFade(host: Host, round: PvPRound): void {
  const outcome = round.outcome();
  assert.ok(outcome);
  host.apply({ type: 'presented', launchId: host.launchId!, stage: 'fade', outcome });
}

test('the tied-round rule counts a policy path only with its starter and stance grants', () => {
  // The path declarations carry the prerequisites: the linked return starts
  // from the baton single (the catalog's baton-return recipe) and the
  // crouching punch starts from the held-crouch entry.
  assert.ok(continuesRecipe(['baton'], 'batonReturn'));
  assert.deepEqual(policyPaths('officer', 'p2').find(path => path.at(-1) === 'batonReturn'), ['baton', 'batonReturn']);
  assert.deepEqual(policyPaths('officer', 'p2').find(path => path.at(-1) === 'officerCrouchPunch'), ['crouch', 'officerCrouchPunch']);
  assert.deepEqual(policyAbilities('officer', 'p2'), OFFICER_POLICY_ABILITIES);

  // A lone follow-up or crouching clip is not a path over the round.
  assert.equal(seatCanScore(BATON_RETURN_ONLY.id, 'p2', 'ai', FIXTURES), false, 'the return without its baton starter cannot score');
  assert.equal(seatCanScore(CROUCH_PUNCH_ONLY.id, 'p2', 'ai', FIXTURES), false, 'the crouching punch without the crouch entry cannot score');
  assert.equal(seatCanScore(CROUCHER.id, 'p1', 'human', FIXTURES), false, 'the scoreless human owns no scoring grant');

  // Adding the required starter or stance grant opens the same path.
  assert.equal(seatCanScore(BATON_CAPABLE.id, 'p2', 'ai', FIXTURES), true, 'the baton starter opens the return');
  assert.equal(seatCanScore(CROUCH_PUNCH_CAPABLE.id, 'p2', 'ai', FIXTURES), true, 'the crouch entry opens the low punch');
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true, 'the production Officer kit keeps its complete paths');
});

test('a baton-return-only CPU times out and the tie reaches the 0–0 draw board', () => {
  const host = hostMatch({ lineup: { p1: 'croucher', p2: BATON_RETURN_ONLY.id }, p2Controller: 'ai' });
  host.apply({ type: 'start' });
  const round = host.round!;
  skipCountdown(round);
  const s = stage(round, 360);

  const kinds = runTimeout(round, s, () => frameOf());
  assert.deepEqual(kinds, [], 'the lone follow-up starts no action');
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  assert.equal(s.player.hp, s.player.maxHp, 'no hit ever landed');
  assert.equal(s.worker.hp, s.worker.maxHp);
  assert.equal(s.phase, 'draw');

  reportFade(host, round);
  assert.equal(host.state.phase, 'result', 'the scoreless tie ends the match');
  assert.deepEqual(host.state.score, { p1: 0, p2: 0 });
  assert.equal(host.launchId, 1, 'no second round launches');

  // The capable lineup is the now-reachable path: its tied round still repeats.
  const capable = hostMatch({ lineup: { p1: 'croucher', p2: BATON_CAPABLE.id }, p2Controller: 'ai' });
  capable.apply({ type: 'start' });
  capable.apply({ type: 'presented', launchId: 1, stage: 'fade', outcome: { winner: null, reason: 'time' } });
  assert.equal(capable.state.phase, 'round');
  assert.equal(capable.launchId, 2, 'the reachable path keeps the ordinary tie repeat');
});

test('a crouching attack without its stance grant times out and the tie reaches the 0–0 draw board', () => {
  const host = hostMatch({ lineup: { p1: 'croucher', p2: CROUCH_PUNCH_ONLY.id }, p2Controller: 'ai' });
  host.apply({ type: 'start' });
  const round = host.round!;
  const crouch = () => frameOf({ down: true });
  const s = stage(round, 220);
  skipCountdown(round, crouch);
  round.stepCpuRound(crouch());
  assert.equal(s.player.crouch, true, 'the human held the scoreless crouch');

  const kinds = runTimeout(round, s, crouch);
  assert.deepEqual(kinds, [], 'the missing crouch entry starts no action');
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  assert.equal(s.player.hp, s.player.maxHp, 'no hit ever landed');
  assert.equal(s.worker.hp, s.worker.maxHp);
  assert.equal(s.phase, 'draw');

  reportFade(host, round);
  assert.equal(host.state.phase, 'result', 'the scoreless tie ends the match');
  assert.deepEqual(host.state.score, { p1: 0, p2: 0 });
  assert.equal(host.launchId, 1, 'no second round launches');

  // With the crouch entry granted, the same tie repeats through the now-reachable path.
  const capable = hostMatch({ lineup: { p1: 'croucher', p2: CROUCH_PUNCH_CAPABLE.id }, p2Controller: 'ai' });
  capable.apply({ type: 'start' });
  capable.apply({ type: 'presented', launchId: 1, stage: 'fade', outcome: { winner: null, reason: 'time' } });
  assert.equal(capable.state.phase, 'round');
  assert.equal(capable.launchId, 2, 'the reachable path keeps the ordinary tie repeat');
});

test('the named policy starts and lands the baton return once the starter is granted', () => {
  const host = hostMatch({ lineup: { p1: 'croucher', p2: BATON_CAPABLE.id }, p2Controller: 'ai' });
  host.apply({ type: 'start' });
  const round = host.round!;
  skipCountdown(round);
  const s = stage(round, 360);

  const kinds: string[] = [];
  for (let i = 0; i < 600 && kinds.length < 2 && s.ending === null; i++) {
    round.stepCpuRound(frameOf());
    const action = s.worker.action;
    if (action && action.kind !== kinds.at(-1)) kinds.push(action.kind);
  }
  assert.deepEqual(kinds.slice(0, 2), ['baton', 'batonReturn'], 'the policy chooses the single and its landed link');
  for (let i = 0; i < 30 && s.worker.action?.result !== 'hit'; i++) round.stepCpuRound(frameOf());
  assert.equal(s.worker.action?.kind, 'batonReturn');
  assert.equal(s.player.hp, s.player.maxHp - 40, 'both baton contacts land once');
});

test('the named policy enters the crouch and lands the crouching punch once the stance is granted', () => {
  const host = hostMatch({ lineup: { p1: 'croucher', p2: CROUCH_PUNCH_CAPABLE.id }, p2Controller: 'ai' });
  host.apply({ type: 'start' });
  const round = host.round!;
  const crouch = () => frameOf({ down: true });
  const s = stage(round, 220);
  skipCountdown(round, crouch);
  round.stepCpuRound(crouch());
  assert.equal(s.player.crouch, true);
  let kind: string | null = null;
  for (let i = 0; i < 600 && kind === null && s.ending === null; i++) {
    round.stepCpuRound(crouch());
    kind = s.worker.action?.kind ?? null;
  }
  assert.equal(kind, 'officerCrouchPunch', 'the policy enters the held crouch and starts the low punch');
  assert.equal(s.worker.crouch, true, 'the low clip stays in the held crouch');
  for (let i = 0; i < 30 && s.worker.action?.result !== 'hit'; i++) round.stepCpuRound(crouch());
  assert.equal(s.worker.action?.result, 'hit');
  assert.equal(s.player.hp, s.player.maxHp - 11, 'the crouching punch lands once');
});
