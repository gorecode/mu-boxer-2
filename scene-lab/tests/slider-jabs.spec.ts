import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Slider's approved rock-horns jab media
 * (#947): the scoped staging fixture draws both registered clips, the
 * double-horns finish and the Boxer comic recoil through the shipped manifest,
 * the shared pose registration resolver and the real Underpass renderer on one
 * unchanged camera, following the pinned preview schedule — the two distinct
 * preps, both fingertip contacts at the real registered Boxer's face height in
 * both facings, the comic recoil at each contact and the deadpan coda — and
 * reads the drawn silhouette and fingertip bands back from real Canvas pixels.
 * The runtime media are re-verified from the browser: served bytes hash to the
 * ledger, both cues decode, and a wrong preview file is refused by asset
 * validation instead of drawn. The production grants, input and CPU selection
 * are the companion tasks #948/#949. The evidence is the real Canvas, reviewed
 * by eye from the saved shots in docs/design/issue-947/.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-947');
const fixture = `${harness.devBase}/tests/fixtures/slider-jabs-stage.html`;

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string; cue?: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  bbox: number[]; crown?: number; sole_above_anchor: number; runtime: string; runtime_sha256: string;
  pose_bounds?: { facingRight: { front: number; back: number; top: number } };
  contact?: { left: number; right: number; bottom: number; top: number };
}
type StagingRecord = {
  key: 'previewStaging';
  audio: Record<string, string>;
  clips: Record<string, { label: string; poses: string[]; indices: number[] }>;
  schedule: Array<{ pose: string; ms: number; label: string; defender: string; impact: boolean; index: number | null }>;
};
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-rock-jabs-v2/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | StagingRecord)[];
const records = ledger.filter((entry): entry is LedgerRecord => entry.key !== 'previewStaging');
const staging = ledger.find(entry => entry.key === 'previewStaging') as StagingRecord;

/** The embedded direct-link schedule must equal the ledger's pinned segments. */
const SEGMENTS: Record<string, number[]> = {
  sliderJabLeft: [1, 2, 3, 4],
  sliderJabRight: [7, 8, 9, 10],
  sliderJabPairLR: [13, 14, 15, 16, 17, 18, 19],
  sliderJabPairRL: [22, 23, 24, 25, 26, 27, 28],
  sliderJabCoda: [19],
};

interface Beat { pose: string; ms: number; impact: boolean; recoil: boolean; label: string }
function segmentBeats(indices: number[]): Beat[] {
  return indices.map(index => {
    const entry = staging.schedule[index]!;
    return { pose: entry.pose, ms: entry.ms, impact: entry.impact, recoil: entry.defender === 'recoil', label: entry.label };
  });
}
const CLIP_INIT = Object.fromEntries(Object.entries(SEGMENTS).map(([kind, indices]) => {
  const beats = segmentBeats(indices);
  return [kind, {
    kind, poses: [...new Set(beats.map(beat => beat.pose))], beats,
  }];
})) as Record<string, { kind: string; poses: string[]; beats: Beat[] }>;

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

interface StageInfo {
  kind: string; poseName: string; predictedFrame: number; beat: number; facing: number; celPose: number; celPoseLocal: number; recoil: boolean;
  drawn: { category: string; index: number };
  contact: Array<{ left: number; bottom: number; right: number; top: number }>;
  contactWorld: { left: number; right: number; bottom: number; top: number } | null;
  faceWorld: { left: number; right: number; bottom: number; top: number };
  contactOnFace: boolean;
  defender: { x: number; facing: number };
}
interface Measurement {
  drawn: { category: string; index: number }; facing: number; pixels: number;
  forwardMin: number; forwardMax: number; bottom: number; top: number;
  fingertip: { forwardMin: number; forwardMax: number; bottom: number; top: number; pixels: number };
}

async function openPreview(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture);
  await page.waitForFunction(() =>
    (window as unknown as { sliderJabsStage?: { ready(): boolean } }).sliderJabsStage?.ready() === true,
  undefined, { timeout: 45_000 });
  expect(errors, 'the staging fixture loads without page errors').toEqual([]);
}

async function initClips(page: Page): Promise<void> {
  await page.evaluate(clips => {
    (window as unknown as {
      sliderJabsStage: { init(value: { clips: Array<{ kind: string; poses: string[]; beats: Beat[] }> }): void };
    }).sliderJabsStage.init({ clips: Object.values(clips) });
  }, CLIP_INIT);
}

