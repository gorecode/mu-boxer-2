import assert from 'node:assert/strict';
import { test } from 'node:test';
import { officerIdleIndex } from '../src/fight/boxer-animation.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { moves } from '../src/fight/moves.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight } from '../src/fight/types.ts';
import { fightCharacter, stages, temporaryEncounter } from '../src/game/route.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = 1 / 120;

function officerFight(): Fight {
  const state = createFightState('street', false, {
    p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' },
  });
  state.phase = 'fighting'; state.countdown = 0;
  // This contract pins the walk and the shot: the dog call is covered by its own tests.
  state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  state.player.x = 760; state.worker.x = 960;
  state.player.facing = 1; state.worker.facing = -1;
  new FightSession('street', false, state);
  return state;
}

test('the story route selects the Worker, Officer, Animator, Slider, Angelika, Grandma and Bandit with no temporary dummy fight', () => {
  assert.equal(fightCharacter('worker'), 'worker');
  assert.equal(fightCharacter('precinct'), 'officer');
  assert.deepEqual(stages.find(stage => stage.id === 'precinct')!.encounter, {
    kind: 'fight', opponent: 'Участковый', character: 'officer', arena: 'precinct-office',
  });
  assert.deepEqual(stages.find(stage => stage.id === 'animator')!.encounter, {
    kind: 'fight', opponent: 'Аниматор', character: 'animator', arena: 'shopfront',
  }, 'the Animator chapter is a real fight (#858)');
  assert.deepEqual(stages.find(stage => stage.id === 'slider')!.encounter, {
    kind: 'fight', opponent: 'Неформал', character: 'slider', arena: 'underpass',
  }, 'the Slider chapter is a real fight (#943)');
  assert.equal(fightCharacter('slider'), 'slider');
  assert.equal(temporaryEncounter(stages.find(stage => stage.id === 'slider')!), false);
  assert.deepEqual(stages.find(stage => stage.id === 'service')!.encounter, {
    kind: 'fight', opponent: 'Анжелика', character: 'angelika', arena: 'dressing-room',
  }, 'the service chapter is a real fight (#1090)');
  assert.equal(fightCharacter('service'), 'angelika');
  assert.equal(temporaryEncounter(stages.find(stage => stage.id === 'service')!), false);
  assert.deepEqual(stages.find(stage => stage.id === 'queue')!.encounter, {
    kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue',
  }, 'the queue chapter is a real fight (#1020)');
  assert.equal(fightCharacter('queue'), 'grandma');
  assert.equal(temporaryEncounter(stages.find(stage => stage.id === 'queue')!), false);
  assert.deepEqual(stages.find(stage => stage.id === 'bandit')!.encounter, {
    kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office',
  }, 'the Bandit chapter is a real fight (#1042)');
  assert.equal(fightCharacter('bandit'), 'bandit');
  assert.equal(temporaryEncounter(stages.find(stage => stage.id === 'bandit')!), false);
  for (const stage of stages) assert.equal(temporaryEncounter(stage), false, `${stage.id} is not a temporary stand-in`);
  assert.throws(() => fightCharacter('prologue'), /no real fight/);
  assert.throws(() => fightCharacter('epilogue'), /no real fight/);
});

