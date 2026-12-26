import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, registeredClip } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';
import {
  WHIP_CLIPS, WHIP_HANDLE_LENGTH_PX, WHIP_LASH_LENGTH_PX, WHIP_LASH_LENGTH_WU, WHIP_PATHS,
  WHIP_PREVIEW_PIXELS_PER_WORLD_UNIT, whipDraw, whipGripWorld, whipTipZoneRaw, whipWorldStep,
} from '../src/fight/angelika-whip.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Angelika's Overhead Crack «Хлопок сверху» (#1185): the four-cel
 * `angelikaOverheadCrack` clip of the pinned whip-v1 package answers the plain
 * neutral standing Heavy press through the shared standing melee route. The
 * reused idle-a opens, the a-load raise and wind stay inactive, the a-strike
 * crack carries one authored upper-line tip contact, the lash sags, the b-load
 * gathers the whip and the stance returns. The root never travels: the rear
 * support stays planted and only the drawn lead foot reaches farther forward.
 * The whip itself is rendered from the reusable path representation, whose
 * handle anchor, relative lash path, facing transform and tip cue stay common
 * to Angelika's later whip moves.
 */
const KEY = 'angelikaOverheadCrack';
const CLOSE = 150;
/** Inside the authored tip band (387..623 wu): the tip meets the standing upper line. */
const TIP_GAP = 500;
/** One pixel beyond the authored tip band: the crack whiffs. */
const BEYOND_GAP = 640;
/** Beyond every granted reach, so the policy has to walk in. */
const OUT_OF_REACH = 760;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-overhead-crack-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<{
  key: string; index: number; pose: string; source: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  contact_scene?: { x: number; height: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}>;
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/whip-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; grip?: number[]; nativeFacing: number }>;
};
const move = moves.angelikaOverheadCrack;
const IDLE = combatData.geometry.angelika;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}
const heavyPress = (): FightInput => frame({}, [press('heavy')]);

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch { round: PvPRound; s: Fight; me: Fighter; other: Fighter; seat: 'p1' | 'p2' }

/** Angelika in either seat against a human-driven standing Boxer, at one gap, both fighters inside the arena. */
function branch(seat: 'p1' | 'p2', gap = TIP_GAP): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'angelika', p2Controller: 'human' }, FIGHTERS);
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 1170; s.worker.facing = -1;
    s.player.x = 1170 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the Overhead Crack ends its clip');
  return events;
}

const actionKind = (b: Branch): string | undefined => b.me.action?.kind;
const rawJson = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8'));

test('the Overhead Crack joins the catalog on the shared standing route with its authored windows and tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 171, 'the Overhead Crack moves the rules identity');
  assert.ok((ATTACK_IDS as readonly string[]).includes(KEY));
  assert.ok(ANGELIKA_ATTACK_IDS.includes(KEY));
  assert.ok(fighterAttackGrants('angelika').includes(KEY), 'Angelika owns the Overhead Crack');
  assert.deepEqual(meleeRoute(KEY), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(move.damage, 14);
  assert.equal(move.level, 'mid', 'either guard holds the crack');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0, 'no launch and no knockdown by itself');
  assert.equal(move.advance, undefined, 'the root never travels: the rear support stays planted');
  assert.equal(move.cels.length, 7);
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 1, 2, 2, 2, 3, 0], 'raise, wind, lead, crack, sag, gather, stance');
  assert.ok(Math.abs(move.windup - 0.33) < 1e-9 && Math.abs(move.active - 0.09) < 1e-9 && Math.abs(move.recovery - 0.59) < 1e-9,
    'the approved preview rhythm becomes the simulation windows');
  assert.equal(move.cels.filter(cel => cel.hit.length > 0).length, 1, 'only the crack cel is active');
  assert.equal(move.cels[3]!.hit.length, 1, 'one authored tip zone');
  assert.equal(strikeAt(KEY, 0), -1);
  assert.equal(strikeAt(KEY, move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt(KEY, move.windup), 0, 'the active window opens on the crack cel');
  assert.equal(strikeAt(KEY, move.windup + move.active), -1, 'the sag strikes nothing');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes(KEY)), false,
    'no combo recipe links the crack');
});

