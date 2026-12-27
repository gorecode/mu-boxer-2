import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, PvPRound, type RoundMatchup } from '../src/fight/pvp.ts';
import { createFight, idleInput, sessionOf, stepFight, type DirectionFrame, type Fight, type InputEvent, type PressButton } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { moves, workerAttacks, type Attack } from '../src/fight/moves.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';

const dt = STEP_SECONDS;
const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const inject = (kind: Attack): InputEvent => ({ type: 'attack', kind });
const forward = (facing: 1 | -1): Partial<DirectionFrame> => ({ [facing === 1 ? 'right' : 'left']: true });

type SeatScript = { held?: Partial<DirectionFrame>; events?: InputEvent[]; jump?: boolean; dodge?: boolean };
/** Per-step script factory; index lets a test send a press exactly once. */
type SeatPlan = (i: number) => SeatScript;
const once = (script: SeatScript): SeatPlan => i => i === 0 ? script : {};
const plan = (script: SeatScript): SeatPlan => () => script;
/** One two-seat step; every non-neutral hold ships a directions event, like a device would. */
function step(round: PvPRound, p1: SeatScript = {}, p2: SeatScript = {}): void {
  const toFrame = (script: SeatScript): FightInput => ({
    ...seatFrame(script.held ?? {}, script.events ?? (script.held ? [dir(script.held)] : [])),
    jump: script.jump ?? false,
    dodge: script.dodge ?? false,
  });
  round.stepFrame({ p1: toFrame(p1), p2: toFrame(p2) });
}
/** A started round past its countdown with a mutable fixture view. */
function round(matchup: RoundMatchup, gap = 300): { round: PvPRound; s: Fight } {
  const r = createPvPRound(matchup);
  r.start();
  const s = r.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) step(r);
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round: r, s };
}
const run = (round: PvPRound, seconds: number, p1: SeatScript = {}, p2: SeatScript = {}): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(round, p1, p2);
};
const wait = (round: PvPRound, predicate: () => boolean, p1: SeatPlan = () => ({}), p2: SeatPlan = () => ({}), limit = 500): boolean => {
  for (let i = 0; i < limit && !predicate(); i++) step(round, p1(i), p2(i));
  return predicate();
};
const fighterOf = (s: Fight, seat: 'p1' | 'p2') => seat === 'p1' ? s.player : s.worker;

test('all four compositions run a round with catalog vitals per character', () => {
  for (const p1 of ['boxer', 'worker'] as const) {
    for (const p2 of ['boxer', 'worker'] as const) {
      const { round: r, s } = round({ p1, p2 });
      assert.deepEqual(s.match, { p1, p2, controllers: { p1: 'human', p2: 'human' } });
      run(r, 1);
      assert.equal(s.phase, 'fighting');
      assert.equal(s.player.action, null); assert.equal(s.worker.action, null);
      assert.equal(s.player.maxHp, combatData.fighters[p1 === 'boxer' ? 'player' : 'worker'].hp);
      assert.equal(s.worker.maxHp, combatData.fighters[p2 === 'boxer' ? 'player' : 'worker'].hp);
      assert.equal(s.player.hp, s.player.maxHp); assert.equal(s.worker.hp, s.worker.maxHp);
      r.dispose();
    }
  }
});

