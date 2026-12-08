import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, copyTraining, idleInput, moves, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { celAt, thrustPlan } from '../src/fight/moves.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { readFileSync } from 'node:fs';
import { createPvPRound } from '../src/fight/pvp.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { serializeTrainingSnapshot, parseTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const plan = thrustPlan(moves.thrust)!;
const manifest = validateSpriteManifest(JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8')));

function fight(distance: number, facing: 1 | -1 = 1): Fight {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'idle';
  s.worker.x = facing === 1 ? 1100 : 500;
  s.player.x = s.worker.x - facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.worker.action = { kind: 'thrust', time: 0, connected: false };
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepFight(s, { ...idleInput(), ...input }, dt);
}
const hits = (s: Fight) => s.events.filter(event => event.type === 'hit' && event.attack === 'thrust').length;

test('thrust keeps the approved poses: early blade, slide, then 1 to idle without pose 7', () => {
  assert.equal(moves.thrust.damage, 15);
  assert.equal(moves.thrust.lift, 0);
  assert.equal(moves.thrust.reaction, 'heavy');
  assert.equal(moves.thrust.push, 150);
  assert.deepEqual(moves.thrust.cels.map(cel => [cel.phase, cel.pose, cel.duration]), [
    ['windup', 1, 0.08], ['active', 2, 0.04], ['active', 2, 0.32], ['active', 2, 0.18], ['settle', 1, 0.08], ['recovery', 0, 0.65],
  ]);
  assert.ok(moves.thrust.recovery >= 0.65);
  const early = fight(700);
  advance(early, 0.08);
  assert.equal(celAt('thrust', early.worker.action!.time).cel.pose, 2);
  assert.equal(early.worker.x, 1100);
  advance(early, plan.slideSpan + 0.04);
  assert.ok(early.worker.action!.time >= plan.followEnd - 1e-6);
  assert.equal(celAt('thrust', early.worker.action!.time).cel.pose, 1);
  const back = 1100 - early.worker.x;
  assert.ok(Math.abs(back - plan.slide) < 2, `slide ${back}`);
});

test('one contact, early geometry, block stop, whiff cap, interrupt, hitstop and walls', () => {
  const close = fight(250);
  let connected = 0;
  for (let i = 0; i < 30; i++) { stepFight(close, idleInput(), dt); connected += hits(close); }
  assert.equal(connected, 1);
  assert.equal(close.player.hp, close.player.maxHp - 15);
  const x = close.worker.x;
  advance(close, 0.5);
  assert.ok(Math.abs(close.worker.x - x) <= plan.follow + 1);

  const blocked = fight(250);
  let blocks = 0;
  for (let i = 0; i < 200; i++) {
    stepFight(blocked, { ...idleInput(), block: true }, dt);
    blocks += blocked.events.filter(event => event.type === 'block').length;
  }
  assert.equal(blocks, 1);
  assert.equal(blocked.player.hp, blocked.player.maxHp);
  const afterBlock = blocked.worker.x;
  advance(blocked, 0.4);
  assert.ok(Math.abs(blocked.worker.x - afterBlock) < 1);

  const whiff = fight(720);
  const start = whiff.worker.x;
  advance(whiff, 2);
  assert.equal(whiff.player.hp, whiff.player.maxHp);
  assert.ok(Math.abs(start - whiff.worker.x) <= plan.slide + 1);
  assert.equal(whiff.worker.action, null);

  const hurt = fight(700);
  advance(hurt, 0.2);
  hurt.player.action = { kind: 'jab', time: moves.jab.windup, connected: false };
  hurt.player.x = hurt.worker.x + 160;
  hurt.player.facing = -1;
  stepFight(hurt, idleInput(), dt);
  assert.equal(hurt.worker.action, null);
  const stopped = hurt.worker.x;
  advance(hurt, 0.2);
  assert.equal(hurt.worker.action, null);
  assert.ok(Math.abs(hurt.worker.x - stopped) < 40);

  const frozen = fight(700);
  advance(frozen, 0.2);
  frozen.worker.stop = 0.2;
  const fx = frozen.worker.x, ft = frozen.worker.action!.time;
  advance(frozen, 0.1);
  assert.equal(frozen.worker.x, fx);
  assert.equal(frozen.worker.action!.time, ft);

  const wall = fight(700, -1);
  wall.worker.x = combatData.arena.minX + 30;
  wall.player.x = combatData.arena.minX + 400;
  wall.worker.facing = -1; wall.player.facing = 1;
  advance(wall, 0.5);
  assert.ok(wall.worker.x >= combatData.arena.minX);
  const held = wall.worker.x;
  wall.player.x = wall.worker.x + 300;
  advance(wall, 0.3);
  assert.ok(wall.worker.x <= held + 1);
});

test('thrust travel is mirrored, shared by a human seat, and does not sway the sprite', () => {
  for (const facing of [1, -1] as const) {
    const s = fight(700, facing);
    const x = s.worker.x;
    advance(s, plan.slideStart + plan.slideSpan);
    assert.ok(Math.abs((s.worker.x - x) * -facing - plan.slide) < 2);
    assert.equal(s.worker.facing, facing === 1 ? -1 : 1);
  }
  const draw = fighterSprites(fight(700).worker, true, manifest, 0, null, false);
  assert.equal(draw[0].offsetX, 0);
  assert.equal(draw[0].rotation, 0);
  const spinning = createFight('street', true);
  spinning.phase = 'fighting';
  spinning.worker.action = { kind: 'spin', time: moves.spin.windup * 0.5, connected: false };
  assert.notEqual(fighterSprites(spinning.worker, true, manifest, 0, null, false)[0].offsetX, 0);

  const round = createPvPRound({ p1: 'worker', p2: 'worker' });
  round.start();
  const view = round.view() as unknown as Fight;
  const frame = (events: FightInput['events'], held: FightInput['held'] = { left: false, right: false, down: false, up: false, block: false }): FightInput =>
    ({ held, events, jump: false, dodge: false });
  for (let i = 0; i < 200 && view.phase === 'countdown'; i++) round.stepFrame({ p1: frame([]), p2: frame([]) });
  view.worker.x = view.player.x + 700;
  const neutral = { left: false, right: false, down: false, up: false, block: false };
  round.stepFrame({ p1: frame([{ type: 'directions', frame: { ...neutral, right: true } }]), p2: frame([]) });
  round.stepFrame({ p1: frame([{ type: 'directions', frame: neutral }]), p2: frame([]) });
  round.stepFrame({ p1: frame([{ type: 'directions', frame: { ...neutral, right: true } }, { type: 'press', button: 'light' }]), p2: frame([]) });
  assert.equal(view.player.action?.kind, 'thrust');
  const x = view.player.x;
  for (let i = 0; i < 80; i++) round.stepFrame({
    p1: frame([], { ...neutral, right: true }), p2: frame([]),
  });
  assert.ok(view.player.x - x > 200);
  assert.equal(view.player.action?.kind, 'thrust');
  for (let i = 0; i < 40; i++) round.stepFrame({ p1: frame([{ type: 'press', button: 'light' }]), p2: frame([]) });
  assert.equal(view.player.action?.kind, 'thrust');
  round.dispose();
});

test('snapshot and copyTraining keep the slide budget without a second hit', () => {
  const s = fight(700);
  advance(s, 0.25);
  const moved = 1100 - s.worker.x;
  assert.ok(moved > 40 && moved < plan.slide);
  const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const restored = parseTrainingSnapshot(text);
  assert.equal(restored.state.worker.action?.slide, s.worker.action?.slide);
  const copy = copyTraining(s);
  advance(s, 0.2); advance(copy, 0.2);
  assert.equal(copy.worker.x, s.worker.x);
  assert.equal(copy.player.hp, s.player.hp);
  const again = fight(250);
  advance(again, 0.2);
  const mid = copyTraining(again);
  advance(again, 0.4); advance(mid, 0.4);
  assert.equal(mid.player.hp, again.player.hp);
  assert.equal(mid.player.hp, mid.player.maxHp - 15);
});

test('the blade box is the visible shovel, mirrored, and not the whole slide', () => {
  const s = fight(700);
  advance(s, 0.09);
  const cel = celAt('thrust', s.worker.action!.time).cel;
  assert.equal(cel.hit.length, 1);
  assert.ok(cel.hit[0].right - cel.hit[0].left < 140);
  assert.ok(Math.max(...cel.hurt.map(box => box.right)) < cel.hit[0].right);
  const mirrored = fight(700, -1);
  advance(mirrored, 0.09);
  const box = fighterGeometry(mirrored.worker, true).hit[0];
  assert.ok(box.left > mirrored.worker.x);
  assert.equal(fighterGeometry(fight(700).worker, true).hit.length, 0);
});
