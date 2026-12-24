import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ARENAS, ArenaDescriptorError, ArenaUnavailableError, DEFAULT_ARENA_ID, UnknownArenaError,
  arenaAvailableIn, defaultArena, defineArenaRegistry, type ArenaDescriptor,
} from '../src/fight/arenas.ts';
import { arenaImageUrl, arenaName, arenaThumbnailUrl, publicAssetUrl } from '../src/fight/presentation.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, replayArenaId, serializeFightReplay } from '../src/fight/replay.ts';
import { FightSession } from '../src/fight/session.ts';
import { fightReplayFinal } from '../src/fight/replay.ts';
import { currentRulesIdentity } from '../src/fight/rules-identity.ts';
import { i18n } from '../src/i18n/index.ts';
import type { CharacterId, DirectionFrame } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { encounterArena, fightArena, stageArena, stageById, temporaryEncounter, type Stage } from '../src/game/route.ts';
import { createFlowState, reduceFlow, type VersusScreen } from '../src/game/flow.ts';
import { createVersusMatch, reduceVersusMatch, resolveVersusMatchup } from '../src/game/versus-match.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import {
  FIXTURE_ALLEY_ID, FIXTURE_YARD_ID, fixtureArenaDescriptors, fixtureArenas, installProofArenaNames,
} from './arena-fixtures.ts';

const descriptor = (overrides: Partial<ArenaDescriptor> & Pick<ArenaDescriptor, 'id'>): ArenaDescriptor => ({
  name: { key: overrides.id },
  image: `art/fight/${overrides.id}.webp`,
  thumbnail: `art/fight/${overrides.id}-thumb.webp`,
  availability: { modes: ['story', 'standalone', 'practice'] },
  ...overrides,
});

