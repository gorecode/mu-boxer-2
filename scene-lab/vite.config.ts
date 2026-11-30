import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  // Diagnostic fight recordings name the revision they were made on; CI provides GITHUB_SHA,
  // local builds without one are marked `local` by the recorder.
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(process.env.GITHUB_SHA ?? '') },
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: {
        main: 'index.html',
        game: 'game.html',
        scenes: 'scenes.html',
        film: 'film.html',
        layered: 'layered.html',
        fight: 'fight.html',
        practice: 'practice.html',
        replay: 'replay.html',
        animations: 'animations.html',
        soundLab: 'sound-lab.html',
        'camera-lab': 'camera-lab.html',
        'lighting-lab': 'lighting-lab.html',
        'getup-lab': 'getup-lab.html',
      },
    },
  },
});
