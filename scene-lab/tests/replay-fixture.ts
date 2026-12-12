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
  return fightFixture(legacyLineup(), 'local-fight.json');
}

/** The recorded seat composition a fixture stages; the officer pair differs in both seats (#516). */
function legacyLineup(): { p1: string; p2: string; controllers: { p1: 'human'; p2: 'ai' } } {
  return { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
}

function fightFixture(
  match: { p1: string; p2: string; controllers: { p1: 'human'; p2: 'ai' } },
  name: string,
): { name: string; mimeType: string; buffer: Buffer } {
  const scripted = scriptFight(match);
  return {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(serializeFightReplay(scripted.recorder.snapshot(scripted.session.state, scripted.session.profile()))),
  };
}

/** The scripted fight a fixture records, with the shot release it contains, if any (#663). */
function scriptFight(match: { p1: string; p2: string; controllers: { p1: 'human'; p2: 'ai' } }): {
  session: FightSession;
  recorder: FightReplayRecorder;
  release: { step: number; x: number; y: number } | null;
} {
  const build = process.env.GITHUB_SHA || LOCAL_BUILD;
  const session = new FightSession('street', false, undefined, undefined, match);
  const recorder = new FightReplayRecorder(
    { difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build },
    session.profile(),
  );
  let release: { step: number; x: number; y: number } | null = null;
  const frame = (overrides: Partial<DirectionFrame> = {}): DirectionFrame =>
    ({ left: false, right: false, down: false, up: false, block: false, ...overrides });
  const idle: FightInput = { held: frame(), events: [], jump: false, dodge: false };
  let stepIndex = 0;
  const step = (input: FightInput): void => {
    session.stepFrame(input);
    recorder.record(session.state, input);
    stepIndex++;
    const shot = session.state.events.find(event => event.type === 'shot' && event.shot?.phase === 'release');
    if (shot && !release) release = { step: stepIndex, x: shot.x, y: shot.y };
  };
  session.start();
  recorder.transition('start');
  for (let index = 0; index < 240; index++) step(idle);
  for (let index = 0; index < 70; index++) step({ ...idle, held: frame({ right: true }) });
  step({ ...idle, events: [{ type: 'directions', frame: frame() }, { type: 'press', button: 'light' }] });
  for (let index = 0; index < 120; index++) step(idle);
  session.pause();
  recorder.transition('pause');
  return { session, recorder, release };
}

/**
 * The Officer diagnostic recording (#516): differing seat identities and the
 * Officer's actual CPU policy, in the same ordinary one-human-stream scope as
 * the legacy fixture.
 */
export function officerReplayFixture(): { name: string; mimeType: string; buffer: Buffer } {
  return fightFixture({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }, 'local-fight-officer.json');
}

/** The release the Officer fixture records (#663): the step and event position of the fired shot. */
export function officerReleaseEvent(): { step: number; x: number; y: number } {
  const { release } = scriptFight({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  if (!release) throw new Error('the Officer fixture never released its shot');
  return release;
}
