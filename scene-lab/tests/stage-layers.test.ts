import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileScene, standardStageLayers, type LayerEase, type LayerTrack, type Scene, type StageLayer } from '../src/scene.ts';
import { createStageLayerTracks, initialLayerState, stageLayersAt, type LayerState, type StageLayerState } from '../src/player/layers.ts';

/** The etude staging: two art layers, entrance, a stamped impact and a fade. */
function etudeScene(lead = 800): Scene {
  const layers: StageLayer[] = [
    { id: 'city', z: 0, kind: 'art', image: 'city.webp', imageAlt: 'Город' },
    { id: 'rail', z: 1, kind: 'art', image: 'rail.webp', imageAlt: 'Передний план' },
    { id: 'art', z: 2, kind: 'art' },
    { id: 'shade', z: 3, kind: 'shade' },
    { id: 'texture', z: 4, kind: 'texture' },
    { id: 'flash', z: 5, kind: 'flash' },
    { id: 'blackout', z: 6, kind: 'blackout' },
    { id: 'fight', z: 7, kind: 'fight' },
    { id: 'title', z: 8, kind: 'title' },
  ];
  const total = lead + 5200;
  return {
    id: 'etude', title: '', subtitle: '', image: '', imageAlt: '', opponent: '', layers,
    cues: [{
      id: 'all', label: '', duration: total, speaker: '', text: '', camera: { scale: 1, x: 0, y: 0 },
      tracks: [
        { layer: 'city', prop: 'x', from: 0, to: -4, at: lead, duration: 4000 },
        { layer: 'rail', prop: 'x', from: 0, to: 12, at: lead, duration: 3200 },
        { layer: 'rail', prop: 'y', from: 150, to: 0, at: lead, duration: 1200, ease: 'power2.out' },
        { layer: 'rail', prop: 'rotate', from: -12, to: 0, at: lead, duration: 1200, ease: 'power2.out' },
        { layer: 'rail', prop: 'scale', from: 1.8, to: 1, at: lead + 1500, duration: 350, ease: 'back.out(1.4)' },
      ],
    }],
  };
}

function near(actual: StageLayerState, expected: StageLayerState): void {
  assert.deepEqual(Object.keys(actual).toSorted(), Object.keys(expected).toSorted());
  for (const [id, state] of Object.entries(expected)) {
    for (const key of Object.keys(initialLayerState) as (keyof LayerState)[]) {
      assert.ok(Math.abs(actual[id][key] - state[key]) < 0.000003, `${id}.${key}: ${actual[id][key]} ≠ ${state[key]}`);
    }
  }
}

/** The independent hand-written expectation for the etude staging. */
function expectedLayers(time: number, lead = 800): StageLayerState {
  if (!Number.isFinite(time)) throw new Error('time');
  const elapsed = Math.max(0, Math.min(lead + 5200, time) - lead) / 1000;
  const progress = (start: number, length: number) => Math.max(0, Math.min(1, (elapsed - start) / length));
  const enter = 1 - (1 - progress(0, 1.2)) ** 3;
  const impact = progress(1.5, 0.35) - 1;
  const settle = 1 + 2.4 * impact ** 3 + 1.4 * impact ** 2;
  return {
    city: { x: -4 * progress(0, 4), y: 0, scale: 1, rotate: 0, opacity: 1 },
    rail: { x: 12 * progress(0, 3.2), y: 150 * (1 - enter), scale: 1.8 - 0.8 * settle, rotate: -12 * (1 - enter), opacity: 1 },
    art: { ...initialLayerState },
  };
}

test('gsap tracks agree with the pure path and the hand expectation in both directions', () => {
  for (const lead of [0, 800, 1300, 2000]) {
    const scene = compileScene(etudeScene(lead));
    const track = createStageLayerTracks(scene);
    try {
      const times = new Set([0, scene.duration]);
      for (let time = 0; time < scene.duration; time += 10) times.add(time);
      for (const offset of [0, 600, 1200, 1500, 1675, 1850, 3200, 4000, 4500]) {
        for (const delta of [-1, 0, 1]) times.add(Math.max(0, lead + offset + delta));
      }
      const ordered = [...times].sort((a, b) => a - b);
      assert.ok(ordered.length > 500);
      for (const time of [...ordered, ...ordered.toReversed(), lead + 1675, 0]) {
        near(track.at(time), expectedLayers(time, lead));
        near(stageLayersAt(scene, time), expectedLayers(time, lead));
        near(track.at(time), stageLayersAt(scene, time));
      }
      const mid = track.at(lead + 600);
      assert.equal(mid.rail.y, 18.75);
      assert.equal(mid.rail.rotate, -1.5);
      assert.ok(track.at(lead + 1675).rail.scale < 1);
    } finally { track.dispose(); }
  }
});