test('the human worker profile resolves every button in both seats and both relative sides', () => {
  const cases: Array<[label: string, button: PressButton | null, kind: Attack]> = [
    ['light', 'light', 'poke'],
    ['heavy', 'heavy', 'shove'],
    ['leadKick', 'leadKick', 'sweep'],
    ['rearKick', 'rearKick', 'overhead'],
    ['down+heavy', 'heavy', 'lowHigh'],
    ['forward-forward+light', 'light', 'thrust'],
    ['forward-forward+heavy', 'heavy', 'spin'],
  ];
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      for (const [label, button, kind] of cases) {
        const matchup: RoundMatchup = seat === 'p1' ? { p1: 'worker', p2: 'boxer' } : { p1: 'boxer', p2: 'worker' };
        const { round: r, s } = round(matchup);
        if ((seat === 'p1') === (facing === -1)) {
          // Mirror the marks so the seat really looks the other way.
          const px = s.player.x; s.player.x = s.worker.x; s.worker.x = px;
          s.player.facing = -1; s.worker.facing = 1;
        }
        const script: SeatScript = label.startsWith('forward-forward')
          ? { held: forward(facing), events: [dir(forward(facing))] }
          : label === 'down+heavy'
            ? { held: { down: true }, events: [dir({ down: true }), press(button!)] }
            : { events: [press(button!)] };
        const release: SeatScript = { events: [dir()] };
        const hit: SeatScript = { held: forward(facing), events: [dir(forward(facing)), press(button!)] };
        const steps: SeatScript[] = label.startsWith('forward-forward') ? [script, release, hit] : [script];
        for (let i = 0; i < steps.length; i++) {
          if (seat === 'p1') step(r, steps[i]); else step(r, {}, steps[i]);
        }
        const f = fighterOf(s, seat);
        assert.equal(f.action?.kind, kind, `${seat} facing ${facing}: ${label} → ${f.action?.kind}`);
        assert.ok(workerAttacks.includes(kind), `${label} stays a worker move`);
        r.dispose();
      }
    }
  }
});

test('the boxer keeps the full arsenal, specials and jab alternation in the p2 slot', () => {
  const jab = round({ p1: 'worker', p2: 'boxer' });
  step(jab.round, {}, { events: [press('light')] });
  assert.equal(jab.s.worker.action?.kind, 'jab');
  jab.round.dispose();
  const ram = round({ p1: 'worker', p2: 'boxer' });
  step(ram.round, {}, { held: forward(-1), events: [dir(forward(-1))] });
  step(ram.round, {}, { events: [dir()] });
  step(ram.round, {}, { held: forward(-1), events: [dir(forward(-1)), press('light')] });
  assert.equal(ram.s.worker.action?.kind, 'ram');
  ram.round.dispose();
  const upper = round({ p1: 'worker', p2: 'boxer' });
  step(upper.round, {}, { held: { down: true }, events: [dir({ down: true }), press('heavy')] });
  assert.equal(upper.s.worker.action?.kind, 'upper');
  upper.round.dispose();
  // The p1 boxer still alternates jab/cross on repeated presses, as everywhere.
  const hands = round({ p1: 'boxer', p2: 'worker' }, 220);
  step(hands.round, { events: [press('light')] });
  const landed = wait(hands.round, () => hands.s.player.action === null);
  assert.equal(landed, true);
  step(hands.round, { events: [press('light')] });
  assert.equal(hands.s.player.action?.kind, 'cross');
  hands.round.dispose();
});

test('a device never resolves a foreign move from the other command profile', () => {
  for (const [matchup, seat] of [[{ p1: 'worker', p2: 'boxer' }, 'p1'], [{ p1: 'boxer', p2: 'worker' }, 'p2']] as const) {
    for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
      const { round: r, s } = round(matchup as RoundMatchup);
      const character = seat === 'p1' ? s.match.p1 : s.match.p2;
      const script: SeatScript = { events: [press(button)] };
      if (seat === 'p1') step(r, script); else step(r, {}, script);
      const kind = fighterOf(s, seat).action!.kind;
      if (character === 'worker') assert.ok(workerAttacks.includes(kind), `${character} ${button} → ${kind}`);
      else assert.ok(!workerAttacks.includes(kind), `${character} ${button} → ${kind}`);
      r.dispose();
    }
  }
});

test('both seats can act in the same step', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 260);
  step(r, { events: [press('light')] }, { events: [press('light')] });
  assert.equal(s.player.action?.kind, 'jab');
  assert.equal(s.worker.action?.kind, 'jab');
  r.dispose();
});

test('a simultaneous finishing trade is a double KO draw by seat', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 220);
  s.player.hp = 1; s.worker.hp = 1;
  step(r, { events: [press('heavy')] }, { events: [press('heavy')] });
  assert.equal(wait(r, () => s.phase !== 'fighting'), true, 'the trade ends the round');
  assert.equal(s.player.hp, 0); assert.equal(s.worker.hp, 0);
  assert.ok(s.events.some(event => event.type === 'hit' && event.target === 'worker'));
  assert.ok(s.events.some(event => event.type === 'hit' && event.target === 'player'));
  assert.deepEqual(r.outcome(), { winner: null, reason: 'ko' });
  run(r, 2.6);
  assert.equal(s.phase, 'draw');
  assert.deepEqual(r.outcome(), { winner: null, reason: 'ko' });
  r.dispose();
});

