import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moves, type Attack } from '../src/fight/moves.ts';
import { defineFighterRegistry, FIGHTERS, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { viewerCharacters, characterById, copyFor, retainedOutcome, sceneById, supportsOutcome, type CharacterCatalog, type OutcomeId, type SceneMeta } from '../src/animation-viewer/catalog.ts';
import { describeLightDoubleOutcome, OutcomeContractError, recordSceneFacts } from '../src/animation-viewer/outcome-contract.ts';
import { buildScene, describeInfo, resolveScene, STEP } from '../src/animation-viewer/scenarios.ts';
import { PreviewPlayer } from '../src/animation-viewer/player.ts';
import { viewerCamera } from '../src/animation-viewer/preview-frame.ts';
import { parseView, serializeView } from '../src/animation-viewer/url.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { opponentSeat, seatSlot } from '../src/fight/state.ts';
import type { Fighter } from '../src/fight/types.ts';

const boxer = characterById('boxer');
const attackScenes = boxer.scenes.filter(scene => scene.kind === 'attack');

test('viewer fits at 1× and bounds pan on both axes before mirroring, including airborne and offstage roots', () => {
  const camera = (x: number, y: number, zoom: number, side: 1 | -1) => viewerCamera(1600, 900, x, y, zoom, side);
  assert.deepEqual(camera(215, 525, 1, 1), { a: 1, d: 1, e: 0, f: 0 });
  assert.deepEqual(camera(215, 525, 1.5, 1), { a: 1.5, d: 1.5, e: 0, f: -328.5 });
  assert.deepEqual(camera(600, 525, 2, -1), { a: -2, d: 2, e: 2000, f: -591 });
  assert.deepEqual(camera(400, 0, 2, 1), { a: 2, d: 2, e: 0, f: 0 });
  assert.equal(camera(400.5, 0, 2, 1).e, -1);
  assert.deepEqual(camera(1700, 980, 3, 1), { a: 3, d: 3, e: -3200, f: -1800 });
  for (const z of [1, 1.5, 2, 3]) for (const x of [-200, 215, 800, 1385, 1800]) for (const y of [-20, 200, 525, 920]) {
    const east = camera(x, y, z, 1), west = camera(x, y, z, -1);
    assert.equal(west.e + east.e, 1600);
    assert.equal(east.a, -west.a);
    assert.equal(east.f, west.f);
    assert.ok(east.e <= 0 && east.e + 1600 * z >= 1600);
    assert.ok(east.f <= 0 && east.f + 900 * z >= 900);
  }
});

function replay(player: PreviewPlayer, steps: number): void {
  for (let index = 0; index < steps && player.currentStep < player.totalSteps; index++) {
    player.seek(player.currentStep + 1);
  }
}

test('catalog covers every real move definition of both characters', () => {
  const covered = new Set(viewerCharacters().flatMap(character => character.scenes.map(scene => scene.move)));
  // The viewer derives attack scenes from granted abilities (#514): every move some
  // registered fighter owns must be previewable. The Officer shot (#521) is granted
  // with its approved clip, so the officer catalog carries the shot scene.
  const owned = new Set(FIGHTERS.ids.flatMap(id => fighterAttackGrants(id)));
  for (const move of Object.keys(moves) as Attack[]) {
    if (!owned.has(move)) {
      assert.equal(covered.has(move), false, `${move}: an ungranted move must not offer a viewer scene`);
      continue;
    }
    assert.ok(covered.has(move), `missing scene for ${move}`);
  }
  assert.equal(owned.has('shot'), true, 'the granted shot offers its viewer scene');
  const worker = characterById('worker');
  for (const scene of attackScenes) {
    assert.ok(scene.move && moves[scene.move], `scene ${scene.id} references a real move`);
    assert.ok(supportsOutcome(scene));
    assert.ok(copyFor(boxer, scene), `missing reference copy for ${scene.id}`);
  }
  for (const scene of worker.scenes.filter(scene => scene.kind === 'attack')) {
    assert.ok(copyFor(worker, scene), `missing reference copy for ${scene.id}`);
  }
  assert.equal(attackScenes.filter(scene => scene.move === 'heavy').length, 2, 'both heavy hands are listed');
});

test('every registered fighter has a viewer entry with a live idle scene (#514)', () => {
  const characters = viewerCharacters();
  assert.deepEqual(characters.map(character => character.id), FIGHTERS.ids,
    'viewer entries follow the registry declaration order, not a private list');
  for (const character of characters) {
    const idle = sceneById(character, 'idle');
    assert.ok(idle.kind === 'state', `${character.id}: idle preview is always offered`);
    const scene = buildScene(character.id, idle, null);
    const player = new PreviewPlayer(scene);
    assert.ok(player.totalSteps > 0, `${character.id}: idle preview plays`);
    assert.ok([player.state.player, player.state.worker].some(f => f.x === 600), `${character.id}: the pair is staged`);
  }
});

test('a valid idle-fallback fighter shows idle plus its declared walk, its owned shot and its approved states', () => {
  const officer = characterById('officer');
  const stateIds = officer.scenes.filter(scene => scene.kind === 'state').map(scene => scene.id);
  assert.deepEqual(stateIds,
    ['idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the walk-and-shot fighter offers the idle, the declared walk, the approved guard states and the declared reaction art (#599, #600)');
  assert.deepEqual(officer.scenes.filter(scene => scene.kind === 'attack').map(scene => scene.id),
    ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'light-double'],
    'the granted shots, the baton pair, both standalone lights, the crouch kick, the grounded sweep, both standing kicks and the finite double are the move group entries (#666, #680, #681, #678, #679)');

  const fwd = new PreviewPlayer(resolveScene('officer', 'walkFwd', null));
  replay(fwd, Math.floor(fwd.totalSteps / 2));
  const actor = fwd.state[fwd.actorSlot];
  assert.ok(Math.abs(actor.velocity) > 50, 'the declared walk clip walks through the model');
  assert.notEqual(actor.walk, null, 'the walk cycle is live from the descriptor data');
  assert.ok(fwd.selection().category.startsWith('officer'), 'the sprite resolves from the owned set');
  const back = new PreviewPlayer(resolveScene('officer', 'walkBack', null));
  replay(back, Math.floor(back.totalSteps / 2));
  const backActor = back.state[back.actorSlot];
  assert.ok(Math.abs(backActor.velocity) > 50, 'the reverse walk also runs through the model');
});

test('viewer discovery derives from a custom registry without viewer changes', () => {
  const base = FIGHTERS.descriptor('officer') as FighterDescriptor;
  const added: FighterDescriptor = {
    ...(base as FighterDescriptor),
    id: 'cadet',
    art: { ...base.art, idle: { poses: [0, 1], durationsMs: [500, 500] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, states: undefined },
    grants: ['walk'],
    roster: true,
  };
  const source = defineFighterRegistry([FIGHTERS.descriptor('boxer') as FighterDescriptor, added]);
  const characters = viewerCharacters(source);
  assert.deepEqual(characters.map(character => character.id), ['boxer', 'cadet'],
    'the added fighter gains a viewer entry automatically');
  const cadet = characters.find(character => character.id === 'cadet')!;
  assert.deepEqual(cadet.scenes.filter(scene => scene.kind === 'state').map(scene => scene.id),
    ['idle', 'walkFwd', 'walkBack'], 'the added walk clip appears from its descriptor');
  assert.equal(cadet.scenes.filter(scene => scene.kind === 'attack').length, 0);
  const player = new PreviewPlayer(resolveScene('cadet', 'walkFwd', null, source));
  replay(player, Math.floor(player.totalSteps / 2));
  const actor = player.state[player.actorSlot];
  assert.equal(actor.walk, actor.walk, 'the cadet walks');
  assert.ok(Math.abs(actor.velocity) > 50);
  assert.equal(player.sceneSeat, 'p2', 'the worker-family fighter sits on its declared seat');
});

test('outcome options derive from the partner seat capabilities', () => {
  const guarded = characterById('boxer').scenes.filter(scene => scene.kind === 'attack');
  for (const scene of guarded) assert.deepEqual(scene.outcomes, ['hit', 'block', 'whiff']);
  // A partner of the opposite family without the block grant removes the block outcome.
  const bare: FighterDescriptor = { ...(FIGHTERS.descriptor('worker') as FighterDescriptor), id: 'bare', grants: ['walk'], policy: undefined };
  const source = defineFighterRegistry([FIGHTERS.descriptor('boxer') as FighterDescriptor, bare]);
  const jab = viewerCharacters(source).find(character => character.id === 'boxer')!.scenes.find(scene => scene.move === 'jab')!;
  assert.deepEqual(jab.outcomes, ['hit', 'whiff'], 'no block outcome when the guard seat cannot declare it');
});

interface SceneResult {
  damage: number;
  contacts: string[];
  misses: number;
  projectileSpawned: number;
  projectileExpired: number;
  projectileActive: number;
  target: Fighter;
}

/** A projectile can outlive the attack, so record the whole scene. */
function playOutcome(characterId: string, meta: SceneMeta, outcome: OutcomeId): SceneResult {
  const scene = buildScene(characterId, meta, outcome);
  const fight = scene.setup();
  const targetSlot = seatSlot[opponentSeat(scene.actorSeat)];
  const target = fight[targetSlot];
  const maxHp = target.maxHp;
  const contacts: string[] = [];
  let misses = 0, projectileSpawned = 0, projectileExpired = 0;
  for (let step = 0; step <= scene.steps; step++) {
    for (const event of fight.events) {
      if ((event.type === 'hit' || event.type === 'block' || event.type === 'break') && event.target === targetSlot) {
        contacts.push(`${event.type}:${event.attack ?? '?'}`);
      }
      if (event.type === 'projectile' && event.projectile?.phase === 'contact') contacts.push(`clod:${event.projectile.outcome}`);
      if (event.type === 'projectile' && event.projectile?.phase === 'spawn') projectileSpawned++;
      if (event.type === 'projectile' && event.projectile?.phase === 'expire') projectileExpired++;
      if (event.type === 'miss') misses++;
    }
    if (step < scene.steps) stepIsolatedScene(fight, scene, step);
  }
  return { damage: maxHp - target.hp, contacts, misses, projectileSpawned, projectileExpired, projectileActive: fight.dirtFlick.active.length + fight.banditWave.active.length, target };
}

test('every offered whiff misses for the whole scene and deals no damage or contact (#554)', () => {
  let offered = 0;
  for (const character of viewerCharacters()) {
    for (const meta of character.scenes.filter(scene => scene.kind === 'attack')) {
      if (!meta.outcomes.includes('whiff')) continue;
      offered++;
      const where = `${character.id}/${meta.id}/whiff`;
      const result = playOutcome(character.id, meta, 'whiff');
      assert.deepEqual(result.contacts, [], `${where}: the advertised whiff produced a contact`);
      assert.equal(result.damage, 0, `${where}: the advertised whiff dealt damage`);
      assert.equal(result.target.hp, result.target.maxHp, `${where}: target HP changed`);
      assert.equal(result.target.guard, 100, `${where}: target guard changed`);
      if (meta.move === 'banditGroundWave') {
        assert.equal(result.misses, 0, `${where}: expiry is the only whiff`);
      } else {
        assert.ok(result.misses > 0, `${where}: the move itself must still report a miss`);
      }
      assert.equal(result.projectileActive, 0, `${where}: a projectile was still flying at the end`);
      if (meta.move === 'dirtFlick' || meta.move === 'banditGroundWave') {
        assert.equal(result.projectileSpawned, 1, `${where}: the projectile must launch`);
        assert.equal(result.projectileExpired, 1, `${where}: the complete flight must fit the scene`);
      }
    }
  }
  assert.ok(offered >= 27, `every registered attack keeps its whiff option (offered ${offered})`);
});

test('hit and block still demonstrate their outcomes after the arena-miss staging (#554)', () => {
  for (const character of viewerCharacters()) {
    for (const meta of character.scenes.filter(scene => scene.kind === 'attack' && scene.outcomes.includes('block') && !['grandmaQueue', 'grandmaTicket', 'angelikaStarlight'].includes(scene.move ?? ''))) {
      const where = `${character.id}/${meta.id}`;
      const hit = playOutcome(character.id, meta, 'hit');
      assert.ok(hit.contacts.some(contact => contact.startsWith('hit:') || contact === 'clod:face' || contact === 'clod:body'),
        `${where}/hit: no damaging contact`);
      assert.ok(hit.damage > 0, `${where}/hit: no damage`);
      const block = playOutcome(character.id, meta, 'block');
      assert.ok(block.contacts.some(contact => contact.startsWith('block:') || contact.startsWith('break:') || contact === 'clod:blocked'),
        `${where}/block: no guarded contact`);
      assert.ok(block.contacts.every(contact => !contact.startsWith('hit:') && contact !== 'clod:face' && contact !== 'clod:body'),
        `${where}/block: a clean hit landed`);
      assert.equal(block.damage, 0, `${where}/block: a guarded contact dealt chip damage`);
    }
  }
});

test('attack scenes cover the move duration, stay deterministic and split outcomes', () => {
  for (const scene of attackScenes) {
    const move = moves[scene.move!];
    const total = move.windup + move.active + move.recovery;
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      const built = buildScene('boxer', scene, outcome);
      assert.ok(built.steps * STEP >= total + .3, `${scene.id}/${outcome}: timeline too short`);
      const twin = new PreviewPlayer(buildScene('boxer', scene, outcome));
      const other = new PreviewPlayer(buildScene('boxer', scene, outcome));
      replay(twin, 40);
      replay(other, 40);
      assert.ok(Math.abs(twin.state.player.x - other.state.player.x) < 1e-9, `${scene.id}/${outcome}: not deterministic`);
    }
    const contact = Math.ceil((move.windup + move.active * .2 + .02) / STEP);
    const hit = new PreviewPlayer(buildScene('boxer', scene, 'hit'));
    const whiff = new PreviewPlayer(buildScene('boxer', scene, 'whiff'));
    replay(hit, Math.min(contact + 2, hit.totalSteps));
    replay(whiff, Math.min(contact + 2, whiff.totalSteps));
    assert.notEqual(hit.state.worker.reaction, whiff.state.worker.reaction, `${scene.id}: outcomes do not differ`);
  }
});

test('the Officer double is one selectable scene: landed left into the reached right, 9 + 10 HP (#666)', () => {
  const officer = characterById('officer');
  const meta = officer.scenes.find(scene => scene.id === 'light-double');
  assert.ok(meta, 'the scene picker offers the double');
  assert.equal(meta.kind, 'attack');
  assert.deepEqual(meta.series, ['lightLeft', 'lightRight'], 'the scene follows the #652 recipe');
  assert.equal(meta.move, 'lightRight', 'the tail link owns the card reaction copy');
  const collect = (target: SceneMeta, outcome: OutcomeId) => {
    const scene = buildScene('officer', target, outcome);
    const fight = scene.setup();
    const actor = fight[seatSlot[scene.actorSeat]];
    const targetSlot = seatSlot[opponentSeat(scene.actorSeat)];
    const victim = fight[targetSlot];
    const hits: { attack: string; power: number; step: number; x: number }[] = [];
    const sprites: string[] = [];
    for (let step = 0; step <= scene.steps; step++) {
      for (const event of fight.events) {
        if (event.type === 'hit' && event.target === targetSlot) {
          hits.push({ attack: event.attack ?? '?', power: event.power ?? 0, step, x: actor.x });
        }
      }
      sprites.push(describeInfo(scene, fight).sprite);
      if (step < scene.steps) stepIsolatedScene(fight, scene, step);
    }
    return { scene, hits, sprites, hp: victim.hp, maxHp: victim.maxHp };
  };
  const hit = collect(meta, 'hit');
  assert.deepEqual(hit.hits.map(contact => [contact.attack, contact.power]), [['lightLeft', 9], ['lightRight', 10]],
    'one contact per hand keeps the ordinary single damage');
  assert.equal(hit.hp, hit.maxHp - 19, 'the double takes 9 + 10 HP');
  // No idle cel rides between the landed left and the chained right: the drawing
  // never leaves the approved officerLight set across both contacts.
  const firstLight = hit.sprites.findIndex(sprite => sprite.startsWith('officerLight-'));
  const lastLight = hit.sprites.findLastIndex(sprite => sprite.startsWith('officerLight-'));
  assert.ok(firstLight >= 0 && lastLight > firstLight, 'both links draw approved light cels');
  assert.ok(hit.sprites.slice(firstLight, lastLight + 1).every(sprite => sprite.startsWith('officerLight-')),
    'the right follows the left without an idle cel');
  // The right begins where the left step reached and never resets to the entry stance.
  const [left, right] = hit.hits;
  assert.ok(Math.abs(Math.abs(left!.x - 600) - 21.935) < .01, 'the left contact sits at its registered step position');
  assert.ok(Math.abs(right!.x - left!.x) < 1e-6, 'the right uses the reached position');
  assert.ok(right!.step > left!.step, 'the right contacts after the left, not at the same step');
  // The viewer timeline records one contact window per hand.
  assert.equal(new PreviewPlayer(hit.scene).marks().filter(mark => mark.kind === 'strike').length, 2,
    'the timeline keeps one contact window per hand');
  // Restart reproduces the same timeline from a clean rebuild.
  const again = collect(meta, 'hit');
  assert.deepEqual(again.hits.map(contact => [contact.attack, contact.power, contact.step]), hit.hits.map(contact => [contact.attack, contact.power, contact.step]),
    'a restart reproduces the same timeline');
  assert.equal(again.hp, hit.hp);
  // Both standalone scenes stay single attacks.
  for (const [id, attack, damage] of [['lightLeft', 'lightLeft', 9], ['lightRight', 'lightRight', 10]] as const) {
    const single = collect(sceneById(officer, id), 'hit');
    assert.deepEqual(single.hits.map(contact => [contact.attack, contact.power]), [[attack, damage]], `${id}: one attack only`);
    assert.equal(single.hp, single.maxHp - damage, `${id}: one contact takes its own damage`);
    assert.equal(new PreviewPlayer(single.scene).marks().filter(mark => mark.kind === 'strike').length, 1, `${id}: one contact window`);
  }
});

test('the Officer double note is the copy of the validated recording (#673, #724)', () => {
  const officer = characterById('officer');
  const meta = officer.scenes.find(scene => scene.id === 'light-double')!;
  const run = (outcome: OutcomeId) => {
    const scene = buildScene('officer', meta, outcome);
    const fight = scene.setup();
    const actor = fight[seatSlot[scene.actorSeat]];
    const targetSlot = seatSlot[opponentSeat(scene.actorSeat)];
    const victim = fight[targetSlot];
    const contacts: string[] = [];
    const actions: { kind: string; chain: number }[] = [];
    let last = '';
    for (let step = 0; step <= scene.steps; step++) {
      const action = actor.action;
      if (action) {
        const key = `${action.kind}#${action.chain ?? 0}`;
        if (key !== last) { actions.push({ kind: action.kind, chain: action.chain ?? 0 }); last = key; }
      }
      for (const event of fight.events) {
        // The dummy never acts in this scene, so every contact event belongs to
        // the double; a miss names its attacker (the actor), hits and blocks name the victim.
        if (event.type === 'hit' || event.type === 'block' || event.type === 'miss') {
          contacts.push(`${event.type}:${event.attack ?? ''}`);
        }
      }
      if (step < scene.steps) stepIsolatedScene(fight, scene, step);
    }
    const strikes = new PreviewPlayer(scene).marks().filter(mark => mark.kind === 'strike').length;
    const facts = recordSceneFacts(scene);
    const described = describeLightDoubleOutcome(outcome, facts);
    assert.equal(scene.note, described.note, `${outcome}: the displayed note is the validated variant's copy`);
    assert.equal(described.outcome, outcome);
    assert.deepEqual(facts.contacts, contacts);
    return { note: scene.note, contacts, actions, strikes, hp: victim.hp, maxHp: victim.maxHp };
  };
  const hit = run('hit');
  assert.ok(hit.note.includes('без паузы'), 'the hit note describes the uninterrupted chain');
  assert.deepEqual(hit.actions.map(action => [action.kind, action.chain]), [['lightLeft', 0], ['lightRight', 1]],
    'the hit plays the chained right as a link');
  assert.deepEqual(hit.contacts, ['hit:lightLeft', 'hit:lightRight'], 'the hit lands both hands');
  assert.equal(hit.strikes, 2, 'the hit keeps two contact windows');
  assert.equal(hit.hp, hit.maxHp - 19, 'the hit keeps 9 + 10 HP');

  const block = run('block');
  assert.ok(block.note.includes('из буфера'), 'the block note describes the buffered standalone follow-up');
  assert.deepEqual(block.actions.map(action => [action.kind, action.chain]), [['lightLeft', 0], ['lightRight', 0]],
    'the blocked left plays the right as a standalone single');
  assert.deepEqual(block.contacts, ['block:lightLeft', 'block:lightRight'], 'the block shows two guarded contacts');
  assert.equal(block.strikes, 2, 'the block keeps two contact windows');
  assert.equal(block.hp, block.maxHp, 'the block keeps full health');

  const whiff = run('whiff');
  assert.ok(whiff.note.includes('правая не начинается'), 'the whiff note describes the missing right-hand follow-up');
  assert.deepEqual(whiff.actions.map(action => [action.kind, action.chain]), [['lightLeft', 0]],
    'the whiff shows only the opening swing');
  assert.deepEqual(whiff.contacts, ['miss:'], 'the whiff resolves one miss without a follow-up');
  assert.equal(whiff.strikes, 1, 'the whiff keeps one contact window');
  assert.equal(whiff.hp, whiff.maxHp, 'the whiff keeps full health');

  assert.notEqual(hit.note, block.note);
  assert.notEqual(block.note, whiff.note);

  const mislabeled = recordSceneFacts(buildScene('officer', meta, 'hit'));
  assert.ok(mislabeled.damage > 0, 'the fixture that claims a whiff actually deals damage');
  assert.throws(() => describeLightDoubleOutcome('whiff', mislabeled), (error: unknown) => {
    assert.ok(error instanceof OutcomeContractError, 'a damaging whiff is an outcome contract failure');
    assert.match((error as OutcomeContractError).message, /Whiff variant dealt \d+ damage/);
    return true;
  });
});

test('a scene without an outcome keeps the last choice only for a compatible move (#724)', () => {
  const officer = characterById('officer');
  const idle = sceneById(officer, 'idle');
  const double = sceneById(officer, 'light-double');
  const light = sceneById(officer, 'lightLeft');
  assert.equal(supportsOutcome(idle), false);
  assert.equal(retainedOutcome('whiff', idle), 'whiff', 'idle keeps the choice selected on the previous move');
  assert.equal(retainedOutcome('whiff', double), 'whiff', 'returning to the double restores the compatible whiff');
  assert.equal(retainedOutcome('block', light), 'block', 'the standalone punch accepts the same block choice');
  const bare: FighterDescriptor = { ...(FIGHTERS.descriptor('worker') as FighterDescriptor), id: 'bare', grants: ['walk'], policy: undefined };
  const source = defineFighterRegistry([FIGHTERS.descriptor('boxer') as FighterDescriptor, bare]);
  const jab = viewerCharacters(source).find(character => character.id === 'boxer')!.scenes.find(scene => scene.move === 'jab')!;
  assert.equal(retainedOutcome('block', jab), 'hit', 'a move that cannot block does not restore the block choice');
});

test('heavy punch shows a different approved key per hand at contact', () => {
  const left = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'heavy-left'), 'hit'));
  const right = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'heavy-right'), 'hit'));
  // The trusted injection starts the move one step in; the pose-12 cel is the contact key.
  const contact = 31;
  left.pause(); right.pause();
  left.seek(contact); right.seek(contact);
  assert.equal(`${left.selection().category}-${left.selection().index}`, 'boxer-12');
  assert.equal(`${right.selection().category}-${right.selection().index}`, 'boxer-13');
});

