import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import type { FightScreen as FightState, FlowAction, VersusScreen as VersusState } from '../../src/game/flow.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import { VersusScreen } from '../../src/game/versus-screen.tsx';
import type { Stage } from '../../src/game/route.ts';
import type { CharacterId, ControllerKind } from '../../src/fight/types.ts';
import type { ArenaId } from '../../src/fight/arenas.ts';
import { fixtureArenas, FIXTURE_YARD_ID, installProofArenaNames } from '../arena-fixtures.ts';

/**
 * Arena-catalog proof host (#780): the real story `FightScreen` and the real
 * `VersusScreen` driven by a test-only catalog of two fixture arenas. Both
 * screens receive the catalog through their public presentation props; the
 * host only switches launches, exactly as a future selection flow would.
 */
installProofArenaNames();
i18n.changeLanguage('ru');

const registry = fixtureArenas();
const log = document.getElementById('host-log')!;
function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

const STORY_LINEUP: { p1: CharacterId; p2: CharacterId } = { p1: 'boxer', p2: 'worker' };

function storyStage(arena: ArenaId): Stage {
  return {
    id: 'worker',
    scene: 'worker',
    encounter: { kind: 'fight', opponent: 'Рабочий', character: 'worker', arena },
    next: null,
  };
}

function storyReducer(screen: FightState, action: FlowAction): FightState {
  switch (action.type) {
    case 'stage-ready':
      return screen.token === action.token && screen.load === 'loading' ? { ...screen, load: 'ready' } : screen;
    case 'stage-error':
      return screen.token === action.token ? { ...screen, load: 'error', paused: false } : screen;
    case 'stage-retry':
      return screen.load === 'error'
        ? { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null }
        : screen;
    case 'stage-pause':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...screen, paused: true } : screen;
    case 'stage-resume':
      return screen.token === action.token && screen.paused ? { ...screen, paused: false } : screen;
    case 'fight-result':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...screen, result: action.outcome } : screen;
    case 'fight-retry':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused
        && (screen.result === 'loss' || screen.result === 'draw')
        ? { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null }
        : screen;
    case 'fight-continue':
      note('continue');
      return screen;
    case 'quit-to-menu':
      note('quit');
      return screen;
    default:
      return screen;
  }
}

function StoryProbe({ arena }: { arena: ArenaId }) {
  const stage = useMemo(() => storyStage(arena), [arena]);
  const initial = useMemo<FightState>(() => ({
    kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null,
  }), [stage]);
  const [screen, dispatch] = useReducer(storyReducer, initial, value => value);
  useEffect(() => { note(`story ${arena}`); }, [arena]);
  return createElement(FightScreen, {
    screen,
    stage,
    arenas: registry,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: false,
    difficulty: 'street',
    renderScale: 0.25,
    dispatch,
  });
}

function versusReducer(screen: VersusState, action: FlowAction): VersusState {
  switch (action.type) {
    case 'versus-ready':
      return screen.token === action.token && screen.load === 'loading' ? { ...screen, load: 'ready' } : screen;
    case 'versus-error':
      return screen.token === action.token ? { ...screen, load: 'error' } : screen;
    case 'versus-retry':
      return screen.load === 'error' ? { ...screen, token: screen.token + 1, load: 'loading' } : screen;
    case 'versus-quit':
      note(screen.token === action.token ? 'quit' : 'stale quit');
      return screen;
    case 'versus-reselect':
      note(screen.token === action.token ? 'reselect' : 'stale reselect');
      return screen;
    default:
      return screen;
  }
}

function VersusProbe({ arena, controller }: { arena: ArenaId; controller: ControllerKind }) {
  const initial = useMemo<VersusState>(() => ({
    kind: 'versus', token: 1, load: 'loading', lineup: STORY_LINEUP, p1Controller: 'human', p2Controller: controller, arena,
  }), [arena, controller]);
  const [screen, dispatch] = useReducer(versusReducer, initial, value => value);
  useEffect(() => { note(`versus ${arena} ${controller}`); }, [arena, controller]);
  return createElement(VersusScreen, {
    screen,
    arenas: registry,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: false,
    renderScale: 0.25,
    dispatch,
  });
}

type ProbeMode = 'story' | 'versus';
interface Probe {
  mode: ProbeMode;
  arena: ArenaId;
  controller: ControllerKind;
  seq: number;
}

const initialParams = new URLSearchParams(location.search);
const initialProbe: Probe = {
  mode: initialParams.get('mode') === 'versus' ? 'versus' : 'story',
  arena: initialParams.get('arena') ?? FIXTURE_YARD_ID,
  controller: initialParams.get('cpu') === '1' ? 'ai' : 'human',
  seq: 0,
};
let launchExternal: (mode: ProbeMode, arena: string, controller?: ControllerKind) => void = () => undefined;

function App() {
  const [probe, setProbe] = useState<Probe>(initialProbe);
  const nextSeq = useRef(1);
  launchExternal = (mode, arena, controller = 'human') => {
    note(`launch ${mode} ${arena} ${controller}`);
    setProbe({ mode, arena, controller, seq: nextSeq.current++ });
  };
  return createElement(I18nextProvider, { i18n }, probe.mode === 'story'
    ? createElement(StoryProbe, { key: `story-${probe.seq}`, arena: probe.arena })
    : createElement(VersusProbe, { key: `versus-${probe.seq}`, arena: probe.arena, controller: probe.controller }));
}

// The host also exposes the fixture catalog for assertions without mounting it twice.
const api = {
  launch: (mode: ProbeMode, arena: string, controller: ControllerKind = 'human'): void => launchExternal(mode, arena, controller),
  log: (): string => log.textContent ?? '',
  arenaData: (name: string): string => document.querySelector('#arena')?.getAttribute(`data-${name}`) ?? '',
  sectionArena: (): string => document.querySelector('#game-fight, #game-versus')?.getAttribute('data-arena') ?? '',
  versusPhase: (): string => document.querySelector('.versus-fight')?.getAttribute('data-versus-phase') ?? '',
  launchId: (): string => document.querySelector('.versus-fight')?.getAttribute('data-launch') ?? '',
  arenaIds: (): readonly string[] => registry.ids,
  /** A pixel of the live Canvas in 1600 × 900 logical coordinates. */
  pixel: (x = 8, y = 8): { r: number; g: number; b: number; a: number } | null => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena');
    if (!canvas) return null;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const data = canvas.getContext('2d')?.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data;
    return data ? { r: data[0]!, g: data[1]!, b: data[2]!, a: data[3]! } : null;
  },
};
(window as unknown as { proofArena: typeof api }).proofArena = api;

createRoot(document.getElementById('arena-root')!).render(createElement(App));

