import { commandState } from './commands.ts';
import { canWalk } from './boxer-animation.ts';
import { fighterWalkStride } from './fighters.ts';
import { createMoveCatalog, snapshotCels, editCel, freeze, moves as baselineMoves, type Attack, type Cel, type MoveCatalog, type CelsSnapshot } from './moves.ts';
import { validateCelsSnapshot } from './profile.ts';
import { TrainingControls } from './training-controls.ts';
import { STEP_SECONDS, validateStep } from './time.ts';
import { copyFightInput, heldInput, idleFightInput, type FightInput } from './control-input.ts';
import { createFightState, idleInput, identifyLiveExecutions, seatRuntime, stepSeatGetup } from './state.ts';
import { captureFreeSeats, settleSequences } from './sequence.ts';
import type { Difficulty } from './difficulty.ts';
import type { Fight, FightSignal, Input, FightView, MatchConfig, Seat } from './types.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { InputTraceReport } from './input-latency.ts';
import { FighterEntity } from './fighter.ts';
import { PlayerCommandSource } from './player-controller.ts';
import { createCpuPolicy, NeutralCpuPolicy, type CpuPolicy } from './cpu-policy.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { resolveMatchup, type ResolvedMatchup } from './matchup.ts';
import { applyTrainingDummyRecipe } from './dummy-recipe.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { AbilityGate } from './abilities.ts';
import { ContactResolver } from './contacts.ts';
import { Projectiles } from './projectiles.ts';
import { Shots, shotAmmo, startShot } from './shot.ts';
import { Folders, folderReady, startFolder } from './folder.ts';
import { Bricks } from './bricks.ts';
import { DogSummons, startDogSummon } from './dog.ts';
import { HairWhirls } from './hair-whirl.ts';
import { SideThrows } from './bandit-side-throw.ts';
import { BackToMarks } from './angelika-back-to-mark.ts';
import { LastDances } from './angelika-last-dance.ts';
import { Screams } from './scream.ts';
import { advanceBlindness, starlightBoundaries } from './angelika-starlight.ts';
import { startSpecialCooldown } from './cooldowns.ts';
import { RoundLifecycle } from './round.ts';
import { syncTrolleyState, isTrolleyAction } from './trolley.ts';
import { syncUmbrellaFlightState } from './umbrella-flight.ts';
import { advanceBanditNineCan } from './bandit-nine-can.ts';

export type { DeepReadonly, FightView } from './types.ts';

export type RoundSeeds = Readonly<Record<Seat, number>>;

export function roundSeed(random: () => number): number {
  return (random() * 0x100000000) >>> 0;
}

