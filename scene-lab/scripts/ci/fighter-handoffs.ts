import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIGHTERS, fighterPubliclyPickable, type FighterRegistry } from '../../src/fight/fighters.ts';
import { stages, type Stage } from '../../src/game/route.ts';

// These public fighters shipped before the handoff contract.
const legacyFighters = new Set(['boxer', 'worker', 'officer']);
const approvedArtUrl = /^https:\/\/github\.com\/gorecode\/mu-boxer-2\/(tree|blob)\/[a-f0-9]{40}\/[^\s]+$/;
const decisionUrl = /^https:\/\/github\.com\/gorecode\/mu-boxer-2\/issues\/[1-9]\d*(#issuecomment-[1-9]\d*)?$/;

function readManifest(path: string): Record<string, unknown> {
  const contents = readFileSync(path, 'utf8');
  let manifest: unknown;
  try {
    manifest = JSON.parse(contents);
  } catch (error) {
    throw new Error(`${path}: invalid JSON`, { cause: error });
  }
  assert(manifest && typeof manifest === 'object' && !Array.isArray(manifest), `${path}: expected a manifest object`);
  return manifest as Record<string, unknown>;
}

function checkHandoff(
  id: string, manifest: Record<string, unknown>, registry: FighterRegistry, story: readonly Stage[],
): void {
  const handoff = `Fighter handoff ${id}`;
  const { approvedArt, intent, promotionIssue, storyChapter, storyOmissionDecision, previewDecision } = manifest;
  assert(typeof approvedArt === 'string' && approvedArtUrl.test(approvedArt), `${handoff}: approvedArt must link to the pinned art files`);

  if (intent === 'preview-only') {
    assert(typeof previewDecision === 'string' && decisionUrl.test(previewDecision), `${handoff}: preview-only needs an owner decision link`);
    assert(!registry.has(id), `${handoff}: preview-only artwork cannot have a runtime fighter entry`);
    return;
  }

  assert(intent === 'playable', `${handoff}: intent must be playable or preview-only`);
  assert(typeof promotionIssue === 'number' && Number.isSafeInteger(promotionIssue) && promotionIssue > 0,
    `${handoff}: promotionIssue must be a positive safe-integer issue number`);
  assert(storyChapter === null || (typeof storyChapter === 'string' && storyChapter.trim() === storyChapter && storyChapter.length > 0),
    `${handoff}: storyChapter must name the intended chapter or be null while undecided`);
  if (storyOmissionDecision !== undefined) {
    assert(storyChapter === null && typeof storyOmissionDecision === 'string' && decisionUrl.test(storyOmissionDecision),
      `${handoff}: a Story omission needs an owner decision link and no chapter`);
  }

  if (!registry.has(id)) return;
  const fighter = registry.descriptor(id);
  if (fighter.publication.state === 'staged') {
    assert(fighter.publication.issue === promotionIssue, `${handoff}: staged fighter must point to promotion issue #${promotionIssue}`);
    return;
  }

  assert(fighterPubliclyPickable(id, registry), `${handoff}: release must enable the fighter in Versus and Free Practice`);
  if (storyOmissionDecision !== undefined) return;

  assert(storyChapter !== null, `${handoff}: resolve the Story chapter before release`);
  const encounter = story.findLast(stage => stage.id === storyChapter)?.encounter;
  assert(encounter?.character === id && encounter.temporary !== true && fighter.policy !== undefined,
    `${handoff}: Story chapter ${storyChapter} must stage the released fighter with a named CPU policy`);
}

export function checkFighterHandoffs(directory: string, registry: FighterRegistry, story: readonly Stage[]): void {
  const handoffs = new Set<string>();
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    assert(entry.isDirectory(), `${directory}: ${entry.name} must be a fighter handoff directory`);
    checkHandoff(entry.name, readManifest(join(directory, entry.name, 'manifest.json')), registry, story);
    handoffs.add(entry.name);
  }

  for (const id of registry.ids) {
    const publication = registry.descriptor(id).publication;
    if (publication.state === 'placeholder' || (publication.state === 'released' && legacyFighters.has(id))) continue;
    assert(handoffs.has(id), `Fighter ${id}: missing handoff/fighters/${id}/manifest.json`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  try {
    checkFighterHandoffs(fileURLToPath(new URL('../../../handoff/fighters/', import.meta.url)), FIGHTERS, stages);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