test('a single KO names the winning seat, not the character', () => {
  for (const matchup of [{ p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'boxer' }] as const) {
    for (const winner of ['p1', 'p2'] as const) {
      const { round: r, s } = round(matchup, 200);
      if (winner === 'p1') s.worker.hp = 1; else s.player.hp = 1;
      const attack: SeatScript = { events: [press('light')] };
      const attacker = winner === 'p1' ? once(attack) : () => ({});
      const victim = winner === 'p1' ? () => ({}) : once(attack);
      assert.equal(wait(r, () => s.ending !== null, attacker, victim), true, `${JSON.stringify(matchup)} winner ${winner}`);
      assert.deepEqual(r.outcome(), { winner, reason: 'ko' });
      run(r, 2.6);
      assert.equal(s.phase, winner === 'p1' ? 'win' : 'loss');
      r.dispose();
    }
  }
});

test('block, whiff and guard break work for both seats', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 220);
  // p1's jab meets the blocking p2: guard drains, hp holds, only p2's seat counter moves.
  const blocked = wait(r, () => s.events.some(event => event.type === 'block' && event.target === 'worker'),
    once({ events: [press('light')] }), plan({ held: { block: true }, events: [dir({ block: true })] }));
  assert.equal(blocked, true);
  assert.equal(s.worker.hp, s.worker.maxHp);
  assert.ok(s.worker.guard < 100);
  assert.equal(s.blocked, 0);
  // The mirrored block: p1 blocks p2's answer once p2 recovered and p1's jab is over.
  const recovered = wait(r, () => s.worker.stun === 0 && s.worker.reaction === null && s.player.action === null,
    plan({ held: { block: true }, events: [dir({ block: true })] }));
  assert.equal(recovered, true);
  const mirror = wait(r, () => s.events.some(event => event.type === 'block' && event.target === 'player'),
    plan({ held: { block: true }, events: [dir({ block: true })] }), once({ events: [press('light')] }));
  assert.equal(mirror, true);
  assert.equal(s.player.hp, s.player.maxHp);
  assert.equal(s.blocked, 1);
  r.dispose();
  // Whiff: both press out of range, nobody loses hp, each attacker owns its miss.
  const far = round({ p1: 'boxer', p2: 'boxer' }, 520);
  step(far.round, { events: [press('light')] }, { events: [press('light')] });
  assert.equal(wait(far.round, () => far.s.events.filter(event => event.type === 'miss').length >= 2), true);
  assert.equal(far.s.player.hp, far.s.player.maxHp); assert.equal(far.s.worker.hp, far.s.worker.maxHp);
  far.round.dispose();
  // Guard break: an almost-empty guard breaks on the next blocked hit.
  const broken = round({ p1: 'boxer', p2: 'boxer' }, 220);
  broken.s.worker.guard = 5;
  const broke = wait(broken.round, () => broken.s.events.some(event => event.type === 'break'),
    once({ events: [press('heavy')] }), plan({ held: { block: true }, events: [dir({ block: true })] }));
  assert.equal(broke, true);
  assert.equal(broken.s.worker.hp, broken.s.worker.maxHp);
  assert.ok(broken.s.worker.stun > 0);
  broken.round.dispose();
});

