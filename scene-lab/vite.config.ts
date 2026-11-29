import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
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
        animations: 'animations.html',
        soundLab: 'sound-lab.html',
        'camera-lab': 'camera-lab.html',
        'lighting-lab': 'lighting-lab.html',
        'getup-lab': 'getup-lab.html',
      },
    },
  },
});
