import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARENAS } from '../src/fight/arenas.ts';
import { idleFallbackStatePose } from '../src/fight/boxer-animation.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { DirectionFrame, Fight, InputEvent, PressButton } from '../src/fight/types.ts';
import { stageArena, stageById, temporaryEncounter } from '../src/game/route.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

function dummyFixture(): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, {
    p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' },
  });
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s };
}

test('the Story route has no temporary stages and the passive story-dummy stays an explicit fixture placeholder', () => {
  for (const id of ['worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    const stage = stageById(id);
    assert.equal(stage.encounter?.kind, 'fight');
    assert.equal(temporaryEncounter(stage), false, `${id} is not a temporary stand-in`);
    assert.notEqual(stage.encounter?.character, 'story-dummy');
    assert.equal(FIGHTERS.descriptor(stage.encounter!.character).publication.state, 'released');
    assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, stage.encounter!.arena);
  }
  assert.equal(FIGHTERS.descriptor('story-dummy').publication.state, 'placeholder');
  assert.equal(FIGHTERS.descriptor('story-dummy').id, 'story-dummy');
  assert.equal(stageById('worker').encounter?.character, 'worker');
  assert.equal(stageById('precinct').encounter?.character, 'officer');
});

test('the released Animator chapter stages the real Animator fight without the temporary label (#858)', () => {
  const stage = stageById('animator');
  assert.equal(stage.encounter?.kind, 'fight');
  assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Аниматор', character: 'animator', arena: 'shopfront' });
  assert.equal(FIGHTERS.descriptor(stage.encounter!.character).id, 'animator');
  assert.equal(FIGHTERS.descriptor('animator').policy, 'animator', 'the Story CPU seat runs the named Animator policy');
  assert.equal(stageArena(stage), 'shopfront');
  assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, 'shopfront');
  assert.equal(temporaryEncounter(stage), false);
  assert.equal(stage.next, 'slider', 'a real victory still advances to the Slider');
  // The named policy sits in seat p2 of the real fight: the CPU Animator opens
  // its registered approach instead of the passive dummy wait.
  const s = createFightState('street', false, {
    p1: 'boxer', p2: stage.encounter!.character, controllers: { p1: 'human', p2: 'ai' },
  });
  // The live round boundary keeps a seed the memory already carries (#931): the
  // staged chapter fight pins one documented seed so the observed opening is exact.
  s.animator.p2.seed = 7;
  s.animator.p2.rngState = 7;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  assert.equal(s.player.maxHp, 200);
  assert.equal(s.worker.maxHp, combatData.fighters.worker.hp, 'the Story Animator keeps combat vitals');
  for (let i = 0; i < 900 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  const startX = s.worker.x;
  let started: string | null = null, maxY = 0, brickHit = false, pounceHit = false;
  for (let i = 0; i < 6000 && !pounceHit; i++) {
    session.stepFrame(idleFightInput());
    if (started === null && s.worker.action) started = s.worker.action.kind;
    maxY = Math.max(maxY, s.worker.y);
    brickHit ||= s.events.some(event => event.type === 'hit' && event.attack === 'animatorBrickPocket');
    pounceHit ||= s.events.some(event => event.type === 'hit' && event.attack === 'animatorClawPounce');
  }
  assert.equal(started, 'animatorBrickPocket', 'the Story approach opens with the brick throw');
  assert.ok(brickHit, 'the Story opener reaches the idle Boxer');
  assert.ok(s.worker.x < startX, 'the engagement closes the spawn gap');
  assert.ok(maxY > 376, 'the pounce rises above the old v2 jump envelope');
  assert.equal(pounceHit, true, 'the Story pounce reaches the idle Boxer');
  session.dispose();
});

test('the released Slider chapter stages the real Slider fight without the temporary label (#943)', () => {
  const stage = stageById('slider');
  assert.equal(stage.encounter?.kind, 'fight');
  assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Неформал', character: 'slider', arena: 'underpass' });
  assert.equal(FIGHTERS.descriptor(stage.encounter!.character).id, 'slider');
  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the Story CPU seat runs the named Slider policy');
  assert.equal(stageArena(stage), 'underpass');
  assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, 'underpass');
  assert.equal(temporaryEncounter(stage), false);
  assert.equal(stage.next, 'service', 'a real victory still advances to the Service chapter');
  const s = createFightState('street', false, {
    p1: 'boxer', p2: stage.encounter!.character, controllers: { p1: 'human', p2: 'ai' },
  });
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  assert.equal(s.player.maxHp, 200);
  assert.equal(s.worker.maxHp, combatData.fighters.contender.hp, 'the Story Slider keeps the declared contender vitals');
  for (let i = 0; i < 900 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  const startX = s.worker.x;
  let slideStarted = false, slideHit = false;
  for (let i = 0; i < 6000 && !slideHit; i++) {
    session.stepFrame(idleFightInput());
    slideStarted ||= s.worker.action?.kind === 'sliderKneeSlide';
    slideHit ||= s.events.some(event => event.type === 'hit' && event.attack === 'sliderKneeSlide');
  }
  assert.equal(slideStarted, true, 'the Story Slider opens the walk-in with Underfoot, the named policy first choice (#1006)');
  assert.ok(s.worker.x < startX, 'the engagement closes the spawn gap');
  assert.equal(slideHit, true, 'the Story slide reaches the idle Boxer');
  session.dispose();
});

