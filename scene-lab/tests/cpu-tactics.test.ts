import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput } from '../src/fight/control-input.ts';
import { observeExchange, readContact } from '../src/fight/cpu-tactics.ts';
import { fighterVitals } from '../src/fight/fighters.ts';
import { FightSession, moves } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState, initialTactics } from '../src/fight/state.ts';
import { SIMULATION_HZ } from '../src/fight/time.ts';
import type { Attack } from '../src/fight/moves.ts';
import type { MatchConfig } from '../src/fight/types.ts';

const cpu: MatchConfig = { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } };
const idle = idleFightInput();

test('released fighters can survive a full exchange and the training stand-in keeps its own vitals', () => {
  for (const id of ['slider', 'grandma', 'angelika'] as const) assert.equal(fighterVitals(id).hp, 180);
  assert.equal(fighterVitals('bandit').hp, 240);
  assert.equal(fighterVitals('story-dummy').hp, 90);
});

test('one observation per execution, including a multi-hit move, with a limited memory for alternating hands', () => {
  const s = createFightState('street', false, cpu);
  const r = s.tactics.p2;
  assert.deepEqual(s.tactics, initialTactics());
  readContact(s, 'p1', 'jab', 1, false, false);
  readContact(s, 'p2', 'jab', 0, false, false);
  assert.deepEqual(s.tactics, initialTactics());
  readContact(s, 'p2', 'jab', 1, false, false);
  readContact(s, 'p2', 'jab', 1, false, false);
  assert.equal(r.streak, 1);
  assert.equal(r.guardUntil, 0);
  s.time = .5;
  readContact(s, 'p2', 'cross', 2, false, false);
  assert.equal(r.family, 'jab');
  assert.ok(r.guardUntil > s.time);
  readContact(s, 'p2', 'crouchKick', 3, true, false);
  assert.equal(r.low, true);
  assert.equal(r.guardUntil, 0);
  assert.equal(r.streak, 1);
  s.time = r.expires;
  readContact(s, 'p2', 'crouchKick', 4, true, false);
  assert.equal(r.streak, 1, 'a stale read does not anticipate a repeat');
  readContact(s, 'p2', 'crouchKick', 5, true, true);
  assert.equal(r.streak, 1, 'a successful block retains one observation on Street');
  assert.equal(r.replyUntil, s.time + .46);
  assert.deepEqual(s.tactics.p1, initialTactics().p1);
});

test('warmup needs four observations and a non-CPU dummy never adapts', () => {
  const s = createFightState('warmup', true, cpu);
  s.training.dummy = 'guard';
  readContact(s, 'p2', 'poke', 1, false, false);
  assert.deepEqual(s.tactics, initialTactics());
  s.training.dummy = 'cpu';
  for (let i = 1; i <= 3; i++) readContact(s, 'p2', 'poke', i, false, false);
  assert.equal(s.tactics.p2.guardUntil, 0);
  readContact(s, 'p2', 'poke', 4, false, false);
  assert.equal(s.tactics.p2.guardUntil, .64);
});

test('a short predicted guard follows the old level and expires on the fight clock', () => {
  const s = createFightState('street', false, cpu);
  s.phase = 'fighting';
  s.player.x = 600; s.worker.x = 805;
  const session = new FightSession('street', false, s);
  readContact(s, 'p2', 'crouchKick', 1, true, false);
  readContact(s, 'p2', 'crouchKick', 2, true, false);
  session.stepFrame({ ...idleFightInput(), events: [{ type: 'press', button: 'heavy' }] });
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, true, 'the CPU did not read the new button');
  const at = s.time;
  session.pause();
  for (let i = 0; i < 120; i++) session.stepFrame(idle);
  assert.equal(s.time, at);
  session.resume();
  s.player.action = null;
  s.hitstop = .05;
  session.stepFrame(idle);
  assert.equal(s.time, at);
  s.hitstop = 0;
  s.time = s.tactics.p2.guardUntil;
  session.stepFrame(idle);
  assert.equal(s.worker.blocking, false);
  session.dispose();
});

