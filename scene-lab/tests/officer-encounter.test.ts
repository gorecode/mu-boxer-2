import assert from 'node:assert/strict';
import { test } from 'node:test';
import { officerIdleIndex } from '../src/fight/boxer-animation.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { moves } from '../src/fight/moves.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight } from '../src/fight/types.ts';
import { fightCharacter, stubMessage, stages } from '../src/game/route.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = 1 / 120;

function officerFight(): Fight {
  const state = createFightState('street', false, {
    p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' },
  });
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 760; state.worker.x = 960;
  state.player.facing = 1; state.worker.facing = -1;
  new FightSession('street', false, state);
  return state;
}

test('the story route selects the Worker then the Officer, and the precinct stub is gone', () => {
  assert.equal(fightCharacter('worker'), 'worker');
  assert.equal(fightCharacter('precinct'), 'officer');
  assert.throws(() => fightCharacter('animator'), /no real fight/);
  assert.deepEqual(stages.find(stage => stage.id === 'precinct')!.encounter, {
    kind: 'fight', opponent: 'Участковый', character: 'officer',
  });
  assert.throws(() => stubMessage('precinct'), /no stub fight/);
  assert.equal(stubMessage('animator'), 'Заглушка боя с Аниматором. После победы Боксёр продолжил бы путь к МФЦ.');
});

test('the Officer stands, takes hits and is knocked out without ever starting a voluntary action', () => {
  const s = officerFight();
  const session = new FightSession('street', false, s);
  const startX = s.worker.x;
  session.start();
  // The countdown and a quiet second: the Officer keeps his stance and full HP.
  for (let i = 0; i < 240; i++) session.step(idleInput(), dt);
  assert.equal(s.worker.hp, s.worker.maxHp);
  assert.equal(s.worker.x, startX);
  assert.equal(s.worker.action, null);
  assert.equal(s.worker.blocking, false);
  assert.equal(s.worker.dash, null);

  // The Boxer lands a jab; the Officer's measured idle silhouette is hittable.
  const hit = { ...idleInput(), attackPressed: 'jab' as const };
  session.step(hit, dt);
  for (let i = 0; i < 30; i++) session.step(idleInput(), dt);
  assert.ok(s.worker.hp < s.worker.maxHp, 'the jab connects with the idle hurt geometry');
  assert.ok(s.player.hp === s.player.maxHp, 'the Officer never strikes back');
  assert.equal(s.worker.action, null);

  // The Officer never starts a move, guard, step, dash or attack, and the round still finishes.
  for (let i = 0; i < 2400 && s.phase === 'fighting'; i++) {
    if (i % 45 === 0) { s.player.x = 760; s.worker.x = 960; s.worker.knockback = 0; s.player.facing = 1; s.worker.facing = -1; }
    session.step(i % 45 === 0 ? hit : idleInput(), dt);
    assert.equal(s.worker.action, null);
    assert.equal(s.worker.blocking, false);
    assert.equal(s.worker.crouch, false);
    assert.equal(s.worker.dash, null);
  }
  for (let i = 0; i < 600 && s.phase !== 'win'; i++) session.step(idleInput(), dt);
  assert.equal(s.worker.hp, 0);
  assert.equal(s.ending?.result, 'win');
  assert.equal(s.phase, 'win');
  assert.equal(s.player.hp, s.player.maxHp);
});

test('the idle cycle uses the fight clock and stays frozen by pause, hitstop and the ending stage', () => {
  assert.equal(officerIdleIndex(0), 0);
  assert.equal(officerIdleIndex(.729), 0);
  assert.equal(officerIdleIndex(.73), 1);
  assert.equal(officerIdleIndex(1.319), 1);
  assert.equal(officerIdleIndex(1.32), 0);

  const s = officerFight();
  const session = new FightSession('street', false, s);
  session.start();
  for (let i = 0; i < 200; i++) session.step(idleInput(), dt);
  s.hitstop = .1;
  const time = s.time;
  session.step(idleInput(), dt);
  assert.equal(s.time, time, 'hitstop freezes the simulation clock the idle reads');
  session.pause();
  session.step(idleInput(), dt);
  assert.equal(s.time, time, 'pause freezes the same clock');
  s.hitstop = 0;
  session.resume();
  session.step(idleInput(), dt);
  assert.ok(s.time > time);
});

test('both registered Officer cels draw at the supplied anchor, facing either side, through reactions and the KO fall', () => {
  const s = officerFight();
  const atStart = fighterSprites(s.worker, true, manifest, 0, null, false, false, undefined, undefined, moves, 'officer');
  assert.equal(atStart.length, 1);
  assert.equal(atStart[0].category, 'officer');
  assert.equal(atStart[0].index, 0);
  assert.deepEqual(atStart[0].frame, { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1 });
  assert.equal(atStart[0].facing, 1, 'the left-facing source stays unmirrored while the model faces left');

  const second = fighterSprites(s.worker, true, manifest, .8, null, false, false, undefined, undefined, moves, 'officer');
  assert.equal(second[0].index, 1);
  assert.equal(fighterSprites(s.worker, true, manifest, 1.32, null, false, false, undefined, undefined, moves, 'officer')[0].index, 0);

  s.worker.facing = 1;
  assert.equal(fighterSprites(s.worker, true, manifest, 0, null, false, false, undefined, undefined, moves, 'officer')[0].facing, -1);
  s.worker.hp = 0; s.worker.reaction = 'down';
  const down = fighterSprites(s.worker, true, manifest, .8, { result: 'win', reason: 'ko', stage: 'ko', elapsed: .2 }, false, false, undefined, undefined, moves, 'officer');
  assert.equal(down[0].category, 'officer');
  assert.equal(down[0].index, 1, 'the idle fallback keeps using his own approved cel');
});

test('the idle hurt geometry is the measured Officer silhouette at the registered anchor and mirrors with facing', () => {
  const s = officerFight();
  const right = fighterGeometry(s.worker, true, moves, 'officer');
  assert.deepEqual(right.hit, []);
  assert.deepEqual(right.hurt, [
    { left: s.worker.x - 156, right: s.worker.x + 162, bottom: 0, top: 180 },
    { left: s.worker.x - 149, right: s.worker.x + 134, bottom: 180, top: 450 },
    { left: s.worker.x - 58, right: s.worker.x + 73, bottom: 450, top: 522 },
  ]);
  s.worker.facing = 1;
  const left = fighterGeometry(s.worker, true, moves, 'officer');
  assert.deepEqual(left.hurt.map(box => [box.left, box.right]), [
    [s.worker.x - 162, s.worker.x + 156],
    [s.worker.x - 134, s.worker.x + 149],
    [s.worker.x - 73, s.worker.x + 58],
  ]);
  // The catalog carries the same measured boxes, so no drawing change can drift silently.
  assert.deepEqual(combatData.geometry.officer, [
    { left: -162, bottom: 0, right: 156, top: 180 },
    { left: -134, bottom: 180, right: 149, top: 450 },
    { left: -73, bottom: 450, right: 58, top: 522 },
  ]);
});
