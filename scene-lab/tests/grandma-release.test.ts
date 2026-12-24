import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, fighterPubliclyPickable, hasNamedPolicy } from '../src/fight/fighters.ts';
import { GRANDMA_POLICY_PATHS } from '../src/fight/grandma-brain.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { moves } from '../src/fight/moves.ts';
import {
  checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay,
} from '../src/fight/replay.ts';
import { FightSession } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState } from '../src/fight/state.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, InputEvent, PressButton } from '../src/fight/types.ts';
import { fightArena, fightOpponent, stageArena, stageById, temporaryEncounter } from '../src/game/route.ts';

const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const input = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const moveTotal = (kind: keyof typeof moves): number => moves[kind].cels.reduce((sum, cel) => sum + cel.duration, 0);

function queueStorySession(difficulty: Difficulty): { session: FightSession; s: Fight } {
  const stage = stageById('queue');
  assert.equal(fightOpponent(stage), 'grandma');
  assert.equal(fightArena('queue'), 'mfc-queue');
  assert.equal(stageArena(stage), 'mfc-queue');
  assert.equal(temporaryEncounter(stage), false);
  const match = { p1: 'boxer', p2: fightOpponent(stage), controllers: { p1: 'human', p2: 'ai' } } as const;
  const s = createFightState(difficulty, false, match, FIGHTERS);
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 2000 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting', 'the Queue Story round reaches live fighting');
  assert.equal(s.match.p2, 'grandma');
  assert.equal(s.worker.maxHp, 90, 'Story Grandma keeps her declared dummy-slot vitals');
  assert.equal(s.player.maxHp, 200);
  return { session, s };
}

test('Grandma releases under one shared registry identity with the named policy and unchanged rule-bearing data', () => {
  const d = FIGHTERS.descriptor('grandma');
  assert.equal(d.id, 'grandma');
  assert.deepEqual(d.publication, { state: 'released' });
  assert.equal(d.roster, true);
  assert.equal(fighterPubliclyPickable('grandma'), true);
  assert.equal(hasNamedPolicy('grandma'), true);
  assert.equal(d.policy, 'grandma');
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.deepEqual(policyPaths('grandma', 'p2'), GRANDMA_POLICY_PATHS);
});

test('the real Queue Story encounter defends or avoids Ticket No. 111 and lands an answer in the special opening on Warmup and Street', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const mode of ['block', 'crouch-avoid'] as const) {
      const { session, s } = queueStorySession(difficulty);
      let cueSeen = false, flightSeen = false, defended = false, answered = false;
      let hpAtDefense = 0, grandmaHpAtDefense = 0, lastExec = 0;
      let punishingRecovery = false;

      for (let tick = 0; tick < 24_000 && s.phase === 'fighting' && !answered; tick++) {
        const g = s.worker, b = s.player, gap = Math.abs(g.x - b.x);
        const tr = g.x > b.x;
        const canAct = b.action === null && b.reaction === null && b.stun <= 0 && b.y === 0;
        let sample: FightInput = input();

        if (!cueSeen) {
          // Standing, unguarded human target keeping outside quick melee reach:
          // the production policy picks Ticket No. 111 from its own corridor.
          if (gap < 430 && g.action === null) sample = input({ right: !tr, left: tr });
          else if (gap > 680 && g.action === null) sample = input({ right: tr, left: !tr });
        } else if (!defended) {
          if (s.ticket.active.length > 0) flightSeen = true;
          sample = mode === 'block' ? input({ block: true }) : input({ down: true });
          const blockedTicket = s.events.some(e => e.type === 'projectile' && e.projectile.phase === 'contact'
            && e.projectile.outcome === 'blocked');
          const passedByCrouch = mode === 'crouch-avoid' && flightSeen && s.ticket.active.length === 0
            && s.ticket.pending.worker === null && g.action === null
            && !s.events.some(e => e.type === 'projectile' && e.projectile.outcome === 'body');
          if (mode === 'block' && blockedTicket || passedByCrouch) {
            defended = true;
            hpAtDefense = b.hp;
            grandmaHpAtDefense = g.hp;
            assert.equal(flightSeen, true, 'the flying Ticket No. 111 was observed before its resolution');
          }
        } else {
          // The opening after the defense/avoidance: close while she cannot start,
          // then punish while she cannot guard (her action recovery still running).
          const gMove = g.action ? moves[g.action.kind] : null;
          const gRecovering = !!(g.action && gMove && g.action.time > gMove.windup + gMove.active + 1e-9);
          if (canAct && gap <= 400 && gRecovering) {
            sample = input({}, [press('rearKick')]);
            punishingRecovery = true;
          } else if (canAct && gap > 350 && ((g.action === null && s.grandma.p2.attackPause > 0) || gRecovering)) {
            sample = input({ right: tr, left: !tr });
          } else if (b.action === null) {
            sample = input({ down: true, block: true });
          }
        }

        session.stepFrame(sample);
        if (!cueSeen && g.action && g.action.exec !== lastExec) {
          lastExec = g.action.exec ?? 0;
          if (g.action.kind === 'grandmaTicket') cueSeen = true;
        }
        if (defended && s.events.some(e => e.type === 'hit' && e.target === 'worker')) {
          answered = true;
          // The scaled Grandma (#1134) is tall enough for the rear kick to
          // connect with her crouching palm recovery, so the first answer can
          // land there while the special response window may have elapsed.
          assert.ok((s.grandma.p2.specialPause > 0 && s.grandma.p2.attackPause > 0) || punishingRecovery,
            `${difficulty} ${mode}: the answer lands inside the special response window or a recovery punish (sp=${s.grandma.p2.specialPause.toFixed(2)}, ap=${s.grandma.p2.attackPause.toFixed(2)})`);
        }
      }

      assert.ok(cueSeen, `${difficulty} ${mode}: the production Story CPU cast Ticket No. 111`);
      assert.ok(defended, `${difficulty} ${mode}: one clean defense/avoidance resolved`);
      assert.equal(hpAtDefense, 200, `${difficulty} ${mode}: the defended/avoided ticket cost the player no health`);
      assert.ok(answered, `${difficulty} ${mode}: the Boxer lands an answer during the opening`);
      assert.ok(s.worker.hp < grandmaHpAtDefense, `${difficulty} ${mode}: the answer damages Grandma`);
      session.dispose();
    }
  }
});

