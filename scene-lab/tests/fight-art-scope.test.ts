import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, type Attack } from '../src/fight/combat-data.ts';
import { FIGHTERS, UnknownFighterError, fighterSpriteCategories, lineupSpriteCategories, type FighterRegistry } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { registeredClipPose, registeredPose } from '../src/fight/pose-registration.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { spriteCategories, spriteSets, validateSpriteManifest, type SpriteCategory, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState } from '../src/fight/state.ts';
import type { CharacterId, Fighter } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { WALKER_ID, walkSetRegistry } from './fixtures/walk-set-fighter.ts';

/**
 * #940: the art a fight loads follows the seated fighters. The scope is derived
 * from the registrations, so these checks read the same resolvers the renderer
 * draws through instead of a second catalog of expected files.
 */
const manifest: SpriteManifest = validateSpriteManifest(manifestJson);

/** Every ability whose live state draws a standalone prop sprite outside the fighter's own sets. */
const EFFECT_SETS: Readonly<Partial<Record<string, SpriteCategory>>> = {
  dirtFlick: 'dirtClod',
  dogSummon: 'dog',
  animatorBrickPocket: 'animatorBrick',
};

/** The times of one move a drawing can resolve at: windup, contact and recovery. */
function moveTimes(kind: Attack): number[] {
  const move = moves[kind];
  const total = move.windup + move.active + move.recovery;
  return [0, move.windup / 2, move.windup, move.windup + move.active / 2, move.windup + move.active, total - 0.01];
}

/** One seated fighter in a fighting-phase state, ready for synthetic postures. */
function seat(id: CharacterId, slot: 'player' | 'worker', registry: FighterRegistry = FIGHTERS): { f: Fighter; match: { p1: CharacterId; p2: CharacterId } } {
  const match = slot === 'player' ? { p1: id, p2: 'worker' as CharacterId } : { p1: 'boxer' as CharacterId, p2: id };
  const state = createFightState('street', false, { ...match, controllers: { p1: 'human', p2: 'ai' } }, registry);
  state.phase = 'fighting';
  return { f: state[slot], match };
}

/** Every category `fighterSprites` draws for one posture of the seated fighter. */
function drawnCategories(id: CharacterId, f: Fighter, registry: FighterRegistry, summonCel: number | null = null): SpriteCategory[] {
  const worker = registry.descriptor(id).control === 'worker';
  return fighterSprites(f, worker, manifest, 1.3, null, false, false, undefined, undefined, moves, id, registry, summonCel)
    .map(draw => draw.category);
}

test('every registered fighter keeps its declared art, registered clips and prop sprites in scope', () => {
  for (const id of FIGHTERS.ids) {
    const scope = fighterSpriteCategories(id);
    const d = FIGHTERS.descriptor(id);
    assert.ok(scope.includes(d.art.spriteSet), `${id}: base set`);
    if (d.art.walk) assert.ok(scope.includes(d.art.walk.set ?? d.art.spriteSet), `${id}: walk set`);
    const registration = d.art.poses;
    if (registration) {
      for (const pose of [...d.art.idle.poses, ...Object.values(d.art.states ?? {})]) {
        assert.ok(scope.includes(registeredPose(registration, pose).set), `${id}: declared pose ${pose}`);
      }
      for (const grant of d.grants) {
        const move = combatData.moves[grant as Attack];
        if (!move) continue;
        for (const cel of move.cels) {
          assert.ok(scope.includes(registeredClipPose(registration, grant, cel.pose).set), `${id}: ${grant} cel ${cel.pose}`);
        }
      }
    }
    for (const grant of d.grants) {
      const effect = EFFECT_SETS[grant];
      if (effect) assert.ok(scope.includes(effect), `${id}: ${grant} effect`);
    }
    // No scope entry is outside the registered composition.
    for (const category of scope) assert.ok(spriteCategories.includes(category), `${id}: ${category}`);
  }
});

test('every drawing the renderer resolves for a seated fighter stays inside its scope', () => {
  for (const id of FIGHTERS.ids) {
    const scope = fighterSpriteCategories(id);
    const d = FIGHTERS.descriptor(id);
    const { f } = seat(id, 'player');
    const hp = f.hp;
    const drawn = new Set<SpriteCategory>();
    const reset = (): void => {
      Object.assign(f, {
        walk: null, crouch: false, blocking: false, reaction: null, hurt: 0, lowHurt: false, sliderJabReact: false, hairWhirlSpin: 0,
        hp, y: 0, vy: 0, dash: null, action: null,
      });
    };
    const postures: (() => void)[] = [
      () => undefined,
      () => { f.walk = 120; },
      () => { f.crouch = true; },
      () => { f.blocking = true; },
      () => { f.blocking = true; f.crouch = true; },
      () => { f.reaction = 'heavy'; f.hurt = 0.5; },
      () => { f.reaction = 'heavy'; f.hurt = 0.5; f.lowHurt = true; },
      () => { f.reaction = 'light'; f.hurt = 0.5; f.sliderJabReact = true; },
      () => { f.reaction = 'down'; },
      () => { f.reaction = 'getup'; },
      () => { f.hp = 0; },
      () => { f.y = 140; f.vy = 120; },
      () => { f.dash = { time: 0.12, travel: 0.2, direction: 1 }; },
    ];
    for (const posture of postures) {
      reset();
      posture();
      for (const category of drawnCategories(id, f, FIGHTERS)) drawn.add(category);
    }
    for (const grant of d.grants) {
      const move = combatData.moves[grant as Attack];
      if (!move) continue;
      for (const time of moveTimes(grant as Attack)) {
        reset();
        f.action = { kind: grant as Attack, time, connected: false };
        for (const category of drawnCategories(id, f, FIGHTERS)) drawn.add(category);
      }
    }
    if (d.grants.includes('dogSummon')) {
      reset();
      for (const category of drawnCategories(id, f, FIGHTERS, 17)) drawn.add(category);
    }
    for (const category of drawn) assert.ok(scope.includes(category), `${id} drew ${category} outside its scope`);
    assert.ok(drawn.size > 0, `${id}: the sweep drew nothing`);
  }
});