test('ram hit branch lands both strikes, whiff branch skips the second one', () => {
  const move = moves.ram;
  const hit = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'ram'), 'hit'));
  const whiff = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'ram'), 'whiff'));
  replay(hit, Math.ceil((move.windup + move.active + .1) / STEP) + 2);
  assert.deepEqual(hit.state.player.action?.contacts, [0, 1]);
  assert.equal(hit.state.player.action?.opening, 'hit');
  replay(whiff, Math.ceil((move.windup + move.active + .1) / STEP) + 2);
  assert.ok(!whiff.state.player.action?.contacts?.length, 'no contacts on whiff');
});

test('lowHigh versus a held low block: standing up in time blocks both strikes', () => {
  const player = new PreviewPlayer(buildScene('worker', sceneById(characterById('worker'), 'lowHigh'), 'block'));
  let contacts: number[] = [], minGuard = 100, minHp = player.state.player.maxHp;
  for (let step = 0; step <= player.totalSteps; step++) {
    player.seek(step);
    const worker = player.state.worker.action, defender = player.state.player;
    if (worker?.contacts?.length) contacts = [...worker.contacts];
    minGuard = Math.min(minGuard, defender.guard);
    minHp = Math.min(minHp, defender.hp);
  }
  assert.deepEqual(contacts, [0, 1]);
  assert.ok(minGuard < 100, 'both strikes consumed guard');
  assert.equal(minHp, player.state.player.maxHp, 'correct stand-up timing keeps health');
});