test('releasing a broken guard while crouched lets the Boxer block the rest of the Officer magazine', () => {
  function faceMagazine(difficulty: 'warmup' | 'street', release: boolean) {
    const session = new FightSession(difficulty, false, undefined, undefined, {
      p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' },
    }, undefined, { p1: 1, p2: 1 });
    const s = session.view();
    const shots: { outcome: string | undefined; guard: number; broken: boolean }[] = [];
    const input = idleFightInput();
    session.start();
    for (let tick = 0; tick < 40 / dt && s.player.hp > 0 && shots.length < combatData.shot.magazine; tick++) {
      const block = !release || s.player.guard > 0;
      session.stepFrame({ ...input, held: { ...input.held, down: true, block } });
      for (const { shot } of s.events) {
        if (shot?.phase === 'contact') shots.push({
          outcome: shot.outcome, guard: Math.round(s.player.guard), broken: s.events.some(e => e.type === 'break'),
        });
      }
    }
    const result = { shots, hp: s.player.hp, remaining: s.shot.ammo.worker };
    session.dispose();
    return result;
  }

  for (const difficulty of ['street', 'warmup'] as const) {
    const recovered = faceMagazine(difficulty, true);
    assert.deepEqual(recovered.shots.slice(0, 3).map(shot => shot.guard), [65, 30, 0]);
    assert.ok(recovered.shots[2]!.broken);
    assert.deepEqual(recovered.shots.map(shot => shot.outcome), Array(combatData.shot.magazine).fill('blocked'));
    assert.equal(recovered.remaining, 0);
    assert.ok(recovered.hp > 0);
  }
  const held = faceMagazine('street', false);
  assert.equal(held.shots[3]?.outcome, 'hit', 'holding block after the break leaves the Boxer exposed');
});

test('the Officer walks in, takes a passive hit and answers at standing reach', () => {
  const s = officerFight();
  const session = new FightSession('street', false, s);
  // The walk runs beyond the Case Closed band too (#733): the whole arena is open.
  s.player.x = 215; s.worker.x = 1385;
  s.shot.ammo.worker = 0; // The walk and melee contract runs on a spent magazine; the shot has its own coverage.
  session.start();
  // Out of range he closes the distance on his approved walk and keeps full HP.
  const startX = s.worker.x;
  let walked = false;
  for (let i = 0; i < 60; i++) {
    session.step(idleInput(), dt);
    if (i === 30) { walked = s.worker.walk !== null; assert.equal(s.worker.velocity, -320, 'the ground speed is the declared walk speed'); }
  }
  assert.ok(s.worker.x < startX, 'the Officer walks toward the Boxer');
  assert.ok(walked, 'the walk cycle is live while the distance is open');
  assert.equal(s.worker.hp, s.worker.maxHp);

  // The Boxer lands a jab; the Officer's measured walking silhouette is hittable.
  const hit = { ...idleInput(), attackPressed: 'jab' as const };
  s.player.x = s.worker.x - 200; s.player.facing = 1; s.worker.facing = -1;
  session.step(hit, dt);
  for (let i = 0; i < 30; i++) session.step(idleInput(), dt);
  assert.ok(s.worker.hp < s.worker.maxHp, 'the jab connects with the walk hurt geometry');

  // With neither special available the close Officer now answers from his own
  // standing kit instead of staying walk-only; the shared gate starts it.
  let answer: string | null = null;
  for (let i = 0; i < 240 && !answer; i++) {
    session.step(idleInput(), dt);
    if (s.worker.action) answer = s.worker.action.kind;
  }
  assert.ok(answer, 'the spent close Officer starts a standing melee');
  assert.ok(['lightLeft', 'lightRight', 'baton', 'batonUpperStand', 'officerLeadKick', 'officerRearKick'].includes(answer!));
  for (let i = 0; i < 120 && s.phase === 'fighting'; i++) session.step(idleInput(), dt);
  assert.ok(s.player.hp < s.player.maxHp, 'the standing answer can land on the Boxer');

  // Retreat is preserved where no standing answer is legal: an airborne target
  // keeps the walk branch open and the Officer backs off below its inner edge.
  const ret = officerFight();
  const retreat = new FightSession('street', false, ret);
  ret.player.x = 760; ret.worker.x = 960; ret.shot.ammo.worker = 0;
  ret.player.facing = 1; ret.worker.facing = -1;
  retreat.start();
  const retreatStart = ret.worker.x;
  for (let i = 0; i < 30; i++) { ret.player.y = 100; retreat.step(idleInput(), dt); }
  assert.ok(ret.worker.x > retreatStart, 'the close Officer backs off from a target his standing kit cannot answer');
  assert.equal(ret.worker.action, null);
});