test('only completed bursts create space, and the next attack or an interrupt cancels a retreat', () => {
  const s = createFightState('street', false, cpu);
  const read = s.tactics.p2;
  for (let exec = 1; exec <= 3; exec++) {
    s.worker.action = { kind: 'sliderJabLeft', exec, time: .08, connected: false };
    observeExchange(s, 'p2', 'slider');
    observeExchange(s, 'p2', 'slider');
    assert.equal(read.turn, exec);
    assert.equal(read.resetUntil, 0);
    s.worker.action = null;
    observeExchange(s, 'p2', 'slider');
    assert.equal(read.resetUntil, exec === 2 ? .29 : 0);
  }
  s.worker.action = { kind: 'sliderJabLeft', exec: 4, time: .08, connected: false };
  observeExchange(s, 'p2', 'slider');
  s.worker.action = null;
  s.worker.reaction = 'heavy';
  observeExchange(s, 'p2', 'slider');
  assert.equal(read.resetUntil, 0);
});

test('tactical memory survives training exports, rejects invalid levels and deadlines, and defaults for older files', () => {
  const s = createFightState('street', true, cpu);
  s.training.dummy = 'cpu';
  s.phase = 'fighting';
  s.countdown = 0;
  s.tactics.p2.plan = 5;
  readContact(s, 'p2', 'jab', 1, false, false);
  readContact(s, 'p2', 'jab', 2, false, false);
  const json = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(json));
  assert.deepEqual(restored.tactics, s.tactics);
  for (const patch of [{ guardUntil: 8 }, { low: 0 }, { family: 'absent' }, { turn: -1 }, { plan: 6 }]) {
    const file = JSON.parse(json);
    Object.assign(file.state.tactics.p2, patch);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), /тактика/);
  }
  const old = JSON.parse(json);
  delete old.state.tactics;
  assert.deepEqual(restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(old))).tactics, initialTactics());
});

test('natural starts reproduce the same plan on either seat, vary with the seed and break up the slide loop', () => {
  function run(seed: number, mirror: boolean) {
    const match: MatchConfig = mirror ? { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } } : cpu;
    const battle = new FightSession('street', false, undefined, undefined, match, undefined, { p1: seed, p2: seed });
    const s = battle.view(), me = mirror ? s.player : s.worker;
    const starts: Attack[] = [];
    let last = 0, withdrew = false;
    battle.start();
    for (let i = 0; i < 2400 && starts.length < 5; i++) {
      if (mirror) battle.stepRound({ p1: idle, p2: idle });
      else battle.stepFrame(idle);
      if (me.action?.exec && me.action.exec !== last) {
        starts.push(me.action.kind);
        last = me.action.exec;
      }
      if (!me.action && me.velocity * me.facing < 0 && !me.reaction) withdrew = true;
    }
    assert.equal(s.tactics[mirror ? 'p1' : 'p2'].plan, seed % 6);
    assert.ok(starts.length >= 4);
    assert.ok(new Set(starts).size >= 2, starts.join(','));
    assert.ok(starts.includes('sliderKneeSlide'));
    battle.dispose();
    return { starts, withdrew };
  }
  const first = run(1, false);
  assert.deepEqual(first, run(1, false));
  assert.deepEqual(first.starts, run(1, true).starts);
  const second = run(2, false);
  assert.notDeepEqual(first.starts, second.starts);
  assert.ok(first.withdrew || second.withdrew);
});