test('the four approved cels are certified against the pinned whip-v1 package, checksums and the lossless ledger', () => {
  assert.equal(spriteSets[KEY].count, 4);
  assert.equal(ledger.length, 4);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/whip-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => {
      const [hash, path] = line.trim().split(/\s+/);
      return [path!.replace('./', ''), hash!] as const;
    }));
  const digest = (path: string) => createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex');
  for (const record of ledger) {
    assert.equal(record.key, KEY);
    assert.equal(record.source, `handoff/fighters/angelika/whip-v1/poses/${record.pose}.png`);
    assert.equal(digest(`../../${record.source}`), record.source_sha256, `${record.pose}: the pinned source checksum`);
    assert.equal(sums.get(`poses/${record.pose}.png`), record.source_sha256, `${record.pose}: the package checksum`);
    assert.equal(digest(`../../${record.runtime}`), record.runtime_sha256, `${record.pose}: the runtime drawing checksum`);
    assert.equal(record.rgba_matches_source, true);
    assert.deepEqual(manifest[KEY][record.index], record.registration, `${record.pose}: the manifest registration`);
    assert.deepEqual(combatData.geometry[KEY][record.index], scaleAngelikaBoxes(record.hurt, 'stand'),
      `${record.pose}: the calibrated envelope maps from the measured envelope`);
    for (const cel of move.cels) {
      if (cel.pose === record.index) assert.deepEqual(cel.hurt, combatData.geometry[KEY][record.index], `${record.pose}: the catalog cel hurt equals the pose envelope`);
    }
  }
  assert.equal(manifest[KEY][0], manifest.angelika[0], 'the reused idle cel is the base drawing');
  assert.equal(ledger[0]!.runtime_sha256, digest('../../scene-lab/public/art/fight/angelika-0.webp'),
    'the reused idle cel is byte-identical to the base runtime drawing');
  const crack = ledger.find(record => record.contact_scene);
  assert.ok(crack, 'the crack drawing records its authored contact');
  assert.deepEqual(crack!.hit, rawJson.moves[KEY].cels[3].hit, 'the ledger carries the authored tip zone');
  const point = { x: crack!.contact_scene!.x * ANGELIKA_X_SCALE, height: 0 };
  const zone = move.cels[3]!.hit[0]!;
  assert.ok(point.x >= zone.left && point.x <= zone.right, 'the authored tip lies inside the live calibrated tip zone');
});

test('the reusable whip path keeps the handle anchor, the constant lash length, the facing transform and the tip cue', () => {
  assert.equal(WHIP_PREVIEW_PIXELS_PER_WORLD_UNIT, 0.505);
  assert.equal(WHIP_LASH_LENGTH_PX, 195);
  assert.equal(WHIP_HANDLE_LENGTH_PX, 11);
  assert.ok(Math.abs(WHIP_LASH_LENGTH_WU - 195 / 0.505) < 1e-9, 'the fixed lash length in calibrated world units');

  for (const concept of ['overhead', 'backhand'] as const) {
    const path = WHIP_PATHS[concept];
    for (const [index, stepPath] of path.steps.entries()) {
      if (!stepPath) continue;
      const axis = stepPath.handleAxis;
      assert.ok(Math.abs(Math.hypot(axis[0], axis[1]) - 1) < 0.01, `${concept}[${index}]: the handle axis is a unit direction`);
      const world = whipWorldStep(stepPath);
      if (stepPath.lash) {
        const first = stepPath.lash[0]!;
        assert.ok(Math.hypot(first[0] - axis[0] * WHIP_HANDLE_LENGTH_PX, first[1] - axis[1] * WHIP_HANDLE_LENGTH_PX) < 0.02,
          `${concept}[${index}]: the lash starts exactly at the handle end`);
        let arc = 0;
        for (let i = 1; i < stepPath.lash.length; i++) {
          arc += Math.hypot(stepPath.lash[i]![0] - stepPath.lash[i - 1]![0], stepPath.lash[i]![1] - stepPath.lash[i - 1]![1]);
        }
        assert.ok(Math.abs(arc - WHIP_LASH_LENGTH_PX) < 0.05, `${concept}[${index}]: the lash keeps its fixed authored length`);
        assert.equal(world.tip, world.lash.at(-1), `${concept}[${index}]: the tip is the last lash point`);
      } else {
        assert.equal(world.lash.length, 0, `${concept}[${index}]: the coiled lash draws nothing`);
        assert.deepEqual(world.tip, world.handleEnd);
      }
    }
  }

  // The handle anchor is the registered closed hand of the drawn cel, and the
  // authored combat-data tip zone is exactly the tip region of the crack step.
  const clip = WHIP_CLIPS[KEY]!;
  assert.equal(clip.set, KEY);
  assert.deepEqual(clip.celSteps, [1, 2, 3, 4, 5, 6, null]);
  const strike = pinned.frames['a-strike']!;
  const strikeFrame = { anchorX: strike.anchor[0]!, anchorY: strike.anchor[1]!, scale: strike.scale };
  const grip = whipGripWorld(strikeFrame, strike.grip as [number, number]);
  assert.ok(grip[0] > 0 && grip[1] > 0, 'the acting hand sits forward and above the model root');
  const zone = whipTipZoneRaw('overhead', WHIP_PATHS.overhead.crackStep, grip)!;
  const authored = rawJson.moves[KEY].cels[3].hit[0];
  for (const edge of ['left', 'bottom', 'right', 'top'] as const) {
    assert.ok(Math.abs(zone[edge] - authored[edge]) < 0.06, `the authored ${edge} edge equals the derived tip region`);
  }

  // The crack cel draws the tip cue; every other cel does not.
  const draws = move.cels.map((cel, index) => whipDraw(KEY, index, cel.pose, manifest[KEY][cel.pose]!));
  assert.deepEqual(draws.map(draw => draw?.crack ?? false), [false, false, false, true, false, false, false]);
  assert.equal(draws[6], null, 'the stance return draws no whip, exactly as the approved preview');
  assert.ok(draws[3]!.tip[0] > draws[3]!.grip[0], 'the crack tip leads the acting hand along the facing direction');
  assert.ok(draws[3]!.tip[1] > 450, 'the crack lands on the upper line');
});

