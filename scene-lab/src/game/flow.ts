import { ARENAS, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { cpuPolicyDrivesSeat } from '../fight/cpu-policy.ts';
import type { ControllerKind } from '../fight/types.ts';
import { FIGHTERS } from '../fight/fighters.ts';
import { versusArenaController, type VersusLineup } from './versus-match.ts';
import { firstStageId, isStageId, stageById, type StageId } from './route.ts';

export type Outcome = 'win' | 'loss' | 'draw';
export type LoadState = 'loading' | 'ready' | 'error';

/** Why the intro plays: a replay returns to the menu, a new game continues into the prologue. */
export type IntroContext = 'backstory' | 'new-game';

export interface IntroScreen {
  kind: 'intro';
  /** Identifies this launch; callbacks with another token are stale. */
  token: number;
  context: IntroContext;
  load: LoadState;
  /** Set by the compact pause menu; the flow only clears it with an explicit resume. */
  paused: boolean;
}

export type MenuFocus = 'dev' | 'settings' | 'practice' | 'backstory' | 'versus';

export interface MenuScreen {
  kind: 'menu';
  /** Set when the menu returns from a submenu or the practice page: that item takes focus back. */
  focus?: MenuFocus;
}

export interface CutsceneScreen {
  kind: 'cutscene';
  stage: StageId;
  token: number;
  load: LoadState;
  paused: boolean;
}

export interface FightScreen {
  kind: 'fight';
  stage: StageId;
  token: number;
  load: LoadState;
  paused: boolean;
  /** Set only when the adapter shows the existing result screen. */
  result: Outcome | null;
}

export interface CompletedScreen {
  kind: 'completed';
}

export interface DevScreen {
  kind: 'dev';
}

export interface SettingsScreen {
  kind: 'settings';
}

export interface VersusSelectScreen {
  kind: 'versus-select';
}

/** One local-versus launch. The match reducer inside the host owns rounds and the score. */
export interface VersusScreen {
  kind: 'versus';
  token: number;
  load: LoadState;
  lineup: VersusLineup;
  /** Controller of seat p1 for the whole match; a CPU seat stays device-free. */
  p1Controller: ControllerKind;
  /** Controller of seat p2 for the whole match; a CPU seat stays device-free. */
  p2Controller: ControllerKind;
  /** Arena identity bound for this match; a new accepted launch may select another. */
  arena: ArenaId;
}

export type Screen =
  | IntroScreen
  | MenuScreen
  | CutsceneScreen
  | FightScreen
  | DevScreen
  | SettingsScreen
  | VersusSelectScreen
  | VersusScreen
  | CompletedScreen;

export interface FlowState {
  screen: Screen;
  /** Monotonic launch counter. Every new intro, cutscene or fight consumes one. */
  nextToken: number;
  /**
   * Chapter position of the active run. `null` means no resumable chapter.
   * Persistence stays outside this reducer.
   */
  campaign: StageId | null;
}

export type FlowAction =
  | { type: 'new-game' }
  | { type: 'resume-chapter'; stage: string }
  | { type: 'backstory' }
  | { type: 'intro-ready'; token: number }
  | { type: 'intro-error'; token: number }
  | { type: 'intro-retry' }
  | { type: 'intro-pause'; token: number }
  | { type: 'intro-resume'; token: number }
  | { type: 'intro-skip'; token: number }
  | { type: 'intro-end'; token: number }
  | { type: 'stage-ready'; token: number }
  | { type: 'stage-error'; token: number }
  | { type: 'stage-retry' }
  | { type: 'stage-pause'; token: number }
  | { type: 'stage-resume'; token: number }
  | { type: 'scene-end'; token: number }
  | { type: 'scene-skip'; token: number }
  | { type: 'fight-result'; token: number; outcome: Outcome }
  | { type: 'fight-continue'; token: number }
  | { type: 'fight-retry'; token: number }
  | { type: 'quit-to-menu'; token: number }
  | { type: 'back-to-menu' }
  | { type: 'open-dev-tools' }
  | { type: 'dev-back' }
  | { type: 'open-settings' }
  | { type: 'settings-back' }
  | { type: 'open-versus' }
  | { type: 'versus-exit' }
  | { type: 'versus-launch'; lineup: VersusLineup; p1Controller?: ControllerKind; p2Controller: ControllerKind; arena?: ArenaId }
  | { type: 'versus-ready'; token: number }
  | { type: 'versus-error'; token: number }
  | { type: 'versus-retry' }
  | { type: 'versus-quit'; token: number }
  | { type: 'versus-reselect'; token: number };

/**
 * `campaign` seeds the shell with the persisted chapter position; a shell
 * without a save passes nothing. The menu offers Continue exactly when this
 * holds a valid stage.
 */
export function createFlowState(focus?: MenuFocus, campaign?: StageId | null): FlowState {
  return {
    screen: focus ? { kind: 'menu', focus } : { kind: 'menu' },
    nextToken: 1,
    campaign: campaign ?? null,
  };
}

export function currentToken(state: FlowState): number | undefined {
  const { screen } = state;
  return screen.kind === 'intro' || screen.kind === 'cutscene' || screen.kind === 'fight' || screen.kind === 'versus'
    ? screen.token
    : undefined;
}

export function currentStage(state: FlowState): StageId | undefined {
  const { screen } = state;
  return screen.kind === 'cutscene' || screen.kind === 'fight'
    ? screen.stage
    : undefined;
}

function launched<T extends IntroScreen | CutsceneScreen | FightScreen | VersusScreen>(
  state: FlowState,
  create: (token: number) => T,
): FlowState {
  const token = state.nextToken;
  return { ...state, screen: create(token), nextToken: token + 1 };
}

function cutscene(stage: StageId, token: number): CutsceneScreen {
  return { kind: 'cutscene', stage, token, load: 'loading', paused: false };
}

function intro(context: IntroContext, token: number): IntroScreen {
  return { kind: 'intro', token, context, load: 'loading', paused: false };
}

function finishIntro(state: FlowState, screen: IntroScreen): FlowState {
  if (screen.context === 'new-game') {
    return launched(remember(state, firstStageId), (token) => cutscene(firstStageId, token));
  }
  return { ...state, screen: { kind: 'menu', focus: 'backstory' } };
}

function fight(stage: StageId, token: number): FightScreen {
  return { kind: 'fight', stage, token, load: 'loading', paused: false, result: null };
}

function toMenu(state: FlowState, focus?: MenuFocus): FlowState {
  return { ...state, screen: focus ? { kind: 'menu', focus } : { kind: 'menu' } };
}

function versusFight(
  lineup: VersusLineup,
  p1Controller: ControllerKind,
  p2Controller: ControllerKind,
  arena: ArenaId,
  token: number,
): VersusScreen {
  return {
    kind: 'versus',
    token,
    load: 'loading',
    lineup: { p1: lineup.p1, p2: lineup.p2 },
    p1Controller,
    p2Controller,
    arena,
  };
}

function remember(state: FlowState, stage: StageId): FlowState {
  return state.campaign === stage ? state : { ...state, campaign: stage };
}

function forget(state: FlowState): FlowState {
  return state.campaign === null ? state : { ...state, campaign: null };
}

function advance(state: FlowState, stage: StageId): FlowState {
  const next = stageById(stage).next;
  if (!next) return { ...forget(state), screen: { kind: 'completed' } };
  return launched(remember(state, next), (token) => cutscene(next, token));
}

function matches(screen: IntroScreen | CutsceneScreen | FightScreen, token: number): boolean {
  return screen.token === token;
}

/** Natural end and an explicit skip share one guarded transition. */
function finishCutscene(state: FlowState): FlowState {
  const { screen } = state;
  if (screen.kind !== 'cutscene') return state;
  const definition = stageById(screen.stage);
  if (definition.encounter?.kind === 'fight') {
    return launched(state, (token) => fight(screen.stage, token));
  }
  return advance(state, screen.stage);
}

export function reduceFlow(state: FlowState, action: FlowAction, arenas: ArenaRegistry = ARENAS): FlowState {
  const { screen } = state;

  switch (action.type) {
    case 'new-game': {
      if (screen.kind !== 'menu') return state;
      return launched(forget(state), (token) => intro('new-game', token));
    }

    case 'resume-chapter': {
      const stage = action.stage;
      if (screen.kind !== 'menu' || !isStageId(stage)) return state;
      return launched(remember(state, stage), (token) => cutscene(stage, token));
    }

    case 'backstory': {
      if (screen.kind !== 'menu') return state;
      return launched(state, (token) => intro('backstory', token));
    }

    case 'intro-ready': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || screen.load !== 'loading') return state;
      return { ...state, screen: { ...screen, load: 'ready' } };
    }

    case 'intro-error': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || screen.load === 'error') return state;
      return { ...state, screen: { ...screen, load: 'error' } };
    }

    case 'intro-retry': {
      if (screen.kind !== 'intro' || screen.load !== 'error') return state;
      return launched(state, (token) => intro(screen.context, token));
    }

    case 'intro-pause': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || screen.paused) return state;
      return { ...state, screen: { ...screen, paused: true } };
    }

    case 'intro-resume': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || !screen.paused) return state;
      return { ...state, screen: { ...screen, paused: false } };
    }

    case 'intro-skip': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || screen.paused) return state;
      return finishIntro(state, screen);
    }

    case 'intro-end': {
      if (screen.kind !== 'intro' || !matches(screen, action.token) || screen.load !== 'ready' || screen.paused) {
        return state;
      }
      return finishIntro(state, screen);
    }

    case 'stage-ready': {
      if (screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (!matches(screen, action.token) || screen.load !== 'loading' || screen.paused) return state;
      return { ...state, screen: { ...screen, load: 'ready' } };
    }

    case 'stage-error': {
      if (screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (!matches(screen, action.token) || screen.load === 'error') return state;
      return { ...state, screen: { ...screen, load: 'error', paused: false } };
    }

    case 'stage-retry': {
      if (screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (screen.load !== 'error') return state;
      if (screen.kind === 'cutscene') return launched(state, (token) => cutscene(screen.stage, token));
      return launched(state, (token) => fight(screen.stage, token));
    }

    case 'stage-pause': {
      if (screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (!matches(screen, action.token) || screen.load !== 'ready' || screen.paused) return state;
      if (screen.kind === 'fight' && screen.result !== null) return state;
      return { ...state, screen: { ...screen, paused: true } };
    }

    case 'stage-resume': {
      if (screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (!matches(screen, action.token) || !screen.paused) return state;
      return { ...state, screen: { ...screen, paused: false } };
    }

    case 'scene-end':
    case 'scene-skip': {
      if (screen.kind !== 'cutscene' || !matches(screen, action.token) || screen.paused) return state;
      if (action.type === 'scene-end' ? screen.load !== 'ready' : screen.load === 'loading') return state;
      return finishCutscene(state);
    }

    case 'fight-result': {
      if (screen.kind !== 'fight' || !matches(screen, action.token) ||
        screen.load !== 'ready' || screen.paused || screen.result !== null) return state;
      const successor = action.outcome === 'win' ? stageById(screen.stage).next : null;
      const progressed = successor ? remember(state, successor) : state;
      return { ...progressed, screen: { ...screen, result: action.outcome } };
    }

    case 'fight-continue': {
      if (screen.kind !== 'fight' || !matches(screen, action.token) ||
        screen.load !== 'ready' || screen.paused || screen.result !== 'win') return state;
      return advance(state, screen.stage);
    }

    case 'fight-retry': {
      if (screen.kind !== 'fight' || !matches(screen, action.token) ||
        screen.load !== 'ready' || screen.paused ||
        (screen.result !== 'loss' && screen.result !== 'draw')) return state;
      return launched(state, (token) => fight(screen.stage, token));
    }

    case 'quit-to-menu': {
      if (screen.kind !== 'intro' && screen.kind !== 'cutscene' && screen.kind !== 'fight') return state;
      if (!matches(screen, action.token)) return state;
      return toMenu(state);
    }

    case 'back-to-menu': {
      if (screen.kind !== 'completed') return state;
      return toMenu(state);
    }

    case 'open-dev-tools': {
      if (screen.kind !== 'menu') return state;
      return { ...state, screen: { kind: 'dev' } };
    }

    case 'dev-back': {
      if (screen.kind !== 'dev') return state;
      return { ...state, screen: { kind: 'menu', focus: 'dev' } };
    }

    case 'open-settings': {
      if (screen.kind !== 'menu') return state;
      return { ...state, screen: { kind: 'settings' } };
    }

    case 'settings-back': {
      if (screen.kind !== 'settings') return state;
      return { ...state, screen: { kind: 'menu', focus: 'settings' } };
    }

    case 'open-versus': {
      if (screen.kind !== 'menu') return state;
      return { ...state, screen: { kind: 'versus-select' } };
    }

    case 'versus-exit': {
      if (screen.kind !== 'versus-select') return state;
      return toMenu(state, 'versus');
    }

    case 'versus-launch': {
      if (screen.kind !== 'versus-select') return state;
      // The registry answers both seats: every registered fighter may sit a
      // human seat or a device-free CPU seat its policy drives — named brain
      // or the generic neutral default (#512). One CPU seat at most.
      if (!FIGHTERS.has(action.lineup.p1) || !FIGHTERS.has(action.lineup.p2)) return state;
      const p1Controller = action.p1Controller ?? 'human';
      const p2Controller = action.p2Controller;
      if ((p1Controller !== 'human' && p1Controller !== 'ai') || (p2Controller !== 'human' && p2Controller !== 'ai')) {
        return state;
      }
      if (p1Controller === 'ai' && p2Controller === 'ai') return state;
      for (const [seat, controller, character] of [
        ['p1', p1Controller, action.lineup.p1],
        ['p2', p2Controller, action.lineup.p2],
      ] as const) {
        if (controller !== 'ai') continue;
        if (!cpuPolicyDrivesSeat(FIGHTERS.descriptor(character).policy, seat)) return state;
      }
      let arena: ArenaId;
      try {
        arena = arenas.resolveFor('versus', action.arena, versusArenaController(p1Controller, p2Controller)).id;
      } catch {
        return state;
      }
      return launched(state, (token) => versusFight(action.lineup, p1Controller, p2Controller, arena, token));
    }

    case 'versus-ready': {
      if (screen.kind !== 'versus' || screen.token !== action.token || screen.load !== 'loading') return state;
      return { ...state, screen: { ...screen, load: 'ready' } };
    }

    case 'versus-error': {
      if (screen.kind !== 'versus' || screen.token !== action.token || screen.load === 'error') return state;
      return { ...state, screen: { ...screen, load: 'error' } };
    }

    case 'versus-retry': {
      if (screen.kind !== 'versus' || screen.load !== 'error') return state;
      return launched(state, (token) => versusFight(screen.lineup, screen.p1Controller, screen.p2Controller, screen.arena, token));
    }

    case 'versus-quit': {
      if (screen.kind !== 'versus' || screen.token !== action.token) return state;
      return toMenu(state, 'versus');
    }

    case 'versus-reselect': {
      if (screen.kind !== 'versus' || screen.token !== action.token || screen.load !== 'ready') return state;
      return { ...state, screen: { kind: 'versus-select' } };
    }
  }
}
