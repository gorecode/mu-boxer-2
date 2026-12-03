import { FightSession } from '../src/fight/model.ts';
import type { DirectionFrame } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { FightReplayRecorder, LOCAL_BUILD, serializeFightReplay } from '../src/fight/replay.ts';

/**
 * Builds a diagnostic fight recording through the codec, never through the
 * ordinary fight page: production has no user export of a fight. The build id
 * matches the page under test the way a real diagnostic file would.
 */
export function localReplayFixture(): { name: string; mimeType: string; buffer: Buffer } {
  const build = process.env.GITHUB_SHA || LOCAL_BUILD;
  const session = new FightSession('street', false);
  const recorder = new FightReplayRecorder(
    { difficulty: 'street', training: false, dummy: session.state.training.dummy, build },
    session.profile(),
  );
  const frame = (overrides: Partial<DirectionFrame> = {}): DirectionFrame =>
    ({ left: false, right: false, down: false, up: false, block: false, ...overrides });
  const idle: FightInput = { held: frame(), events: [], jump: false, dodge: false };
  const step = (input: FightInput): void => {
    session.stepFrame(input);
    recorder.record(session.state, input);
  };
  session.start();
  recorder.transition('start');
  for (let index = 0; index < 240; index++) step(idle);
  for (let index = 0; index < 70; index++) step({ ...idle, held: frame({ right: true }) });
  step({ ...idle, events: [{ type: 'directions', frame: frame() }, { type: 'press', button: 'light' }] });
  for (let index = 0; index < 120; index++) step(idle);
  session.pause();
  recorder.transition('pause');
  return {
    name: 'local-fight.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeFightReplay(recorder.snapshot(session.state, session.profile()))),
  };
}