test('the plain neutral Heavy press starts the Overhead Crack in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x;
    step(b, heavyPress());
    assert.equal(actionKind(b), KEY, `${seat}: the plain neutral Heavy starts the Overhead Crack`);
    assert.equal(b.me.crouch, false, `${seat}: the Heavy plays from the standing stance`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, KEY, `${seat}: the clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the a-load raise`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === KEY).length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === KEY)!.power, 14, `${seat}: the crack keeps its heavy damage`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'heavy').length, 0, `${seat}: no generic heavy contact resolves`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    assert.equal(b.me.x, rootX, `${seat}: the rear support keeps the root planted`);
    b.round.dispose();
  }
});

test('the tip contact is one result per execution, lands on the upper line and misses one pixel beyond its band', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, TIP_GAP);
    const zone = move.cels[3]!.hit[0]!;
    const otherX = b.other.x, facing = b.me.facing;
    let contacts = 0;
    step(b, heavyPress());
    while (b.me.action !== null) {
      const before = b.me.action.time;
      const batch = step(b, idleFightInput());
      // Hitstop freezes the action clock on the contact step, so the resolved
      // contact time is the clock after the step or the step it started from.
      const time = b.me.action?.time ?? before;
      for (const event of batch) {
        if (event.type !== 'hit') continue;
        contacts += 1;
        const inWindow = (before >= move.windup - 1e-9 && before < move.windup + move.active + 1e-9)
          || (time >= move.windup - 1e-9 && time < move.windup + move.active + 1e-9);
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
        assert.equal(event.attack, KEY);
        // The contact is the tip zone meeting the target's standing head band.
        const tipLeft = b.me.x + facing * zone.left, tipRight = b.me.x + facing * zone.right;
        const headLeft = b.other.x - 45, headRight = b.other.x + 50;
        assert.ok(Math.min(tipLeft, tipRight) <= Math.max(headLeft, headRight) && Math.max(tipLeft, tipRight) >= Math.min(headLeft, headRight),
          `${seat}: the authored tip zone meets the target's upper line`);
      }
    }
    assert.equal(contacts, 1, `${seat}: one result per execution`);
    assert.ok((b.other.x - otherX) * facing > 0, `${seat}: the push moves the target away`);
    b.round.dispose();
  }

  const far = branch('p1', BEYOND_GAP);
  const hp0 = far.other.hp, farX = far.other.x;
  step(far, heavyPress());
  assert.equal(actionKind(far), KEY, 'the out-of-range press still starts the crack');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the crack cannot reach beyond its band');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.other.hp, hp0, 'the whiff scores nothing');
  assert.equal(far.other.x, farX, 'the whiff displaces nobody');
  far.round.dispose();
});

