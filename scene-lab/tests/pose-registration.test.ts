import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OFFICER_ATTACK_IDS, combatData, validateCombatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, FighterDescriptorError, defineFighterRegistry, type FighterDescriptor } from '../src/fight/fighters.ts';
import { actorSprite, registeredDraw } from '../src/fight/boxer-animation.ts';
import { fighterGeometry, type Box } from '../src/fight/geometry.ts';
import { celAt, createMoveCatalog, editCel, moves, poseValid, snapshotCels } from '../src/fight/moves.ts';
import {
  OFFICER_POSE_REGISTRATION, PoseRegistrationError, poseContactBoxes, registeredClip, registeredClipPose,
  registeredPose, validatePoseRegistration, type ClipPoseRegistration, type PoseBinding, type PoseRegistration,
} from '../src/fight/pose-registration.ts';
import { ProfileError, parseMovesProfile, serializeMovesProfile, validateCelsSnapshot } from '../src/fight/profile.ts';
import { createFightState } from '../src/fight/state.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import type { Fight } from '../src/fight/model.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

/**
 * The Officer's explicit pose registration (#722): every drawn crouch, guard,
 * walk, stance and launcher frame binds one frame set, one frame and one
 * measured contact envelope, and both the actor presentation and the geometry
 * query read that same pose result. A pose outside its registered set, a frame
 * outside the registered drawings, a missing measured zone or an alias cycle is
 * refused at registration and by the editor/profile validators, never rendered.
 */
const OFFICER = FIGHTERS.descriptor('officer');
const REGISTRATION = OFFICER_POSE_REGISTRATION;
const manifest = validateSpriteManifest(manifestJson);

