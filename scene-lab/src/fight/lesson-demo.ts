import { LessonAttempt, prepareLesson, type LessonId, type LessonProgress } from './lessons.ts';
import { idleInput, type Fight, type Input } from './model.ts';
import { previewSteps, ScenePlayback, type IsolatedScene } from './scene-preview.ts';

/**
 * Honest per-lesson example: a fresh isolated fight where scripted real input
 * (held directions and presses, like the devices send) passes the same
 * LessonAttempt evaluator as a live attempt. Rendering, sound and catalogs
 * stay in the consumers; nothing here touches the live fight.
 */
type DemoKey = 'left' | 'right' | 'down' | 'block' | 'light' | 'heavy' | 'leadKick' | 'rearKick';

interface DemoHold { from: number; to: number; key: DemoKey }
interface DemoPress { at: number; key: DemoKey }
interface DemoPlan {
  holds: DemoHold[];
  presses: DemoPress[];
  /** Visible tail after the last scripted input: the outcome stays readable. */
  tail: number;
}

/** Screen-coordinate input of one step index; rebuilds stay deterministic. */
function planInput(plan: DemoPlan, step: number): Input {
  const input = idleInput();
  for (const hold of plan.holds) if (step >= hold.from && step < hold.to) input[hold.key] = true;
  for (const press of plan.presses) if (press.at === step) input[press.key] = true;
  return input;
}

/*
 * Timings mirror the verified lesson scenarios of tests/practice.test.ts:
 * the same press gaps, guard holds and waits that pass the live evaluator.
 * Forward/back are screen keys; after the heel-slide throw "forward" flips.
 */
const plans: Record<LessonId, DemoPlan> = {
  combo: {
    holds: [],
    presses: [{ at: 6, key: 'light' }, { at: 16, key: 'light' }, { at: 26, key: 'heavy' }],
    tail: .8,
  },
  mixed: {
    holds: [],
    presses: [{ at: 6, key: 'light' }, { at: 16, key: 'light' }, { at: 26, key: 'leadKick' }, { at: 36, key: 'rearKick' }],
    tail: .9,
  },
  ram: {
    holds: [{ from: 0, to: 1, key: 'right' }, { from: 2, to: 3, key: 'right' }],
    presses: [{ at: 4, key: 'light' }],
    tail: 1,
  },
  lowHigh: {
    holds: [{ from: 156, to: 210, key: 'down' }, { from: 156, to: 378, key: 'block' }],
    presses: [],
    tail: .25,
  },
  punish: {
    holds: [{ from: 200, to: 258, key: 'right' }],
    presses: [{ at: 258, key: 'light' }],
    tail: .5,
  },
  heelSwap: {
    holds: [
      { from: 0, to: 1, key: 'left' }, { from: 2, to: 3, key: 'right' },
      { from: 160, to: 161, key: 'left' }, { from: 162, to: 163, key: 'left' },
    ],
    presses: [{ at: 4, key: 'leadKick' }, { at: 164, key: 'light' }],
    tail: .8,
  },
};

function demoScene(id: LessonId, plan: DemoPlan): IsolatedScene {
  const last = Math.max(0, ...plan.holds.map(hold => hold.to), ...plan.presses.map(press => press.at + 1));
  return {
    steps: last + previewSteps(plan.tail),
    setup: () => prepareLesson(id),
    input: (step: number) => planInput(plan, step),
  };
}

/** Looping playback of one lesson demo; the evaluator verdict follows the drawn scene. */
export class LessonDemo {
  readonly id: LessonId;
  readonly startFacing: 1 | -1;
  private attempt: LessonAttempt;
  private readonly playback: ScenePlayback;

  constructor(id: LessonId) {
    this.id = id;
    const plan = plans[id];
    this.attempt = new LessonAttempt(id);
    this.playback = new ScenePlayback(demoScene(id, plan), {
      remainder: 'reset',
      onRebuild: () => { this.attempt = new LessonAttempt(id); },
      onBeforeStep: fight => this.attempt.beforeStep(fight),
      onStep: fight => { this.attempt.observe(fight, fight.events); },
    });
    this.startFacing = this.state.player.facing;
  }

  get state(): Fight { return this.playback.state; }
  /** What the same evaluator says about the scripted example. */
  get verdict(): LessonProgress { return this.attempt.progress; }
  get currentStep(): number { return this.playback.currentStep; }
  get totalSteps(): number { return this.playback.totalSteps; }
  get playing(): boolean { return this.playback.playing; }

  play(): void { this.playback.play(); }
  pause(): void { this.playback.pause(); }
  /** Restarts from the clean start and keeps playing. */
  replay(): void { this.playback.seek(0); this.playback.play(); }
  seek(step: number): void { this.playback.seek(step); }
  advance(dtReal: number): void { this.playback.advance(dtReal); }
}