async function stage(page: Page, request: { kind: string; beat: number; facing: 1 | -1; recoil: boolean }, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([req, save]) => {
    const host = (window as unknown as {
      sliderJabsStage: { stage(value: typeof req): StageInfo; canvasDataUrl(): string };
    }).sliderJabsStage;
    const facts = host.stage(req);
    return { facts, url: save ? host.canvasDataUrl() : null };
  }, [request, file !== null] as const);
  if (file && info.url) writeFileSync(path.join(shots, file), Buffer.from(info.url.split(',')[1]!, 'base64'));
  return info.facts;
}

async function measure(page: Page, request: { kind: string; beat: number; facing: 1 | -1; recoil: boolean }): Promise<Measurement> {
  return page.evaluate(req => (window as unknown as {
    sliderJabsStage: { measure(value: typeof req): Measurement };
  }).sliderJabsStage.measure(req), request);
}

async function contactSheet(page: Page, file: string): Promise<void> {
  const url = await page.evaluate(() => (window as unknown as {
    sliderJabsStage: { contactSheet(): string };
  }).sliderJabsStage.contactSheet());
  writeFileSync(path.join(shots, file), Buffer.from(url.split(',')[1]!, 'base64'));
}

/** Opaque-pixel count of one world rect on the staged canvas (identity camera: screen y is ground − height). */
async function regionPixels(page: Page, rect: { left: number; right: number; bottom: number; top: number }): Promise<number> {
  return page.evaluate(value => (window as unknown as {
    sliderJabsStage: { regionPixels(rect: { left: number; top: number; right: number; bottom: number }): number };
  }).sliderJabsStage.regionPixels({
    left: value.left, right: value.right,
    top: 820 - value.top, bottom: 820 - value.bottom,
  }), rect);
}

test('the embedded direct-link schedule matches the export ledger beat for beat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  await openPreview(page);
  const embedded = await page.evaluate(() => (window as unknown as {
    sliderJabsStage: { schedule(): Record<string, { poses: string[]; beats: Beat[] }> };
  }).sliderJabsStage.schedule());
  for (const [kind, indices] of Object.entries(SEGMENTS)) {
    const expected = segmentBeats(indices);
    expect(embedded[kind]!.poses, `${kind}: the direct-link poses`).toEqual(CLIP_INIT[kind]!.poses);
    expect(embedded[kind]!.beats.map(beat => ({ pose: beat.pose, ms: beat.ms, impact: beat.impact, recoil: beat.recoil })),
      `${kind}: the direct-link beats follow the pinned schedule`).toEqual(
      expected.map(beat => ({ pose: beat.pose, ms: beat.ms, impact: beat.impact, recoil: beat.recoil })));
    if (kind !== 'sliderJabCoda') {
      expect(embedded[kind]!.beats.map(beat => beat.label), `${kind}: the direct-link labels`).toEqual(expected.map(beat => beat.label));
    }
  }
  const embeddedContacts = await page.evaluate(() => (window as unknown as {
    sliderJabsStage: { contacts(): Record<string, { left: number; right: number; bottom: number; top: number }> };
  }).sliderJabsStage.contacts());
  for (const record of records.filter(entry => entry.contact)) {
    expect(embeddedContacts[record.pose!]!, `${record.id}: the staging zones equal the ledger contact`).toEqual(
      { left: record.contact!.left, right: record.contact!.right, bottom: record.contact!.bottom, top: record.contact!.top });
  }
});