test('series stay per seat: the boxer chains in either slot, the worker profile builds none', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 220);
  step(r, { events: [press('light')] }, {});
  assert.ok(wait(r, () => !!s.player.action?.contacts?.length));
  assert.ok(wait(r, () => s.linkDelay === 0), 'the landed link pauses the next cancel'); // the pause must clear before a cancel may start
  step(r, { events: [press('heavy')] }, {});
  assert.deepEqual(s.series, ['jab', 'heavy']);
  r.dispose();
  const mirrored = round({ p1: 'boxer', p2: 'boxer' }, 220);
  step(mirrored.round, {}, { events: [press('light')] });
  assert.ok(wait(mirrored.round, () => !!mirrored.s.worker.action?.contacts?.length));
  assert.ok(wait(mirrored.round, () => mirrored.s.p2.linkDelay === 0));
  step(mirrored.round, {}, { events: [press('heavy')] });
  assert.deepEqual(mirrored.s.p2.series, ['jab', 'heavy']);
  mirrored.round.dispose();
  const { round: rw, s: sw } = round({ p1: 'worker', p2: 'worker' }, 340);
  step(rw, { events: [press('light')] }, { events: [press('light')] });
  assert.ok(wait(rw, () => sw.player.action === null && sw.worker.action === null));
  // The first pokes connect: let both seats recover before the next press.
  assert.ok(wait(rw, () => sw.player.stun === 0 && sw.player.reaction === null && sw.worker.stun === 0 && sw.worker.reaction === null));
  step(rw, { events: [press('light')] }, { events: [press('light')] });
  assert.equal(sw.player.action?.kind, 'poke'); assert.equal(sw.worker.action?.kind, 'poke');
  assert.deepEqual(sw.series, []); assert.deepEqual(sw.p2.series, []);
  rw.dispose();
});

test('thrust and spin carry a human worker to the wall without any AI', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 420);
  const brainIdle = structuredClone(s.brain);
  step(r, { events: [dir(forward(1))] });
  step(r, { events: [dir()] });
  step(r, { events: [dir(forward(1)), press('light')] });
  assert.equal(s.player.action?.kind, 'thrust');
  const x = s.player.x;
  assert.ok(wait(r, () => s.player.action === null));
  assert.ok(s.player.x - x > 60, 'thrust closes real distance');
  assert.ok(s.worker.x >= 800 + 210 - 1e-6); // the idle human opponent never auto-approaches
  assert.deepEqual(s.brain, brainIdle); // no AI memory ticks in a two-human round
  assert.equal(s.aiWait, .65); assert.equal(s.aiTurn, 0);
  // Spin travel into the wall clamps at the arena edge.
  s.player.x = combatData.arena.maxX - 460; s.worker.x = combatData.arena.maxX - 10;
  s.player.facing = 1; s.worker.facing = -1;
  step(r, { events: [dir(forward(1))] });
  step(r, { events: [dir()] });
  step(r, { events: [dir(forward(1)), press('heavy')] });
  assert.equal(s.player.action?.kind, 'spin');
  assert.ok(wait(r, () => s.player.action === null));
  assert.ok(s.player.x <= combatData.arena.maxX);
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.worker.x));
  r.dispose();
});

test('unsupported movement requests of the human worker fail safely without a hidden action', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 260);
  for (let i = 0; i < 6; i++) step(r, { jump: true, dodge: true, held: { right: true } }, { jump: true, dodge: true, held: { left: true } });
  assert.equal(s.player.dodge, 0); assert.equal(s.worker.dodge, 0);
  assert.equal(s.player.y, 0); assert.equal(s.worker.y, 0);
  assert.equal(s.buffered, null); assert.equal(s.p2.buffered, null);
  assert.equal(s.player.action, null); assert.equal(s.worker.action, null);
  r.dispose();
  // The same requests reach a boxer seat: the refusal is per character, not per seat.
  const boxer = round({ p1: 'worker', p2: 'boxer' }, 260);
  boxer.round.stepFrame({ p1: seatFrame(), p2: { ...seatFrame(), dodge: true } });
  assert.ok(boxer.s.worker.dodge > 0, 'the boxer seat dodges');
  boxer.round.dispose();
});

test('an invalid second sample throws before the world changes', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'worker' }, 220);
  const before = structuredClone(s);
  const valid: FightInput = seatFrame({}, [press('light')]);
  for (const invalid of [
    { held: neutral(), events: [{ type: 'press', button: 'nope' }], jump: false, dodge: false },
    { held: { ...neutral(), down: NaN }, events: [], jump: false, dodge: false },
    { held: neutral(), events: [{ type: 'attack', kind: 'shove' }], jump: false, dodge: false, extra: 1 },
  ]) {
    assert.throws(() => r.stepFrame({ p1: valid, p2: invalid as FightInput }), RangeError);
    assert.deepEqual(s, before, 'a rejected p2 sample never leaves p1 executed');
  }
  r.dispose();
});