test('the control-family selection keeps the hybrid jab, cross and walk sets of a boxer seat', () => {
  const scope = fighterSpriteCategories('boxer');
  const { f } = seat('boxer', 'player');
  const drawn = new Set<SpriteCategory>();
  for (const kind of ['jab', 'cross', 'ram', 'counter'] as const) {
    for (const time of moveTimes(kind)) {
      f.action = { kind, time, connected: false };
      for (const category of drawnCategories('boxer', f, FIGHTERS)) drawn.add(category);
    }
  }
  f.action = null;
  f.walk = 60;
  for (const category of drawnCategories('boxer', f, FIGHTERS)) drawn.add(category);
  for (const category of ['boxer', 'jab', 'cross', 'walk'] as const) {
    assert.ok(drawn.has(category), `the sweep never reached ${category}`);
    assert.ok(scope.includes(category), `${category} is outside the boxer scope`);
  }
});

test('the opening Story lineup loads no art of the fighters outside the match', () => {
  assert.deepEqual(lineupSpriteCategories({ p1: 'boxer', p2: 'worker' }),
    ['boxer', 'worker', 'sliderHairWhirlSpin', 'sliderJabReact', 'jab', 'cross', 'walk', 'dirtClod']);
  const scope = lineupSpriteCategories({ p1: 'boxer', p2: 'worker' });
  for (const outsider of ['officer', 'officerLight', 'dog', 'animator', 'animatorBrick', 'storyDummy', 'slider', 'grandma'] as const) {
    assert.ok(!scope.includes(outsider), `${outsider} must stay out of the Boxer–Worker load`);
  }
});

test('Grandma\'s Ticket No. 111 grant loads the flying ticket sprite in a scoped lineup on either seat (#1020)', () => {
  for (const lineup of [
    { p1: 'boxer', p2: 'grandma' },
    { p1: 'grandma', p2: 'boxer' },
  ] as const) {
    assert.ok(fighterSpriteCategories('grandma').includes('ticketProjectile'));
    assert.ok(lineupSpriteCategories(lineup).includes('ticketProjectile'),
      `scoped lineup ${lineup.p1}-${lineup.p2} loads the registered 111 drawing so the renderer never draws an unloaded ticket`);
  }
  assert.equal(lineupSpriteCategories({ p1: 'grandma', p2: 'grandma' }).filter(category => category === 'ticketProjectile').length, 1,
    'a Grandma mirror loads the ticket sprite once');
  assert.ok(!lineupSpriteCategories({ p1: 'boxer', p2: 'worker' }).includes('ticketProjectile'),
    'lineups without Grandma keep the ticket sprite out of their scope');
});

test('a temporary Story encounter loads the dummy it stages, and nothing else', () => {
  assert.deepEqual(lineupSpriteCategories({ p1: 'boxer', p2: 'story-dummy' }),
    ['boxer', 'storyDummy', 'sliderHairWhirlSpin', 'sliderJabReact', 'jab', 'cross', 'walk']);
});

test('a lineup loads the union of both seats and a mirror matchup deduplicates it', () => {
  const animator = lineupSpriteCategories({ p1: 'boxer', p2: 'animator' });
  for (const category of [...fighterSpriteCategories('boxer'), ...fighterSpriteCategories('animator')]) {
    assert.ok(animator.includes(category), `${category} missing from the union`);
  }
  assert.equal(new Set(animator).size, animator.length, 'the union repeats a set');
  const mirror = lineupSpriteCategories({ p1: 'officer', p2: 'officer' });
  assert.deepEqual(mirror, fighterSpriteCategories('officer'));
  // The Officer's own sets reach both seats through one request each.
  assert.equal(mirror.filter(category => category === 'officer').length, 1);
});

test('an unknown seat is a named registry error, never a silent full catalog', () => {
  assert.throws(() => lineupSpriteCategories({ p1: 'boxer', p2: 'nobody' }), UnknownFighterError);
});

test('the scope follows the registration of a custom registry', () => {
  const registry = walkSetRegistry();
  // The fixture declares the Officer set as its base art and the Boxer strip as
  // its walk clip, and registers no poses, so the control-family selection of a
  // boxer seat stays in scope next to the declared art.
  assert.deepEqual(fighterSpriteCategories(WALKER_ID, registry), ['boxer', 'officer', 'sliderHairWhirlSpin', 'sliderJabReact', 'jab', 'cross', 'walk']);
  const lineup = lineupSpriteCategories({ p1: WALKER_ID, p2: 'worker' }, registry);
  assert.deepEqual(lineup, ['boxer', 'worker', 'officer', 'sliderHairWhirlSpin', 'sliderJabReact', 'jab', 'cross', 'walk', 'dirtClod']);
  // A registration is the source: a scope never repeats a set and never leaves the composition.
  assert.equal(new Set(lineup).size, lineup.length);
  for (const category of lineup) assert.ok(spriteSets[category].count > 0, category);
});