test('both approved contacts reach the real registered Boxer face in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);
  await initClips(page);

  for (const facing of [-1, 1] as const) {
    for (const [kind, file] of [['sliderJabLeft', `slider-jabs-left-contact-mirrored-1600x900.png`],
      ['sliderJabRight', `slider-jabs-right-contact-mirrored-1600x900.png`]] as const) {
      const beat = CLIP_INIT[kind].beats.findIndex(entry => entry.impact);
      const facts = await stage(page, { kind, beat, facing, recoil: false }, facing === -1 ? file : null);
      expect(facts.drawn, `${kind} draws the registered clip set`).toEqual({ category: 'sliderJabs', index: facts.predictedFrame });
      expect(facts.contactOnFace, `${kind} facing ${facing}: the calibrated touch lands on the registered face box`).toBe(true);
      // The real registered Boxer stands at his mark and his face draws there.
      const facePixels = await regionPixels(page, facts.faceWorld);
      expect(facePixels, `${kind} facing ${facing}: the defender's registered face draws`).toBeGreaterThan(50);
      // The drawn fingertip band reads back where the registered zone predicts.
      const drawn = await measure(page, { kind, beat, facing, recoil: false });
      expect(drawn.drawn.index, 'the measured cel is the staged contact').toBe(facts.predictedFrame);
      const zone = records.find(entry => entry.id === (kind === 'sliderJabLeft' ? 'slider-jab-left-hit' : 'slider-jab-right-hit'))!.contact!;
      expect(Math.abs(drawn.fingertip.forwardMax - (facing === 1 ? zone.right : zone.left)), `facing ${facing}: the drawn reach matches the registered zone`).toBeLessThan(10);
      expect(Math.abs(drawn.fingertip.top - zone.top), `facing ${facing}: the drawn contact top matches`).toBeLessThan(10);
      expect(Math.abs(drawn.fingertip.bottom - zone.bottom), `facing ${facing}: the drawn contact bottom matches`).toBeLessThan(10);
      expect(drawn.fingertip.pixels, 'the fingertip window draws solid pixels').toBeGreaterThan(8);
    }
  }
  // The two contacts stay distinguishable: distinct preps and distinct silhouettes.
  const leftPrep = await stage(page, { kind: 'sliderJabLeft', beat: 0, facing: -1, recoil: false }, 'slider-jabs-left-prep-mirrored-1600x900.png');
  const rightPrep = await stage(page, { kind: 'sliderJabRight', beat: 0, facing: -1, recoil: false }, 'slider-jabs-right-prep-mirrored-1600x900.png');
  expect(leftPrep.poseName).toBe('left-prep');
  expect(rightPrep.poseName).toBe('right-prep');
  const leftRecord = records.find(entry => entry.pose === 'left-prep')!;
  const rightRecord = records.find(entry => entry.pose === 'right-prep')!;
  expect(leftRecord.pose_bounds!.facingRight.front).not.toBe(rightRecord.pose_bounds!.facingRight.front);
  await contactSheet(page, 'slider-jabs-contact-sheet-3200x1800.png');
});

test('the comic recoil and the deadpan coda stage the approved finish beats', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);
  await initClips(page);

  // The recoil beat: the standing Boxer gives way to the comic recoil drawing
  // at his own mark, in both facings.
  async function regionDigest(page: Page, rect: { left: number; right: number; bottom: number; top: number }): Promise<string> {
    return page.evaluate(value => (window as unknown as {
      sliderJabsStage: { regionDigest(rect: { left: number; top: number; right: number; bottom: number }): string };
    }).sliderJabsStage.regionDigest({
      left: value.left, right: value.right,
      top: 820 - value.top, bottom: 820 - value.bottom,
    }), rect);
  }
  for (const facing of [-1, 1] as const) {
    const hold = CLIP_INIT.sliderJabLeft.beats.findIndex(entry => entry.recoil);
    const standing = await stage(page, { kind: 'sliderJabLeft', beat: hold - 1, facing, recoil: false }, null);
    const idlePixels = await regionPixels(page, standing.faceWorld);
    const idleDigest = await regionDigest(page, standing.faceWorld);
    const facts = await stage(page, { kind: 'sliderJabLeft', beat: hold, facing, recoil: true },
      facing === -1 ? 'slider-jabs-recoil-mirrored-1600x900.png' : 'slider-jabs-recoil-1600x900.png');
    expect(facts.recoil, 'the recoil beat replaces the standing defender').toBe(true);
    const recoilPixels = await regionPixels(page, facts.faceWorld);
    expect(recoilPixels, 'the comic recoil draws at the mark').toBeGreaterThan(50);
    expect(await regionDigest(page, facts.faceWorld), 'the recoil drawing replaces the standing Boxer at the mark').not.toBe(idleDigest);
    void idlePixels;
  }
  // Both pair orders play the pinned choreography and finish with the coda.
  for (const [kind, file] of [['sliderJabPairLR', 'slider-jabs-pair-left-right-coda-1600x900.png'],
    ['sliderJabPairRL', 'slider-jabs-pair-right-left-coda-1600x900.png']] as const) {
    const beats = CLIP_INIT[kind].beats;
    const impacts = beats.map((beat, index) => beat.impact ? index : -1).filter(index => index >= 0);
    expect(impacts.length, 'the pair stages two contacts').toBe(2);
    for (const [order, beat] of impacts.entries()) {
      const facts = await stage(page, { kind, beat, facing: -1, recoil: false },
        `${file.replace('-coda-', `-contact${order + 1}-`)}`);
      expect(facts.contactOnFace, `${kind} contact ${order + 1} lands on the face`).toBe(true);
      expect(staging.schedule[SEGMENTS[kind]![beat]]!.impact, 'the staged beat is the pinned impact').toBe(true);
    }
    const coda = await stage(page, { kind, beat: beats.length - 1, facing: -1, recoil: false }, file);
    expect(coda.poseName, 'the pair finishes with the double-horns coda').toBe('coda');
    expect(coda.drawn, 'the coda draws the finish cel').toEqual({ category: 'sliderJabs', index: 4 });
  }
});