test('pause, clearInput and dispose reset both seats', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 260);
  step(r, { events: [press('light')] }, { events: [press('heavy')] });
  r.pause();
  assert.equal(s.buffered, null); assert.equal(s.p2.buffered, null);
  assert.deepEqual(s.comboQueue, []); assert.deepEqual(s.p2.comboQueue, []);
  const paused = structuredClone(s);
  step(r, { events: [press('light')] }, { events: [press('light')] });
  assert.deepEqual(s, paused);
  r.resume();
  assert.equal(s.phase, 'fighting');
  step(r, { events: [press('light')] }, {});
  r.clearInput();
  assert.deepEqual(s.p2.held, idleInput());
  r.dispose();
  assert.throws(() => r.stepFrame({ p1: seatFrame(), p2: seatFrame() }), /disposed/);
});

test('the round result compares hp fractions across different maxHp and maps to seats', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' }, 420);
  s.remaining = .05;
  assert.equal(wait(r, () => s.ending !== null), true);
  assert.deepEqual(r.outcome(), { winner: null, reason: 'time' }); // equal fractions: draw
  run(r, 2.6);
  assert.equal(s.phase, 'draw');
  r.dispose();
  const { round: r2, s: s2 } = round({ p1: 'worker', p2: 'boxer' }, 420);
  s2.player.hp = Math.floor(s2.player.maxHp / 2);
  s2.remaining = .05;
  assert.equal(wait(r2, () => s2.ending !== null), true);
  assert.deepEqual(r2.outcome(), { winner: 'p2', reason: 'time' });
  r2.dispose();
});

test('input after the result does nothing while fall, KO and fade play out', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 200);
  s.worker.hp = 1;
  assert.equal(wait(r, () => s.ending !== null, once({ events: [press('heavy')] })), true);
  assert.deepEqual(r.outcome(), { winner: 'p1', reason: 'ko' });
  run(r, .3, { events: [press('heavy')] }, { events: [press('heavy')] });
  assert.equal(s.worker.action, null, 'the KO seat stops acting');
  assert.ok(['fall', 'ko', 'fade'].includes(s.ending!.stage));
  run(r, 2.6);
  assert.equal(s.phase, 'win');
  assert.deepEqual(r.outcome(), { winner: 'p1', reason: 'ko' });
  r.dispose();
});

test('the heel slide carries the victim behind the attacker in both directions and resets both histories', () => {
  for (const [matchup, attacker, victim] of [
    [{ p1: 'boxer', p2: 'boxer' }, 'p1', 'p2'],
    [{ p1: 'boxer', p2: 'boxer' }, 'p2', 'p1'],
  ] as const) {
    const { round: r, s } = round(matchup, 300);
    const attack: SeatScript = { events: [inject('heelSlide')] };
    if (attacker === 'p1') step(r, attack); else step(r, {}, attack);
    assert.equal(wait(r, () => s.transfer !== null), true, `transfer ${attacker}`);
    assert.equal(s.transfer!.victim, victim === 'p1' ? 'player' : 'worker');
    const victimFighter = fighterOf(s, victim);
    const attackerFighter = fighterOf(s, attacker);
    const throwFacing = attackerFighter.facing;
    const hp = victimFighter.hp;
    // Step the flight manually, counting every hit the victim takes: exactly the initial one.
    let midFlightHits = 0;
    for (let i = 0; i < 200 && s.transfer !== null; i++) {
      step(r);
      midFlightHits += s.events.filter(event => event.type === 'hit' && event.target === s.transfer?.victim).length;
    }
    assert.equal(s.transfer, null);
    assert.equal(midFlightHits, 0, 'the flying victim is untouchable');
    assert.equal(victimFighter.hp, hp);
    assert.equal(victimFighter.reaction, 'down');
    // The victim lands behind the attacker relative to the attacker's throw facing.
    assert.ok((victimFighter.x - attackerFighter.x) * throwFacing < 0, 'sides swap');
    assert.ok(wait(r, () => victimFighter.reaction === null, () => ({}), () => ({}), 900));
    // Both relative histories are rebased: a fresh forward-forward still resolves on each seat.
    const tap = (seat: 'p1' | 'p2') => {
      const f = fighterOf(s, seat);
      // The other seat's ram may cross and knock this seat down: wait until it can act.
      assert.ok(wait(r, () => f.stun === 0 && f.reaction === null && f.y === 0, () => ({}), () => ({}), 900), `${seat} can act`);
      const facing = f.facing as 1 | -1;
      const steps: SeatScript[] = [
        { held: forward(facing), events: [dir(forward(facing))] },
        { events: [dir()] },
        { held: forward(facing), events: [dir(forward(facing)), press('light')] },
      ];
      for (const script of steps) {
        if (seat === 'p1') step(r, script); else step(r, {}, script);
      }
      return f.action?.kind;
    };
    assert.equal(tap('p1'), 'ram', 'the attacker taps forward freshly after the throw');
    assert.ok(wait(r, () => s.player.action === null));
    assert.equal(tap('p2'), 'ram', 'the victim taps forward freshly after the wake-up');
    r.dispose();
  }
});