test('the idle cycle uses the fight clock and stays frozen by pause, hitstop and the ending stage', () => {
  assert.equal(officerIdleIndex(0), 0);
  assert.equal(officerIdleIndex(.729), 0);
  assert.equal(officerIdleIndex(.73), 1);
  assert.equal(officerIdleIndex(1.319), 1);
  assert.equal(officerIdleIndex(1.32), 0);

  const s = officerFight();
  s.player.x = 700; s.worker.x = 1100;
  const session = new FightSession('street', false, s);
  session.start();
  for (let i = 0; i < 200; i++) session.step(idleInput(), dt);
  assert.equal(s.worker.walk, null, 'the middle band holds the idle drawing');
  s.hitstop = .1; s.player.stop = .1; s.worker.stop = .1;
  const time = s.time;
  session.step(idleInput(), dt);
  assert.equal(s.time, time, 'hitstop freezes the simulation clock the idle reads');
  session.pause();
  session.step(idleInput(), dt);
  assert.equal(s.time, time, 'pause freezes the same clock');
  s.hitstop = 0; s.player.stop = 0; s.worker.stop = 0;
  session.resume();
  session.step(idleInput(), dt);
  assert.ok(s.time > time);
});

test('both registered Officer cels draw at the supplied anchor and scale, facing either side, through reactions and the KO fall', () => {
  const s = officerFight();
  const atStart = fighterSprites(s.worker, true, manifest, 0, null, false, false, undefined, undefined, moves, 'officer');
  assert.equal(atStart.length, 1);
  assert.equal(atStart[0].category, 'officer');
  assert.equal(atStart[0].index, 0);
  assert.deepEqual(atStart[0].frame, { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 });
  assert.equal(atStart[0].facing, 1, 'the left-facing source stays unmirrored while the model faces left');

  const second = fighterSprites(s.worker, true, manifest, .8, null, false, false, undefined, undefined, moves, 'officer');
  assert.equal(second[0].index, 1);
  assert.equal(fighterSprites(s.worker, true, manifest, 1.32, null, false, false, undefined, undefined, moves, 'officer')[0].index, 0);

  s.worker.facing = 1;
  assert.equal(fighterSprites(s.worker, true, manifest, 0, null, false, false, undefined, undefined, moves, 'officer')[0].facing, -1);
  s.worker.hp = 0; s.worker.reaction = 'down';
  const down = fighterSprites(s.worker, true, manifest, .8, { result: 'win', reason: 'ko', stage: 'ko', elapsed: .2 }, false, false, undefined, undefined, moves, 'officer');
  assert.equal(down[0].category, 'officer');
  assert.equal(down[0].index, 16, 'the defeat holds his own approved grounded cel (#600)');
});

test('the idle hurt geometry is the measured Officer silhouette at the registered scale and mirrors with facing', () => {
  const s = officerFight();
  const right = fighterGeometry(s.worker, true, moves, 'officer');
  assert.deepEqual(right.hit, []);
  assert.deepEqual(right.hurt, [
    { left: s.worker.x - 166.9, right: s.worker.x + 173.3, bottom: 0, top: 192.6 },
    { left: s.worker.x - 159.4, right: s.worker.x + 143.4, bottom: 192.6, top: 481.5 },
    { left: s.worker.x - 62.1, right: s.worker.x + 78.1, bottom: 481.5, top: 558.5 },
  ]);
  s.worker.facing = 1;
  const left = fighterGeometry(s.worker, true, moves, 'officer');
  assert.deepEqual(left.hurt.map(box => [box.left, box.right]), [
    [s.worker.x - 173.3, s.worker.x + 166.9],
    [s.worker.x - 143.4, s.worker.x + 159.4],
    [s.worker.x - 78.1, s.worker.x + 62.1],
  ]);
  // The catalog carries the same measured boxes, so no drawing change can drift silently.
  assert.deepEqual(combatData.geometry.officer, [
    { left: -173.3, bottom: 0, right: 166.9, top: 192.6 },
    { left: -143.4, bottom: 192.6, right: 159.4, top: 481.5 },
    { left: -78.1, bottom: 481.5, right: 62.1, top: 558.5 },
  ]);
});