test('the released Angelika chapter stages the real service fight without the temporary label (#1090)', () => {
  const stage = stageById('service');
  assert.equal(stage.encounter?.kind, 'fight');
  assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Анжелика', character: 'angelika', arena: 'dressing-room' });
  assert.equal(FIGHTERS.descriptor(stage.encounter!.character).id, 'angelika');
  assert.equal(FIGHTERS.descriptor('angelika').policy, 'angelika', 'the Story CPU seat runs the named Angelika policy');
  assert.equal(FIGHTERS.descriptor('angelika').publication.state, 'released');
  assert.equal(stageArena(stage), 'dressing-room');
  assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, 'dressing-room');
  assert.equal(temporaryEncounter(stage), false);
  assert.equal(stage.next, 'queue', 'a real victory still advances to the Queue');
  for (const seat of ['p1', 'p2'] as const) {
    const s = createFightState('street', false, {
      p1: seat === 'p1' ? 'angelika' : 'boxer',
      p2: seat === 'p2' ? 'angelika' : 'boxer',
      controllers: { p1: seat === 'p1' ? 'ai' : 'human', p2: seat === 'p2' ? 'ai' : 'human' },
    });
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    session.start();
    assert.equal(s.player.maxHp, seat === 'p1' ? combatData.fighters.contender.hp : 200);
    assert.equal(s.worker.maxHp, seat === 'p2' ? combatData.fighters.contender.hp : 200);
    for (let i = 0; i < 900 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.phase, 'fighting');
    const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
    const startGap = Math.abs(other.x - me.x);
    let started: string | null = null;
    let hit = false;
    for (let i = 0; i < 6000 && !hit; i++) {
      if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      else session.stepFrame(idleFightInput());
      if (started === null && me.action) started = me.action.kind;
      hit ||= s.events.some(event => event.type === 'hit' && event.target === (seat === 'p1' ? 'worker' : 'player'));
    }
    assert.ok(started && FIGHTERS.descriptor('angelika').grants.includes(started as never), `${seat}: the service named CPU starts its grounded kit`);
    assert.ok(Math.abs(other.x - me.x) < startGap, `${seat}: the service CPU walks in from its spawn`);
    assert.ok(other.hp < other.maxHp, `${seat}: the service CPU reaches the idle Boxer`);
    session.dispose();
  }
});

test('the released Grandma chapter stages the real queue fight without the temporary label (#1020)', () => {
  const stage = stageById('queue');
  assert.equal(stage.encounter?.kind, 'fight');
  assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' });
  assert.equal(FIGHTERS.descriptor(stage.encounter!.character).id, 'grandma');
  assert.equal(FIGHTERS.descriptor('grandma').policy, 'grandma', 'the Story CPU seat runs the named Grandma policy');
  assert.equal(FIGHTERS.descriptor('grandma').publication.state, 'released');
  assert.equal(stageArena(stage), 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, 'mfc-queue');
  assert.equal(temporaryEncounter(stage), false);
  assert.equal(stage.next, 'bandit', 'a real victory still advances to the Bandit chapter');
  for (const seat of ['p1', 'p2'] as const) {
    const s = createFightState('street', false, {
      p1: seat === 'p1' ? 'grandma' : 'boxer',
      p2: seat === 'p2' ? 'grandma' : 'boxer',
      controllers: { p1: seat === 'p1' ? 'ai' : 'human', p2: seat === 'p2' ? 'ai' : 'human' },
    });
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    session.start();
    assert.equal(s.player.maxHp, seat === 'p1' ? combatData.fighters.contender.hp : 200);
    assert.equal(s.worker.maxHp, seat === 'p2' ? combatData.fighters.contender.hp : 200);
    for (let i = 0; i < 900 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.phase, 'fighting');
    const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
    assert.equal(s.match[seat], 'grandma');
    let started: string | null = null;
    let hit = false;
    for (let i = 0; i < 6000 && !hit; i++) {
      if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      else session.stepFrame(idleFightInput());
      if (started === null && me.action) started = me.action.kind;
      hit ||= s.events.some(event => event.type === 'hit' && event.target === (seat === 'p1' ? 'worker' : 'player'));
    }
    assert.ok(started && FIGHTERS.descriptor('grandma').grants.includes(started as never), `${seat}: the queue named CPU starts its kit`);
    assert.ok(hit && other.hp < other.maxHp, `${seat}: the queue CPU reaches the idle Boxer`);
    session.dispose();
  }
});