/** Owns one simulation and its fixed phase order. State is the serializable DTO shared by its components. */
export class FightSession {
  private readonly mutable: Fight;
  private readonly context: CombatContext;
  get state(): FightView { return this.mutable; }
  readonly training: TrainingControls;
  private definitions: MoveCatalog;
  get moves(): MoveCatalog { return this.definitions; }
  private readonly player: FighterEntity;
  private readonly worker: FighterEntity;
  /** The human command path of seat p1; null while a CPU controller owns the seat. */
  private readonly commands: PlayerCommandSource | null;
  /** The human command path of seat p2; null while a CPU controller owns the seat. */
  private readonly commandsP2: PlayerCommandSource | null;
  /** The dummy seat's temporary command path (#292); created on first directed step, kept for the session. */
  private directedP2: PlayerCommandSource | null = null;
  private readonly abilities: AbilityGate;
  /** The descriptor registry this session resolves both seats by. */
  readonly fighters: FighterRegistry;
  /**
   * The session's own resolved matchup (#715): both registered seats, the
   * resolved controller of each seat and the registry every rule read here
   * resolves by, frozen against later mutation. The moment codec reads the
   * same context instead of re-deriving the session's rules.
   */
  readonly matchup: ResolvedMatchup;
  /** The CPU policy of each seat; null while that seat's human command path owns it. */
  private readonly policyP1: CpuPolicy | null;
  private readonly policyP2: CpuPolicy | null;
  private readonly contacts: ContactResolver;
  private readonly projectiles: Projectiles;
  private readonly shots: Shots;
  private readonly folders: Folders;
  private readonly bricks: Bricks;
  private readonly dogs: DogSummons;
  private readonly hairWhirl: HairWhirls;
  private readonly sideThrow: SideThrows;
  private readonly backToMark: BackToMarks;
  private readonly lastDance: LastDances;
  private readonly screams: Screams;
  private readonly round: RoundLifecycle;
  private disposed = false;
  /** The host's explicit per-round random source (#931); core keeps no unmanaged randomness. */
  private readonly roundSeed: RoundSeeds | (() => number) | undefined;
  constructor(difficulty: Difficulty = 'street', training = false, state?: Fight, catalog?: MoveCatalog, match?: MatchConfig, fighters: FighterRegistry = FIGHTERS, roundSeed?: RoundSeeds | (() => number)) {
    this.roundSeed = roundSeed;
    this.mutable = state ?? createFightState(difficulty, training, match, fighters);
    this.fighters = fighters;
    // Every seat resolves by character identity at the boundary: an unregistered
    // character is a named error before the world is touched.
    fighters.descriptor(this.mutable.match.p1);
    fighters.descriptor(this.mutable.match.p2);
    // The one resolved matchup the whole session reads its rules through (#715).
    this.matchup = resolveMatchup({ p1: this.mutable.match.p1, p2: this.mutable.match.p2, controllers: this.mutable.match.controllers }, fighters);
    this.definitions = catalog ? freeze(createMoveCatalog(validateCelsSnapshot(snapshotCels(catalog)))) : baselineMoves;
    this.abilities = new AbilityGate(() => this.moves, fighters);
    const stateOf = () => this.mutable, movesOf = () => this.moves, contactsOf = () => this.contacts, projectilesOf = () => this.projectiles, shotsOf = () => this.shots, foldersOf = () => this.folders, dogsOf = () => this.dogs, bricksOf = () => this.bricks, hairWhirlOf = () => this.hairWhirl, sideThrowOf = () => this.sideThrow, backToMarkOf = () => this.backToMark, screamsOf = () => this.screams;
    const context: CombatContext = {
      get state() { return stateOf(); }, get moves() { return movesOf(); },
      abilities: this.abilities, fighters,
      fighter: id => this.fighter(id), get contacts() { return contactsOf(); },
      get projectiles() { return projectilesOf(); }, get shots() { return shotsOf(); },
      get folders() { return foldersOf(); },
      get bricks() { return bricksOf(); },
      get dogs() { return dogsOf(); },
      get hairWhirl() { return hairWhirlOf(); },
      get sideThrow() { return sideThrowOf(); },
      get backToMark() { return backToMarkOf(); },
      get screams() { return screamsOf(); },
      emit: (type, target, power) => this.emit(type, target, power),
    };
    this.context = context;
    this.player = new FighterEntity('player', this.mutable.player, context);
    this.worker = new FighterEntity('worker', this.mutable.worker, context);
    // Ownership is resolved per seat (#544): a human seat samples its own command
    // path, a CPU seat runs a policy and never reads a human sample.
    const controllers = this.mutable.match.controllers;
    this.commands = controllers.p1 === 'human' ? new PlayerCommandSource(context, 'p1') : null;
    this.commandsP2 = controllers.p2 === 'human' ? new PlayerCommandSource(context, 'p2') : null;
    // An AI seat runs its own character's policy. A descriptor names a specialized
    // policy; without one, the generic neutral policy keeps the seat safely idle.
    const policyOf = (seat: Seat): CpuPolicy | null => {
      if (seat === 'p1' ? this.commands : this.commandsP2) return null;
      const descriptor = fighters.descriptor(this.mutable.match[seat]);
      return descriptor.policy ? createCpuPolicy(descriptor.policy, context, seat) : new NeutralCpuPolicy(context, seat);
    };
    this.policyP1 = policyOf('p1');
    this.policyP2 = policyOf('p2');
    this.contacts = new ContactResolver(context); this.round = new RoundLifecycle(context);
    this.projectiles = new Projectiles(context);
    this.shots = new Shots(context);
    this.folders = new Folders(context);
    this.bricks = new Bricks(context);
    this.dogs = new DogSummons(context);
    this.hairWhirl = new HairWhirls(context);
    this.sideThrow = new SideThrows(context);
    this.backToMark = new BackToMarks(context);
    this.lastDance = new LastDances(context);
    this.screams = new Screams(context);
    this.training = new TrainingControls(context, () => this.alive());
    sessions.set(this.mutable, { session: this, player: this.mutable.player, worker: this.mutable.worker });
  }
  private fighter(id: FighterId): FighterEntity { return id === 'player' ? this.player : this.worker; }
  /**
   * One CPU step of the dummy seat (#513). Outside CPU mode the training dummy
   * recipe drives the seat: the quiet, guard and after-hit semantics apply
   * through the shared verified rule, a scripted or recorded action still
   * travels on the seat's own motion rule, and no character policy decides —
   * dummy behavior stays separate from combat AI. Inside CPU mode and outside
   * training the seat's own declared policy (or the neutral default) answers.
   */
  private stepCpuP2(dt: number): void {
    const s = this.mutable;
    if (s.training.enabled && s.training.dummy !== 'cpu') {
      // The dummy seat stays still on its own: the velocity resets like the old
      // inline brain branch did, a scripted or recorded action still travels,
      // and the verified recipe decides the stance.
      s.worker.velocity = 0;
      if (s.worker.action) advanceWorkerTravel(this.context, 'worker', dt);
      const runtime = seatRuntime(s, 'p2');
      runtime.linkDelay = Math.max(0, runtime.linkDelay - dt);
      applyTrainingDummyRecipe(s, this.abilities, this.moves);
      return;
    }
    this.policyP2?.step(dt);
  }
  /** One CPU step of seat p1 (#544): the seat's own declared policy, or the neutral default. */
  private stepCpuP1(dt: number): void {
    this.policyP1?.step(dt);
  }
  private emit(type: FightSignal, target: FighterId, power = 0): void {
    const f = this.mutable[target]; this.mutable.events.push({ type, target, x: f.x, y: f.y, power });
  }
  private alive(): void { if (this.disposed) throw new Error('FightSession is disposed'); }
  start(): void { this.alive(); if (this.mutable.phase === 'menu') this.mutable.phase = 'countdown'; }
  clearInput(): void {
    this.alive();
    const s = this.mutable;
    s.commands = commandState(); s.comboQueue = []; s.buffered = null; s.held = idleInput(); s.series = []; s.linkDelay = 0; s.dashRequested = false; s.dogRequested = false;
    s.p2.commands = commandState(); s.p2.comboQueue = []; s.p2.buffered = null; s.p2.held = idleInput(); s.p2.series = []; s.p2.linkDelay = 0; s.p2.dashRequested = false; s.p2.dogRequested = false;
  }
  pause(): void {
    this.alive(); const s = this.mutable;
    if (s.phase === 'fighting' || s.phase === 'countdown' || s.phase === 'ending') {
      s.resume = s.phase; s.phase = 'paused'; this.clearInput();
      for (const f of [s.player, s.worker]) { f.blocking = false; f.velocity = 0; }
    }
  }
  resume(): void { this.alive(); if (this.mutable.phase === 'paused') this.mutable.phase = this.mutable.resume; }
  profile(): CelsSnapshot { return snapshotCels(this.moves); }
  applyProfile(snapshot: CelsSnapshot): void {
    this.alive();
    const validated = validateCelsSnapshot(snapshot);
    this.definitions = freeze(createMoveCatalog(validated));
  }
  editCel(kind: Attack, index: number, patch: Partial<Pick<Cel, 'duration' | 'pose' | 'hit'>>): void {
    this.alive();
    const next = createMoveCatalog(this.profile()); editCel(kind, index, patch, next); this.applyProfile(snapshotCels(next));
  }
  resetProfile(): void { this.alive(); this.applyProfile(snapshotCels(baselineMoves)); }
  view(): FightView { return this.mutable; }
  /**
   * The live shot contract of one seat (#520): the cartridges left in its magazine and
   * whether the shared gate would start the shot right now — the read-only half of the
   * consumer boundary, answering grant, grounded standing state and the magazine at once.
   */
  shotOf(seat: Seat): { ammo: number; available: boolean } {
    this.alive();
    const s = this.mutable;
    return { ammo: shotAmmo(s, seat), available: this.abilities.allows(s, seat, 'shot') };
  }
  /**
   * The voluntary shot request of one seat (#520): one revalidation at the shared grant
   * and activation gate directly before the action starts. A refused request spends
   * nothing and creates no action id, window or movement. This is the activation entry
   * for hosts and tests until the shot's own input mapping ships with its art.
   */
  requestShot(seat: Seat): boolean {
    this.alive();
    return startShot(this.context, seat);
  }
  /**
   * The voluntary downward-shot request of one seat (#522): the same shared gate and
   * activation path as the horizontal aim, with the descending query's own move.
   * A refused request spends nothing and starts nothing.
   */
  requestShotDown(seat: Seat): boolean {
    this.alive();
    return startShot(this.context, seat, 'shotDown');
  }
  /**
   * The live dog-summon contract of one seat (#568): whether the shared gate
   * would start the call right now. Read-only for hosts and tests; the
   * integration task that ships the art owns the player-facing mapping.
   */
  dogOf(seat: Seat): { available: boolean } {
    this.alive();
    const s = this.mutable;
    return { available: this.abilities.allows(s, seat, 'dogSummon') };
  }
  /** The seat's voluntary dog-call request: one shared-gate revalidation, then the call sequence (#568). */
  requestDogSummon(seat: Seat): boolean {
    this.alive();
    return startDogSummon(this.context, seat);
  }
  /**
   * The live Case Closed contract of one seat (#733): whether the shared gate would
   * start the throw right now and whether a folder of this seat is still in flight.
   */
  folderOf(seat: Seat): { available: boolean; live: boolean } {
    this.alive();
    const s = this.mutable;
    return { available: this.abilities.allows(s, seat, 'folder'), live: !folderReady(s, seat) };
  }
  /** The seat's voluntary folder request: one shared-gate revalidation, then the throw (#733). */
  requestFolder(seat: Seat): boolean {
    this.alive();
    return startFolder(this.context, seat);
  }
  /** Diagnostic: how the last consumed sample disposed every traced press; null before the first traced sample. */
  get inputTrace(): InputTraceReport | null { return this.commands?.lastTrace ?? null; }
  /** The same report for a specific seat; null while an AI drives that seat. */
  inputTraceOf(seat: Seat): InputTraceReport | null {
    this.alive();
    const source = seat === 'p1' ? this.commands : this.commandsP2;
    return source ? source.lastTrace : null;
  }
  dispose(): void { if (this.disposed) return; this.clearInput(); this.mutable.events = []; this.disposed = true; }
  /**
   * One step of a single-sample round. The frame is validated and copied, then
   * reaches seat p1 only while a human owns it: a CPU seat never reads it (#544).
   */
  stepFrame(frame: FightInput): void {
    this.alive();
    const input = copyFightInput(frame);
    this.advance(heldInput(input), STEP_SECONDS, () => this.commands?.sample(input, STEP_SECONDS));
  }
  /**
   * One step of a two-seat round. Both samples are validated and copied before the world
   * changes: an invalid p2 sample never leaves p1's press executed. Requires a human p2;
   * a sample addressed to a CPU seat p1 is validated and dropped, never sampled.
   */
  stepRound(frames: { p1: FightInput; p2: FightInput }): void {
    this.alive();
    if (!this.commandsP2) throw new Error('stepRound requires a human seat p2');
    const i1 = copyFightInput(frames.p1), i2 = copyFightInput(frames.p2);
    this.advance(heldInput(i1), STEP_SECONDS, () => { this.commands?.sample(i1, STEP_SECONDS); this.commandsP2!.sample(i2, STEP_SECONDS); }, heldInput(i2));
  }
  /** The seat p2 command path of the directed training steps; an honest human seat keeps using stepRound. */
  private dummyCommands(): PlayerCommandSource {
    if (this.commandsP2) return this.commandsP2;
    if (!this.directedP2) this.directedP2 = new PlayerCommandSource(this.context, 'p2');
    return this.directedP2;
  }
  private dummyGate(): PlayerCommandSource {
    this.alive();
    if (!this.mutable.training.enabled) throw new Error('Dummy direction requires training');
    if (this.commandsP2) throw new Error('The dummy seat is human: step both seats through stepRound');
    return this.dummyCommands();
  }
  /**
   * One training step where the human input temporarily drives only the dummy seat while
   * the controlled seat stays neutral (#292 recording). Requires training and an AI dummy
   * seat; the seat's own recognizer resolves the presses, so ordinary combat tolerances
   * apply. The permanent seating never changes, and the brain simply sleeps for this step.
   */
  stepDummyRecording(frame: FightInput): void {
    const source = this.dummyGate();
    const idle = idleFightInput(), dummy = copyFightInput(frame);
    this.advance(idleInput(), STEP_SECONDS, () => {
      this.commands?.sample(idle, STEP_SECONDS);
      source.sample(dummy, STEP_SECONDS);
    }, heldInput(dummy), (held, dt) => source.act(held, dt));
  }
  /**
   * One training step of ordinary control with a given frame fed to the dummy seat
   * (#292 playback). Requires training and an AI dummy seat; both samples are validated
   * and copied before the world changes, like stepRound. `trusted` marks the diagnostic
   * staging channel (#716): its `attack` injections are fixture operations, not
   * voluntary device requests, and keep bypassing the ability gate.
   */
  stepDummyPlayback(frames: { p1: FightInput; p2: FightInput }, trusted = false): void {
    const source = this.dummyGate();
    const i1 = copyFightInput(frames.p1), i2 = copyFightInput(frames.p2);
    this.advance(heldInput(i1), STEP_SECONDS, () => {
      this.commands?.sample(i1, STEP_SECONDS);
      source.sample(i2, STEP_SECONDS, trusted);
    }, heldInput(i2), (held, dt) => source.act(held, dt));
  }
  step(input: Input, dt: number): void {
    this.advance(input, dt, () => this.commands?.sampleLegacy(input, dt));
  }
  private advance(held: Input, dt: number, sample: () => void, heldP2: Input = idleInput(),
    actP2: ((input: Input, dt: number) => void) | null = null): void {
    this.alive();
    const s = this.mutable;
    validateStep(dt);
    s.events = [];
    if (!dt || s.phase === 'menu' || s.phase === 'paused' || s.phase === 'win' || s.phase === 'loss' || s.phase === 'draw') return;
    if (s.phase === 'ending') { this.round.stepEnding(dt); return; }
    if (s.phase === 'countdown') {
      s.countdown = Math.max(0, s.countdown - dt);
      if (!s.countdown) {
        s.phase = 'fighting';
        for (const seat of ['p1', 'p2'] as const) {
          const memory = s.animator[seat], bandit = s.bandit[seat], grandma = s.grandma[seat], angelika = s.angelika[seat];
          if (this.roundSeed !== undefined) {
            const seed = typeof this.roundSeed === 'function' ? this.roundSeed() >>> 0 : this.roundSeed[seat];
            s.tactics[seat].plan = seed % 6;
            memory.seed = seed;
            memory.rngState = seed;
            bandit.seed = seed;
            bandit.rngState = seed;
            grandma.seed = seed;
            grandma.rngState = seed;
            angelika.seed = seed;
            angelika.rngState = seed;
          } else {
            if (memory.rngState === 0) memory.rngState = memory.seed;
            if (bandit.rngState === 0) bandit.rngState = bandit.seed;
            if (grandma.rngState === 0) grandma.rngState = grandma.seed;
            if (angelika.rngState === 0) angelika.rngState = angelika.seed;
          }
        }
        this.emit('start', 'player');
      }
      return;
    }
    // Every live execution owns an id before this step observes or answers anything (#446).
    identifyLiveExecutions(s);
    // The per-seat freedom before this step runs: a hand-back or ordinary sequence
    // releases only after a full control step that both started and finished free (#818).
    const startedFree = captureFreeSeats(s);
    const trolleyBefore = {
      player: !!(s.player.action && isTrolleyAction(s.player.action.kind)) || s.trolley.wraps.player !== null,
      worker: !!(s.worker.action && isTrolleyAction(s.worker.action.kind)) || s.trolley.wraps.worker !== null,
    };
    sample();
    // Walk cycles belong to every seat: the boxer draws its four-step strip, the worker
    // plays the approved six-pose walk A, the campaign Officer the approved six-cel walk C,
    // each by its own stride. The pose readers consume the phase kept here.
    const walkers: FighterId[] = ['player', 'worker'];
    const beforeWalk = new Map(walkers.map(id => [id, s[id].x]));
    const frozen = s.hitstop > 0;
    // Starlight Entrance (#1184): the reuse cooldown commits when the released
    // flash opens, hit, block or miss alike, and an interruption before it spends
    // nothing.
    const starlightBefore = { player: s.player.action?.kind === 'angelikaStarlight' ? s.player.action.time : null, worker: s.worker.action?.kind === 'angelikaStarlight' ? s.worker.action.time : null };
    s.hitstop = Math.max(0, s.hitstop - dt);
    if (!frozen) {
      s.time += dt; if (!s.training.enabled) s.remaining = Math.max(0, s.remaining - dt); s.comboTime = Math.max(0, s.comboTime - dt);
      s.p2.comboTime = Math.max(0, s.p2.comboTime - dt);
    }
    const playerReady = this.player.step(dt, !!this.commands && held.block);
    const workerReady = this.worker.step(dt, !!(actP2 || this.commandsP2) && heldP2.block);
    if (s.worker.stun <= 0 && s.worker.stop <= 0) s.comboActive = false;
    if (s.player.stun <= 0 && s.player.stop <= 0) s.p2.comboActive = false;
    // The clod shares the fight clock: hitstop passes 0, so flight, age and the release window freeze with the world.
    this.projectiles.step(frozen ? 0 : dt);
    // The shot window shares it too: pause and hitstop suspend the release boundary (#520).
    this.shots.step(frozen ? 0 : dt);
    // The folder window and its passes ride the same unfrozen clock (#733).
    this.folders.step(frozen ? 0 : dt);
    // The brick window and its flight ride the same unfrozen clock (#891).
    this.bricks.step(frozen ? 0 : dt);
    // The scream's release boundary and its wave record ride the same unfrozen clock (#970).
    this.screams.step(frozen ? 0 : dt);
    // Each seat's own command is bracketed, so the walk cycle can tell the ground that
    // command resolved from the passive displacement around it (#523).
    const acted = new Map<FighterId, { from: number; to: number }>();
    if (playerReady) {
      const from = s.player.x;
      if (this.commands) this.commands.act(held, dt);
      // An AI-driven seat still runs its own character's getup policy: a downed
      // boxer dummy rises naturally instead of lying forever (#285).
      else if (!stepSeatGetup(s, 'p1', false, dt)) this.stepCpuP1(dt);
      acted.set('player', { from, to: s.player.x });
    }
    if (workerReady) {
      const from = s.worker.x;
      if (actP2) actP2(heldP2, dt);
      else if (this.commandsP2) this.commandsP2.act(heldP2, dt);
      else if (!stepSeatGetup(s, 'p2', false, dt)) this.stepCpuP2(dt);
      acted.set('worker', { from, to: s.worker.x });
    }
    this.contacts.separate(dt);
    if (playerReady) this.updateWalk(s, 'player', beforeWalk.get('player')!, acted.get('player')!);
    if (workerReady) this.updateWalk(s, 'worker', beforeWalk.get('worker')!, acted.get('worker')!);
    // Starlight blindness (#1184) rides the same unfrozen clock: pause and hitstop hold the
    // status, and a contact of this step applies its full window on top of the spent time.
    advanceBlindness(s, frozen ? 0 : dt);
    this.contacts.resolve();
    this.commitStarlightFlash(starlightBefore);
    // The shepherd runs on the same unfrozen clock as the clod and the shot (#568); it
    // sees this step's contacts, so a hit before the whistle cancels the call at once.
    this.dogs.step(frozen ? 0 : dt);
    this.hairWhirl.step(frozen ? 0 : dt);
    this.sideThrow.step(frozen ? 0 : dt);
    // Back to Your Mark (#1178): the linked pivot and its one release boundary ride the same unfrozen clock.
    this.backToMark.step(frozen ? 0 : dt);
    // Last Dance (#1188): the latch, the committed tug and its one release boundary ride the same unfrozen clock.
    this.lastDance.step(frozen ? 0 : dt);
    // Red '9' can (#1130): completion heal settles after gathered contacts so a hit before
    // or on the completion boundary interrupts first; hitstop never pays heal.
    advanceBanditNineCan(this.context);
    s.hitstop = Math.max(s.player.stop, s.worker.stop);
    this.contacts.separate(dt); this.round.finish();
    syncUmbrellaFlightState(s);
    // The defender-side sequence closes after its finite release step: the protected
    // hand-back and an ordinary sequence both end here, before the next step's contacts (#818).
    settleSequences(s, frozen, startedFree);
    if (s.phase === 'fighting') syncTrolleyState(s, trolleyBefore);
    for (const id of walkers) if (!canWalk(s[id]) || s.ending) s[id].walk = null;
  }
  /**
   * Starts a seat's Starlight Entrance reuse cooldown (#1184) exactly once, at the
   * step where the live action crosses into its released flash window. An action
   * interrupted before that boundary never reaches it and spends nothing.
   */
  private commitStarlightFlash(before: { player: number | null; worker: number | null }): void {
    const s = this.mutable, flashStart = starlightBoundaries(this.moves).flashStart;
    for (const [id, seat] of [['player', 'p1'], ['worker', 'p2']] as const) {
      const from = before[id];
      if (from === null || !(from < flashStart)) continue;
      const action = s[id].action;
      if (!action || action.kind !== 'angelikaStarlight' || !(action.time >= flashStart)) continue;
      startSpecialCooldown(s, seat, 'starlight');
    }
  }
  /**
   * Advances one seat's walk cycle from the resolved displacement of this step. `acted`
   * brackets the seat's own command, so a directed cycle reads the ground that command
   * resolved against the wall and the opponent's body: residual knockback, flight and a
   * push the other seat caused still move the fighter but never drive the cycle (#523).
   */
  private updateWalk(s: Fight, id: FighterId, before: number, acted: { from: number; to: number }): void {
    const f = s[id], delta = f.x - before;
    const character = s.match[id === 'player' ? 'p1' : 'p2'];
    // The stride is the character's declared walk clip or its control family's
    // shipped default; the codecs bound the stored walk phase by the same rule.
    const stride = fighterWalkStride(character, this.fighters);
    // The directed cycles advance only on real ground in the commanded direction: pressing
    // into a wall or the opponent's body, and passive body separation, keep the stance.
    // The Boxer's four-step strip stays on the plain resolved displacement.
    const commanded = acted.to - acted.from, contact = f.x - acted.to;
    const ground = character === 'boxer' ? delta : commanded + (commanded * contact < 0 ? contact : 0);
    const moved = character === 'boxer' ? Math.abs(ground) > 1e-9 : ground * Math.sign(commanded) > 1e-9;
    f.walk = canWalk(f) && Math.abs(f.velocity) > 1 && moved
      ? (((f.walk ?? 0) + ground * f.facing) % stride + stride) % stride : null;
  }
}

// Legacy function API and DTO-only fixtures rehydrate through this boundary, never inside components.
const sessions = new WeakMap<FightView, { session: FightSession; player: Fight['player']; worker: Fight['worker'] }>();
export function sessionOf(state: FightView): FightSession {
  const binding = sessions.get(state);
  if (binding && binding.player === state.player && binding.worker === state.worker) return binding.session;
  return new FightSession(state.difficulty, state.training.enabled, state as Fight, binding?.session.moves);
}