test('the real heel-slide command still works on a human seat', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 300);
  step(r, { held: { left: true }, events: [dir({ left: true })] });
  step(r, { events: [dir()] });
  step(r, { held: { right: true }, events: [dir({ right: true })] });
  step(r, { held: { right: true }, events: [dir({ right: true }), press('leadKick')] });
  assert.equal(s.player.action?.kind, 'heelSlide', `got ${s.player.action?.kind}`);
  r.dispose();
});

test('getup follows the character in any slot', () => {
  // A boxer victim keeps the delayed wake-up.
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 260);
  s.worker.hp = s.worker.maxHp - 10;
  step(r, { events: [inject('heelSlide')] });
  assert.equal(wait(r, () => s.transfer !== null), true, 'the throw starts');
  assert.equal(wait(r, () => s.transfer === null, () => ({}), () => ({}), 300), true, 'the throw lands');
  assert.ok(s.p2.getup.policy !== null, 'the boxer seat owns the getup policy');
  assert.ok(s.p2.getup.state !== null, 'the boxer seat arms the getup');
  assert.ok(wait(r, () => s.worker.reaction === null, () => ({}), () => ({}), 900));
  assert.equal(s.p2.getup.state, null);
  r.dispose();
  // A worker victim keeps the earlier wake-up: down, then plain recovery.
  const { round: rw, s: sw } = round({ p1: 'boxer', p2: 'worker' }, 260);
  sw.worker.hp = sw.worker.maxHp - 10;
  step(rw, { events: [inject('heelSlide')] });
  assert.equal(wait(rw, () => sw.transfer !== null), true, 'the throw starts');
  assert.equal(wait(rw, () => sw.transfer === null, () => ({}), () => ({}), 300), true, 'the throw lands');
  assert.equal(sw.p2.getup.policy, null);
  assert.equal(sw.p2.getup.state, null);
  assert.equal(sw.worker.reaction, 'down');
  assert.ok(wait(rw, () => sw.worker.reaction === null, () => ({}), () => ({}), 900));
  rw.dispose();
  // Mirrored: the p2 boxer's heel slide knocks the p1 boxer into the same getup.
  const { round: rm, s: sm } = round({ p1: 'boxer', p2: 'boxer' }, 260);
  sm.player.hp = sm.player.maxHp - 10;
  step(rm, {}, { events: [inject('heelSlide')] });
  assert.equal(wait(rm, () => sm.transfer !== null), true, 'the throw starts');
  assert.equal(wait(rm, () => sm.transfer === null, () => ({}), () => ({}), 300), true, 'the throw lands');
  assert.ok(sm.getup.state !== null);
  rm.dispose();
});