test('the direct links stage each clip through the real renderer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(120_000);
  for (const [name, kind, poses] of [
    ['left', 'sliderJabLeft', ['left-prep', 'left-hit']],
    ['right', 'sliderJabRight', ['right-prep', 'right-hit']],
    ['coda', 'sliderJabCoda', ['coda']],
    ['left-right', 'sliderJabPairLR', ['left-prep', 'left-hit', 'right-prep', 'right-hit', 'coda']],
    ['right-left', 'sliderJabPairRL', ['right-prep', 'right-hit', 'left-prep', 'left-hit', 'coda']],
  ] as const) {
    const frames: Record<string, number> = { 'left-prep': 0, 'left-hit': 1, 'right-prep': 2, 'right-hit': 3, coda: 4 };
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${fixture}?clip=${name}`);
    await page.waitForFunction(value =>
      (window as unknown as { sliderJabsStage?: { ready(): boolean } }).sliderJabsStage?.ready() === true &&
      document.querySelector<HTMLCanvasElement>('#preview-canvas')?.dataset.clip === value,
    kind, { timeout: 45_000 });
    const drawn = new Set<string>();
    for (let tick = 0; tick < 24; tick++) {
      const sprite = await page.locator('#preview-canvas').getAttribute('data-sprite');
      const pose = await page.locator('#preview-canvas').getAttribute('data-pose');
      if (sprite && pose) drawn.add(`${sprite}:${pose}`);
      await page.waitForTimeout(140);
    }
    for (const pose of poses) {
      expect([...drawn], `${name}: the direct link cycles the registered cels`).toContainEqual(`sliderJabs-${frames[pose]}:${pose}`);
    }
    expect(errors, 'the direct link stages without page errors').toEqual([]);
  }
});

test('the served media hash to the ledger and both cues decode; a wrong preview file is refused', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(60_000);
  await page.goto(fixture);
  await page.waitForFunction(() =>
    (window as unknown as { sliderJabsStage?: { ready(): boolean; refused(): string | null } }).sliderJabsStage?.ready() === true,
  undefined, { timeout: 45_000 });
  const result = await page.evaluate(async ledgerEntries => {
    const digest = async (url: string): Promise<string> => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`failed to load ${url}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    };
    const media = [];
    for (const entry of ledgerEntries) {
      const url = `../../${entry.runtime.replace('scene-lab/public/', '')}`;
      media.push({ id: entry.id, url, hash: await digest(url), ledger: entry.runtime_sha256 });
    }
    const audio = [];
    for (const url of ['../../audio/fight/slider-jab-tap.wav', '../../audio/fight/slider-jab-coda.wav']) {
      const response = await fetch(url);
      const bytes = await response.arrayBuffer();
      const context = new AudioContext();
      const decoded = await context.decodeAudioData(bytes);
      await context.close();
      audio.push({ url, seconds: Math.round(decoded.duration * 1000) / 1000, channels: decoded.numberOfChannels });
    }
    return { media, audio };
  }, records.filter(entry => entry.key !== 'sliderJabAudio'));
  for (const entry of result.media) {
    expect(entry.hash, `${entry.id}: the served bytes are the ledger's approved encoding`).toBe(entry.ledger);
  }
  expect(result.audio.map(entry => entry.channels), 'both cues decode as mono one-shots').toEqual([1, 1]);
  expect(result.audio.every(entry => entry.seconds > 0.05 && entry.seconds < 2), 'the cues are short one-shots').toBe(true);

  // The refusal path: a preview file that arrives wrong is refused by asset
  // validation instead of drawn resized or missing.
  const refusedPage = await page.context().newPage();
  const errors: string[] = [];
  refusedPage.on('pageerror', error => errors.push(error.message));
  await refusedPage.goto(`${fixture}?corrupt=1`);
  await refusedPage.waitForFunction(() =>
    (window as unknown as { sliderJabsStage?: { refused(): string | null } }).sliderJabsStage?.refused() !== null,
  undefined, { timeout: 45_000 });
  const refusal = await refusedPage.evaluate(() =>
    (window as unknown as { sliderJabsStage: { refused(): string | null } }).sliderJabsStage.refused());
  expect(refusal, 'the wrong preview file is refused by asset validation').toContain('refused');
  expect(errors, 'the refusal surfaces as a load failure, not a crash').toEqual([]);
  await refusedPage.close();
});
