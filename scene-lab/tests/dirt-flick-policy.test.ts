import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideDirtFlick, initialDirtFlickMemory, type DirtFlickMemory, type DirtFlickObservation } from '../src/fight/dirt-flick-policy.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';

const street = difficultyProfiles.street.dirtFlick;
const warmup = difficultyProfiles.warmup.dirtFlick;

function observe(patch: Partial<DirtFlickObservation> = {}): DirtFlickObservation {
  return {
    time: 10, distance: 700, facingSign: 1, opponentWaiting: true, opponentRetreating: false,
    selfCanAct: true, ownProjectileAlive: false, phase: 'fight', hpPhase: 1, threatened: false,
    wallBlocksApproach: false, targetVisible: true, outcome: null, ...patch,
  };
}

function memories(observations: DirtFlickObservation[], params = street, memory: DirtFlickMemory = initialDirtFlickMemory()): DirtFlickMemory[] {
  return observations.map(observation => {
    memory = decideDirtFlick(params, observation, memory).memory;
    return memory;
  });
}

test('street throws on the second open window, then waits for a face confirmation before approaching', () => {
  let memory = initialDirtFlickMemory();
  const first = decideDirtFlick(street, observe(), memory);
  assert.equal(first.intent, 'defer');
  assert.equal(first.approachSpeed, 0);
  assert.equal(first.memory.opportunities, 1);
  const closed = decideDirtFlick(street, observe({ opponentWaiting: false, distance: 400 }), first.memory);
  assert.equal(closed.intent, 'defer');
  const thrown = decideDirtFlick(street, observe({ time: 10.2 }), closed.memory);
  assert.equal(thrown.intent, 'throw');
  assert.equal(thrown.memory.mode, 'awaiting');
  assert.equal(thrown.memory.cooldownUntil, 13.2);
  const flying = decideDirtFlick(street, observe({ time: 10.5, ownProjectileAlive: true }), thrown.memory);
  assert.equal(flying.intent, 'wait');
  const face = decideDirtFlick(street, observe({
    time: 11, ownProjectileAlive: false, distance: 680,
    outcome: { id: 'flick-1', owner: 'self', kind: 'face', remaining: .6 },
  }), flying.memory);
  assert.equal(face.intent, 'approach');
  assert.equal(face.approachSpeed, 540);
  assert.equal(face.memory.pursueUntil, 11.6);
  assert.notEqual(street.approachSpeed, difficultyProfiles.street.approachSpeed);
  const closer = decideDirtFlick(street, observe({
    time: 11.4, distance: 400, outcome: { id: 'flick-1', owner: 'self', kind: 'face', remaining: .2 },
  }), face.memory);
  assert.equal(closer.intent, 'approach');
  const attack = decideDirtFlick(street, observe({
    time: 11.5, distance: 320, outcome: { id: 'flick-1', owner: 'self', kind: 'face', remaining: .1 },
  }), closer.memory);
  assert.equal(attack.intent, 'attack');
  assert.equal(attack.approachSpeed, 0);
  const repeat = decideDirtFlick(street, observe({
    time: 11.55, distance: 900, opponentWaiting: true,
    outcome: { id: 'flick-1', owner: 'self', kind: 'face', remaining: .05 },
  }), { ...attack.memory, mode: 'idle' });
  assert.equal(repeat.intent, 'defer');
  assert.equal(repeat.memory.mode, 'idle');
  memory = attack.memory;
  assert.equal(JSON.parse(JSON.stringify(memory)).consumedOutcomeId, 'flick-1');
});

test('body, block, miss and a foreign face do not start the pursuit', () => {
  const awaiting = { ...initialDirtFlickMemory(), mode: 'awaiting' as const, cooldownUntil: 13, opportunities: 2 };
  for (const kind of ['body', 'blocked', 'miss'] as const) {
    const decision = decideDirtFlick(street, observe({
      ownProjectileAlive: true, outcome: { id: `flick-${kind}`, owner: 'self', kind, remaining: 0 },
    }), awaiting);
    assert.equal(decision.intent, 'defer', kind);
    assert.equal(decision.memory.mode, 'idle', kind);
    assert.equal(decision.memory.consumedOutcomeId, `flick-${kind}`);
  }
  const foreign = decideDirtFlick(street, observe({
    ownProjectileAlive: true, outcome: { id: 'theirs', owner: 'other', kind: 'face', remaining: .6 },
  }), awaiting);
  assert.equal(foreign.intent, 'wait');
  assert.equal(foreign.memory.mode, 'awaiting');
  const expired = decideDirtFlick(street, observe({
    outcome: { id: 'late', owner: 'self', kind: 'face', remaining: 0 },
  }), awaiting);
  assert.equal(expired.intent, 'defer');
  assert.equal(expired.memory.mode, 'idle');
});

