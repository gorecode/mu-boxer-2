import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dogCel, dogInFront, dogRunCel, dogRunStartsMs, dogScale, dogTugAngles, dogTugCel,
  officerSummonCel,
} from '../src/fight/dog-animation.ts';
import { whistleVoice } from '../src/audio/synth.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { dogSprites, fighterSprites } from '../src/fight/sprite.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { officerSummonBase, dogRunCount, dogLanding, dogLunge, dogTugBase } from '../src/fight/sprite-sets.ts';
import type { DogSummon, DogSummonState, Fight } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson);
const idle = (): FightInput => idleFightInput();
const cast = (overrides: Partial<DogSummon>): DogSummon => ({
  owner: 'player', target: 'worker', phase: 'run', time: 0, callTime: 0, x: 0, facing: -1, committed: false, outcome: null, ...overrides,
});

test('the approved B sprint uses the registered 310 ms phase table and one scale', () => {
  assert.equal(dogScale, 1.189, 'the pinned size multiplier never changes per phase');
  assert.deepEqual([...dogRunStartsMs], [0, 35, 60, 110, 137, 160, 185, 211, 241, 275]);
  dogRunStartsMs.forEach((start, index) => assert.equal(dogRunCel(start / 1000 + 1e-9), index, `phase ${start} ms`));
  assert.equal(dogRunCel(0.309 + 1e-9), dogRunCount - 1, 'the last phase holds until the cycle wraps');
  assert.equal(dogRunCel(0.31 + 1e-9), 0, 'one cycle wraps to the first drawing');
  assert.equal(dogRunCel(0.62 + 1e-9), 0, 'the second cycle wraps again');
  for (let index = 0; index < 17; index++) assert.equal(manifest.dog[index]!.scale, dogScale, `dog-${index} scale`);
});

test('the tug head-angle sequence reads the five approved grips', () => {
  const drawn = dogTugAngles.map((_, index) => dogTugCel(index * 0.02 + 1e-9));
  assert.deepEqual(drawn, [dogTugBase, dogTugBase + 4, dogTugBase + 3, dogTugBase + 4, dogTugBase, dogTugBase + 2, dogTugBase + 1, dogTugBase]);
  assert.ok(drawn.every(index => index >= dogTugBase && index < dogTugBase + 5));
});

test('the contact cels lead with the lunge, plant the landing and close with the tug', () => {
  assert.equal(dogCel(cast({ phase: 'call', callTime: 0.2 })), null, 'the dog is not drawn before it enters');
  assert.equal(dogCel(cast({ phase: 'snap', time: 0.01 })), dogLunge, 'the guard snap starts with the lunge');
  assert.equal(dogCel(cast({ phase: 'snap', time: 0.12 })), dogLanding, 'the run-through finishes planted');
  assert.equal(dogCel(cast({ phase: 'hold', time: 0.01 })), dogLanding, 'the bite lands on planted paws');
  assert.equal(dogCel(cast({ phase: 'hold', time: 0.2 })), dogTugCel(0.16), 'the hold then shows the tug grips');
  assert.equal(dogCel(cast({ phase: 'leave', time: 0.02 })), dogRunCel(0.02), 'the leave runs the sprint cycle again');
  assert.equal(dogInFront(cast({ phase: 'run' })), false, 'the run-through is behind the victim');
  assert.equal(dogInFront(cast({ phase: 'snap' })), false, 'the snap is behind the victim');
  assert.equal(dogInFront(cast({ phase: 'hold', time: 0.1 })), true, 'the tug meets the shin in front of the victim');
});

test('the officer call cels follow the registered 100/160/80 ms boundaries', () => {
  const state = (callTime: number): DogSummonState => ({
    active: { player: cast({ owner: 'player', callTime, phase: 'call' }), worker: null },
  });
  assert.equal(officerSummonCel(state(0.05), 'player'), officerSummonBase, 'the turn to camera');
  assert.equal(officerSummonCel(state(0.1 + 1e-9), 'player'), officerSummonBase + 1, 'fingers reach the lips');
  assert.equal(officerSummonCel(state(0.26 - 1e-9), 'player'), officerSummonBase + 1, 'the whistle cel holds 160 ms');
  assert.equal(officerSummonCel(state(0.26 + 1e-9), 'player'), officerSummonBase, 'the turn back after the whistle');
  assert.equal(officerSummonCel(state(0.34), 'player'), null, 'the guard returns with the call end');
  assert.equal(officerSummonCel(state(0.05), 'worker'), null, 'the other seat never borrows the call cel');
});

