import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, PvPRound, type RoundMatchup } from '../src/fight/pvp.ts';
import { type DirectionFrame, type Fight, type InputEvent, type PressButton } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { combatData, validateCombatData } from '../src/fight/combat-data.ts';
import { CHARACTER_IDS, characterWalkSpeed, humanProfile, assertHumanProfile } from '../src/fight/character.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import { spriteSelection, workerPose } from '../src/fight/boxer-animation.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';

const dt = STEP_SECONDS;
const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const seatOf = (s: Fight, seat: 'p1' | 'p2') => seat === 'p1' ? s.player : s.worker;
/** A started round past its countdown on free distance, with the legacy fixture view. */
function round(matchup: RoundMatchup, gap = 420): { round: PvPRound; s: Fight } {
  const r = createPvPRound(matchup);
  r.start();
  const s = r.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round: r, s };
}
const run = (round: PvPRound, seconds: number, p1: Partial<DirectionFrame> = {}, p2: Partial<DirectionFrame> = {}): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    round.stepFrame({
      p1: seatFrame(p1, p1.left || p1.right || p1.down || p1.block ? [dir(p1)] : []),
      p2: seatFrame(p2, p2.left || p2.right || p2.down || p2.block ? [dir(p2)] : []),
    });
  }
};
/** Bounded neutral wait for a combat transition. */
const until = (predicate: () => boolean, round: PvPRound, limit = 600): boolean => {
  for (let i = 0; i < limit && !predicate(); i++) round.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  return predicate();
};
const workerSeat = (matchup: RoundMatchup): 'p1' | 'p2' => matchup.p1 === 'worker' ? 'p1' : 'p2';

test('a held direction walks the worker in both slots through the real round step', () => {
  const compositions: RoundMatchup[] = [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'worker' }];
  const speed = characterWalkSpeed('worker');
  assert.ok(Number.isFinite(speed) && speed > 0);
  for (const matchup of compositions) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup);
    const before = seatOf(s, seat).x;
    // p1 holds screen-right, p2 holds screen-left: both walk toward the middle.
    const sign = seat === 'p1' ? 1 : -1;
    run(r, 30 * dt, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
    const walked = seatOf(s, seat).x;
    // Exactly the catalog speed: 30 steps of 1/120 s.
    assert.ok(Math.abs(walked - before - sign * 30 * dt * speed) < 1e-6, `${matchup.p1}/${matchup.p2}: walked ${(walked - before).toFixed(3)}`);
    assert.equal(Math.abs(seatOf(s, seat).velocity), speed);
    // Release stops the ordinary walk.
    const stoppedAt = walked;
    run(r, 30 * dt);
    assert.equal(seatOf(s, seat).x, stoppedAt);
    assert.equal(seatOf(s, seat).velocity, 0);
    r.dispose();
  }
});

test('the boxer keeps its catalog walk speed in the same rule', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'worker' });
  const before = s.player.x;
  run(r, 30 * dt, { right: true });
  assert.ok(Math.abs(s.player.x - before - 30 * dt * characterWalkSpeed('boxer')) < 1e-6);
  assert.ok(Math.abs((s.player.x - before) - 88.75) < 1e-6, 'the boxer probe displacement stays at 88.75');
  r.dispose();
});

test('idle seats are never driven: one held sample moves only its own fighter', () => {
  for (const matchup of [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'worker' }] as const) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup);
    const idle = seat === 'p1' ? s.worker.x : s.player.x;
    const held = seat === 'p1' ? s.player.x : s.worker.x;
    run(r, .25, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
    assert.ok(Math.abs((seat === 'p1' ? s.player.x : s.worker.x) - held) > 30, `${matchup.p1}/${matchup.p2}: the held seat walks`);
    assert.equal(seat === 'p1' ? s.worker.x : s.player.x, idle, `${matchup.p1}/${matchup.p2}: the idle seat stays put`);
    r.dispose();
  }
});

test('both seats walk independently at the same time, opposite holds resolve without jitter', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  const p1x = s.player.x, p2x = s.worker.x;
  run(r, .25, { right: true }, { left: true });
  assert.ok(Math.abs(s.player.x - p1x - .25 * characterWalkSpeed('worker')) < 1e-6);
  assert.ok(Math.abs(s.worker.x - p2x + .25 * characterWalkSpeed('worker')) < 1e-6);
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.worker.x));
  r.dispose();
  // Both directions held at once: the shared input rule stands still, then one release commits it.
  const both = round({ p1: 'worker', p2: 'worker' });
  const still = both.s.player.x;
  for (let i = 0; i < 30; i++) {
    both.round.stepFrame({ p1: seatFrame({ left: true, right: true }, [dir({ left: true, right: true })]), p2: seatFrame() });
    assert.equal(both.s.player.x, still, 'opposite holds never jitter');
  }
  assert.ok(Number.isFinite(both.s.player.x) && Number.isFinite(both.s.player.velocity));
  both.round.stepFrame({ p1: seatFrame({ left: true }, [dir({ left: true })]), p2: seatFrame() });
  assert.ok(both.s.player.x < still, 'releasing one direction commits the remaining one');
  both.round.dispose();
});

