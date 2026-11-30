import './style.css';
import { createFightApp } from './app.ts';
import { mountTraining } from './training.ts';

// Opt-in reduced arena raster for browser tests that measure logic or input: only ?renderScale=0.25 is
// supported and nothing is persisted, so an ordinary URL and every unmarked test keep the full backing store.
const renderScale = Number(new URLSearchParams(location.search).get('renderScale'));
createFightApp({
  page: true,
  // This page owns the DEV training panel; the game host never mounts it.
  training: mountTraining,
  renderScale: Number.isFinite(renderScale) ? renderScale : undefined,
});