test('the standing guard holds the crack and a crouching target is never touched', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const blocked = branch(seat, TIP_GAP);
    const guardFrame = frame({ block: true });
    for (let i = 0; i < 12; i++) step(blocked, idleFightInput(), guardFrame);
    assert.equal(blocked.other.blocking, true, `${seat}: the Boxer holds the standing guard`);
    const hp0 = blocked.other.hp, guard0 = blocked.other.guard;
    step(blocked, heavyPress(), guardFrame);
    const events = drain(blocked, guardFrame);
    assert.equal(events.filter(event => event.type === 'block' && event.attack === KEY).length, 1, `${seat}: the crack is blocked once`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: the blocked crack takes no hit`);
    assert.equal(blocked.other.hp, hp0, `${seat}: a blocked crack scores no health damage`);
    assert.ok(blocked.other.guard < guard0, `${seat}: the guard meter pays for the block`);
    blocked.round.dispose();

    // A crouching target's envelope tops out far below the authored tip band.
    const crouched = branch(seat, TIP_GAP);
    const crouchFrame = frame({ down: true });
    for (let i = 0; i < 12; i++) step(crouched, idleFightInput(), crouchFrame);
    assert.equal(crouched.other.crouch, true, `${seat}: the Boxer crouches`);
    const crouchHp = crouched.other.hp;
    step(crouched, heavyPress(), crouchFrame);
    const crouchEvents = drain(crouched, crouchFrame);
    assert.equal(crouchEvents.filter(event => event.type === 'hit').length, 0, `${seat}: the upper-line crack passes over a crouching target`);
    assert.equal(crouched.other.hp, crouchHp, `${seat}: the crouching target takes no damage`);
    crouched.round.dispose();
  }
});

test('a blocked crack leaves a punishable recovery and the ordinary routes stay intact', () => {
  const b = branch('p1', 420);
  const guardFrame = frame({ block: true });
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), guardFrame);
  step(b, heavyPress(), guardFrame);
  const deadline = move.windup + move.active + move.recovery;
  let blocked = false, freedAt = -1, pressed = false, landed = false;
  for (let i = 0; i < 400 && b.me.action !== null && !landed; i++) {
    const free = blocked && b.other.stun <= 0 && b.other.reaction === null && b.other.action === null;
    if (free && freedAt < 0) freedAt = b.me.action.time;
    const sample = free && !pressed ? frame({}, [press('rearKick')]) : pressed ? idleFightInput() : guardFrame;
    if (free && !pressed) pressed = true;
    const batch = step(b, idleFightInput(), sample);
    for (const event of batch) {
      if (event.type === 'block' && event.attack === KEY) blocked = true;
      if (event.type === 'hit' && event.target === 'player') landed = true;
    }
  }
  assert.ok(blocked, 'the crack is blocked');
  assert.ok(freedAt > 0 && freedAt < deadline - 0.3,
    `the defender is free well before her own recovery ends (${freedAt.toFixed(3)} of ${deadline.toFixed(3)})`);
  assert.ok(landed, 'the blocked crack leaves a usable opening');
  b.round.dispose();

  // The crouching elbow, both light hands and the special chord keep their own routes.
  const routes = branch('p1', CLOSE);
  step(routes, frame({ down: true }, [press('heavy')]));
  assert.equal(actionKind(routes), 'angelikaCrouchElbow', 'Down + Heavy keeps the crouching rising elbow');
  for (let i = 0; i < 400 && routes.me.action !== null; i++) step(routes, frame({ down: true }));
  step(routes, idleFightInput());
  const hand = seatRuntime(routes.s, routes.seat).lightHand;
  step(routes, frame({}, [press('light')]));
  const first = actionKind(routes);
  for (let i = 0; i < 400 && routes.me.action !== null; i++) step(routes, idleFightInput());
  step(routes, frame({}, [press('light')]));
  const second = actionKind(routes);
  assert.ok([first, second].every(kind => kind === 'angelikaNearPalm' || kind === 'angelikaFarBackhand'), 'both light hands still answer');
  assert.notEqual(first, second, 'the light hands still alternate');
  assert.equal(seatRuntime(routes.s, routes.seat).lightHand, hand, 'the Heavy never moves the standing Light selector');
  routes.round.dispose();

  const entries = versusGuideEntries('angelika', FIGHTERS);
  assert.equal(entries.filter(entry => entry.move === KEY).length, 1, 'the seat guide lists exactly one Overhead Crack');
  assert.deepEqual(entries.filter(entry => entry.move === KEY)[0]!.steps, [{ button: 'heavy' }]);
  const viewer = characterById('angelika');
  assert.ok(viewer.scenes.find(entry => entry.id === KEY), 'the Animation Viewer stages the Overhead Crack');
});

test('the production angelika CPU starts the crack deterministically on a visible upper-line opening', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const match = seat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } as const }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } as const };
      const state = createFightState(difficulty, false, match, FIGHTERS);
      state.phase = 'fighting'; state.countdown = 0;
      const slot = seat === 'p1' ? 'player' : 'worker';
      const target = state[seat === 'p1' ? 'worker' : 'player'];
      state[slot].x = 800; state[slot].facing = 1;
      target.x = 800 + TIP_GAP; target.facing = -1;
      // A visible upper-line opening: the target is standing, unguarded and stuck in a recovery.
      const leadKick = moves.leadKick;
      target.action = { kind: 'leadKick', time: leadKick.windup + leadKick.active + 0.05, connected: false, exec: 0, chain: 0 };
      const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS);
      const advance = (): void => {
        if (seat === 'p2') session.stepFrame(idleFightInput());
        else session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      };
      let started: string | null = null;
      for (let i = 0; i < 90 && started === null; i++) {
        advance();
        started = state[slot].action?.kind ?? null;
      }
      assert.equal(started, KEY, `${difficulty} ${seat}: the named policy opens with the Overhead Crack`);
      let hit = false;
      for (let i = 0; i < 200 && !hit; i++) {
        advance();
        hit = (state.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === KEY);
      }
      assert.ok(hit, `${difficulty} ${seat}: the started crack reaches its legal contact`);
      session.dispose();
    }
  }

  // Outside every reach the policy still walks in instead of opening at range.
  const state = createFightState('street', false, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 300; state.player.facing = 1;
  state.worker.x = 300 + OUT_OF_REACH; state.worker.facing = -1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  let kind: string | null = null, firstGap = 0;
  for (let i = 0; i < 1200 && kind === null; i++) {
    session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    if (state.player.action) { kind = state.player.action.kind; firstGap = Math.abs(state.worker.x - state.player.x); }
  }
  assert.ok(kind, 'the policy opens an exchange');
  assert.ok(OUT_OF_REACH - firstGap > 100, `the CPU measured its walk-in (${OUT_OF_REACH} -> ${firstGap.toFixed(1)})`);
  session.dispose();
});

test('the named angelika policy declares the Overhead Crack as an installed route and the route audit stays clean', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('angelika', seat).some(path => path.includes(KEY)), `${seat}: an installed policy path names the crack`);
    assert.ok(policyAbilities('angelika', seat).includes(KEY), `${seat}: the documented reachable abilities include the crack`);
    assert.equal(seatCanScore('angelika', seat, 'ai', FIGHTERS), true, `${seat}: the CPU seat still scores through its own paths`);
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [],
    'every scoring grant of every registered policy has a complete route or an explicit human-only record');
});

test('the named angelika policy sustains several exchanges: it opens on a visible upper-line opening, never spends the heavy into a raised guard and respects its reuse pause', () => {
  const WIDE = 580;
  const deadline = move.windup + move.active + move.recovery;
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const match = seat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } as const }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } as const };
      const state = createFightState(difficulty, false, match, FIGHTERS);
      state.phase = 'fighting'; state.countdown = 0;
      const slot = seat === 'p1' ? 'player' : 'worker';
      const target = seat === 'p1' ? 'worker' : 'player';
      const place = (gap: number): void => {
        state[slot].x = 800; state[slot].facing = 1;
        state[target].x = 800 + gap; state[target].facing = -1;
      };
      place(WIDE);
      const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS);
      const advance = (human: FightInput = idleFightInput()): FightEvent[] => {
        if (seat === 'p2') session.stepFrame(human);
        else session.stepRound({ p1: idleFightInput(), p2: human });
        return [...(state.events as FightEvent[])];
      };
      const idle = (): boolean => state[slot].action === null && state[slot].reaction === null
        && state[target].action === null && state[target].reaction === null && state[target].stun <= 0;
      const waitIdle = (): void => { for (let i = 0; i < 600 && !idle(); i++) advance(); };

      // A real defense: a raised guard at reachable spacing never draws the heavy.
      waitIdle();
      place(WIDE);
      const guardKinds = new Set<string>();
      let whipWhileGuarding = 0;
      for (let i = 0; i < 360; i++) {
        advance(frame({ block: true }));
        const kind = state[slot].action?.kind;
        if (kind) { guardKinds.add(kind); if (kind === KEY) whipWhileGuarding += 1; }
      }
      assert.equal(whipWhileGuarding, 0, `${difficulty} ${seat}: no Overhead Crack into a raised guard`);
      assert.ok(guardKinds.size > 0, `${difficulty} ${seat}: the CPU keeps working against a guard (${[...guardKinds].join(', ')})`);

      for (let cycle = 0; cycle < 2; cycle++) {
        waitIdle();
        place(WIDE);
        const hp0 = state[target].hp, guard0 = state[target].guard;
        advance(frame({}, [press('light')]));
        let started = false;
        const results: string[] = [];
        for (let i = 0; i < 400 && results.length === 0; i++) {
          if (state[slot].action?.kind === KEY) started = true;
          const busy = state[target].action !== null;
          for (const event of advance(busy ? idleFightInput() : frame({ block: true }))) {
            if ((event.type === 'hit' || event.type === 'block') && event.attack === KEY) results.push(event.type);
          }
        }
        assert.ok(started, `${difficulty} ${seat} exchange ${cycle}: the policy opens with the Overhead Crack`);
        assert.deepEqual(results, ['block'], `${difficulty} ${seat} exchange ${cycle}: exactly one blocked result`);
        assert.equal(state[target].hp, hp0, `${difficulty} ${seat} exchange ${cycle}: the blocked crack scores nothing`);
        assert.ok(state[target].guard < guard0, `${difficulty} ${seat} exchange ${cycle}: the guard meter pays for the block`);

        // The defender keeps control inside the CPU's own action.
        let freeAt = -1, actedInside = false;
        for (let i = 0; i < 200 && state[slot].action !== null; i++) {
          const free = state[target].stun <= 0 && state[target].reaction === null && state[target].action === null;
          if (free && freeAt < 0) freeAt = state[slot].action.time;
          advance(free ? frame({}, [press('light')]) : frame({ block: true }));
          if (state[target].action !== null) actedInside = true;
        }
        assert.ok(freeAt > 0 && freeAt < deadline - 0.3,
          `${difficulty} ${seat} exchange ${cycle}: the defender is free at ${freeAt.toFixed(3)} of ${deadline.toFixed(3)}`);
        assert.ok(actedInside, `${difficulty} ${seat} exchange ${cycle}: the defender acts inside the crack's recovery`);

        // The shared heavy reuse pause: no immediate repeat.
        waitIdle();
        place(WIDE);
        let whipInPause = 0;
        for (let i = 0; i < 300; i++) {
          advance();
          if (state[slot].action?.kind === KEY) whipInPause += 1;
        }
        assert.equal(whipInPause, 0, `${difficulty} ${seat} exchange ${cycle}: the heavy reuse pause holds`);
      }
      session.dispose();
    }
  }
});

test('the registered clip binds its exact pose set and the contact/return envelopes', () => {
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, KEY);
  assert.equal(clip.set, KEY);
  assert.equal(celAt(KEY, 0, moves).cel.pose, 1, 'the raise draws a-load');
  assert.equal(celAt(KEY, move.windup, moves).cel.pose, 2, 'the crack draws a-strike');
  assert.equal(celAt(KEY, move.windup + move.active + 0.01, moves).cel.pose, 2, 'the sag holds the crack drawing');
  assert.equal(celAt(KEY, move.windup + move.active + 0.1, moves).cel.pose, 3, 'the gather draws b-load');
  assert.equal(celAt(KEY, move.windup + move.active + move.recovery - 0.01, moves).cel.pose, 0, 'the finish settles into idle-a');
  assert.deepEqual(combatData.geometry[KEY][0], IDLE, 'the reused idle cel keeps the base standing envelope');
});