test('screen directions stay absolute across a facing swap', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  const right = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > right, 'holding screen-right moves right while facing right');
  s.player.facing = -1; s.worker.facing = 1;
  const swapped = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > swapped, 'holding screen-right still moves right after the seats swap sides');
  r.dispose();
});

test('walking respects block, crouch and action, and returns after recovery', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 700);
  // Block pins the stance; releasing it lets the same hold walk again.
  const at = s.player.x;
  run(r, .2, { block: true, right: true });
  assert.equal(s.player.x, at);
  assert.equal(s.player.blocking, true);
  run(r, .2, { right: true });
  assert.ok(s.player.x > at, 'after the block releases the held walk resumes');
  // Crouch pins the stance too.
  const crouched = s.player.x;
  run(r, .2, { down: true, right: true });
  assert.equal(s.player.x, crouched);
  assert.equal(s.player.crouch, true);
  run(r, .2, { right: true });
  assert.ok(s.player.x > crouched);
  // An action owns the body: no walk during the poke, the hold walks again once the stance returns.
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true }), press('light')]), p2: seatFrame() });
  assert.equal(s.player.action?.kind, 'poke');
  for (let i = 0; i < 300 && s.player.action; i++) r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  assert.equal(s.player.action, null, 'the poke recovers');
  assert.ok(Number.isFinite(s.player.x));
  const afterPoke = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > afterPoke, 'the still-held direction walks after recovery');
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.worker.x));
  r.dispose();
});

test('the worker thrust keeps its own travel next to ordinary walking', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 520);
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  r.stepFrame({ p1: seatFrame({}, [dir()]), p2: seatFrame() });
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true }), press('light')]), p2: seatFrame() });
  assert.equal(s.player.action?.kind, 'thrust');
  const x = s.player.x;
  for (let i = 0; i < 120 && s.player.action; i++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  assert.ok(s.player.x - x > 60, 'the thrust still closes distance by itself');
  r.dispose();
});

test('hitstop, stun and knockdown forbid walking, knockback still resolves', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  s.player.stop = .2; s.worker.stop = .2; // the hitstop clock the fighters freeze on
  const frozen = s.player.x;
  run(r, .1, { right: true }, { left: true });
  assert.equal(s.player.x, frozen, 'hitstop freezes the walk');
  r.dispose();
  // Stun owns the body; an incoming knockback still moves the stunned worker.
  const stunned = round({ p1: 'worker', p2: 'worker' });
  stunned.s.player.stun = .5;
  const at = stunned.s.player.x;
  run(stunned.round, .1, { right: true });
  assert.equal(stunned.s.player.x, at, 'a stunned worker does not walk');
  stunned.s.player.knockback = 300;
  run(stunned.round, .1, { right: true });
  assert.ok(stunned.s.player.x !== at, 'the knockback still resolves under the same hold');
  stunned.round.dispose();
  // A real throw puts the seat down: no walking through the transfer and the rise, then the hold works again.
  const thrown = round({ p1: 'worker', p2: 'boxer' }, 260);
  thrown.s.player.hp = thrown.s.player.maxHp - 10;
  thrown.round.stepFrame({ p1: seatFrame(), p2: seatFrame({}, [{ type: 'attack', kind: 'heelSlide' }]) });
  assert.ok(thrown.s.transfer !== null || until(() => thrown.s.transfer !== null, thrown.round, 100), 'the throw starts');
  const held = seatFrame({ right: true }, [dir({ right: true })]);
  for (let i = 0; i < 300 && thrown.s.transfer; i++) thrown.round.stepFrame({ p1: held, p2: seatFrame() });
  assert.equal(thrown.s.transfer, null, 'the throw lands');
  assert.equal(thrown.s.getup.policy, null, 'the worker keeps the earlier wake-up');
  assert.equal(thrown.s.player.reaction, 'down', 'the thrown seat is down');
  const lying = thrown.s.player.x;
  for (let i = 0; i < 60 && thrown.s.player.reaction === 'down'; i++) {
    thrown.round.stepFrame({ p1: held, p2: seatFrame() });
    if (thrown.s.player.reaction === 'down') {
      assert.equal(thrown.s.player.x, lying, 'the downed worker does not walk under a held direction');
    }
  }
  assert.ok(thrown.s.player.reaction === null, 'the seat rises back to a free stance');
  const recovered = thrown.s.player.x;
  run(thrown.round, .1, { right: true });
  assert.ok(thrown.s.player.x > recovered, 'the risen seat walks again');
  thrown.round.dispose();
});

test('walking clamps at the arena edge and stops at the opponent body', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  s.player.x = combatData.arena.maxX - 20;
  run(r, .2, { right: true });
  assert.equal(s.player.x, combatData.arena.maxX);
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.player.velocity));
  r.dispose();
  // Walking toward a standing opponent never passes through: separation holds the gap.
  const contact = round({ p1: 'worker', p2: 'worker' }, 300);
  run(contact.round, 1.2, { right: true });
  assert.ok((contact.s.worker.x - contact.s.player.x) >= 139, `bodies stay separated, gap ${(contact.s.worker.x - contact.s.player.x).toFixed(1)}`);
  assert.ok(contact.s.player.x < contact.s.worker.x, 'the walker never crosses the opponent');
  contact.round.dispose();
});

