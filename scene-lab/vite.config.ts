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
    apply: 'build',
    configResolved(config) {
      artRoot = config.build.copyPublicDir ? config.publicDir : '';
    },
    async writeBundle({ dir }) {
      if (!artRoot) return;
      if (!dir) throw new Error('Missing build directory for the fighter artwork');
      await preparePalettes(artRoot, dir);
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