test('reduced motion snaps each track to its settled value when the track starts', () => {
  const scene = compileScene(etudeScene());
  for (const time of [-100, 0, 799]) {
    near(stageLayersAt(scene, time, true), {
      city: { ...initialLayerState },
      rail: { x: 0, y: 150, scale: 1.8, rotate: -12, opacity: 1 },
      art: { ...initialLayerState },
    });
  }
  for (const time of [800, 1400, 2000, 2299]) {
    const reduced = stageLayersAt(scene, time, true);
    assert.equal(reduced.rail.y, 0);
    assert.equal(reduced.rail.rotate, 0);
    assert.equal(reduced.rail.scale, 1.8);
    assert.equal(reduced.rail.x, 12);
    assert.equal(reduced.city.x, -4);
  }
  for (const time of [2300, 2650, 3000]) {
    const settled = stageLayersAt(scene, time, true);
    assert.equal(settled.rail.y, 0);
    assert.equal(settled.rail.rotate, 0);
    assert.equal(settled.rail.scale, 1);
    assert.equal(settled.rail.x, 12);
  }
  assert.equal(stageLayersAt(scene, 799, false).rail.y, 150);
});

test('resources of pinned layers load with the scene and bad data fails compilation', () => {
  const scene = compileScene(etudeScene());
  assert.deepEqual(scene.layers.map(layer => layer.id),
    ['city', 'rail', 'art', 'shade', 'texture', 'flash', 'blackout', 'fight', 'title']);
  assert.ok(scene.layers.every((layer, index) => index === 0 || scene.layers[index - 1].z <= layer.z));

  const base = etudeScene();
  const cases: Scene[] = [
    { ...base, layers: [] },
    { ...base, layers: [{ id: '', z: 0, kind: 'art' }] },
    { ...base, layers: [...standardStageLayers.slice(0, 2), { ...standardStageLayers[0], z: 0 }] },
    { ...base, layers: [...standardStageLayers.slice(0, 2), { ...standardStageLayers[1], z: 1.5 }] },
    { ...base, layers: [...standardStageLayers.slice(0, 2), { ...standardStageLayers[1], kind: 'shade', z: 2, image: 'x.webp' }] },
    { ...base, layers: [...standardStageLayers.slice(0, 2), { ...standardStageLayers[1], kind: 'shade', z: 2, image: 'x.webp', imageAlt: '' }] },
    { ...base, layers: [{ id: 'art', z: 2, kind: 'art' }, { id: 'shade', z: 1, kind: 'shade' }, { id: 'fight', z: 0, kind: 'fight' }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'flash', prop: 'opacity', from: 0, to: 1, at: 0, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'ghost', prop: 'opacity', from: 0, to: 1, at: 0, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'skew', from: 0, to: 1, at: 0, duration: 100 } as unknown as LayerTrack] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'x', from: NaN, to: 1, at: 0, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'x', from: 0, to: 1, at: -1, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'x', from: 0, to: 1, at: base.cues[0].duration - 50, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'opacity', from: 0, to: 1.2, at: 0, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'scale', from: 0, to: 1, at: 0, duration: 100 }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [{ layer: 'city', prop: 'x', from: 0, to: 1, at: 0, duration: 100, ease: 'back.in(3)' as unknown as LayerEase }] }] },
    { ...base, cues: [{ ...base.cues[0], tracks: [
      { layer: 'city', prop: 'x', from: 0, to: 1, at: 0, duration: 300 },
      { layer: 'city', prop: 'x', from: 1, to: 2, at: 200, duration: 300 },
    ] }] },
  ];
  for (const [index, broken] of cases.entries()) {
    assert.throws(() => compileScene(broken), /сло|Дорожк|кривая|свойство/i, `case ${index} must fail`);
  }
});

test('invalid time, disposal and state isolation follow the track contract', () => {
  const scene = compileScene(etudeScene());
  const track = createStageLayerTracks(scene);
  near(track.at(-500), expectedLayers(0));
  near(track.at(99999), expectedLayers(6000));
  track.at(1400).rail.y = 99;
  assert.equal(track.at(1400).rail.y, 18.75);
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(() => track.at(value), /time/);
    assert.throws(() => stageLayersAt(scene, value), /time/);
  }
  track.dispose(); track.dispose();
  assert.throws(() => track.at(0), /disposed/);
});

test('a track seeds the layer with its from value and rewinds stay exact', () => {
  const base = etudeScene();
  const scene = compileScene({
    ...base,
    cues: [{ ...base.cues[0], tracks: [
      { layer: 'city', prop: 'opacity', from: 0.2, to: 0.8, at: 1000, duration: 500 },
    ] }],
  });
  const track = createStageLayerTracks(scene);
  try {
    for (const time of [0, 999, 1250, 1499, 1500, 3000]) {
      assert.ok(Math.abs(track.at(time).city.opacity - stageLayersAt(scene, time).city.opacity) < 1e-9, `forward ${time}`);
    }
    for (const time of [3000, 2000, 1500, 1250, 1000, 999, 500, 0]) {
      assert.ok(Math.abs(track.at(time).city.opacity - stageLayersAt(scene, time).city.opacity) < 1e-9, `reverse ${time}`);
    }
    assert.equal(track.at(0).city.opacity, 0.2);
    assert.equal(track.at(1000).city.opacity, 0.2);
    assert.equal(track.at(1250).city.opacity, stageLayersAt(scene, 1250).city.opacity);
    assert.equal(track.at(1500).city.opacity, 0.8);
    assert.equal(stageLayersAt(scene, 999, true).city.opacity, 0.2);
    assert.equal(stageLayersAt(scene, 1000, true).city.opacity, 0.8);
    assert.equal(stageLayersAt(scene, 1500, true).city.opacity, 0.8);
  } finally { track.dispose(); }
});
