import { createFight, idleInput, type Fight } from './model.ts';
import { moves, type Attack } from './moves.ts';
import {
  contactDistance, PREVIEW_ACTOR_X, PREVIEW_TAIL_SECONDS, previewSteps, ScenePlayback,
  type IsolatedScene,
} from './scene-preview.ts';

/**
 * Isolated move previews for the pause guide: a fresh training fight per
 * scene, stepped at the simulation rate. The game guide renders these with
 * the regular renderer; the DEV viewer keeps its richer scenario harness.
 */
export type PreviewScene = IsolatedScene;

/** Contact scene of one move: both fighters face each other at the move's reach. */
function attackScene(move: Attack): PreviewScene {
  const kind = moves[move];
  const distance = contactDistance(move);
  return {
    steps: previewSteps(kind.windup + kind.active + kind.recovery + PREVIEW_TAIL_SECONDS),
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, PREVIEW_ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: move, time: 0, connected: false };
      return fight;
    },
  };
}

function blockScene(): PreviewScene {
  return {
    steps: previewSteps(1.2),
    input: () => ({ ...idleInput(), block: true }),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.player.x = PREVIEW_ACTOR_X; fight.player.facing = 1;
      fight.worker.x = 900; fight.worker.facing = -1;
      return fight;
    },
  };
}

/** A move preview or the standing-block preview; the series card previews a jab. */
export function previewScene(id: string): PreviewScene {
  return id === 'block' ? blockScene() : attackScene(id === 'series' ? 'jab' : id as Attack);
}

/** Looping playback over one scene; the guide drops leftover time at the loop start. */
export class MovePreview {
  private readonly playback: ScenePlayback;

  constructor(scene: PreviewScene) {
    this.playback = new ScenePlayback(scene, { loopRemainder: 'reset' });
  }

  get state(): Fight { return this.playback.state; }
  get totalSteps(): number { return this.playback.totalSteps; }
  get currentStep(): number { return this.playback.currentStep; }
  get playing(): boolean { return this.playback.playing; }

  get loop(): boolean { return this.playback.loop; }
  set loop(value: boolean) { this.playback.loop = value; }

  play(): void { this.playback.play(); }
  pause(): void { this.playback.pause(); }
  advance(dtReal: number): void { this.playback.advance(dtReal); }
  seek(target: number): void { this.playback.seek(target); }
}