test('the Ticket No. 111 and queue barrier response windows and move recovery margins stay non-trivial for real counterplay', () => {
  for (const kind of ['grandmaTicket', 'grandmaQueue'] as const) {
    const activeEnd = moves[kind].windup + moves[kind].active;
    assert.ok(moveTotal(kind) - activeEnd >= 0.2, `${kind} keeps a real post-active recovery span`);
  }
  assert.ok(moves.rearKick.windup < moveTotal('grandmaTicket') - (moves.grandmaTicket.windup + moves.grandmaTicket.active));
});

test('Grandma identity survives replay and saved-practice restoration on the released configuration', () => {
  const match = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } } as const;
  const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 11 });
  const recorder = new FightReplayRecorder({
    difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'grandma-release-test',
  }, session.profile());
  session.start();
  recorder.transition('start');
  for (let i = 0; i < 1200; i++) {
    const sample = idleFightInput();
    session.stepFrame(sample);
    recorder.record(session.state, sample);
  }
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(session.state, session.profile())), { build: 'grandma-release-test' });
  assert.equal(replay.config.match.p1, 'boxer');
  assert.equal(replay.config.match.p2, 'grandma');
  assert.equal(FIGHTERS.descriptor(replay.config.match.p2).id, 'grandma');
  assert.equal(replay.config.match.controllers?.p2, 'ai');
  assert.ok(replay.commands.some(command => command.actor === 'worker' && command.kind.startsWith('grandma')));
  const verdict = checkFightReplay(replay, { build: 'grandma-release-test' });
  assert.equal(verdict.ok, true, verdict.mismatches.join('; '));
  session.dispose();

  // Saved-practice restoration (human Boxer vs AI partner) keeps Grandma's released identity and policy memory.
  {
    const p1 = 'boxer', p2 = 'grandma';
    const f = createFightState('street', true, { p1, p2, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    f.phase = 'fighting';
    f.countdown = 0;
    f.training.dummy = 'cpu';
    const liveSession = new FightSession('street', true, f, undefined, undefined, FIGHTERS);
    const grandmaSeat = 'worker';
    for (let i = 0; i < 240; i++) {
      f.player.hp = f.player.maxHp;
      f.worker.hp = f.worker.maxHp;
      liveSession.stepFrame(idleFightInput());
    }
    assert.equal(f.phase, 'fighting');
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    assert.equal(snapshot.match.p1, p1);
    assert.equal(snapshot.match.p2, p2);
    const restored = restoreTrainingSnapshot(snapshot);
    assert.equal(restored.match.p1, p1);
    assert.equal(restored.match.p2, p2);
    assert.equal(FIGHTERS.descriptor(restored.match.p2).id, 'grandma');
    assert.equal(FIGHTERS.descriptor(restored.match.p2).art.spriteSet, 'grandma');
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    for (let i = 0; i < 240; i++) {
      f.player.hp = f.player.maxHp;
      f.worker.hp = f.worker.maxHp;
      restored.player.hp = restored.player.maxHp;
      restored.worker.hp = restored.worker.maxHp;
      liveSession.stepFrame(idleFightInput());
      restoredSession.stepFrame(idleFightInput());
      assert.equal(restored[grandmaSeat].x.toFixed(4), f[grandmaSeat].x.toFixed(4));
      assert.equal(restored[grandmaSeat].action?.kind ?? '', f[grandmaSeat].action?.kind ?? '');
      assert.equal(restored[grandmaSeat].action?.time ?? 0, f[grandmaSeat].action?.time ?? 0);
    }
    assert.deepEqual(restored.grandma, f.grandma, 'the restored Grandma memory continues the exact policy trace');
    liveSession.dispose();
    restoredSession.dispose();
  }
});