test('pause freezes the walk, a resumed hold walks, a resumed neutral stands', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  const at = s.player.x;
  r.pause();
  run(r, .1, { right: true });
  assert.equal(s.player.x, at, 'paused rounds never walk');
  r.resume();
  run(r, .1, { right: true });
  assert.ok(s.player.x > at, 'after resume the held direction walks again');
  r.pause();
  r.resume();
  const resumed = s.player.x;
  run(r, .1);
  assert.equal(s.player.x, resumed, 'resume without a hold keeps the stance');
  r.dispose();
});

test('walking poses come from the approved worker set and return to stance', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  run(r, .1, { right: true });
  const walking = spriteSelection(s.player, true);
  assert.equal(walking.category, 'worker');
  assert.ok(walking.index === 1 || walking.index === 10, `the approved walk poses, got ${walking.index}`);
  assert.ok(workerPose(s.player) === 1 || workerPose(s.player) === 10);
  run(r, .05);
  assert.equal(s.player.velocity, 0);
  assert.equal(spriteSelection(s.player, true).index, 0, 'releasing the hold returns the stance drawing');
  assert.ok(Number.isFinite(s.player.travel));
  r.dispose();
});

test('every roster character declares a complete human profile and walks by it in both seats', () => {
  for (const character of VERSUS_ROSTER) {
    assert.ok(CHARACTER_IDS.includes(character), `game roster character ${character} exists in the catalog`);
    const profile = humanProfile(character);
    assert.ok(Number.isFinite(profile.walkSpeed) && profile.walkSpeed > 0, `${character}: positive finite walk speed`);
    assert.equal(profile.walkSpeed, characterWalkSpeed(character));
    assert.equal(profile.block, true, `${character}: block is part of the profile`);
    assert.ok(profile.buttons.length > 0, `${character}: answered buttons are declared`);
    for (const seat of ['p1', 'p2'] as const) {
      const matchup: RoundMatchup = seat === 'p1' ? { p1: character, p2: character === 'boxer' ? 'worker' : 'boxer' } : { p1: character === 'boxer' ? 'worker' : 'boxer', p2: character };
      const { round: r, s } = round(matchup);
      const me = seatOf(s, seat);
      // Ground movement follows the declared speed.
      const at = me.x;
      run(r, .2, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { right: true } : {});
      assert.ok(Math.abs(me.x - at - .2 * profile.walkSpeed) < 1e-6, `${character} at ${seat}: walks at the declared speed`);
      // Defense answers the block hold.
      const free = me.x;
      run(r, .1, seat === 'p1' ? { block: true } : {}, seat === 'p2' ? { block: true } : {});
      assert.equal(me.blocking, true, `${character} at ${seat}: block holds`);
      assert.equal(me.x, free, `${character} at ${seat}: the block pins the walk`);
      // Every declared button starts an action.
      for (const button of profile.buttons) {
        r.stepFrame({
          p1: seat === 'p1' ? seatFrame({}, [press(button)]) : seatFrame(),
          p2: seat === 'p2' ? seatFrame({}, [press(button)]) : seatFrame(),
        });
        assert.ok(me.action !== null, `${character} at ${seat}: ${button} starts an action`);
        let guard = 0;
        for (; guard < 300 && (me.action || me.reaction || me.stun > 0); guard++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
        assert.ok(guard < 300, `${character} at ${seat}: ${button} recovers to a free stance`);
        assert.equal(me.reaction, null);
      }
      // The optional capabilities behave as declared.
      r.stepFrame({
        p1: seat === 'p1' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
        p2: seat === 'p2' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
      });
      if (profile.jump || profile.dodge) assert.ok(me.dodge > 0 || me.y > 0, `${character} at ${seat}: a declared evasion starts`);
      else assert.equal(me.dodge, 0, `${character} at ${seat}: no hidden evasion`);
      r.dispose();
    }
  }
});

test('a missing or incomplete human profile is a clear refusal, not a silent seat', () => {
  assert.throws(() => assertHumanProfile('brawler', undefined), /No complete human control profile for character "brawler"/);
  assert.throws(() => assertHumanProfile('brawler', { block: true, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 0, block: true, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 300, block: false, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 300, block: true, buttons: [], jump: false, dodge: false }), /human control profile/);
  // The profile rides the match: an unplayable roster entry cannot enter a round.
  assert.throws(() => createPvPRound({ p1: 'brawler' as 'boxer', p2: 'worker' }), /Unknown round composition|human control profile/);
});

test('the catalog refuses a fighter entry without a positive walk speed', () => {
  const broken = JSON.parse(JSON.stringify(combatData));
  (broken.fighters.player as Record<string, unknown>).walk = 0;
  assert.throws(() => validateCombatData(broken), /player\.walk/);
  const missing = JSON.parse(JSON.stringify(combatData));
  delete (missing.fighters.worker as Record<string, unknown>).walk;
  assert.throws(() => validateCombatData(missing), /worker\.walk/);
});
