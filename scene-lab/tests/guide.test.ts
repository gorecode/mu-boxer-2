import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, stepFight, type Input } from '../src/fight/model.ts';
import { moves, workerAttacks, type Attack } from '../src/fight/moves.ts';
import { ANIMATOR_ATTACK_IDS, ANGELIKA_ATTACK_IDS, BANDIT_ATTACK_IDS, GRANDMA_ATTACK_IDS, OFFICER_ATTACK_IDS, SLIDER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { guidePreviewCrop, previewFighterDraws } from '../src/fight/guide-frame.ts';
import { formatRecipe, guideCopy, guideEntries, guideEntryById, guideEntryByMove, keyboardLabels, padLabels, type GuideEntry } from '../src/fight/move-guide.ts';
import { MovePreview, previewScene } from '../src/fight/move-preview.ts';
import { apply, spriteMatrix, type SpriteManifest } from '../src/fight/sprite.ts';
import type { Fight } from '../src/fight/types.ts';
import { characterById, copyFor } from '../src/animation-viewer/catalog.ts';

const dt = 1 / 120;
const frames = (s: ReturnType<typeof createFight>, input: Partial<Input>, count: number): void => {
  for (let i = 0; i < count; i++) stepFight(s, { ...idleInput(), ...input }, dt);
};

function ready(facing: 1 | -1, officer = false) {
  const s = createFight('street', true);
  if (officer) s.match.p1 = 'officer';
  s.phase = 'fighting';
  s.player.x = 700; s.player.facing = facing;
  s.worker.x = facing === 1 ? 920 : 480; s.worker.facing = facing === 1 ? -1 : 1;
  return s;
}

/** One guide recipe executed through the ordinary input path; returns the last move it produced. */
function execute(entry: GuideEntry, facing: 1 | -1): Attack | undefined {
  // Both shots ride the Officer's own recognizer: the same chords staged on the
  // granting seat (#521, #522).
  const s = ready(facing, entry.move === 'shot' || entry.move === 'shotDown');
  const raw = (dir: string): string => dir === 'forward' ? (facing === 1 ? 'right' : 'left')
    : dir === 'back' ? (facing === 1 ? 'left' : 'right') : dir;
  for (const step of entry.steps) {
    for (const tap of step.seq ?? []) {
      const key = raw(tap.dir);
      frames(s, { [key]: true } as Partial<Input>, 4);
      frames(s, {}, 2);
      if (tap.taps === 2) {
        frames(s, { [key]: true } as Partial<Input>, 4);
        frames(s, {}, 2);
      }
    }
    if (step.button) {
      const held: Partial<Input> = {};
      for (const dir of step.hold ?? []) (held as Record<string, boolean>)[raw(dir)] = true;
      frames(s, { ...held, [step.button]: true } as Partial<Input>, 2);
      frames(s, held, 1);
    }
    frames(s, {}, 2);
  }
  // Drain until the recipe settles: a buffered second light starts once the jab lands.
  const seen: Attack[] = [];
  let last: Attack | undefined;
  for (let i = 0; i < 60; i++) {
    stepFight(s, idleInput(), dt);
    const kind = s.player.action?.kind;
    if (kind && kind !== last) { seen.push(kind); last = kind; }
  }
  return seen.at(-1);
}

test('the guide covers exactly the player command families, the Officer shots, and no other officer, worker or Animator attacks', () => {
  // The shared guide owns the Boxer's player commands and the two Officer shots;
  // the Officer's baton pair, the lights and the Animator's own clips are
  // curated in the versus worker guide and the WIP viewer.
  const playerMoves = (Object.keys(moves) as Attack[]).filter(move =>
    !workerAttacks.includes(move) && !OFFICER_ATTACK_IDS.includes(move) && !ANIMATOR_ATTACK_IDS.includes(move) && !SLIDER_ATTACK_IDS.includes(move) && !GRANDMA_ATTACK_IDS.includes(move) && !BANDIT_ATTACK_IDS.includes(move) && !ANGELIKA_ATTACK_IDS.includes(move)).sort();
  const covered = guideEntries.filter(entry => entry.move).map(entry => entry.move!).sort();
  assert.deepEqual(covered, [...playerMoves, 'shot' as Attack, 'shotDown' as Attack].sort(), 'the granted Officer shots join the catalog (#521, #522)');
  for (const move of workerAttacks) {
    assert.equal(guideEntryByMove(move), undefined, `worker move ${move} must not be a player command`);
  }
  for (const move of OFFICER_ATTACK_IDS.filter(move => move !== 'shot' && move !== 'shotDown')) {
    assert.equal(guideEntryByMove(move), undefined, `officer move ${move} stays in the fighter-specific guide`);
  }
  for (const move of ANIMATOR_ATTACK_IDS) {
    assert.equal(guideEntryByMove(move), undefined, `Animator move ${move} stays in the WIP viewer, not the Boxer guide`);
  }
  for (const move of SLIDER_ATTACK_IDS) {
    assert.equal(guideEntryByMove(move), undefined, `Slider move ${move} stays in the fighter-specific guide`);
  }
  for (const move of GRANDMA_ATTACK_IDS) {
    assert.equal(guideEntryByMove(move), undefined, `staged Grandma move ${move} stays in the fighter-specific guide`);
  }
  for (const move of BANDIT_ATTACK_IDS) {
    assert.equal(guideEntryByMove(move), undefined, `staged Bandit move ${move} stays in the fighter-specific guide`);
  }
  for (const move of ANGELIKA_ATTACK_IDS) {
    assert.equal(guideEntryByMove(move), undefined, `staged Angelika move ${move} stays in the fighter-specific guide`);
  }
  assert.equal(guideEntryById('series')?.move, undefined);
  assert.equal(guideEntryById('block')?.move, undefined);
});

test('every entry has complete RU and EN copy, and unknown locales fall back to RU', () => {
  for (const entry of guideEntries) {
    for (const locale of ['ru', 'en']) {
      const copy = guideCopy(entry, locale);
      assert.ok(copy.label && copy.use && copy.limit, `${entry.id} misses ${locale} copy`);
    }
    assert.equal(guideCopy(entry, 'de').label, guideCopy(entry, 'ru').label);
  }
});

test('recipes print arrows relative to the boxer side and device buttons', () => {
  const backfist = guideEntryById('backfist')!;
  assert.equal(formatRecipe(backfist.steps, keyboardLabels(1), 1), '← + K');
  assert.equal(formatRecipe(backfist.steps, keyboardLabels(1), -1), '→ + K');
  const sweep = guideEntryById('crouchSweep')!;
  assert.equal(formatRecipe(sweep.steps, keyboardLabels(1), 1), '↓ + ← + N');
  assert.equal(formatRecipe(sweep.steps, keyboardLabels(1), -1), '↓ + → + N');
  const long = guideEntryById('long')!;
  assert.equal(formatRecipe(long.steps, keyboardLabels(1), 1), '→ ×2 + K');
  assert.equal(formatRecipe(long.steps, padLabels(1), 1), '→ ×2 + X/□');
  const counter = guideEntryById('counter')!;
  assert.equal(formatRecipe(counter.steps, keyboardLabels(1), 1), '← › → + J');
  assert.equal(formatRecipe(counter.steps, keyboardLabels(1), -1), '→ › ← + J');
  const heelSlide = guideEntryById('heelSlide')!;
  assert.equal(formatRecipe(heelSlide.steps, keyboardLabels(1), 1), '← › → + N');
  assert.equal(formatRecipe(guideEntryById('jab')!.steps, padLabels(1), 1), 'A/×');
});

test('the DEV viewer catalog reuses the shared guide copy and recipes', () => {
  const boxer = characterById('boxer');
  for (const meta of boxer.scenes.filter(scene => scene.kind === 'attack')) {
    const copy = copyFor(boxer, meta);
    const entry = guideEntryByMove(meta.move!);
    assert.ok(copy && entry, `${meta.id} has no shared copy`);
    assert.equal(copy.label, guideCopy(entry, 'ru').label);
    assert.equal(copy.command, formatRecipe(entry.steps, keyboardLabels(1), 1));
    assert.ok(!/\b(вперёд|назад)\b/.test(copy.command), 'command prints arrows, not side words');
  }
});

const manifest = manifestJson as SpriteManifest;

function spriteCorners(state: Fight): [number, number][] {
  return previewFighterDraws(state, manifest, false).flatMap(draw => {
    const matrix = spriteMatrix(draw);
    const { width, height } = draw.frame;
    return ([[0, 0], [width, 0], [0, height], [width, height]] as const).map(([x, y]) => apply(matrix, x, y));
  });
}

/** The preview window keeps whole sprites, including hops, long reaches, knockdowns and throws. */
test('the guide preview frames every move at every phase', () => {
  const ids = [...new Set(guideEntries.flatMap(entry => entry.move ? [entry.move] : [])), 'block'];
  const seen = new Map<string, { hop: boolean; reach: boolean; down: boolean; flight: boolean }>();
  for (const id of ids) {
    const preview = new MovePreview(previewScene(id));
    preview.pause();
    const flags = { hop: false, reach: false, down: false, flight: false };
    const stride = Math.max(1, Math.floor(preview.totalSteps / 40));
    const indices = new Set<number>();
    for (let index = 0; index <= preview.totalSteps; index += stride) indices.add(index);
    indices.add(preview.totalSteps);
    for (const index of indices) {
      preview.seek(index);
      const state = preview.state;
      const crop = guidePreviewCrop(state, manifest, false);
      assert.ok(Math.abs(crop.sw / crop.sh - 16 / 9) < 0.02, `${id} crop is 16:9`);
      assert.ok(crop.sx >= -0.01 && crop.sy >= -0.01 && crop.sx + crop.sw <= 1600.5 && crop.sy + crop.sh <= 900.5, `${id} crop stays on the arena`);
      const points = spriteCorners(state);
      for (const [x, y] of points) {
        if (x < -1 || y < -1 || x > 1601 || y > 901) continue;
        assert.ok(x >= crop.sx - 1.5 && x <= crop.sx + crop.sw + 1.5 && y >= crop.sy - 1.5 && y <= crop.sy + crop.sh + 1.5,
          `${id}@${index} point ${x.toFixed(0)},${y.toFixed(0)} outside the preview`);
      }
      if (id === 'jab' && index === 0) {
        const head = Math.min(...points.map(([, y]) => y));
        assert.ok(head < 420, `jab head ${head} is still in the old cropped band`);
        assert.ok(crop.sy <= head + 1, 'the preview includes the jab head');
      }
      if (state.player.y > 20) flags.hop = true;
      if (Math.max(...points.map(([x]) => x)) > state.player.x + 180) flags.reach = true;
      if (state.worker.reaction === 'down' || state.worker.hp === 0) flags.down = true;
      if (state.transfer) flags.flight = true;
    }
    seen.set(id, flags);
  }
  assert.ok(seen.get('rising')!.hop, 'rising uppercut leaves the ground');
  assert.ok(seen.get('long')!.reach, 'long straight extends past the body');
  assert.ok(seen.get('rearKick')!.reach, 'rear kick extends past the body');
  for (const id of ['overhand', 'ram', 'heelSlide', 'crouchSweep']) {
    assert.ok(seen.get(id)!.down, `${id} knockdown stays in the preview`);
  }
  assert.ok(seen.get('heelSlide')!.flight, 'heel slide keeps the flying victim in the preview');
});

test('a Slider preview seats the Slider rather than the default Boxer', () => {
  const preview = new MovePreview(previewScene('sliderJabLeft', 'slider'));
  assert.equal(preview.state.match.p1, 'slider');
  assert.equal(preview.state.player.action?.kind, 'sliderJabLeft');
});

test('every recipe executes through the real recognizer on both sides', () => {
  for (const entry of guideEntries) {
    if (!entry.move) continue;
    for (const facing of [1, -1] as const) {
      assert.equal(execute(entry, facing), entry.move, `${entry.id} recipe must recognize as ${entry.move} (facing ${facing})`);
    }
  }
});
