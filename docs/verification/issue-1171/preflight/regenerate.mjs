/**
 * Rebuilds the #1171 browser-warped preflight frames and runs the repository
 * character-sprite-animation check_frames.py preflight.
 *
 * Run from the repository root (after `npm ci` in scene-lab/):
 *   node docs/verification/issue-1171/preflight/regenerate.mjs
 *
 * Exports warped PNGs with the game's own calibrateFighterFrame and
 * warmSpriteSegmentWarp in real Chromium via a temporary Vite dev server,
 * then runs check_frames.py on preflight.json and writes preflight.txt.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const sceneLab = path.join(root, 'scene-lab');
const require = createRequire(path.join(sceneLab, 'package.json'));
const { chromium } = require('@playwright/test');

const PORT = Number(process.env.PREFLIGHT_VITE_PORT || 4387);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const BASE = '/mu-boxer';
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch { /* not ready */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Vite dev server did not become ready at ${url}`);
}

const viteBin = path.join(sceneLab, 'node_modules/vite/bin/vite.js');
const server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--strictPort', '--port', String(PORT), `--base=${BASE}/`], {
  cwd: sceneLab, stdio: 'ignore',
});
const cleanup = () => { try { server.kill('SIGTERM'); } catch { /* already exited */ } };
process.on('exit', cleanup);

try {
  await waitForServer(`${ORIGIN}${BASE}/fight.html`);
  const browser = await chromium.launch({
    executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  await page.goto(`${ORIGIN}${BASE}/fight.html`);
  await page.waitForFunction(() => document.readyState === 'complete');

  const manifestRaw = JSON.parse(readFileSync(path.join(sceneLab, 'public/art/fight/manifest.json'), 'utf8'));
  const kebab = s => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const requests = [];
  for (let i = 0; i < 12; i++) requests.push({ key: `base-${i}`, category: 'angelika', index: i });
  for (const set of ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep']) {
    for (const index of [0, 1, 2]) requests.push({ key: `${set}-${index}`, category: set, index });
  }
  void manifestRaw;

  const exported = await page.evaluate(async ({ basePath, reqs }) => {
    const scaleMod = await import(`${basePath}/src/fight/fighter-scale.ts`);
    const presMod = await import(`${basePath}/src/fight/presentation.ts`);
    const setsMod = await import(`${basePath}/src/fight/sprite-sets.ts`);
    const manifest = await (await fetch(`${basePath}/art/fight/manifest.json`)).json();
    const images = new Map();
    const loadImg = url => new Promise((resolve, reject) => {
      if (images.has(url)) return resolve(images.get(url));
      const i = new Image();
      i.onload = () => { images.set(url, i); resolve(i); };
      i.onerror = () => reject(new Error(`image load failed: ${url}`));
      i.src = url;
    });
    const kebab = s => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    const items = [];
    for (const r of reqs) {
      const reuse = setsMod.reusedFrameSource(r.category, r.index);
      const srcCat = reuse ? reuse.category : r.category;
      const srcIdx = reuse ? reuse.index : r.index;
      const img = await loadImg(`${basePath}/art/fight/${kebab(srcCat)}-${srcIdx}.webp`);
      const raw = manifest[r.category][r.index];
      const frame = scaleMod.calibrateFighterFrame('angelika', raw, r.category, r.index);
      const family = scaleMod.angelikaSpriteFamily(r.category, r.index);
      const canvas = document.createElement('canvas');
      if (family === 'stand' || family === 'crouch') {
        const warped = presMod.warmSpriteSegmentWarp(img, frame, { family, sourceAnchorY: raw.anchorY, sourceScale: raw.scale });
        canvas.width = warped.width; canvas.height = warped.height;
        canvas.getContext('2d').drawImage(warped, 0, 0);
      } else {
        canvas.width = raw.width; canvas.height = raw.height;
        canvas.getContext('2d').drawImage(img, 0, 0);
      }
      items.push({ key: r.key, family, frame, pngBase64: canvas.toDataURL('image/png').split(',')[1] });
    }
    return {
      items,
      meta: {
        ANGELIKA_X_SCALE: scaleMod.ANGELIKA_X_SCALE,
        standCurve: scaleMod.ANGELIKA_STAND_CURVE,
        crouchCurve: scaleMod.ANGELIKA_CROUCH_CURVE,
        cutsceneRef: scaleMod.ANGELIKA_CUTSCENE_REFERENCE,
        idleLandmarks: scaleMod.ANGELIKA_IDLE_SOURCE_LANDMARKS,
      },
    };
  }, { basePath: BASE, reqs: requests });
  await browser.close();

  const byKey = Object.fromEntries(exported.items.map(i => [i.key, i]));
  const meta = exported.meta;
  mkdirSync(here, { recursive: true });

  // Cutscene reference crop PNG (regular PNG, no LFS).
  const csBox = [820, 180, 1235, 978];
  const pyCrop = spawnSync('python3', ['-c', `