/** A live two-human round with the Officer on p2; the returned state is the mutable fixture. */
function officerRound(): { round: ReturnType<typeof createPvPRound>; fight: Fight } {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer' });
  round.start();
  const fight = round.state as unknown as Fight;
  for (let i = 0; i < 240 && fight.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(fight.phase, 'fighting');
  fight.player.x = 600; fight.worker.x = 900;
  fight.player.facing = 1; fight.worker.facing = -1;
  fight.player.knockback = 0; fight.worker.knockback = 0;
  return { round, fight };
}

test('the tug drawing puts the registered mouth on the victim shin, not on the model anchor', () => {
  const { round, fight } = officerRound();
  const phase = (): string | null => fight.dogSummon.active.worker?.phase ?? null;
  round.stepFrame({ p1: idle(), p2: { ...idle(), dog: true } });
  assert.equal(phase(), 'call', 'the touch one-shot starts the call');
  for (let i = 0; i < 600 && phase() !== 'hold'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(phase(), 'hold', 'the unguarded standing target is gripped');
  fight.dogSummon.active.worker!.time = 0.2;
  const draws = dogSprites(fight, manifest);
  assert.equal(draws.length, 1);
  const dog = draws[0]!;
  assert.equal(dog.front, true, 'the tug is drawn in front of the victim');
  assert.equal(dog.draw.category, 'dog');
  // The registered tug mouth (source x 161) under the drawn transform meets the
  // approved boxer-6 grip (source x 243), not the model's contact anchor.
  const mouthX = dog.draw.x + dog.draw.facing * (161 - 270) * dogScale;
  const gripX = fight.player.x + fight.player.facing * (243 - 158) * manifest.boxer[6]!.scale;
  assert.ok(Math.abs(mouthX - gripX) < 0.5, `mouth ${mouthX} vs grip ${gripX}`);
  // The victim keeps its ordinary hit pose and flash, not a dog-specific drawing.
  const victim = fighterSprites(fight.player, false, manifest, fight.time, fight.ending, false, false, undefined, undefined, undefined, 'boxer');
  assert.equal(victim[0]!.category, 'boxer');
  assert.equal(victim[0]!.index, 6, 'the ordinary heavy-hit pose');
  assert.equal(manifest.dog[dog.draw.index]!.scale, dogScale, 'the whole move keeps one scale');
  round.dispose();
});

test('the dog chord is a voluntary request on the gamepad and keyboard path, armed once by the whistle', () => {
  const { round, fight } = officerRound();
  const whistles = (): number => (fight.events as Array<{ type: string; dog?: { phase: string } }>)
    .filter(event => event.type === 'dog' && event.dog?.phase === 'whistle').length;
  const chord: FightInput = {
    ...idle(),
    held: { left: false, right: false, down: false, up: true, block: false },
    events: [{ type: 'press', button: 'heavy' }],
  };
  round.stepFrame({ p1: idle(), p2: chord });
  assert.equal(fight.dogSummon.active.worker?.phase, 'call', 'up + heavy starts the call');
  round.stepFrame({ p1: idle(), p2: chord });
  assert.equal(fight.cooldowns.dogSummon.worker, 0, 'a repeated chord spends no wait');
  // The whistle boundary arms the cooldown exactly once; the dog still comes.
  let blown = 0;
  for (let i = 0; i < 240 && blown === 0; i++) {
    round.stepFrame({ p1: idle(), p2: idle() });
    blown += whistles();
    if (blown > 0) assert.ok(fight.cooldowns.dogSummon.worker > fight.time, 'the whistle armed the seat wait');
  }
  assert.equal(blown, 1, 'the whistle event fires once, so the sound cannot replay');
  assert.equal(fight.dogSummon.active.worker?.committed, true);
  for (let i = 0; i < 30; i++) {
    round.stepFrame({ p1: idle(), p2: idle() });
    assert.equal(whistles(), 0, 'the whistle never replays after its boundary');
  }
  round.dispose();
});

test('the Officer CPU plants for a step and calls even after walking', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  round.start();
  const fight = round.state as unknown as Fight;
  for (let i = 0; i < 240 && fight.phase !== 'fighting'; i++) round.stepCpuRound(idle());
  fight.player.x = 600; fight.worker.x = 1200;
  fight.player.facing = 1; fight.worker.facing = -1;
  // A live walk phase from the previous step closes the shared gate; the brain
  // plants and asks again instead of never stopping to whistle.
  fight.worker.walk = 40; fight.worker.velocity = 200;
  let calls = 0;
  for (let i = 0; i < 20 && calls === 0; i++) {
    round.stepCpuRound(idle());
    calls += (fight.events as Array<{ type: string; dog?: { phase: string } }>)
      .filter(event => event.type === 'dog' && event.dog?.phase === 'call').length;
  }
  assert.equal(calls, 1, 'the walk phase never blocks the call forever');
  round.dispose();
});

test('the training dummy keeps its shot drill and never spends the call on the trainee', () => {
  const state = createFightState('street', true, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  const session = new FightSession('street', true, state);
  session.start();
  let calls = 0;
  for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) session.stepFrame(idle());
  for (let i = 0; i < 600; i++) {
    session.stepFrame(idle());
    calls += (state.events as Array<{ type: string; dog?: { phase: string } }>)
      .filter(event => event.type === 'dog' && event.dog?.phase === 'call').length;
  }
  assert.equal(calls, 0, 'the training dummy never calls the shepherd');
  assert.equal(state.cooldowns.dogSummon.worker, 0, 'the call stays ready for the human seat');
  session.dispose();
});

test('the Officer CPU calls the shepherd against a grounded opponent but never a downed one', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  round.start();
  const fight = round.state as unknown as Fight;
  for (let i = 0; i < 240 && fight.phase !== 'fighting'; i++) round.stepCpuRound(idle());
  fight.player.x = 600; fight.worker.x = 1200;
  fight.player.facing = 1; fight.worker.facing = -1;
  let calls = 0;
  for (let i = 0; i < 240; i++) {
    round.stepCpuRound(idle());
    calls += (fight.events as Array<{ type: string; dog?: { phase: string } }>)
      .filter(event => event.type === 'dog' && event.dog?.phase === 'call').length;
  }
  assert.equal(calls, 1, 'the campaign brain calls the dog against a standing opponent, once');
  assert.ok(fight.cooldowns.dogSummon.worker > fight.time, 'the whistle armed the seat wait');
  round.dispose();

  const downRound = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  downRound.start();
  const down = downRound.state as unknown as Fight;
  down.player.x = 600; down.worker.x = 1200; down.player.facing = 1; down.worker.facing = -1;
  down.player.reaction = 'down'; down.player.stun = 30; down.player.y = 0;
  for (let i = 0; i < 240 && down.phase !== 'fighting'; i++) downRound.stepCpuRound(idle());
  for (let i = 0; i < 120; i++) downRound.stepCpuRound(idle());
  assert.equal(down.dogSummon.active.worker, null, 'a downed opponent is not a summon moment');
  downRound.dispose();
});

test('the whistle voice is short, high and breathy, and the dog is not an impact sound', () => {
  assert.ok(whistleVoice.tones.length >= 1);
  assert.ok(whistleVoice.tones.every(tone => tone.duration <= .2 && tone.from >= 1800), 'short and sharp');
  assert.ok(whistleVoice.noise && whistleVoice.noise.duration <= .06, 'a breathy attack, not an impact');
  assert.equal(combatData.cooldowns.dogSummon, 8, 'the repeatable call waits out the playtest wait (#644)');
});