test('a human worker seat takes no difficulty damage scale and no AI cooldown', () => {
  // The same fixture on the AI path scales the worker's shove down on warmup.
  const ai = createFight('warmup');
  ai.phase = 'fighting'; ai.countdown = 0;
  ai.player.x = 700; ai.worker.x = 900; ai.brain.timer = 999; ai.aiWait = 999;
  ai.worker.action = { kind: 'shove', time: 0, connected: false };
  for (let i = 0; i < 120; i++) stepFight(ai, { ...idleInput() }, dt);
  assert.equal(ai.player.hp, ai.player.maxHp - Math.ceil(moves.shove.damage * difficultyProfiles.warmup.damageScale));
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' }, 200);
  step(r, { events: [press('heavy')] });
  assert.ok(wait(r, () => s.events.some(event => event.type === 'hit')));
  assert.equal(s.worker.hp, s.worker.maxHp - moves.shove.damage, 'a human worker seat deals catalog damage');
  r.dispose();
});

test('mirrored inputs keep boxer/boxer symmetric across slots', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'boxer' }, 340);
  for (let tick = 0; tick < 90; tick++) {
    const closing = tick % 2 === 0;
    const p1: SeatScript = closing ? { held: { right: true } } : { events: [press('light')] };
    const p2: SeatScript = closing ? { held: { left: true } } : { events: [press('light')] };
    step(r, p1, p2);
    const middle = (s.player.x + s.worker.x) / 2;
    assert.ok(Math.abs(middle - 800) < 1, `positions stay mirrored around 800, got ${middle}`);
  }
  assert.equal(s.player.hp, s.worker.hp);
  r.dispose();
});

test('two rounds are isolated worlds', () => {
  const a = round({ p1: 'boxer', p2: 'boxer' }, 220);
  const b = round({ p1: 'worker', p2: 'worker' }, 520);
  step(a.round, { events: [press('light')] });
  assert.ok(wait(a.round, () => a.s.events.some(event => event.type === 'hit')));
  assert.equal(b.s.worker.hp, b.s.worker.maxHp);
  assert.equal(b.s.player.hp, b.s.player.maxHp);
  run(b.round, .5);
  assert.ok(a.s.player.hp < a.s.player.maxHp || a.s.worker.hp < a.s.worker.maxHp);
  assert.equal(b.s.worker.hp, b.s.worker.maxHp);
  a.round.dispose(); b.round.dispose();
});

test('the legacy single-input path still runs and stepRound rejects an AI seat', () => {
  const legacy = createFight('street');
  legacy.phase = 'fighting'; legacy.countdown = 0;
  sessionOf(legacy).stepFrame(seatFrame({}, [press('light')]));
  assert.equal(legacy.player.action?.kind, 'jab');
  assert.throws(() => sessionOf(legacy).stepRound({ p1: seatFrame(), p2: seatFrame() }), /human seat p2/);
});

/** One CPU-round step; only the p1 sample exists by contract. */
function stepCpu(cpu: PvPRound, p1: SeatScript = {}): void {
  cpu.stepCpuRound(seatFrame(p1.held ?? {}, p1.events ?? (p1.held ? [dir(p1.held)] : [])));
}
/** A started CPU round past its countdown with a mutable fixture view. */
function cpuRound(matchup: RoundMatchup, gap = 300): { round: PvPRound; s: Fight } {
  const r = createPvPRound(matchup);
  assert.equal(r.p2Controller, 'ai');
  r.start();
  const s = r.view() as unknown as Fight;
  for (let i = 0; i < 300 && s.phase === 'countdown'; i++) stepCpu(r);
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round: r, s };
}
const runCpu = (cpu: PvPRound, seconds: number, p1: SeatScript = {}): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepCpu(cpu, p1);
};
const waitCpu = (cpu: PvPRound, predicate: () => boolean, p1: SeatPlan = () => ({}), limit = 600): boolean => {
  for (let i = 0; i < limit && !predicate(); i++) stepCpu(cpu, p1(i));
  return predicate();
};