from PIL import Image
Image.open(${JSON.stringify(path.join(root, 'scene-lab/public/art/service-final-v1.webp'))}).convert('RGB').crop(${JSON.stringify(csBox)}).save(${JSON.stringify(path.join(here, 'cutscene-standing.png'))}, optimize=True)
`]);
  if (pyCrop.status !== 0) throw new Error(`cutscene crop failed: ${pyCrop.stderr}`);

  const evalCurve = (curve, u) => {
    const [, u1, u2, u3] = curve.uKnots;
    const [h0, h1, h2, h3] = curve.hKnots;
    const [m0, m1, m2, m3] = curve.slopes;
    if (u <= 0) return u * m0;
    if (u <= u1) return h0 + u * m0;
    if (u <= u2) return h1 + (u - u1) * m1;
    if (u <= u3) return h2 + (u - u2) * m2;
    return h3 + (u - u3) * m3;
  };
  const pt = (x, y) => [Math.round(x * 100) / 100, Math.round(y * 1000) / 1000];
  const uCrown = (meta.idleLandmarks.anchorY - meta.idleLandmarks.crownY) * meta.idleLandmarks.scale;
  const hCrown = evalCurve(meta.standCurve, uCrown);
  const csScale = hCrown / (meta.cutsceneRef.angelika.soleY - meta.cutsceneRef.angelika.crownY);
  const csSoleY = meta.cutsceneRef.angelika.soleY;
  const csY0 = csBox[1];

  const WAIST = { 'idle-a': 650, 'idle-b': 650, crouch: 338, 'guard-high': 650, hurt: 303, 'near-palm': 372 };
  const baseReg = JSON.parse(readFileSync(path.join(root, 'handoff/fighters/angelika/base-v1/registration.json'), 'utf8')).frames;
  const normReg = JSON.parse(readFileSync(path.join(root, 'handoff/fighters/angelika/normals-v1/registration.json'), 'utf8')).frames;

  const approved = {
    'cutscene-standing': {
      file: 'cutscene-standing.png', sha256: sha256(readFileSync(path.join(here, 'cutscene-standing.png'))),
      scale: csScale, anchor: [1050 - csBox[0], csSoleY - csY0],
      segments: {
        'head-block': [pt(1010 - csBox[0], meta.cutsceneRef.angelika.crownY - csY0), pt(1010 - csBox[0], meta.cutsceneRef.angelika.chinY - csY0)],
        torso: [pt(1010 - csBox[0], meta.cutsceneRef.angelika.chinY - csY0), pt(1010 - csBox[0], meta.cutsceneRef.angelika.waistY - csY0)],
        legs: [pt(1010 - csBox[0], meta.cutsceneRef.angelika.waistY - csY0), pt(1010 - csBox[0], csSoleY - csY0)],
      },
    },
  };
  const frames = {};
  const standSpecs = [
    ['idle-a', 'base-0', baseReg, 'idle-a'], ['idle-b', 'base-1', baseReg, 'idle-b'],
    ['guard-high', 'base-7', baseReg, 'guard-high'], ['hurt', 'base-9', baseReg, 'hurt'],
    ['near-palm', 'angelikaNearPalm-2', normReg, 'near-palm'],
  ];
  for (const [name, key, regTable, regName] of standSpecs) {
    const item = byKey[key], f = item.frame, reg = regTable[regName];
    const rawAy = reg.anchor[1], rawS = reg.scale;
    const by = y => f.anchorY - evalCurve(meta.standCurve, (rawAy - y) * rawS) / f.scale;
    const x = reg.segments.face[1][0];
    const file = `corrected-${name}.png`;
    writeFileSync(path.join(here, file), Buffer.from(item.pngBase64, 'base64'));
    const entry = {
      file, scale: f.scale, anchor: [f.anchorX, f.anchorY],
      segments: {
        face: reg.segments.face.map(p => pt(p[0], by(p[1]))),
        hair: reg.segments.hair.map(p => pt(p[0], by(p[1]))),
        slipper: reg.segments.slipper.map(p => pt(p[0], by(p[1]))),
        'head-block': [pt(x, by(reg.segments.hair[0][1])), pt(x, by(reg.segments.face[1][1]))],
        torso: [pt(x, by(reg.segments.face[1][1])), pt(x, by(WAIST[name]))],
        legs: [pt(x, by(WAIST[name])), pt(x, by(rawAy))],
      },
    };
    if (name === 'near-palm') {
      entry.shortened = {
        legs: 'Forward palm-strike lunge drops the marked belt/waist row (372 on source cel) below upright stance; inspected on contact sheet and ruler crop',
      };
    }
    frames[name] = entry;
    if (name === 'idle-a') approved['corrected-idle-a'] = { ...entry, sha256: sha256(readFileSync(path.join(here, file))) };
  }

  const cItem = byKey['base-6'], cf = cItem.frame, creg = baseReg.crouch, cCurve = meta.crouchCurve;
  const cBy = y => cf.anchorY - evalCurve(cCurve, (creg.anchor[1] - y) * creg.scale) / cf.scale;
  const cx = creg.segments.face[1][0];
  writeFileSync(path.join(here, 'corrected-crouch.png'), Buffer.from(cItem.pngBase64, 'base64'));
  approved['corrected-crouch'] = {
    file: 'corrected-crouch.png', sha256: sha256(readFileSync(path.join(here, 'corrected-crouch.png'))),
    scale: cf.scale, anchor: [cf.anchorX, cf.anchorY],
    segments: {
      face: creg.segments.face.map(p => pt(p[0], cBy(p[1]))),
      hair: creg.segments.hair.map(p => pt(p[0], cBy(p[1]))),
      slipper: creg.segments.slipper.map(p => pt(p[0], cBy(p[1]))),
      'head-block': [pt(cx, cBy(creg.segments.hair[0][1])), pt(cx, cBy(creg.segments.face[1][1]))],
    },
  };
  for (const [reuseName, masterName] of [
    ['near-palm-opening', 'idle-a'], ['far-backhand-opening', 'idle-a'], ['shoulder-bump-opening', 'idle-a'], ['rehearsal-kick-opening', 'idle-a'],
    ['crouch-shoo-opening', 'crouch'], ['crouch-sweep-opening', 'crouch'],
  ]) {
    const m = approved[`corrected-${masterName}`];
    frames[reuseName] = { file: m.file, scale: m.scale, anchor: m.anchor, reuse: `corrected-${masterName}` };
  }

  const preflight = {
    approved,
    frames,
    checks: {
      face: { references: ['corrected-idle-a', 'corrected-crouch'], tolerance: 0.19 },
      hair: { references: ['corrected-idle-a', 'corrected-crouch'], tolerance: 0.18 },
      slipper: { references: ['corrected-idle-a', 'corrected-crouch'], tolerance: 0.17 },
      'head-block': { references: ['cutscene-standing'], tolerance: 0.08 },
      torso: { references: ['cutscene-standing'], tolerance: 0.10 },
      legs: { references: ['cutscene-standing'], tolerance: 0.06 },
    },
  };
  writeFileSync(path.join(here, 'preflight.json'), JSON.stringify(preflight, null, 2) + '\n');
  const check = spawnSync('python3', [path.join(root, '.claude/skills/character-sprite-animation/scripts/check_frames.py'), path.join(here, 'preflight.json')], { encoding: 'utf8' });
  writeFileSync(path.join(here, 'preflight.txt'), check.stdout + (check.stderr || ''));
  process.stdout.write(check.stdout);
  if (check.status !== 0) {
    process.stderr.write(`check_frames.py failed with exit ${check.status}\n`);
    process.exitCode = 1;
  }
} finally {
  cleanup();
}
