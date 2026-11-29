// Офлайн-рендер короткого A/B-фрагмента боевых событий в WAV для прослушивания автором.
// Запуск из scene-lab/: `node src/sound-lab/render-ab-wav.ts` (Node 24+, требует Playwright).
// Поднимает Vite dev server и рендерит каждый вариант боевого фрагмента тем же кодом голосов.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const port = 4199;
const url = `http://127.0.0.1:${port}/`;
const outDir = new URL('../../../assets/prototypes/audio-lab-ab/', import.meta.url);

const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { stdio: 'pipe', detached: true });
const waitForServer = async (): Promise<void> => {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { await fetch(url); return; } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  throw new Error('Vite dev server не поднялся');
};

try {
  await waitForServer();
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(url);
  const result = await page.evaluate(async () => {
    const moduleId = '/src/sound-lab/render-offline.ts';
    const offline = await import(/* @vite-ignore */ moduleId) as {
      renderTraceSamples(id: string): Promise<Float32Array>;
      encodeWav(samples: Float32Array): ArrayBuffer;
      traceDuration: number;
      renderSampleRate: number;
    };
    const ids = ['baseline', 'dry', 'dense'];
    const wavs: Record<string, string> = {};
    for (const id of ids) {
      const samples = await offline.renderTraceSamples(id);
      const bytes = new Uint8Array(offline.encodeWav(samples));
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      wavs[id] = btoa(binary);
    }
    return { wavs, duration: offline.traceDuration, sampleRate: offline.renderSampleRate };
  });
  await browser.close();
  mkdirSync(outDir, { recursive: true });
  for (const [id, base64] of Object.entries(result.wavs)) {
    const file = new URL(`${id}-combat-fragment.wav`, outDir);
    writeFileSync(file, Buffer.from(base64, 'base64'));
    console.log(`written: ${file.pathname}`);
  }
  console.log(`fragment: ${result.duration.toFixed(2)} с, ${result.sampleRate} Гц, моно 16-бит`);
} finally {
  if (server.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* группа уже завершена */ } }
}