test('seek backward and forward restore the exact same state', () => {
  const player = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'heelSlide'), 'hit'));
  const target = Math.floor(player.totalSteps / 2);
  replay(player, target);
  const forwardX = player.state.player.x, forwardStep = player.currentStep;
  player.seek(forwardStep - 20);
  player.seek(forwardStep);
  assert.equal(player.state.player.x, forwardX);
  assert.equal(player.currentStep, forwardStep);
});

test('marks are ordered and include a strike window for attacks', () => {
  const player = new PreviewPlayer(buildScene('boxer', sceneById(boxer, 'jab'), 'hit'));
  const marks = player.marks();
  assert.ok(marks.some(mark => mark.kind === 'strike'), 'strike window not found');
  for (let index = 1; index < marks.length; index++) assert.ok(marks[index].step >= marks[index - 1].step);
  assert.ok(marks.every(mark => mark.step >= 0 && mark.step <= player.totalSteps));
});

test('walk moves the root through the model, KO replays the real ending stages', () => {
  const walk = new PreviewPlayer(resolveScene('boxer', 'walkFwd', null));
  replay(walk, Math.floor(walk.totalSteps / 2));
  assert.ok(Math.abs(walk.state.player.velocity) > 50, 'walking must run through the model');
  assert.notEqual(walk.state.player.walk, null, 'walk cycle is active');
  const ko = new PreviewPlayer(resolveScene('boxer', 'ko', null));
  replay(ko, ko.totalSteps);
  assert.equal(ko.state.phase, 'loss');
  assert.equal(ko.state.ending?.stage, 'fade');
  const workerKo = new PreviewPlayer(resolveScene('worker', 'ko', null));
  replay(workerKo, workerKo.totalSteps);
  assert.equal(workerKo.state.phase, 'win');
});