test('the shipped catalog declares the courtyard default, precinct office, shopfront, underpass, mfc-queue, dressing-room and mfc-manager-office with approved art and availability', () => {
  assert.equal(DEFAULT_ARENA_ID, 'courtyard');
  assert.deepEqual(ARENAS.ids, ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office']);
  assert.equal(new Set(ARENAS.ids).size, ARENAS.ids.length);
  const courtyard = defaultArena();
  assert.equal(ARENAS.resolve().id, DEFAULT_ARENA_ID);
  assert.equal(ARENAS.resolve('courtyard'), courtyard);
  assert.deepEqual(ARENAS.descriptor('courtyard'), courtyard);
  assert.equal(courtyard.image, 'art/fight/arena.webp');
  assert.equal(courtyard.thumbnail, 'art/fight/arena-thumb.webp');
  assert.deepEqual(courtyard.availability.modes, ['story', 'versus', 'standalone', 'practice']);
  assert.deepEqual(courtyard.availability.versusControllers, ['human', 'ai']);
  assert.deepEqual(courtyard.extras, ['warm-glow', 'motes']);
  assert.ok(Object.isFrozen(courtyard) && Object.isFrozen(courtyard.availability) && Object.isFrozen(courtyard.extras));
  assert.equal(arenaName('courtyard'), 'Двор у участкового');
  assert.equal(arenaImageUrl('courtyard'), publicAssetUrl('art/fight/arena.webp'));
  assert.equal(arenaThumbnailUrl('courtyard'), publicAssetUrl('art/fight/arena-thumb.webp'));

  const office = ARENAS.resolve('precinct-office');
  assert.equal(ARENAS.descriptor('precinct-office'), office);
  assert.equal(office.image, 'art/fight/precinct-office.webp');
  assert.equal(office.thumbnail, 'art/fight/precinct-office-thumb.webp');
  assert.deepEqual(office.availability.modes, ['story', 'versus']);
  assert.deepEqual(office.availability.versusControllers, ['human', 'ai']);
  assert.equal(office.extras, undefined, 'the office draws only the shared layers, never the courtyard extras');
  assert.ok(Object.isFrozen(office) && Object.isFrozen(office.availability));
  assert.equal(arenaName('precinct-office'), 'Кабинет участкового');
  assert.equal(i18n.t('hud:arenas.precinct-office', { lng: 'en' }), "Officer's Office");
  assert.equal(arenaImageUrl('precinct-office'), publicAssetUrl('art/fight/precinct-office.webp'));
  assert.equal(arenaThumbnailUrl('precinct-office'), publicAssetUrl('art/fight/precinct-office-thumb.webp'));

  const shopfront = ARENAS.resolve('shopfront');
  assert.equal(ARENAS.descriptor('shopfront'), shopfront);
  assert.equal(shopfront.image, 'art/fight/shopfront.webp');
  assert.equal(shopfront.thumbnail, 'art/fight/shopfront-thumb.webp');
  assert.deepEqual(shopfront.availability.modes, ['story', 'versus']);
  assert.deepEqual(shopfront.availability.versusControllers, ['human', 'ai']);
  assert.equal(shopfront.extras, undefined, 'the shopfront draws only the shared layers, never the courtyard extras');
  assert.ok(Object.isFrozen(shopfront) && Object.isFrozen(shopfront.availability));
  assert.equal(arenaName('shopfront'), 'У магазина');
  assert.equal(i18n.t('hud:arenas.shopfront', { lng: 'en' }), 'Outside the Shop');
  assert.equal(arenaImageUrl('shopfront'), publicAssetUrl('art/fight/shopfront.webp'));
  assert.equal(arenaThumbnailUrl('shopfront'), publicAssetUrl('art/fight/shopfront-thumb.webp'));

  const underpass = ARENAS.resolve('underpass');
  assert.equal(ARENAS.descriptor('underpass'), underpass);
  assert.equal(underpass.image, 'art/fight/underpass.webp');
  assert.equal(underpass.thumbnail, 'art/fight/underpass-thumb.webp');
  assert.deepEqual(underpass.availability.modes, ['story', 'versus']);
  assert.deepEqual(underpass.availability.versusControllers, ['human', 'ai']);
  assert.equal(underpass.extras, undefined, 'the underpass draws only the shared layers, never the courtyard extras');
  assert.ok(Object.isFrozen(underpass) && Object.isFrozen(underpass.availability));
  assert.equal(arenaName('underpass'), 'Подземный переход');
  assert.equal(i18n.t('hud:arenas.underpass', { lng: 'en' }), 'Underpass');
  assert.equal(arenaImageUrl('underpass'), publicAssetUrl('art/fight/underpass.webp'));
  assert.equal(arenaThumbnailUrl('underpass'), publicAssetUrl('art/fight/underpass-thumb.webp'));

  const mfcQueue = ARENAS.resolve('mfc-queue');
  assert.equal(ARENAS.descriptor('mfc-queue'), mfcQueue);
  assert.equal(mfcQueue.image, 'art/fight/mfc-queue.webp');
  assert.equal(mfcQueue.thumbnail, 'art/fight/mfc-queue-thumb.webp');
  assert.deepEqual(mfcQueue.availability.modes, ['story', 'versus']);
  assert.deepEqual(mfcQueue.availability.versusControllers, ['human', 'ai']);
  assert.equal(mfcQueue.extras, undefined, 'the public-services queue draws only the shared layers, never the courtyard extras');
  assert.ok(Object.isFrozen(mfcQueue) && Object.isFrozen(mfcQueue.availability));
  assert.equal(arenaName('mfc-queue'), 'Очередь в МФЦ');
  assert.equal(i18n.t('hud:arenas.mfc-queue', { lng: 'en' }), 'Public Services Center Queue');
  assert.equal(arenaImageUrl('mfc-queue'), publicAssetUrl('art/fight/mfc-queue.webp'));
  assert.equal(arenaThumbnailUrl('mfc-queue'), publicAssetUrl('art/fight/mfc-queue-thumb.webp'));

  const dressingRoom = ARENAS.resolve('dressing-room');
  assert.equal(ARENAS.descriptor('dressing-room'), dressingRoom);
  assert.equal(dressingRoom.image, 'art/fight/dressing-room.webp');
  assert.equal(dressingRoom.thumbnail, 'art/fight/dressing-room-thumb.webp');
  assert.deepEqual(dressingRoom.availability.modes, ['story', 'versus']);
  assert.deepEqual(dressingRoom.availability.versusControllers, ['human', 'ai']);
  assert.equal(dressingRoom.extras, undefined, 'the dressing room draws only the shared layers, never the courtyard extras');
  assert.ok(Object.isFrozen(dressingRoom) && Object.isFrozen(dressingRoom.availability));
  assert.equal(arenaName('dressing-room'), 'Гримёрная Анжелики');
  assert.equal(i18n.t('hud:arenas.dressing-room', { lng: 'en' }), "Angelika's Dressing Room");
  assert.equal(arenaImageUrl('dressing-room'), publicAssetUrl('art/fight/dressing-room.webp'));
  assert.equal(arenaThumbnailUrl('dressing-room'), publicAssetUrl('art/fight/dressing-room-thumb.webp'));

  const managerOffice = ARENAS.resolve('mfc-manager-office');
  assert.equal(ARENAS.descriptor('mfc-manager-office'), managerOffice);
  assert.equal(managerOffice.image, 'art/fight/mfc-manager-office.webp');
  assert.equal(managerOffice.thumbnail, 'art/fight/mfc-manager-office-thumb.webp');
  assert.deepEqual(managerOffice.availability.modes, ['story', 'versus']);
  assert.deepEqual(managerOffice.availability.versusControllers, ['human', 'ai']);
  assert.equal(managerOffice.extras, undefined, "the manager's office draws only the shared layers, never the courtyard extras");
  assert.ok(Object.isFrozen(managerOffice) && Object.isFrozen(managerOffice.availability));
  assert.equal(arenaName('mfc-manager-office'), 'Кабинет начальника МФЦ');
  assert.equal(i18n.t('hud:arenas.mfc-manager-office', { lng: 'en' }), "Manager's Office");
  assert.equal(arenaImageUrl('mfc-manager-office'), publicAssetUrl('art/fight/mfc-manager-office.webp'));
  assert.equal(arenaThumbnailUrl('mfc-manager-office'), publicAssetUrl('art/fight/mfc-manager-office-thumb.webp'));

  // Story and both Versus controllers see the office, shopfront, underpass, queue, dressing room and manager's office; solo modes keep the courtyard default.
  assert.deepEqual(ARENAS.availableIn('story').map(entry => entry.id), ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office']);
  for (const controller of ['human', 'ai'] as const) {
    assert.deepEqual(ARENAS.availableIn('versus', controller).map(entry => entry.id), ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office']);
    assert.equal(ARENAS.resolveFor('versus', 'precinct-office', controller).id, 'precinct-office');
    assert.equal(ARENAS.resolveFor('versus', 'shopfront', controller).id, 'shopfront');
    assert.equal(ARENAS.resolveFor('versus', 'underpass', controller).id, 'underpass');
    assert.equal(ARENAS.resolveFor('versus', 'mfc-queue', controller).id, 'mfc-queue');
    assert.equal(ARENAS.resolveFor('versus', 'dressing-room', controller).id, 'dressing-room');
    assert.equal(ARENAS.resolveFor('versus', 'mfc-manager-office', controller).id, 'mfc-manager-office');
  }
  assert.deepEqual(ARENAS.availableIn('practice').map(entry => entry.id), ['courtyard']);
  assert.deepEqual(ARENAS.availableIn('standalone').map(entry => entry.id), ['courtyard']);
  assert.equal(ARENAS.resolveFor('story', 'precinct-office').id, 'precinct-office');
  assert.equal(ARENAS.resolveFor('story', 'shopfront').id, 'shopfront');
  assert.equal(ARENAS.resolveFor('story', 'underpass').id, 'underpass');
  assert.equal(ARENAS.resolveFor('story', 'mfc-queue').id, 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', 'dressing-room').id, 'dressing-room');
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');
  for (const id of ['precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office'] as const) {
    assert.throws(() => ARENAS.resolveFor('practice', id), ArenaUnavailableError);
    assert.throws(() => ARENAS.resolveFor('standalone', id), ArenaUnavailableError);
  }
});

test('the courtyard entry uses the approved film-matched plate and thumbnail across every default consumer', () => {
  const runtimeArt = (file: string): Buffer => readFileSync(new URL(`../public/art/fight/${file}`, import.meta.url));
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const plate = runtimeArt('arena.webp');
  const thumbnail = runtimeArt('arena-thumb.webp');
  assert.equal(plate.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(plate.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(thumbnail.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(thumbnail.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(sha256(plate), '91764d476397806e65fea4c798772d87fae6f7fd218a5a26c0e36afb770421e2');
  assert.equal(plate.length, 602602);
  assert.equal(sha256(thumbnail), '321eb49affda5ffb21638b30ac3685dcfe78304576ddf7a88af921a5741d3ab8');
  assert.equal(thumbnail.length, 71872);

  assert.deepEqual(ARENAS.ids.filter(id => id === 'courtyard'), ['courtyard'], 'the catalog keeps one courtyard');
  const courtyard = defaultArena();
  assert.equal(courtyard.id, 'courtyard');
  assert.equal(courtyard.image, 'art/fight/arena.webp');
  assert.equal(courtyard.thumbnail, 'art/fight/arena-thumb.webp');
  assert.equal(ARENAS.resolveFor('story', 'courtyard'), courtyard);
  assert.equal(ARENAS.resolveFor('standalone'), courtyard);
  assert.equal(ARENAS.resolveFor('practice'), courtyard);
  for (const controller of ['human', 'ai'] as const) {
    assert.equal(ARENAS.resolveFor('versus', 'courtyard', controller), courtyard);
  }

  const worker = stageById('worker');
  assert.deepEqual(worker.encounter, { kind: 'fight', opponent: 'Рабочий', character: 'worker', arena: 'courtyard' });
  assert.equal(stageArena(worker), courtyard.id);
  assert.equal(fightArena('worker'), courtyard.id);
  assert.equal(ARENAS.resolveFor('story', fightArena('worker')).image, courtyard.image);
  assert.equal(arenaImageUrl(fightArena('worker')), publicAssetUrl(courtyard.image));

  const lineups: readonly { p1: CharacterId; p2: CharacterId }[] = [
    { p1: 'boxer', p2: 'worker' },
    { p1: 'worker', p2: 'officer' },
    { p1: 'officer', p2: 'boxer' },
  ];
  for (const controller of ['human', 'ai'] as const) {
    for (const lineup of lineups) {
      const matchup = resolveVersusMatchup({ lineup, p2Controller: controller, fighters: FIGHTERS, arena: courtyard.id });
      assert.equal(matchup.arena, courtyard.id);
      assert.equal(ARENAS.descriptor(matchup.arena).image, courtyard.image);
    }
  }
});

test('the underpass entry uses the approved Slider story handoff plate and thumbnail and serves every registered lineup', () => {
  const runtimeArt = (file: string): Buffer => readFileSync(new URL(`../public/art/fight/${file}`, import.meta.url));
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const plate = runtimeArt('underpass.webp');
  const thumbnail = runtimeArt('underpass-thumb.webp');
  assert.equal(plate.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(plate.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(thumbnail.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(thumbnail.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(sha256(plate), '3a4d9cd11ac142e9c53a36043ddda9912b2717aa70e20ba7faa71110ba0b0575');
  assert.equal(plate.length, 615066);
  assert.equal(sha256(thumbnail), 'bbb645223b0e1d1e925f2eb9a20197d0d325fce7590c902db434960e84c5cef3');
  assert.equal(thumbnail.length, 64070);

  const underpass = ARENAS.resolveFor('story', 'underpass');
  assert.equal(underpass.id, 'underpass');
  assert.equal(underpass.image, 'art/fight/underpass.webp');
  assert.equal(underpass.thumbnail, 'art/fight/underpass-thumb.webp');
  for (const controller of ['human', 'ai'] as const) {
    for (const p1 of FIGHTERS.ids) {
      for (const p2 of FIGHTERS.ids) {
        const matchup = resolveVersusMatchup({ lineup: { p1, p2 }, p2Controller: controller, fighters: FIGHTERS, arena: underpass.id });
        assert.equal(matchup.arena, underpass.id);
        assert.equal(ARENAS.descriptor(matchup.arena).image, underpass.image);
      }
    }
  }

  const slider = stageById('slider');
  assert.deepEqual(slider.encounter, {
    kind: 'fight',
    opponent: 'Неформал',
    character: 'slider',
    arena: 'underpass',
  });
  assert.equal(slider.next, 'service');
  assert.equal(temporaryEncounter(slider), false);
  assert.equal(stageArena(slider), 'underpass');
  assert.equal(encounterArena(slider.encounter!), 'underpass');
  assert.equal(fightArena('slider'), 'underpass');
  assert.equal(ARENAS.resolveFor('story', fightArena('slider')).image, underpass.image);
  assert.equal(arenaImageUrl(fightArena('slider')), publicAssetUrl(underpass.image));

  // A future real fight upgrade keeps the authored route arena without a second selection rule.
  const upgraded: Stage = {
    id: 'slider',
    scene: 'slider',
    encounter: { kind: 'fight', opponent: 'Участковый', character: 'officer', arena: fightArena('slider') },
    next: 'service',
  };
  assert.equal(stageArena(upgraded), 'underpass');
  assert.equal(ARENAS.resolveFor('story', stageArena(upgraded)!).image, underpass.image);
});

test('the mfc-queue entry uses the approved public-services queue handoff plate and thumbnail and serves every registered lineup', () => {
  const runtimeArt = (file: string): Buffer => readFileSync(new URL(`../public/art/fight/${file}`, import.meta.url));
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const plate = runtimeArt('mfc-queue.webp');
  const thumbnail = runtimeArt('mfc-queue-thumb.webp');
  assert.equal(plate.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(plate.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(thumbnail.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(thumbnail.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(sha256(plate), 'abc4ea0b3199189edccba8c52edc94dd9c514b41c80990463dd980226a41222e');
  assert.equal(plate.length, 516062);
  assert.equal(sha256(thumbnail), '50ba6c0f72e67d9d6c1fc28f3b29d6397d0696e91399a12fd49cf0b185840c0c');
  assert.equal(thumbnail.length, 51970);

  const mfcQueue = ARENAS.resolveFor('story', 'mfc-queue');
  assert.equal(mfcQueue.id, 'mfc-queue');
  assert.equal(mfcQueue.image, 'art/fight/mfc-queue.webp');
  assert.equal(mfcQueue.thumbnail, 'art/fight/mfc-queue-thumb.webp');
  for (const controller of ['human', 'ai'] as const) {
    for (const p1 of FIGHTERS.ids) {
      for (const p2 of FIGHTERS.ids) {
        const matchup = resolveVersusMatchup({ lineup: { p1, p2 }, p2Controller: controller, fighters: FIGHTERS, arena: mfcQueue.id });
        assert.equal(matchup.arena, mfcQueue.id);
        assert.equal(ARENAS.descriptor(matchup.arena).image, mfcQueue.image);
      }
    }
  }

  const queue = stageById('queue');
  assert.deepEqual(queue.encounter, {
    kind: 'fight',
    opponent: 'Бабка',
    character: 'story-dummy',
    temporary: true,
    arena: 'mfc-queue',
  });
  assert.equal(queue.next, 'bandit');
  assert.equal(temporaryEncounter(queue), true);
  assert.equal(stageArena(queue), 'mfc-queue');
  assert.equal(encounterArena(queue.encounter!), 'mfc-queue');
  assert.equal(fightArena('queue'), 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', fightArena('queue')).image, mfcQueue.image);
  assert.equal(arenaImageUrl(fightArena('queue')), publicAssetUrl(mfcQueue.image));

  // A future real fight upgrade keeps the authored route arena without a second selection rule.
  const upgraded: Stage = {
    id: 'queue',
    scene: 'queue',
    encounter: { kind: 'fight', opponent: 'Участковый', character: 'officer', arena: fightArena('queue') },
    next: 'bandit',
  };
  assert.equal(stageArena(upgraded), 'mfc-queue');
  assert.equal(ARENAS.resolveFor('story', stageArena(upgraded)!).image, mfcQueue.image);
});

test("the mfc-manager-office entry uses the approved manager's office handoff plate and thumbnail and serves every registered lineup", () => {
  const runtimeArt = (file: string): Buffer => readFileSync(new URL(`../public/art/fight/${file}`, import.meta.url));
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const plate = runtimeArt('mfc-manager-office.webp');
  const thumbnail = runtimeArt('mfc-manager-office-thumb.webp');
  assert.equal(plate.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(plate.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(thumbnail.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(thumbnail.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(sha256(plate), '0e7dfeaa04a314dad7d9b59ed7a77201a28b9f5c176f046b06a8aaaa3c9b73b3');
  assert.equal(plate.length, 589862);
  assert.equal(sha256(thumbnail), 'acf01f8876a4adf34f0fb8cb579ac76c3afe308083d9fa3556452b9ab6231033');
  assert.equal(thumbnail.length, 51880);

  const managerOffice = ARENAS.resolveFor('story', 'mfc-manager-office');
  assert.equal(managerOffice.id, 'mfc-manager-office');
  assert.equal(managerOffice.image, 'art/fight/mfc-manager-office.webp');
  assert.equal(managerOffice.thumbnail, 'art/fight/mfc-manager-office-thumb.webp');
  for (const controller of ['human', 'ai'] as const) {
    for (const p1 of FIGHTERS.ids) {
      for (const p2 of FIGHTERS.ids) {
        const matchup = resolveVersusMatchup({ lineup: { p1, p2 }, p2Controller: controller, fighters: FIGHTERS, arena: managerOffice.id });
        assert.equal(matchup.arena, managerOffice.id);
        assert.equal(ARENAS.descriptor(matchup.arena).image, managerOffice.image);
      }
    }
  }

  const bandit = stageById('bandit');
  assert.deepEqual(bandit.encounter, {
    kind: 'fight',
    opponent: 'Бандит',
    character: 'bandit',
    arena: 'mfc-manager-office',
  });
  assert.equal(bandit.next, 'epilogue');
  assert.equal(temporaryEncounter(bandit), false, 'the Bandit chapter is a real fight (#1042)');
  assert.equal(stageArena(bandit), 'mfc-manager-office');
  assert.equal(encounterArena(bandit.encounter!), 'mfc-manager-office');
  assert.equal(fightArena('bandit'), 'mfc-manager-office');
  assert.equal(ARENAS.resolveFor('story', fightArena('bandit')).image, managerOffice.image);
  assert.equal(arenaImageUrl(fightArena('bandit')), publicAssetUrl(managerOffice.image));

  // A future real fight upgrade keeps the authored route arena without a second selection rule.
  const upgraded: Stage = {
    id: 'bandit',
    scene: 'bandit',
    encounter: { kind: 'fight', opponent: 'Участковый', character: 'officer', arena: fightArena('bandit') },
    next: 'epilogue',
  };
  assert.equal(stageArena(upgraded), 'mfc-manager-office');
  assert.equal(ARENAS.resolveFor('story', stageArena(upgraded)!).image, managerOffice.image);
});

test('the catalog rejects duplicate ids and malformed descriptors', () => {
  assert.throws(() => defineArenaRegistry([descriptor({ id: 'yard' }), descriptor({ id: 'yard' })]), ArenaDescriptorError);
  const invalid: Array<[string, ArenaDescriptor]> = [
    ['bad id', descriptor({ id: 'Bad ID' })],
    ['missing name', descriptor({ id: 'yard', name: { key: '' } })],
    ['leading slash path', descriptor({ id: 'yard', image: '/art/fight/yard.webp' })],
    ['parent traversal', descriptor({ id: 'yard', thumbnail: '../yard.webp' })],
    ['versus without controllers', descriptor({ id: 'yard', availability: { modes: ['versus'] } })],
    ['controllers outside versus', descriptor({ id: 'yard', availability: { modes: ['story'], versusControllers: ['human'] } })],
    ['unknown mode', descriptor({ id: 'yard', availability: { modes: ['arcade' as 'story'] } })],
    ['duplicate extras', descriptor({ id: 'yard', extras: ['motes', 'motes'] })],
  ];
  for (const [name, value] of invalid) assert.throws(() => defineArenaRegistry([value]), ArenaDescriptorError, name);
});

test('two fixture entries resolve through one catalog and expose distinct art paths', () => {
  const catalog = fixtureArenas();
  assert.deepEqual(catalog.ids, [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID]);
  assert.equal(catalog.resolve(FIXTURE_YARD_ID).image, 'tests/fixtures/art/fixture-yard.png');
  assert.equal(catalog.resolve(FIXTURE_ALLEY_ID).image, 'tests/fixtures/art/fixture-alley.png');
  assert.notEqual(catalog.resolve(FIXTURE_YARD_ID).image, catalog.resolve(FIXTURE_ALLEY_ID).image);
  assert.notEqual(catalog.resolve(FIXTURE_YARD_ID).thumbnail, catalog.resolve(FIXTURE_ALLEY_ID).thumbnail);
  assert.deepEqual(catalog.availableIn('story').map(entry => entry.id), [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID]);
  assert.deepEqual(catalog.availableIn('versus', 'ai').map(entry => entry.id), [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID]);
  assert.equal(catalog.resolveFor('versus', FIXTURE_ALLEY_ID, 'human').id, FIXTURE_ALLEY_ID);
  installProofArenaNames();
  const ru = arenaName(FIXTURE_YARD_ID, catalog), en = arenaName(FIXTURE_ALLEY_ID, catalog);
  assert.notEqual(ru, FIXTURE_YARD_ID);
  assert.notEqual(en, FIXTURE_ALLEY_ID);
  assert.equal(arenaImageUrl(FIXTURE_YARD_ID, catalog), publicAssetUrl('tests/fixtures/art/fixture-yard.png'));
  assert.equal(arenaThumbnailUrl(FIXTURE_ALLEY_ID, catalog), publicAssetUrl('tests/fixtures/art/fixture-alley-thumb.png'));
});

test('shared validation is distinct from mode eligibility and lists filter by mode and controller', () => {
  const storyOnly = descriptor({ id: 'story-only', availability: { modes: ['story'] } });
  const humanOnly = descriptor({
    id: 'human-only',
    availability: { modes: ['story', 'versus'], versusControllers: ['human'] },
  });
  const cpuOnly = descriptor({
    id: 'cpu-only',
    availability: { modes: ['versus', 'practice'], versusControllers: ['ai'] },
  });
  const everywhere = descriptor({ id: 'everywhere', availability: { modes: ['story', 'versus', 'standalone', 'practice'], versusControllers: ['human', 'ai'] } });
  const catalog = defineArenaRegistry([storyOnly, humanOnly, cpuOnly, everywhere]);

  // Existence is answered for every declared entry regardless of consumer mode.
  assert.equal(catalog.resolve('cpu-only').id, 'cpu-only');
  assert.equal(catalog.has('missing'), false);
  assert.throws(() => catalog.resolve('missing'), UnknownArenaError);
  assert.throws(() => catalog.descriptor('missing'), UnknownArenaError);

  assert.deepEqual(catalog.availableIn('story').map(a => a.id), ['story-only', 'human-only', 'everywhere']);
  assert.deepEqual(catalog.availableIn('practice').map(a => a.id), ['cpu-only', 'everywhere']);
  assert.deepEqual(catalog.availableIn('standalone').map(a => a.id), ['everywhere']);
  assert.deepEqual(catalog.availableIn('versus', 'human').map(a => a.id), ['human-only', 'everywhere']);
  assert.deepEqual(catalog.availableIn('versus', 'ai').map(a => a.id), ['cpu-only', 'everywhere']);
  assert.equal(arenaAvailableIn(catalog.resolve('human-only'), 'versus', 'human'), true);
  assert.equal(arenaAvailableIn(catalog.resolve('human-only'), 'versus', 'ai'), false);

  assert.throws(() => catalog.resolveFor('practice', 'human-only'), ArenaUnavailableError);
  assert.throws(() => catalog.resolveFor('versus', 'story-only', 'human'), ArenaUnavailableError);
  assert.throws(() => catalog.resolveFor('versus', 'human-only', 'ai'), ArenaUnavailableError);
  assert.equal(catalog.resolveFor('versus', 'human-only', 'human').id, 'human-only');
  assert.equal(catalog.resolveFor('practice', 'cpu-only').id, 'cpu-only');
});

test('story looks up the authored arena on every real fight, including the one remaining temporary encounter', () => {
  const expected: Record<string, string | null> = {
    prologue: null,
    worker: 'courtyard',
    precinct: 'precinct-office',
    animator: 'shopfront',
    slider: 'underpass',
    service: 'dressing-room',
    queue: 'mfc-queue',
    bandit: 'mfc-manager-office',
    epilogue: null,
  };
  for (const [id, arena] of Object.entries(expected)) {
    const stage = stageById(id as Parameters<typeof stageById>[0]);
    assert.equal(stageArena(stage), arena, `${id} arena`);
    if (arena) {
      assert.equal(encounterArena(stage.encounter!), arena);
      assert.equal(fightArena(id as Parameters<typeof fightArena>[0]), arena);
      assert.equal(ARENAS.resolveFor('story', fightArena(id as Parameters<typeof fightArena>[0])).id, arena);
    } else {
      assert.equal(stage.encounter, null);
    }
  }
  assert.equal(stageById('animator').next, 'slider');
  assert.equal(stageById('slider').next, 'service');
  assert.equal(stageById('service').next, 'queue');
  assert.equal(stageById('queue').next, 'bandit');
  assert.equal(stageById('bandit').next, 'epilogue');
  {
    const stage = stageById('queue');
    assert.equal(stage.encounter?.kind, 'fight');
    assert.equal(stage.encounter?.character, 'story-dummy');
    assert.equal(temporaryEncounter(stage), true);
  }
  assert.equal(stageById('bandit').encounter?.kind, 'fight');
  assert.equal(stageById('bandit').encounter?.character, 'bandit', 'the bandit chapter is a real fight (#1042)');
  assert.equal(temporaryEncounter(stageById('bandit')), false);
  assert.equal(stageById('service').encounter?.kind, 'fight');
  assert.equal(stageById('service').encounter?.character, 'angelika', 'the service chapter is a real fight (#1090)');
  assert.equal(temporaryEncounter(stageById('service')), false);
  assert.equal(stageById('animator').encounter?.kind, 'fight');
  assert.equal(stageById('animator').encounter?.character, 'animator', 'the Animator chapter is a real fight (#858)');
  assert.equal(temporaryEncounter(stageById('animator')), false);
  assert.equal(stageById('slider').encounter?.kind, 'fight');
  assert.equal(stageById('slider').encounter?.character, 'slider', 'the Slider chapter is a real fight (#943)');
  assert.equal(temporaryEncounter(stageById('slider')), false);
  assert.equal(temporaryEncounter(stageById('worker')), false);
  assert.equal(temporaryEncounter(stageById('precinct')), false);
  // A fixture encounter keeps its own arena and narrative fields.
  const fixtureStage: Stage = {
    id: 'animator',
    scene: 'animator',
    encounter: { kind: 'fight', opponent: 'Разведчик', character: 'scout', arena: FIXTURE_ALLEY_ID },
    next: 'slider',
  };
  assert.equal(stageArena(fixtureStage), FIXTURE_ALLEY_ID);
  assert.equal(encounterArena(fixtureStage.encounter!), FIXTURE_ALLEY_ID);
  assert.equal(temporaryEncounter(fixtureStage), false);
  assert.throws(() => fightArena('prologue'), /no encounter arena/);
});

test('versus accepts an arena independent of lineup and controller and rejects unknown or unavailable ids', () => {
  const catalog = fixtureArenas();
  for (const controller of ['human', 'ai'] as const) {
    for (const lineup of [
      { p1: 'boxer', p2: 'worker' },
      { p1: 'officer', p2: 'officer' },
      { p1: 'worker', p2: 'boxer' },
    ]) {
      const matchup = resolveVersusMatchup({ lineup, p2Controller: controller, fighters: FIGHTERS, arena: FIXTURE_ALLEY_ID, arenas: catalog });
      assert.equal(matchup.arena, FIXTURE_ALLEY_ID);
      assert.equal(matchup.arenas, catalog);
      assert.equal(matchup.p2Controller, controller);
      assert.deepEqual(createVersusMatch(matchup).arena, FIXTURE_ALLEY_ID);
    }
  }
  const defaultMatchup = resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, fighters: FIGHTERS });
  assert.equal(defaultMatchup.arena, 'courtyard');
  assert.equal(defaultMatchup.arenas, ARENAS);
  assert.throws(() => resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, fighters: FIGHTERS, arena: 'missing' }), UnknownArenaError);

  // The shipped catalog offers the office independently of fighter selection and controller.
  for (const controller of ['human', 'ai'] as const) {
    for (const lineup of [
      { p1: 'boxer', p2: 'worker' },
      { p1: 'worker', p2: 'boxer' },
      { p1: 'officer', p2: 'officer' },
    ]) {
      assert.equal(
        resolveVersusMatchup({ lineup, p2Controller: controller, fighters: FIGHTERS, arena: 'precinct-office' }).arena,
        'precinct-office',
      );
    }
  }

  // The shipped shopfront runs a Versus match with any registered lineup, both controllers.
  for (const controller of ['human', 'ai'] as const) {
    for (const lineup of [
      { p1: 'boxer', p2: 'worker' },
      { p1: 'worker', p2: 'boxer' },
      { p1: 'officer', p2: 'officer' },
    ]) {
      const matchup = resolveVersusMatchup({ lineup, p2Controller: controller, fighters: FIGHTERS, arena: 'shopfront' });
      assert.equal(matchup.arena, 'shopfront');
      assert.equal(matchup.arenas, ARENAS);
      assert.deepEqual(createVersusMatch(matchup).arena, 'shopfront');
    }
  }

  // The shipped dressing room runs a Versus match with any registered lineup, both controllers.
  for (const controller of ['human', 'ai'] as const) {
    for (const lineup of [
      { p1: 'boxer', p2: 'worker' },
      { p1: 'worker', p2: 'boxer' },
      { p1: 'officer', p2: 'officer' },
    ]) {
      const matchup = resolveVersusMatchup({ lineup, p2Controller: controller, fighters: FIGHTERS, arena: 'dressing-room' });
      assert.equal(matchup.arena, 'dressing-room');
      assert.equal(matchup.arenas, ARENAS);
      assert.deepEqual(createVersusMatch(matchup).arena, 'dressing-room');
    }
  }
  assert.equal(resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, fighters: FIGHTERS }).arena, 'courtyard',
    'the shopfront never becomes an implicit default');

  // The catalog decides Versus eligibility, not the fighter registry or controller.
  const humanOnly = defineArenaRegistry([{
    ...descriptor({ id: 'human-only' }),
    availability: { modes: ['story', 'versus'], versusControllers: ['human'] },
  }]);
  assert.throws(
    () => resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, fighters: FIGHTERS, arena: 'human-only', p2Controller: 'ai', arenas: humanOnly }),
    ArenaUnavailableError,
  );
  assert.equal(
    resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, fighters: FIGHTERS, arena: 'human-only', p2Controller: 'human', arenas: humanOnly }).arena,
    'human-only',
  );

  // The flow carries the selected id to the presentation and keeps it on retry; a new launch may change it.
  const select = reduceFlow(createFlowState(), { type: 'open-versus' });
  const launched = reduceFlow(select, {
    type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', arena: 'courtyard',
  });
  assert.equal(launched.screen.kind, 'versus');
  const first = launched.screen as VersusScreen;
  assert.equal(first.arena, 'courtyard');
  const failed = reduceFlow(launched, { type: 'versus-error', token: first.token });
  const retried = reduceFlow(failed, { type: 'versus-retry' });
  assert.equal(retried.screen.kind, 'versus');
  assert.equal(retried.screen.kind === 'versus' && retried.screen.arena, 'courtyard');
  assert.notEqual(retried.screen.kind === 'versus' && retried.screen.token, first.token);
  // Unknown and unavailable ids never launch a screen.
  const unknown = reduceFlow(select, { type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'human', arena: 'missing' });
  assert.equal(unknown.screen.kind, 'versus-select');

  // The reducer keeps the bound arena across rounds, rematch and internal confirm.
  const bound = resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', fighters: FIGHTERS, arena: FIXTURE_YARD_ID, arenas: catalog });
  let match = createVersusMatch(bound);
  const start = reduceVersusMatch(match, { type: 'start' }, bound);
  match = start.state;
  assert.equal(start.intent?.type, 'launch');
  assert.equal(match.arena, FIXTURE_YARD_ID);
  const finish = reduceVersusMatch({ ...match, phase: 'round', launchId: 1 }, { type: 'presented', launchId: 1, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bound);
  assert.equal(finish.intent?.type, 'launch');
  assert.equal(finish.intent?.type === 'launch' && finish.intent.matchup.arena, FIXTURE_YARD_ID);
  const done = reduceVersusMatch({ ...finish.state, phase: 'round', launchId: 2 }, { type: 'presented', launchId: 2, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bound);
  assert.equal(done.state.phase, 'result');
  const rematch = reduceVersusMatch(done.state, { type: 'rematch' }, bound);
  assert.equal(rematch.intent?.type === 'launch' && rematch.intent.matchup.arena, FIXTURE_YARD_ID);
  const reselected = reduceVersusMatch({ ...done.state, phase: 'select' }, {
    type: 'confirm', lineup: { p1: 'worker', p2: 'boxer' }, p2Controller: 'human', arena: FIXTURE_ALLEY_ID,
  }, bound);
  assert.equal(reselected.intent?.type === 'launch' && reselected.intent.matchup.arena, FIXTURE_ALLEY_ID);
});

test('an art-only catalog change leaves the fight result and contact sequence identical', () => {
  const original = fixtureArenas().resolveFor('standalone', FIXTURE_YARD_ID);
  const changedArt = defineArenaRegistry(fixtureArenaDescriptors.map(entry => entry.id === FIXTURE_YARD_ID
    ? { ...entry, image: 'tests/fixtures/art/fixture-alley.png', thumbnail: 'tests/fixtures/art/fixture-alley-thumb.png' }
    : entry));
  const before = currentRulesIdentity();
  const run = (catalog: ReturnType<typeof defineArenaRegistry>): { final: ReturnType<typeof fightReplayFinal>; contacts: unknown[]; arena: string } => {
    const session = new FightSession('street', true);
    session.training.setDummy('idle');
    const resolver = catalog.resolveFor('standalone', FIXTURE_YARD_ID);
    const recorder = new FightReplayRecorder({
      difficulty: 'street', training: true, dummy: 'idle', build: 'art-only',
      presentation: { arena: resolver.id }, arenas: catalog,
    }, session.profile());
    session.start();
    recorder.transition('start');
    const frame = (overrides: Partial<DirectionFrame> = {}): DirectionFrame =>
      ({ left: false, right: false, down: false, up: false, block: false, ...overrides });
    const idle: FightInput = { held: frame(), events: [], jump: false, dodge: false };
    const step = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
    for (let i = 0; i < 130; i++) step(idle);
    step({ ...idle, events: [{ type: 'directions', frame: frame() }, { type: 'press', button: 'light' }] });
    for (let i = 0; i < 200; i++) step(idle);
    session.pause();
    recorder.transition('pause');
    const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(session.state, session.profile())), {
      build: 'art-only', arenas: catalog,
    });
    assert.equal(replayArenaId(replay), resolver.id);
    assert.equal(replay.presentation?.arena, resolver.id);
    const check = checkFightReplay(replay, { build: 'art-only' });
    assert.deepEqual(check.mismatches, []);
    assert.equal(check.ok, true);
    return { final: fightReplayFinal(session.state), contacts: replay.contacts, arena: replayArenaId(replay) };
  };
  const a = run(fixtureArenas());
  const b = run(changedArt);
  assert.notEqual(original.image, changedArt.resolve(FIXTURE_YARD_ID).image);
  assert.equal(a.arena, b.arena);
  assert.deepEqual(a.final, b.final);
  assert.deepEqual(a.contacts, b.contacts);
  assert.equal(currentRulesIdentity().digest, before.digest, 'the arena catalog stays outside the rules identity');
});
