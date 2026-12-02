import '../../src/style.css';
import { useEffect, useRef, useState } from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { observer } from 'mobx-react-lite';
import { Stage } from '../../src/player/app.tsx';
import { PlayerStore } from '../../src/player/store.ts';
import { browserServices } from '../../src/player/browser.ts';
import { compileScene } from '../../src/scene.ts';

configure({ enforceActions: 'always' });

const art = (name: string): string => `${import.meta.env.BASE_URL}art/${name}.webp`;
const wide = { scale: 1, x: 50, y: 50 };

/** The integrated etude staging rendered through the common Stage. */
const etude = compileScene({
  id: 'etude', title: '', subtitle: '', image: art('epilogue-city-v1'),
  imageAlt: 'Промышленный город', opponent: '',
  layers: [
    { id: 'city', z: 0, kind: 'art', image: art('epilogue-city-v1'), imageAlt: 'Промышленный город из эпилога' },
    { id: 'rail', z: 1, kind: 'art', image: art('precinct'), imageAlt: 'Передний план' },
    { id: 'art', z: 2, kind: 'art' },
    { id: 'shade', z: 3, kind: 'shade' },
    { id: 'texture', z: 4, kind: 'texture' },
    { id: 'flash', z: 5, kind: 'flash' },
    { id: 'blackout', z: 6, kind: 'blackout' },
    { id: 'fight', z: 7, kind: 'fight' },
    { id: 'title', z: 8, kind: 'title' },
  ],
  cues: [
    {
      id: 'all', label: '', duration: 6000, speaker: '', text: '', camera: wide,
      tracks: [
        { layer: 'city', prop: 'x', from: 0, to: -4, at: 800, duration: 4000 },
        { layer: 'rail', prop: 'x', from: 0, to: 12, at: 800, duration: 3200 },
        { layer: 'rail', prop: 'y', from: 150, to: 0, at: 800, duration: 1200, ease: 'power2.out' },
        { layer: 'rail', prop: 'rotate', from: -12, to: 0, at: 800, duration: 1200, ease: 'power2.out' },
        { layer: 'rail', prop: 'scale', from: 1.8, to: 1, at: 2300, duration: 350, ease: 'back.out(1.4)' },
      ],
    },
    { id: 'fade', label: '', duration: 1000, speaker: '', text: '', camera: wide,
      image: art('epilogue-city-v1'), imageAlt: 'Промышленный город из эпилога',
      blackout: { from: 0, to: 1 } },
  ],
});

const Host = observer(function Host() {
  const [store] = useState(() => new PlayerStore([etude], false, location.hash, browserServices));
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    store.connect();
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => store.setReducedMotion(media.matches);
    motion();
    let alive = true;
    let frame = 0;
    const loop = (now: number) => {
      if (!alive) return;
      store.tick(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      store.disconnect();
    };
  }, [store]);
  return (
    <main>
      <style>{`.stage [data-layer=rail] { position: absolute; inset: 20% 30% 55% 30%; width: 40% !important; height: 25% !important; }`}</style>
      <Stage store={store} stage={stage} />
      <button id="fixture-play" onClick={() => void store.play()}>Play</button>
      <button id="fixture-pause" onClick={() => store.pause()}>Pause</button>
      <input
        id="fixture-seek"
        type="range"
        min={0}
        max={store.scene.duration}
        value={store.timeline.time}
        step={1}
        onInput={(event) => store.seek(Number(event.currentTarget.value))}
      />
    </main>
  );
});

createRoot(document.getElementById('app')!).render(<StrictMode><Host /></StrictMode>);