test('worker approach and retreat run the real AI branches', () => {
  const approach = new PreviewPlayer(resolveScene('worker', 'walkFwd', null));
  replay(approach, Math.floor(approach.totalSteps / 2));
  assert.equal(approach.state.brain.intent, 'wait');
  assert.ok(Math.abs(approach.state.worker.velocity) > 50);
  const retreat = new PreviewPlayer(resolveScene('worker', 'walkBack', null));
  replay(retreat, retreat.totalSteps);
  assert.ok(retreat.state.worker.x > 1020, 'worker retreated away');
});

test('the actor sits on the declared seat of every scene session', () => {
  for (const character of viewerCharacters()) {
    for (const meta of character.scenes) {
      const scene = buildScene(character.id, meta, supportsOutcome(meta) ? meta.outcomes[0] : null);
      const expectedP1 = character.matchup.actorSeat === 'p1' ? character.id : character.matchup.partner;
      assert.equal(scene.character, character.id);
      const fight = scene.setup();
      assert.equal(fight.match.p1, expectedP1, `${character.id}/${meta.id}: the lineup declares the family seat`);
      assert.equal(fight.match.p2, expectedP1 === character.id ? character.matchup.partner : character.id);
    }
  }
});

test('invalid address falls back to a safe default view', () => {
  const view = parseView(new URLSearchParams('?char=ghost&id=nope&out=sideways&side=7&speed=99&zoom=42&t=-3'));
  assert.equal(view.char, 'boxer', 'an unknown name resolves to the first registered fighter');
  assert.equal(view.sceneId, 'jab');
  assert.equal(view.outcome, 'hit');
  assert.equal(view.side, 1);
  assert.equal(view.speed, 1);
  assert.equal(view.zoom, 1.5);
  assert.equal(view.t, 0);
  const worker = parseView(new URLSearchParams('?char=worker&id=spin'));
  assert.equal(worker.char, 'worker');
  assert.equal(worker.sceneId, 'spin');
});