test('the released Bandit chapter stages the real manager-office fight without the temporary label (#1042)', () => {
  const stage = stageById('bandit');
  assert.equal(stage.encounter?.kind, 'fight');
  assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(FIGHTERS.descriptor(stage.encounter!.character).id, 'bandit');
  assert.equal(FIGHTERS.descriptor('bandit').policy, 'bandit', 'the Story CPU seat runs the named Bandit policy');
  assert.equal(FIGHTERS.descriptor('bandit').publication.state, 'released');
  assert.equal(stageArena(stage), 'mfc-manager-office');
  assert.equal(ARENAS.resolveFor('story', stage.encounter!.arena).id, 'mfc-manager-office');
  assert.equal(temporaryEncounter(stage), false);
  assert.equal(stage.next, 'epilogue', 'a real victory advances directly to the epilogue');
  for (const seat of ['p1', 'p2'] as const) {
    const s = createFightState('street', false, {
      p1: seat === 'p1' ? 'bandit' : 'boxer',
      p2: seat === 'p2' ? 'bandit' : 'boxer',
      controllers: { p1: seat === 'p1' ? 'ai' : 'human', p2: seat === 'p2' ? 'ai' : 'human' },
    });
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    session.start();
    assert.equal(s.player.maxHp, seat === 'p1' ? combatData.fighters.worker.hp : 200);
    assert.equal(s.worker.maxHp, seat === 'p2' ? combatData.fighters.worker.hp : 200);
    for (let i = 0; i < 900 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.phase, 'fighting');
    const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
    const startGap = Math.abs(other.x - me.x);
    let started: string | null = null;
    let hit = false;
    for (let i = 0; i < 6000 && !hit; i++) {
      if (seat === 'p1') session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      else session.stepFrame(idleFightInput());
      if (started === null && me.action) started = me.action.kind;
      hit ||= s.events.some(event => event.type === 'hit' && event.target === (seat === 'p1' ? 'worker' : 'player'));
    }
    assert.ok(started && FIGHTERS.descriptor('bandit').grants.includes(started as never), `${seat}: the bandit named CPU starts its grounded kit`);
    assert.ok(Math.abs(other.x - me.x) < startGap, `${seat}: the bandit CPU walks in from its spawn`);
    assert.ok(other.hp < other.maxHp, `${seat}: the bandit CPU reaches the idle Boxer`);
    session.dispose();
  }
});

test('the passive dummy cannot win a legacy placeholder fight on time without contact despite the lower max HP', () => {
  {
    const fixture = dummyFixture();
    const { session, s } = fixture;
    assert.equal(s.player.maxHp, 200);
    assert.equal(s.worker.maxHp, 90);
    // No input at all: the real round runs through countdown and the full timer
    // with both fighters at full health, then the ending clock.
    for (let i = 0; i < 12_000 && s.phase === 'fighting'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.player.hp, 200);
    assert.equal(s.worker.hp, 90);
    assert.equal(s.hits, 0);
    assert.equal(s.ending?.reason, 'time');
    assert.equal(s.ending?.result, 'draw', 'no-contact timeout is not a free win for the lower-HP dummy');
    for (let i = 0; i < 400 && s.phase === 'ending'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.phase, 'draw');
    session.dispose();
  }
});

test('ordinary Boxer contacts knock out the legacy placeholder dummy and reach the usual win result', () => {
  {
    const fixture = dummyFixture();
    const { session, s } = fixture;
    let hurtSeen = false;
    let landed = 0;
    const attack = (button: PressButton): void => {
      session.stepFrame(frame({}, [press(button)]));
      for (let i = 0; i < 240 && s.player.action !== null; i++) {
        session.stepFrame(frame());
        if (idleFallbackStatePose('story-dummy', s.worker, FIGHTERS) === 1) hurtSeen = true;
      }
      if (s.worker.reaction !== null) landed++;
      for (let i = 0; i < 200 && s.phase === 'fighting' && (s.worker.reaction !== null || s.worker.hurt > 0 || s.worker.stun > 0); i++) {
        session.stepFrame(frame());
      }
    };
    for (let round = 0; round < 24 && s.phase === 'fighting'; round++) {
      for (let i = 0; i < 1800 && Math.abs(s.worker.x - s.player.x) > 210; i++) {
        session.stepFrame(frame({ right: s.worker.x > s.player.x, left: s.worker.x < s.player.x }));
      }
      const before = s.worker.hp;
      attack(round % 2 === 0 ? 'light' : 'heavy');
      if (s.worker.hp < before) landed++;
    }
    assert.ok(landed >= 1, 'landing contacts moved the dummy');
    assert.ok(hurtSeen, 'the mannequin hurt drawing played on contact');
    assert.equal(s.worker.hp, 0);
    assert.equal(s.ending?.reason, 'ko');
    assert.equal(s.ending?.result, 'win');
    for (let i = 0; i < 400 && s.phase === 'ending'; i++) session.stepFrame(idleFightInput());
    assert.equal(s.phase, 'win');
    assert.equal(s.player.hp, 200);
    session.dispose();
  }
});