test('a well-timed strike earns guard once, capped at full, with no change to damage or active trades', () => {
  function land(time: number, guard: number, result?: 'hit' | 'block') {
    const s = createFightState('street', false, { p1: 'boxer', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 600; s.worker.x = 770;
    s.player.guard = guard; s.player.guardDelay = .5;
    s.player.action = { kind: 'jab', time: moves.jab.windup, connected: false, exec: 1 };
    s.worker.action = { kind: 'heavy', time, connected: !!result, result, exec: 2 };
    const battle = new FightSession('street', false, s);
    battle.stepRound({ p1: idle, p2: idle });
    const event = s.events.find(e => e.target === 'worker' && e.type === 'hit');
    assert.equal(event?.power, moves.jab.damage);
    const after = s.player.guard;
    battle.stepRound({ p1: idle, p2: idle });
    assert.equal(s.player.guard, after);
    battle.dispose();
    return [event?.timing, event?.guardRestored, after];
  }
  assert.deepEqual(land(.04, 50), ['counter', 10, 60]);
  assert.deepEqual(land(.04, 100), ['counter', 0, 100]);
  assert.deepEqual(land(.45, 50), ['punish', 15, 65]);
  assert.deepEqual(land(.45, 96, 'block'), ['punish', 4, 100]);
  assert.deepEqual(land(.45, 50, 'hit'), [undefined, undefined, 50]);
  assert.deepEqual(land(.29, 50), [undefined, undefined, 50]);
});

test('a broken guard must be released before it can recover on either human seat', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = createFightState('street', false, { p1: 'boxer', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 600; s.worker.x = 770;
    const [defender, attacker] = seat === 'p1' ? [s.player, s.worker] : [s.worker, s.player];
    const battle = new FightSession('street', false, s);
    defender.guard = 1;
    attacker.action = { kind: 'jab', time: moves.jab.windup, connected: false, exec: 1 };
    const held = { ...idle, held: { ...idle.held, block: true } };
    const step = (block: boolean) => battle.stepRound({ p1: seat === 'p1' && block ? held : idle, p2: seat === 'p2' && block ? held : idle });
    step(true);
    assert.ok(s.events.some(e => e.type === 'break'));
    assert.equal(defender.hp, defender.maxHp);
    for (let i = 0; i < 160; i++) step(true);
    assert.equal(defender.guard, 0);
    assert.equal(defender.stun, 0);
    assert.equal(defender.blocking, false);
    for (let i = 0; i < 40; i++) step(false);
    assert.ok(defender.guard > 0);
    step(true);
    assert.equal(defender.blocking, true);
    battle.dispose();
  }
});

test('Animator holds a predicted guard through a new windup and retaliates under repeated jabs', () => {
  const match: MatchConfig = { ...cpu, p2: 'animator' };
  const battle = new FightSession('street', false, undefined, undefined, match, undefined, { p1: 1, p2: 1 });
  const s = battle.view();
  battle.start();
  let block = false, reply = false, tick = 0;
  for (let step = 0; step < 1200 && !reply; step++) {
    battle.stepFrame({
      ...idle, held: { ...idle.held, right: s.player.x < s.worker.x, left: s.player.x > s.worker.x },
      events: tick % 30 === 0 ? [{ type: 'press', button: 'light' }] : [],
    });
    if (s.phase !== 'countdown') tick++;
    for (const e of s.events) {
      if (e.type === 'block' && e.target === 'worker') block = true;
      if (block && e.type === 'hit' && e.target === 'player') reply = true;
    }
  }
  assert.ok(block && reply);
  battle.dispose();
});

test('Animator waits out repeated low punches before exposing the feet, on either seat', () => {
  function run(seed: number, mirror: boolean, switchAfterTwo: boolean): boolean {
    const match: MatchConfig = mirror
      ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
      : { ...cpu, p2: 'animator' };
    const battle = new FightSession('street', false, undefined, undefined, match, undefined, { p1: seed, p2: seed });
    const s = battle.view(), boxer = mirror ? s.worker : s.player, animator = mirror ? s.player : s.worker;
    const read = s.tactics[mirror ? 'p1' : 'p2'];
    let tick = 0, interrupts = 0, guarded = false, confirmedMiss = false, replied = false;
    battle.start();
    for (let step = 0; step < SIMULATION_HZ * 100 && boxer.hp && animator.hp && s.remaining > 0; step++) {
      const fighting = s.phase === 'fighting';
      const down = !switchAfterTwo || interrupts < 2;
      const right = boxer.x < animator.x;
      const input = {
        ...idle, held: { ...idle.held, right, left: !right, down },
        events: fighting && tick % 30 === 0 ? [{ type: 'press', button: down ? 'light' : 'rearKick' } as const] : [],
      };
      const kicking = animator.action?.kind === 'animatorCrouchKick';
      const { expires, incoming, streak } = read;
      if (mirror) battle.stepRound({ p1: idle, p2: input });
      else battle.stepFrame(input);
      if (fighting) tick++;
      if (guarded && read.incoming === incoming && read.expires > expires) {
        assert.equal(read.streak, streak, 'a whiff can refresh the read without counting a hit');
        confirmedMiss = true;
      }
      if (animator.blocking && animator.crouch && read.family === 'low' && read.guardUntil > s.time) {
        assert.ok(read.streak >= 2 && animator.guard >= 20);
        guarded = true;
      }
      for (const e of s.events) {
        if (e.type !== 'hit') continue;
        if (kicking && e.attack === 'low' && e.timing === 'counter') interrupts++;
        if (guarded && e.attack === 'animatorCrouchKick') replied = true;
      }
    }
    assert.ok(s.remaining > 0 && (!boxer.hp || !animator.hp));
    if (!mirror) assert.ok(interrupts >= 2, 'the opening kicks are still interruptible');
    if (!mirror && !switchAfterTwo) assert.ok(confirmedMiss);
    if (!switchAfterTwo) assert.ok(guarded && replied, `seed ${seed}, mirror ${mirror}`);
    battle.dispose();
    return animator.hp === 0;
  }
  let repeated = 0, mixed = 0;
  for (let i = 1; i <= 8; i++) {
    const seed = Math.imul(i, 0x9e3779b9) >>> 0;
    if (run(seed, false, false)) repeated++;
    if (run(seed, false, true)) mixed++;
  }
  assert.ok(mixed > repeated, `switching won ${mixed} vs ${repeated} with one button`);
  run(0x9e3779b9, true, false);
});

test('the extra low cover is bounded by the kick band, prediction timer and guard reserve', () => {
  function atGap(gap: number, guard: number, expired = false) {
    const s = createFightState('street', false, { ...cpu, p2: 'animator' });
    const battle = new FightSession('street', false, s, undefined, undefined, undefined, { p1: 1, p2: 1 });
    battle.start();
    const down = { ...idle, held: { ...idle.held, down: true } };
    for (let i = 0; i < 240 && s.phase === 'countdown'; i++) battle.stepFrame(down);
    assert.equal(s.phase, 'fighting');
    for (let i = 0; i < 32; i++) battle.stepFrame(down);
    readContact(s, 'p2', 'low', 1, true, false);
    readContact(s, 'p2', 'low', 2, true, false);
    s.worker.x = s.player.x + gap;
    s.worker.guard = guard;
    s.worker.guardDelay = .5;
    if (expired) s.tactics.p2.guardUntil = s.time;
    battle.stepFrame(down);
    battle.dispose();
    return s.worker.blocking && s.worker.crouch;
  }
  assert.equal(atGap(615, 20), true);
  assert.equal(atGap(616, 20), false);
  assert.equal(atGap(615, 19), false);
  assert.equal(atGap(615, 20, true), false);
});

test('changing rhythm beats repeated rear kicks against Street Grandma across the same openings', () => {
  function run(varyRhythm: boolean): number {
    let wins = 0, punishes = 0;
    for (let i = 1; i <= 4; i++) {
      const seed = Math.imul(i, 0x9e3779b9) >>> 0;
      const battle = new FightSession('street', false, undefined, undefined, { ...cpu, p2: 'grandma' }, undefined, { p1: seed, p2: seed });
      const s = battle.view();
      battle.start();
      let tick = 0;
      for (let step = 0; step < SIMULATION_HZ * 110 && s.player.hp && s.worker.hp && s.remaining > 0; step++) {
        const fighting = s.phase === 'fighting';
        const guarding = varyRhythm && tick % 300 >= 146;
        const right = s.player.x < s.worker.x;
        const kick = s.player.action;
        battle.stepFrame({
          ...idle, held: { ...idle.held, right: !guarding && right, left: !guarding && !right, block: guarding },
          events: fighting && !guarding && tick % 30 === 0 ? [{ type: 'press', button: 'rearKick' }] : [],
        });
        if (fighting) tick++;
        if (kick?.result === 'block' && s.events.some(e => e.attack === 'grandmaUmbrellaPoke' && e.timing === 'punish')) punishes++;
      }
      assert.ok(s.remaining > 0 && (!s.worker.hp || !s.player.hp), 'no timeout or stalemate');
      if (!s.worker.hp) wins++;
      battle.dispose();
    }
    if (!varyRhythm) assert.ok(punishes > 0);
    return wins;
  }
  const spamWins = run(false);
  assert.ok(spamWins < 4);
  assert.ok(run(true) > spamWins);
});

test('all seven opponents break a permanent low guard before time runs out using their own attacks', () => {
  const guard = { ...idle, held: { ...idle.held, down: true, block: true } };
  const counters = {
    worker: 'overhead', officer: 'shotDown', animator: 'animatorCrouchingBite', slider: 'sliderKneeSlide',
    grandma: 'grandmaQueue', angelika: 'angelikaLastDance', bandit: 'banditSideThrow',
  } as const;
  for (const p2 of Object.keys(counters) as (keyof typeof counters)[]) {
    const battle = new FightSession('street', false, undefined, undefined, { ...cpu, p2 }, undefined, { p1: 1, p2: 1 });
    const s = battle.view(), attacks = new Set<Attack>();
    battle.start();
    for (let i = 0; i < SIMULATION_HZ * 100 && s.player.hp > 0 && s.remaining > 0; i++) {
      battle.stepFrame(guard);
      if (s.worker.action) attacks.add(s.worker.action.kind);
    }
    assert.ok(attacks.has(counters[p2]) && attacks.size > 1, p2 + ' used ' + [...attacks].join(', '));
    assert.equal(s.player.hp, 0, p2);
    assert.ok(s.remaining > 0, p2);
    battle.dispose();
  }
});

test('alternate Street openings change the first threat or the distance before committing', () => {
  function opening(p2: 'angelika' | 'worker' | 'grandma' | 'bandit', seed: number) {
    const battle = new FightSession('street', false, undefined, undefined, { ...cpu, p2 }, undefined, { p1: seed, p2: seed });
    const { player, worker } = battle.view();
    battle.start();
    for (let frame = 0; frame < 8 * SIMULATION_HZ; frame++) {
      battle.stepFrame(idle);
      if (worker.action) return { kind: worker.action.kind, gap: Math.abs(worker.x - player.x) };
    }
    assert.fail(p2 + ' never committed to an opening');
  }
  const ordinary = 0x60000000;
  const fan = opening('angelika', 1);
  assert.equal(fan.kind, 'angelikaHotSet');
  assert.ok(fan.gap > opening('angelika', ordinary).gap + 200);
  assert.equal(opening('worker', 2).kind, 'dirtFlick');
  assert.notEqual(opening('worker', ordinary).kind, 'dirtFlick');
  assert.equal(opening('grandma', ordinary).kind, 'grandmaTicket');
  assert.equal(opening('grandma', 1).kind, 'grandmaTrolleyWrap');
  assert.ok(opening('bandit', 2).gap + 150 < opening('bandit', ordinary).gap);
});