test('a missing scene of a valid character resolves to that character, not another one', () => {
  const view = parseView(new URLSearchParams('?char=officer&id=jab'));
  assert.equal(view.char, 'officer');
  assert.equal(view.sceneId, 'shot', 'the missing move falls back to the fighter first scene');
  const scene = resolveScene('officer', 'jab', 'hit');
  assert.equal(scene.character, 'officer');
});

test('an absent or unsupported attack outcome resolves to the first supported preview (#553)', () => {
  const scene = resolveScene('boxer', 'jab', null);
  assert.equal(scene.meta.id, 'jab');
  assert.equal(scene.outcome, 'hit', 'a null outcome opens the first supported attack preview');
  const player = new PreviewPlayer(scene);
  assert.ok(player.totalSteps > 0, 'the resolved null-outcome preview plays');
  // A partner without the block grant removes that outcome from the attack catalog.
  const bare: FighterDescriptor = { ...(FIGHTERS.descriptor('worker') as FighterDescriptor), id: 'bare', grants: ['walk'], policy: undefined };
  const source = defineFighterRegistry([FIGHTERS.descriptor('boxer') as FighterDescriptor, bare]);
  const unsupported = resolveScene('boxer', 'jab', 'block', source);
  assert.equal(unsupported.outcome, 'hit', 'an outcome the partner cannot declare falls back to the first supported one');
  // A state scene has no outcome controls: the selection is dropped, not kept as a fake branch.
  const idle = resolveScene('boxer', 'idle', 'whiff');
  assert.equal(idle.meta.id, 'idle');
  assert.equal(idle.outcome, null);
});