/** One fighting-phase Officer fixture at a fixed position; the caller mutates its stance. */
function fixture(facing: 1 | -1): Fight['player'] {
  const state = createFightState('street', true, { p1: 'officer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 520; state.player.facing = facing; state.player.hp = 240;
  state.worker.x = 1200; state.worker.facing = facing === 1 ? -1 : 1;
  return state.player;
}

/** The world mapping both the fixture and the geometry resolver use. */
const world = (f: Fight['player'], boxes: readonly Box[]): Box[] => boxes.map(box => ({
  left: f.x + (f.facing === 1 ? box.left : -box.right),
  right: f.x + (f.facing === 1 ? box.right : -box.left),
  bottom: f.y + box.bottom, top: f.y + box.top,
}));

const reset = (f: Fight['player']): void => {
  f.action = null; f.crouch = false; f.blocking = false; f.reaction = null;
  f.hurt = 0; f.stun = 0; f.walk = null; f.y = 0; f.hp = 240;
};

/** Asserts the displayed frame and the queried contact both come from one registered pose. */
function expectPose(f: Fight['player'], time: number, binding: PoseBinding, hit: readonly Box[] = []): void {
  const { category, index } = actorSprite(f, false, 'officer', time, FIGHTERS);
  assert.equal(category, binding.set, `${f.facing}: the displayed frame set is the registered set`);
  assert.equal(index, binding.frame, `${f.facing}: the displayed frame is the registered frame`);
  const draw = registeredDraw('officer', f, time, FIGHTERS);
  if (!draw) assert.fail('the registered fighter resolves one pose result');
  assert.deepEqual({ category: draw.category, index: draw.index, pose: draw.pose }, { category: binding.set, index: binding.frame, pose: binding.pose });
  assert.deepEqual(draw.hurt, poseContactBoxes(binding.contact), `${f.facing}: the pose result carries its own contact envelope`);
  const geometry = fighterGeometry(f, false, moves, 'officer');
  assert.deepEqual(geometry.hurt, world(f, poseContactBoxes(binding.contact)), `${f.facing}: the queried hurt geometry is that same envelope`);
  assert.deepEqual(geometry.hit, world(f, hit), `${f.facing}: the strike zones belong to the same pose`);
}

test('the registration is complete against the runtime manifest and the authored catalog contacts', () => {
  assert.equal(validatePoseRegistration(REGISTRATION), REGISTRATION, 'the shipped registration validates');
  assert.equal(OFFICER.art.poses, REGISTRATION, 'the Officer declares it as the one registration');
  for (const binding of REGISTRATION.base) {
    assert.ok(manifest[binding.set][binding.frame], `base pose ${binding.pose}: ${binding.set}[${binding.frame}] has a registered picture`);
    assert.ok(poseContactBoxes(binding.contact).length > 0, `base pose ${binding.pose}: a measured contact zone`);
  }
  for (const [kind, clip] of Object.entries(REGISTRATION.clips)) {
    if ('alias' in clip) continue;
    for (const binding of clip.poses) {
      assert.ok(manifest[binding.set][binding.frame], `${kind} pose ${binding.pose}: ${binding.set}[${binding.frame}] has a registered picture`);
    }
  }
  // Every granted Officer clip is registered, every catalog cel pose is one of
  // its registered drawings, and the authored catalog envelope is the same
  // measured zone the live registration reads.
  for (const kind of OFFICER_ATTACK_IDS) {
    assert.ok(OFFICER.grants.includes(kind), `${kind} is granted`);
    for (const cel of combatData.moves[kind].cels) {
      const binding = registeredClipPose(REGISTRATION, kind, cel.pose);
      assert.deepEqual(cel.hurt, poseContactBoxes(binding.contact), `${kind} pose ${cel.pose}: the catalog carries the registered envelope`);
    }
  }
  // The authored reuse is explicit: the lunge draws the base set, the folder
  // throw draws the approved light set.
  assert.deepEqual(registeredClip(REGISTRATION, 'batonLunge'), registeredClip(REGISTRATION, 'base'));
  assert.deepEqual(registeredClip(REGISTRATION, 'folder'), registeredClip(REGISTRATION, 'lightLeft'));
});

test('the crouch, both guards, the walk and the launcher display and collide with the same registered pose in both facings', () => {
  for (const facing of [1, -1] as const) {
    const f = fixture(facing);
    reset(f);
    expectPose(f, .7, registeredPose(REGISTRATION, 0));
    expectPose(f, .9, registeredPose(REGISTRATION, 1));

    f.crouch = true;
    expectPose(f, .9, registeredPose(REGISTRATION, 11));
    f.blocking = true;
    expectPose(f, .9, registeredPose(REGISTRATION, 13));
    f.crouch = false;
    expectPose(f, .9, registeredPose(REGISTRATION, 12));

    reset(f);
    f.hurt = .3;
    expectPose(f, .9, registeredPose(REGISTRATION, 14));
    reset(f);
    f.reaction = 'down'; f.y = 40;
    expectPose(f, .9, registeredPose(REGISTRATION, 15));
    f.y = 0;
    expectPose(f, .9, registeredPose(REGISTRATION, 16));

    // Walk C: each asymmetric band draws its own approved cel and envelope.
    reset(f);
    for (const [walk, position] of [[10, 0], [100, 1], [160, 2], [220, 3], [300, 4], [370, 5]] as const) {
      f.walk = walk;
      expectPose(f, .9, registeredPose(REGISTRATION, 2 + position));
    }

    // The standing launcher: every drawn key carries its own measured envelope,
    // and only the active sweep carries the authored strike zone.
    reset(f);
    for (const time of [0, .08, .12, .2, .28]) {
      f.action = { kind: 'batonUpperStand', time, connected: false };
      const { cel } = celAt('batonUpperStand', time, moves);
      const hit = cel.phase === 'active' ? cel.hit : [];
      expectPose(f, time, registeredClipPose(REGISTRATION, 'batonUpperStand', cel.pose), hit);
    }

    // The separately registered light set and the crouch kick read their own
    // frame set, not the base officer set.
    reset(f);
    for (const [kind, time] of [['lightLeft', .05], ['lightRight', .1], ['folder', .05], ['officerCrouchKick', .05], ['officerSweep', .05]] as const) {
      f.action = { kind, time, connected: false };
      const { cel } = celAt(kind, time, moves);
      expectPose(f, time, registeredClipPose(REGISTRATION, kind, cel.pose), cel.phase === 'active' ? cel.hit : []);
    }
    reset(f);
  }
});

const cloneRegistration = (): PoseRegistration => structuredClone(REGISTRATION);
const withBase = (registration: PoseRegistration, edit: (base: PoseBinding[]) => PoseBinding[]): PoseRegistration =>
  ({ ...registration, base: edit([...registration.base]) });

/** Registers the Officer descriptor with one mutated registration and expects the named authoring error. */
function reject(poses: PoseRegistration, pattern: RegExp): void {
  const descriptor = { ...OFFICER, art: { ...OFFICER.art, poses } } as FighterDescriptor;
  assert.throws(() => defineFighterRegistry([descriptor]), (error: unknown) =>
    error instanceof FighterDescriptorError && error.message.includes('art.poses') && pattern.test(error.message), pattern.source);
}

test('a missing binding, an unknown frame, a missing zone, a cross-set drawing and an alias cycle are rejected before use', () => {
  const withoutKick = Object.fromEntries(Object.entries(REGISTRATION.clips).filter(([kind]) => kind !== 'officerCrouchKick')) as Record<string, ClipPoseRegistration>;
  reject({ ...cloneRegistration(), clips: withoutKick }, /No registered clip for "officerCrouchKick"/);

  const crossSet = { ...cloneRegistration(), clips: { ...cloneRegistration().clips, lightLeft: { set: 'officer' as const, poses: registeredClip(REGISTRATION, 'lightLeft').poses } } };
  reject(crossSet, /does not match the clip set officer/);

  const light = registeredClip(REGISTRATION, 'lightLeft');
  const outsideClip = {
    ...cloneRegistration(),
    clips: { ...cloneRegistration().clips, lightLeft: { set: light.set, poses: light.poses.filter(binding => binding.pose !== 4) } },
  };
  reject(outsideClip, /draws pose 4 outside its registered officerLight set/);

  reject(withBase(cloneRegistration(), base => base.map(binding => binding.pose === 0 ? { ...binding, frame: 99 } : binding)),
    /frame 99 is outside the registered officer drawings 0\.\.36/);

  reject(withBase(cloneRegistration(), base => base.map(binding => binding.pose === 11 ? { ...binding, contact: { table: 'officerStates' as const, entry: 12 } } : binding)),
    /no measured entry 12/);

  reject(withBase(cloneRegistration(), base => base.filter(binding => binding.pose !== 14)),
    /Pose 14 has no registered frame and contact geometry/);

  reject(withBase(cloneRegistration(), base => base.map(binding => binding.pose === 1 ? { ...binding, contact: { table: 'officerStates' as const, entry: 11 } } : binding)),
    /idle clip drawings must register one shared base-set contact envelope/);

  reject({ ...cloneRegistration(), clips: { ...cloneRegistration().clips, lightLeft: { alias: 'folder' } } },
    /Alias cycle while resolving "lightLeft"/);

  reject({ ...cloneRegistration(), clips: { ...cloneRegistration().clips, folder: { alias: 'no-such-clip' } } },
    /No registered clip for "no-such-clip"/);

  // A walk clip that declares another frame set than its registered drawings.
  const walkDescriptor = {
    ...OFFICER,
    art: { ...OFFICER.art, walk: { set: 'walk', poses: [0, 1, 2, 3], stride: 134 } },
  } as FighterDescriptor;
  assert.throws(() => defineFighterRegistry([walkDescriptor]), (error: unknown) =>
    error instanceof FighterDescriptorError && /walk pose 0 draws officer but the clip declares walk/.test(error.message));

  // The pure registration validator names the same defects without a descriptor.
  const cycle = { ...cloneRegistration(), clips: { ...cloneRegistration().clips, lightLeft: { alias: 'folder' } } };
  assert.throws(() => validatePoseRegistration(cycle), PoseRegistrationError);
  assert.throws(() => poseContactBoxes({ table: 'officerStates', entry: 12 }), PoseRegistrationError);
});

test('the editor, profile and catalog refuse a pose outside the registered frame set while legal edits stay legal', () => {
  assert.equal(poseValid('lightLeft', 4), true);
  assert.equal(poseValid('lightLeft', 5), false);
  assert.equal(poseValid('officerCrouchKick', 1), true);
  assert.equal(poseValid('officerCrouchKick', 2), false);
  assert.equal(poseValid('batonUpperStand', 36), true);
  assert.equal(poseValid('jab', 27), true, 'the Boxer set is unchanged');

  const catalog = createMoveCatalog();
  assert.throws(() => editCel('lightLeft', 0, { pose: 20 }, catalog), RangeError);
  editCel('lightLeft', 0, { pose: 1 }, catalog);
  assert.deepEqual(catalog.lightLeft.cels[0]!.hurt, combatData.geometry.officerLight[1], 'the edited pose derives its registered envelope');
  editCel('batonUpperStand', 1, { pose: 33 }, catalog);
  assert.deepEqual(catalog.batonUpperStand.cels[1]!.hurt, combatData.geometry.officerBatonUpperStand[1]);

  // The untouched snapshot and its profile text stay importable.
  const snapshot = snapshotCels();
  validateCelsSnapshot(snapshot);
  parseMovesProfile(serializeMovesProfile(snapshot));
  const bad = snapshotCels();
  bad.lightLeft[0]!.pose = 20;
  assert.throws(() => validateCelsSnapshot(bad), ProfileError);
  const badKick = snapshotCels();
  badKick.officerCrouchKick[1]!.pose = 5;
  assert.throws(() => validateCelsSnapshot(badKick), ProfileError);

  // The catalog itself refuses a cross-set pose before a fight can start.
  const raw = JSON.parse(JSON.stringify(combatData)) as { moves: Record<string, { cels: { pose: number }[] }> };
  raw.moves.lightLeft!.cels[0]!.pose = 20;
  assert.throws(() => validateCombatData(raw), /pose/);
});