test('range edges, cooldown, forbidden phases and a threatened worker never throw', () => {
  const ready = { ...initialDirtFlickMemory(), opportunities: 1 };
  assert.equal(decideDirtFlick(street, observe({ distance: 520 }), ready).intent, 'throw');
  assert.equal(decideDirtFlick(street, observe({ distance: 950 }), ready).intent, 'throw');
  assert.equal(decideDirtFlick(street, observe({ distance: 519.9 }), ready).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ distance: 950.1 }), ready).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ distance: 200 }), ready).intent, 'defer');
  const cooling = { ...ready, cooldownUntil: 13, opportunities: 2 };
  assert.equal(decideDirtFlick(street, observe({ time: 13 }), cooling).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ time: 13 }), { ...cooling, windowLatched: false, opportunities: 1 }).intent, 'throw');
  for (const phase of ['countdown', 'pause', 'ending', 'transition'] as const) {
    assert.equal(decideDirtFlick(street, observe({ phase }), ready).intent, 'defer', phase);
  }
  assert.equal(decideDirtFlick(street, observe({ selfCanAct: false }), ready).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ ownProjectileAlive: true }), ready).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ threatened: true }), ready).intent, 'defer');
  assert.equal(decideDirtFlick(street, observe({ opponentWaiting: false, opponentRetreating: true, distance: 800 }), ready).intent, 'throw');
  assert.equal(decideDirtFlick(street, observe({ opponentWaiting: false, opponentRetreating: false }), ready).intent, 'defer');
});

test('a face window that ends, a wall, a side switch or a phase change drops the pursuit', () => {
  const face = { id: 'flick-1', owner: 'self' as const, kind: 'face' as const, remaining: .4 };
  const started = decideDirtFlick(street, observe({ distance: 700, outcome: face }), {
    ...initialDirtFlickMemory(), mode: 'awaiting',
  });
  assert.equal(started.intent, 'approach');
  const late = decideDirtFlick(street, observe({
    time: 10.4, distance: 600, outcome: { ...face, remaining: .01 },
  }), started.memory);
  assert.equal(late.intent, 'defer');
  assert.equal(late.memory.mode, 'idle');
  const again = decideDirtFlick(street, observe({ time: 10.1, distance: 700, outcome: face }), started.memory);
  const walled = decideDirtFlick(street, observe({
    time: 10.2, distance: 650, wallBlocksApproach: true, outcome: { ...face, remaining: .3 },
  }), again.memory);
  assert.equal(walled.intent, 'defer');
  assert.equal(walled.memory.mode, 'idle');
  const mirrored = decideDirtFlick(street, observe({ distance: 700, facingSign: -1, outcome: face }), {
    ...initialDirtFlickMemory(-1), mode: 'awaiting',
  });
  assert.equal(mirrored.intent, 'approach');
  const switched = decideDirtFlick(street, observe({
    time: 10.1, facingSign: 1, distance: 650, outcome: { ...face, remaining: .3 },
  }), mirrored.memory);
  assert.equal(switched.intent, 'defer');
  assert.equal(switched.memory.mode, 'idle');
  const phased = decideDirtFlick(street, observe({
    time: 10.1, hpPhase: 2, distance: 650, outcome: { ...face, remaining: .3 },
  }), again.memory);
  assert.equal(phased.intent, 'defer');
  assert.equal(phased.memory.hpPhase, 2);
  const stunned = decideDirtFlick(street, observe({
    time: 10.1, selfCanAct: false, distance: 650, outcome: { ...face, remaining: .3 },
  }), again.memory);
  assert.equal(stunned.intent, 'defer');
});

test('warmup confirms twice and throws only on the fourth window; damage scales stay unchanged', () => {
  let memory = initialDirtFlickMemory();
  const intents: string[] = [];
  for (let window = 0; window < 4; window++) {
    const first = decideDirtFlick(warmup, observe({ time: 20 + window * 3 }), memory);
    assert.equal(first.intent, 'defer');
    assert.equal(first.memory.confirms, 1);
    const second = decideDirtFlick(warmup, observe({ time: 20.24 + window * 3 }), first.memory);
    intents.push(second.intent);
    memory = decideDirtFlick(warmup, observe({
      time: 20.3 + window * 3, opponentWaiting: false, distance: 200,
    }), second.memory).memory;
  }
  assert.deepEqual(intents, ['defer', 'defer', 'defer', 'throw']);
  assert.equal(difficultyProfiles.warmup.damageScale, .65);
  assert.equal(difficultyProfiles.street.damageScale, 1);
  assert.equal(difficultyProfiles.warmup.approachSpeed, 0);
  assert.equal(warmup.approachSpeed, 540);
});

test('a repeated observation trace is stable and a broken window does not keep a partial confirm', () => {
  const script = [
    observe({ distance: 700 }),
    observe({ time: 10.1, distance: 400, opponentWaiting: false }),
    observe({ time: 10.2, distance: 700 }),
  ];
  const once = memories(script, street, { ...initialDirtFlickMemory(), opportunities: 1 });
  const twice = memories(script, street, { ...initialDirtFlickMemory(), opportunities: 1 });
  assert.deepEqual(once, twice);
  const partial = decideDirtFlick(warmup, observe(), initialDirtFlickMemory());
  assert.equal(partial.memory.confirms, 1);
  const broken = decideDirtFlick(warmup, observe({ opponentWaiting: false, distance: 200 }), partial.memory);
  assert.equal(broken.memory.confirms, 0);
  assert.equal(broken.intent, 'defer');
});