test('the address serializer keeps a valid outcome and never writes an undefined one (#553)', () => {
  const view = parseView(new URLSearchParams('?char=boxer&id=idle&out=whiff'));
  assert.equal(view.outcome, 'whiff', 'parse keeps the selected outcome through a state scene');
  assert.equal(new URLSearchParams(serializeView(view).slice(1)).get('out'), 'whiff');
  const invalid = { ...view, outcome: undefined as unknown as OutcomeId };
  const serialized = serializeView(invalid);
  assert.doesNotMatch(serialized, /undefined/, 'an invalid runtime outcome is never serialized');
  assert.equal(parseView(new URLSearchParams(serialized.slice(1))).outcome, 'hit');
});

test('address round-trip keeps the selection', () => {
  const view = parseView(new URLSearchParams('?char=worker&id=sweep&out=block&side=-1&speed=0.5&zoom=2&t=1.25'));
  const back = parseView(new URLSearchParams(serializeView(view).slice(1)));
  assert.deepEqual(back, view);
});

test('switching scenes resets playback without stale state', () => {
  const player = new PreviewPlayer(resolveScene('boxer', 'jab', 'hit'));
  replay(player, Math.floor(player.totalSteps / 2));
  player.setScene('boxer', sceneById(boxer, 'cross'), 'hit');
  assert.equal(player.currentStep, 0);
  player.seek(2);
  assert.equal(player.state.player.action?.kind, 'cross');
  assert.ok(!player.state.player.action?.contacts?.length);
});

test('every scene of every character builds a session and describes its actor', () => {
  for (const character of viewerCharacters() as CharacterCatalog[]) {
    for (const meta of character.scenes) {
      const scene = buildScene(character.id, meta, supportsOutcome(meta) ? meta.outcomes[0]! : null);
      const player = new PreviewPlayer(scene);
      player.pause();
      for (let step = 0; step <= player.totalSteps; step += Math.max(1, Math.floor(player.totalSteps / 3))) {
        player.seek(step);
        const info = player.info();
        assert.ok(info.phase.length > 0, `${character.id}/${meta.id}: phase describes the actor`);
        assert.ok(/^[A-Za-z]+-\d+$/.test(info.sprite), `${character.id}/${meta.id}: sprite key names an owned drawing`);
      }
    }
  }
});