test('a CPU worker seat plays real actions from the p1 sample alone, with either p1 fighter', () => {
  for (const p1 of ['boxer', 'worker'] as const) {
    const { round: r, s } = cpuRound({ p1, p2: 'worker', p2Controller: 'ai' });
    assert.deepEqual(s.match, { p1, p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
    assert.equal(s.worker.maxHp, combatData.fighters.worker.hp);
    const decisions = s.brain.decisions;
    assert.equal(waitCpu(r, () => s.worker.action !== null), true, 'the CPU opens a real action on its own');
    assert.ok(workerAttacks.includes(s.worker.action!.kind), `${s.worker.action?.kind} stays a worker move`);
    assert.ok(s.brain.decisions > decisions, 'the brain memory ticks');
    r.dispose();
  }
});

test('a CPU seat p1 round takes the human p2 sample alone', () => {
  const r = createPvPRound({ p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, undefined, { p1: 4, p2: 4 });
  r.start();
  const s = r.state as unknown as Fight;
  assert.equal(r.p1Controller, 'ai');
  assert.equal(r.p2Controller, 'human');
  assert.deepEqual(s.match.controllers, { p1: 'ai', p2: 'human' });
  for (let i = 0; i < 300 && s.phase === 'countdown'; i++) r.stepCpuRound(seatFrame());
  assert.equal(s.phase, 'fighting');
  const startX = s.worker.x;
  for (let i = 0; i < 60; i++) {
    r.stepCpuRound(seatFrame({ left: true }, [dir({ left: true })]));
  }
  assert.ok(s.worker.x < startX, 'the human p2 Boxer walks left from the only sample');
  r.stepCpuRound(seatFrame({ block: true }, [dir({ block: true })]));
  assert.equal(s.worker.blocking, true, 'the human p2 sample raises guard');
  assert.throws(
    () => r.stepFrame({ p1: seatFrame(), p2: seatFrame({}, [press('light')]) }),
    /no second sample/,
    'a CPU p1 round refuses a two-seat sample',
  );
  r.dispose();
});

test('the CPU round accepts no second sample and the human round no CPU step', () => {
  const cpu = cpuRound({ p1: 'boxer', p2: 'worker', p2Controller: 'ai' });
  assert.throws(
    () => cpu.round.stepFrame({ p1: seatFrame(), p2: seatFrame({}, [press('light')]) }),
    /no second sample/,
  );
  cpu.round.dispose();
  const human = round({ p1: 'boxer', p2: 'worker' });
  assert.equal(human.round.p2Controller, 'human');
  assert.throws(() => human.round.stepCpuRound(seatFrame()), /requires a CPU seat/);
  human.round.dispose();
});

test('a CPU seat answers for any registered fighter and keeps a known controller kind', () => {
  // The neutral policy keeps a brain-less CPU seat safely idle (#510/#512).
  const neutral = cpuRound({ p1: 'worker', p2: 'boxer', p2Controller: 'ai' });
  assert.equal(neutral.round.p2Controller, 'ai');
  neutral.round.dispose();
  assert.throws(
    () => createPvPRound({ p1: 'boxer', p2: 'ghost' as 'worker', p2Controller: 'ai' }),
    /Unknown round composition/,
  );
  assert.throws(
    () => createPvPRound({ p1: 'boxer', p2: 'worker', p2Controller: 'bot' as unknown as 'ai' }),
    /Unknown p2 controller/,
  );
});

test('a paused CPU round spends no clock and the brain stays quiet until resume', () => {
  const { round: r, s } = cpuRound({ p1: 'boxer', p2: 'worker', p2Controller: 'ai' });
  assert.equal(waitCpu(r, () => s.worker.action === null && s.time > .5), true, 'the fight starts moving');
  r.pause();
  assert.equal(s.phase, 'paused');
  const time = s.time, remaining = s.remaining, hp = s.player.hp, workerHp = s.worker.hp;
  runCpu(r, 1.5);
  assert.equal(s.time, time, 'pause spends no fight clock');
  assert.equal(s.remaining, remaining, 'pause spends no round clock');
  assert.equal(s.player.hp, hp); assert.equal(s.worker.hp, workerHp);
  assert.equal(s.worker.action, null);
  r.resume();
  assert.equal(s.phase, 'fighting');
  assert.equal(waitCpu(r, () => s.worker.action !== null), true, 'the CPU resumes acting');
  r.dispose();
});
