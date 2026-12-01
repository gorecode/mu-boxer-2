import { createFight, idleInput, stepFight, type Fight, type Input } from './model.ts';
import { moves, type Attack } from './moves.ts';
import { STEP_SECONDS } from './time.ts';

/**
 * Isolated move previews for the pause guide: a fresh training fight per
 * scene, stepped at the simulation rate. The game guide renders these with
 * the regular renderer; the DEV viewer keeps its richer scenario harness.
 */
const ACTOR_X = 600;
/** Tail after the move: the return to stance and the target flying away stay visible. */
const TAIL = .55;

export interface PreviewScene {
  readonly steps: number;
  /** Fresh initial state; backward seeks rebuild from it, so playback stays deterministic. */
  setup(): Fight;
  input(step: number): Input;
}

/** Contact distance like the viewer's hit outcome: every move reaches its target. */
function attackScene(move: Attack): PreviewScene {
  const kind = moves[move];
  const reach = Math.min(...kind.cels.filter(cel => cel.hit.length).map(cel => cel.hit[0].right + 65));
  const distance = Math.max(160, reach - 15);
  const steps = Math.ceil((kind.windup + kind.active + kind.recovery + TAIL) / STEP_SECONDS);
  return {
    steps,
    input: () => idleInput(),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.player.x = ACTOR_X; fight.player.facing = 1;
      fight.worker.x = Math.min(1385, ACTOR_X + distance); fight.worker.facing = -1;
      fight.player.action = { kind: move, time: 0, connected: false };
      return fight;
    },
  };
}

function blockScene(): PreviewScene {
  return {
    steps: Math.ceil(1.2 / STEP_SECONDS),
    input: () => ({ ...idleInput(), block: true }),
    setup(): Fight {
      const fight = createFight('street', true);
      fight.phase = 'fighting';
      fight.player.x = ACTOR_X; fight.player.facing = 1;
      fight.worker.x = 900; fight.worker.facing = -1;
      return fight;
    },
  };
}

/** A move preview or the standing-block preview; the series card previews a jab. */
export function previewScene(id: string): PreviewScene {
  return id === 'block' ? blockScene() : attackScene(id === 'series' ? 'jab' : id as Attack);
}

/** Looping playback over one scene; stepping backwards replays from the clean start. */
export class MovePreview {
  private scene: PreviewScene;
  private fight: Fight;
  private step = 0;
  private acc = 0;
  private _playing = true;
  loop = true;

  constructor(scene: PreviewScene) {
    this.scene = scene;
    this.fight = scene.setup();
  }

  get state(): Fight { return this.fight; }
  get totalSteps(): number { return this.scene.steps; }
  get currentStep(): number { return this.step; }
  get playing(): boolean { return this._playing; }

  play(): void {
    if (this.step >= this.scene.steps && this.loop) this.seek(0);
    if (this.step < this.scene.steps) this._playing = true;
  }

  pause(): void { this._playing = false; }

  advance(dtReal: number): void {
    if (!this._playing) return;
    this.acc += Math.min(.25, Math.max(0, dtReal));
    let guard = 0;
    while (this.acc >= STEP_SECONDS && guard++ < 900) {
      this.acc -= STEP_SECONDS;
      stepFight(this.fight, this.scene.input(this.step), STEP_SECONDS);
      this.step++;
      if (this.step >= this.scene.steps) {
        if (!this.loop) { this._playing = false; break; }
        this.seek(0);
      }
    }
  }

  seek(target: number): void {
    const step = Math.max(0, Math.min(this.scene.steps, Math.round(target)));
    if (step === this.step) { this.acc = 0; return; }
    this.fight = this.scene.setup();
    this._playing = this._playing && step < this.scene.steps;
    this.acc = 0;
    this.step = 0;
    for (let index = 0; index < step; index++) {
      stepFight(this.fight, this.scene.input(index), STEP_SECONDS);
      this.step++;
    }
  }
}
