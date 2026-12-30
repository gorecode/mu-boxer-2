import { writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { preparePalettes } from './scripts/release/prepare-palettes.ts';

let artRoot = '';

export default defineConfig({
  base: './',
  // Diagnostic fight recordings name the revision they were made on; CI provides GITHUB_SHA,
  // local builds without one are marked `local` by the recorder.
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(process.env.GITHUB_SHA ?? '') },
  plugins: [react(), {
    name: 'fighter-palettes',
    configResolved(config) {
      artRoot = config.build.copyPublicDir ? config.publicDir : '';
    },
    async configureServer(server) {
      if (!artRoot) return;
      const images = new Map<string, Buffer>();
      await preparePalettes(artRoot, (file, image) => {
        images.set(server.config.base + file.split(sep).join('/'), image);
      });
      server.middlewares.use((request, response, next) => {
        const image = images.get(request.url?.split('?')[0] ?? '');
        if (!image || request.method !== 'GET' && request.method !== 'HEAD') return next();
        response.setHeader('Content-Type', 'image/webp');
        response.setHeader('Content-Length', image.length);
        response.end(request.method === 'HEAD' ? undefined : image);
      });
    },
    async writeBundle({ dir }) {
      if (!artRoot) return;
      if (!dir) throw new Error('Missing build directory for the fighter artwork');
      await preparePalettes(artRoot, (file, image) => writeFile(join(dir, file), image));
    },
  }],
  build: {
    rolldownOptions: {
      input: {
        main: 'index.html',
        game: 'game.html',
        scenes: 'scenes.html',
        fight: 'fight.html',
        practice: 'practice.html',
        replay: 'replay.html',
        animations: 'animations.html',
        'camera-lab': 'camera-lab.html',
        'lighting-lab': 'lighting-lab.html',
        'getup-lab': 'getup-lab.html',
      },
    },
  },
});
