import { combatData } from './combat-data.ts';
import type { CombatContext } from './context.ts';
import type { Fight, Fighter, Input, InputEvent, DeepReadonly, PressButton, DirectionFrame, Seat, SeatRuntime } from './types.ts';
import type { Attack } from './moves.ts';
import type { InputTraceReport } from './input-latency.ts';
import { clamp } from './math.ts';
import { heldInput, type FightInput } from './control-input.ts';
import { legacyRequests } from './legacy-input.ts';
import { idleInput, directionFrame, seatRuntime, opponentSeat, seatSlot, stepSeatGetup } from './state.ts';
import { observeDirections, heavyCommand, lightCommand, kickCommand, workerCommand, officerButton, officerKickCommand, officerCommand, officerChordAim, officerLungeChord, officerFolderChord, animatorAirWheelChord, sliderKneeSlideChord, sliderDoublePlungeChord, sliderManeWindmillChord, sliderHairWhirlChord, sliderScreamChord, banditBellyShoveChord, banditHeadlongChord, banditGroundWaveChord, banditSkyBellyChord, banditTumbleChord, grandmaUmbrellaPokeChord, grandmaUmbrellaBoomerangChord, grandmaUmbrellaPopChord, grandmaStoolBackflipChord, grandmaUmbrellaFlightChord, grandmaTrolleyRideChord, grandmaTrolleyWrapChord, grandmaLowTumbleChord, lightHandOf, lightKindOf, rebaseDirections, continuesRecipe, startsRecipe, comboWindup, maxChain, meleeRoute, banditFloorTileChord, banditNineCanChord, banditSideThrowChord, angelikaHotSetChord, angelikaBackToMarkChord, angelikaStartAgainChord, angelikaStarlightChord, angelikaLastDanceChord } from './commands.ts';
import { fighterVitals } from './fighters.ts';
import type { VoluntaryAbility } from './abilities.ts';
import { playMelee, requestMelee, edgeReturnPlan } from './abilities.ts';
import { startDash } from './dash.ts';
import { dogSummonCalling, startDogSummon } from './dog.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
const BUFFER_TIME = combatData.commands.buffer;

/** Mutable per-step trace bookkeeping; the readonly report is computed from it on read. */
interface TraceState {
  started: number | null;
  replaced: number[];
  blocked: number[];
  dropped: { trace: number; reason: string }[];
}

/**
 * The command path of one human seat: ordered input, history, buffer, series and the
 * decision to start an action. The seat fixes which fighter it drives and which
 * character's recognizer resolves presses; both seats run their own instance.
 */
export class PlayerCommandSource {
  private readonly context: CombatContext;
  readonly seat: Seat;
  /** Diagnostic shadow: which latency receipt rode the buffered request and each queued link. */
  private bufferedTrace: number | null = null;
  private queueTraces: Array<number | null> = [];
  /** Scripted `attack` injections are diagnostics, not voluntary requests: they bypass the ability gate. */
  private scriptedBuffered = false;
  private scriptedQueue: boolean[] = [];
  /** The crouch the legal input path authorized for the current step (#716); it never survives a sample. */
  private crouchIntent = false;
  private sampleFacing: number | null = null;
  private trace: TraceState = { started: null, replaced: [], blocked: [], dropped: [] };
  constructor(context: CombatContext, seat: Seat) {
    this.context = context;
    this.seat = seat;
  }
  private me(s: Fight): Fighter { return s[seatSlot[this.seat]]; }
  private opponent(s: Fight): Fighter { return s[seatSlot[opponentSeat(this.seat)]]; }
  private rt(s: Fight): SeatRuntime { return seatRuntime(s, this.seat); }
  /** The control family the seat's character declares; the boxer path is one of two existing recognizers. */
  private boxer(s: Fight): boolean { return this.context.fighters.descriptor(s.match[this.seat]).control === 'boxer'; }
  private entity() { return this.context.fighter(seatSlot[this.seat]); }

  /** How the last consumed sample disposed every traced press; null before the first sample. */
  get lastTrace(): InputTraceReport | null {
    if (this.trace.started === null && !this.trace.replaced.length && !this.trace.blocked.length && !this.trace.dropped.length &&
      this.bufferedTrace === null && !this.queueTraces.length) return null;
    return {
      buffered: this.bufferedTrace,
      queue: this.queueTraces.filter((entry): entry is number => entry !== null),
      started: this.trace.started,
      replaced: [...this.trace.replaced],
      blocked: [...this.trace.blocked],
      dropped: this.trace.dropped.map(drop => ({ ...drop })),
    };
  }

  private dropTrace(trace: number | null, reason: string): void {
    if (trace !== null) this.trace.dropped.push({ trace, reason });
  }

  private replaceTrace(trace: number | null): void {
    if (trace !== null) this.trace.replaced.push(trace);
  }

  /** Begins one consumed sample: fresh trace bookkeeping, stale shadow entries are discarded requests. */
  private beginSample(s: Fight): void {
    this.trace = { started: null, replaced: [], blocked: [], dropped: [] };
    this.crouchIntent = false;
    const reason = this.sampleFacing !== null && this.me(s).facing !== this.sampleFacing ? 'facing' : 'input-cleared';
    const rt = this.rt(s);
    if (this.queueTraces.length !== rt.comboQueue.length) {
      for (const entry of this.queueTraces) this.dropTrace(entry, reason);
      this.queueTraces = rt.comboQueue.map(() => null);
      this.scriptedQueue = rt.comboQueue.map(() => false);
    }
    if ((this.bufferedTrace === null) !== (rt.buffered === null)) {
      this.dropTrace(this.bufferedTrace, reason);
      this.bufferedTrace = null;
      this.scriptedBuffered = false;
    }
    this.sampleFacing = this.me(s).facing;
  }

  private acceptAttack(s: Fight, requested: Attack | 'light' | 'jump' | 'dodge', trace: number | null = null, scripted = false): void {
    const rt = this.rt(s);
    if (requested === 'jump' || requested === 'dodge') {
      for (const entry of this.queueTraces) this.dropTrace(entry, 'queue-cleared');
      this.queueTraces = [];
      this.scriptedQueue = [];
      rt.comboQueue = [];
    }
    const a = this.me(s).action;
    const planned = rt.comboQueue.at(-1) ?? (a ? undefined : rt.buffered?.kind);
    // One hand alternation serves every profile (#651, #843, #894): a
    // standalone press takes the next hand, and a planned one the opposite.
    // Each fighter resolves that slot to its own approved pair and recipes.
    const officerLights = this.declares(s, 'lightLeft') || this.declares(s, 'lightRight');
    const animatorSwipes = this.declares(s, 'animatorLightLeft') || this.declares(s, 'animatorLightRight');
    const sliderJabs = this.declares(s, 'sliderJabLeft') || this.declares(s, 'sliderJabRight');
    const grandmaPalms = this.declares(s, 'grandmaNearPalm') || this.declares(s, 'grandmaFarPalm');
    const banditNear = this.declares(s, 'banditNearStraight');
    const banditFar = this.declares(s, 'banditFarStraight');
    const banditStraights = banditNear && banditFar ? 'both' : banditNear ? 'near' : banditFar ? 'far' : false;
    const angelikaNear = this.declares(s, 'angelikaNearPalm');
    const angelikaFar = this.declares(s, 'angelikaFarBackhand');
    const angelikaLights = angelikaNear && angelikaFar ? 'both' : angelikaNear ? 'near' : angelikaFar ? 'far' : false;
    const plannedHand = planned && planned !== 'jump' && planned !== 'dodge' ? lightHandOf(planned) : null;
    const nextHand = plannedHand ? (plannedHand === 'jab' ? 'cross' : 'jab') : rt.lightHand;
    const base = requested === 'light'
      ? lightKindOf(nextHand, officerLights, sliderJabs, grandmaPalms, banditStraights, angelikaLights)
      : animatorSwipes && requested === 'heavy' ? (nextHand === 'jab' ? 'animatorLightLeft' : 'animatorLightRight')
      : officerLights && (requested === 'jab' || requested === 'cross') ? lightKindOf(requested === 'jab' ? 'jab' : 'cross', true)
      : sliderJabs && (requested === 'jab' || requested === 'cross') ? lightKindOf(requested === 'jab' ? 'jab' : 'cross', false, true)
      : requested;
    const kind = base === 'baton' && this.batonReturnReady(s) ? 'batonReturn' : base;
    if (kind === 'jump' || kind === 'dodge') {
      if (rt.buffered) this.replaceTrace(this.bufferedTrace);
      rt.buffered = { kind, remaining: BUFFER_TIME };
      this.bufferedTrace = trace;
      this.scriptedBuffered = false;
      return;
    }
    // The landed prefix plus the still-planned links; a continuation must extend one recipe.
    const pending: Attack[] = rt.buffered && rt.buffered.kind !== 'jump' && rt.buffered.kind !== 'dodge' ? [rt.buffered.kind] : [];
    const prefix: Attack[] = a ? [...rt.series, ...rt.comboQueue] : [...pending, ...rt.comboQueue];
    const slots = maxChain - (a?.chain ?? 0);
    if (prefix.length > 0 && rt.comboQueue.length < slots && continuesRecipe(prefix, kind) &&
      (!a || a.result !== 'block' && a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow)) {
      rt.comboQueue.push(kind);
      this.queueTraces.push(trace);
      this.scriptedQueue.push(scripted);
    } else {
      if (rt.buffered) this.replaceTrace(this.bufferedTrace);
      rt.buffered = { kind, remaining: BUFFER_TIME };
      this.bufferedTrace = trace;
      this.scriptedBuffered = scripted;
    }
  }
  /** True while a live first baton owns the hit-confirm corridor of the return link (#655). */
  private batonReturnReady(s: Fight): boolean {
    const a = this.me(s).action;
    if (!a || a.kind !== 'baton' || (a.chain ?? 0) !== 0 || a.result === 'block') return false;
    const move = this.context.moves.baton;
    return a.time <= move.windup + move.active + combatData.commands.cancelWindow;
  }
  /**
   * Buffers one resolved command under its own melee route (#716). A crouched
   * route launches from the held crouch: a chord without Down carries no crouch
   * intent and is refused before the buffer — the mirror of the standing-only
   * press (#688) — while the Down chord of a committed touch tap (#471)
   * authorizes the stance through the real crouch rules for this step, whether
   * the stance is already held or the same sample releases it. A body that
   * cannot crouch right now simply leaves the request to the live stance at its
   * start. Trusted fixture staging answers no route contract, and every other
   * command buffers unchanged.
   */
  private acceptResolved(s: Fight, command: Attack | 'light' | 'jump' | 'dodge', strike: DirectionFrame, trace: number | null, trusted: boolean): void {
    const route = command !== 'light' && command !== 'jump' && command !== 'dodge' ? meleeRoute(command) : null;
    if (!trusted && route && route.stance === 'crouched') {
      if (!strike.down) { this.dropTrace(trace, 'crouching-only'); return; }
      this.context.abilities.request(s, this.seat, 'crouch', () => { this.crouchIntent = true; });
    }
    this.acceptAttack(s, command, trace, trusted);
  }
  private commandFor(s: Fight, button: PressButton, held: Input): Attack | 'light' | null {
    const p = this.me(s), rt = this.rt(s), grounded = p.y === 0;
    if (!this.boxer(s)) {
      // A worker-family seat answers the Officer chord only with the aim its own
      // grant authorizes (#627); every other seat keeps the Worker profile untouched (#521).
      // The gate refuses an open window for an aim the seat does not declare before this
      // recognizer runs, so no ungranted chord reaches ordinary attack selection (#635).
      const aim = officerChordAim(rt.commands, held, p.facing, s.time, grounded);
      if (aim && this.declares(s, aim)) return officerCommand(rt.commands, held, p.facing, s.time, grounded, button);
      // An ordinary press keeps the plain mapping of the profile that used it before the
      // per-aim gate — a shot-declaring seat (#636); every other seat keeps the Worker one.
      // The declared Lead Kick button resolves its grounded routes (#680, #681, #678)
      // before the plain mapping, the specific sweep over the plain crouch kick over the
      // standing kick; a route the seat has not been granted stays a gate refusal. The
      // standing route plays the kick the seat declares (#694): the Officer's approved
      // front-leg kick when granted, the generic standing kick of an existing shot profile.
      if (this.declares(s, 'shot')) {
        if (button !== 'leadKick') {
          // The forward → forward chord opens Case Closed for the light button and
          // the closing baton lunge for the heavy button (#733, #734); every other
          // seat and an unopened window keep the plain button mapping below, so the
          // light alternation and the baton single never change.
          if (button === 'light' && this.declares(s, 'folder') && officerFolderChord(rt.commands, held, p.facing, s.time, grounded)) return 'folder';
          if (button === 'heavy' && this.declares(s, 'batonLunge') && officerLungeChord(rt.commands, held, p.facing, s.time, grounded)) return 'batonLunge';
          return officerButton(button, grounded && held.down, grounded && held.up);
        }
        const standing = this.declares(s, 'officerLeadKick') ? 'officerLeadKick' : 'leadKick';
        return officerKickCommand(held, p.facing, grounded, standing);
      }
      // The Animator's brick toss (#891): the grounded held-Back + Heavy chord,
      // with Back relative to facing. The chord is answered before the plain
      // heavy mapping on every device, and Down/Up/guard keep their own
      // routes: a press outside the chord falls through to the plain standing
      // Heavy (the claw swipes, #894), so both routes keep their own bindings.
      if (button === 'heavy' && this.declares(s, 'animatorBrickPocket')) {
        const back = p.facing === 1 ? held.left && !held.right : held.right && !held.left;
        if (grounded && back && !held.down && !held.up && !held.block && !p.crouch) return 'animatorBrickPocket';
      }
      // The Animator's two-paw claw pounce (#887) rides the existing stance-modifier
      // grammar: held Up + Light from the standing grounded stance. Down stays more
      // specific, and a seat without the grant keeps the plain Light mapping.
      if (button === 'light' && held.up && grounded && !held.down && !p.crouch && !held.block && this.declares(s, 'animatorClawPounce')) {
        return 'animatorClawPounce';
      }
      // The Animator's declared Light routes (#908): the plain neutral standing
      // press starts the approved standing bite and the held-Down press starts
      // the approved crouching bite, which owns the held crouch through its
      // snap and recovery. The held-Up pounce keeps precedence above, a press
      // under a held side direction answers nothing so the reserved chords keep
      // their own commands, and a refused press never reaches the buffer.
      if (button === 'light' && (this.declares(s, 'animatorStandingBite') || this.declares(s, 'animatorCrouchingBite'))) {
        const plain = !held.left && !held.right && !held.up && !held.block;
        if (grounded && held.down) return this.declares(s, 'animatorCrouchingBite') ? 'animatorCrouchingBite' : null;
        return grounded && plain && !p.crouch && this.declares(s, 'animatorStandingBite') ? 'animatorStandingBite' : null;
      }
      // The Animator's off-screen claw jump (#896) rides the held Forward +
      // Heavy chord, from the standing stance or the maintained Down crouch
      // alike. The chord is answered before the plain standing Heavy (#894):
      // Back + Heavy keeps the brick toss, and a press outside the chord falls
      // through to the plain claw swipe mapping, so every reserved route keeps
      // its own binding.
      if (button === 'heavy' && this.declares(s, 'animatorEdgeReturn')) {
        const forward = p.facing === 1 ? held.right && !held.left : held.left && !held.right;
        if (grounded && forward && !held.up && !held.block) return 'animatorEdgeReturn';
      }
      // The Animator's declared Heavy routes (#894): the plain neutral standing
      // press goes through the shared hand alternation, which maps it to the
      // granted claw. A press under a held direction answers nothing, so the
      // reserved chords keep their own commands, and a refused press never
      // reaches the buffer.
      if (button === 'heavy' && (this.declares(s, 'animatorLightLeft') || this.declares(s, 'animatorLightRight'))) {
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain ? 'heavy' : null;
      }
      if (button === 'rearKick' && this.declares(s, 'animatorHighKick')) {
        // The two crouch-jump bites (#917) ride the held-Down chords of the
        // Rear Kick button: Down + relative Forward starts the forward dart,
        // Down with horizontal neutral starts the rising snap, and Down under
        // a held Back or both sides answers nothing so the ambiguous chords
        // stay refused. Up, guard and air keep their own refusals, and the
        // standing press keeps the approved high kick unchanged.
        if (grounded && held.down && !held.up && !held.block) {
          const forward = p.facing === 1 ? held.right && !held.left : held.left && !held.right;
          if (forward && this.declares(s, 'animatorHopDart')) return 'animatorHopDart';
          const neutral = !held.left && !held.right;
          if (neutral && this.declares(s, 'animatorHopRise')) return 'animatorHopRise';
          return null;
        }
        return grounded && !held.down && !p.crouch && !held.block ? 'animatorHighKick' : null;
      }
      // The Animator's declared Lead Kick routes (#842, #885): the grounded Down
      // press starts the approved crouching two-foot kick — the same crouch +
      // Lead Kick convention the Boxer's and the Officer's crouch kicks answer.
      // From a standing grounded stance the shared double-forward taps + Lead
      // Kick start the approved forward-hop Air Wheel; Down stays more specific,
      // and every other state keeps the plain Worker mapping, whose kick kinds
      // stay ungranted gate refusals while no standing kick exists.
      if (button === 'leadKick' && this.declares(s, 'animatorCrouchKick')) {
        if (grounded && held.down) return 'animatorCrouchKick';
        if (grounded && !held.down && !p.crouch && !held.block && this.declares(s, 'animatorAirWheel')
          && animatorAirWheelChord(rt.commands, held, p.facing, s.time, grounded)) return 'animatorAirWheel';
        return 'sweep';
      }
      // The Slider's Light routes: the held-Down press starts the approved
      // crouching rock-horns jab (#964) through the shared crouched route, the
      // same Down + Light convention the Animator's crouching bite answers,
      // and it owns the held crouch through its recovery; the plain standing
      // press keeps the two approved jabs (#948). A guarded or airborne press
      // answers nothing, so the reserved chords stay refused and a denied
      // press never spends the hand or the crouch intent.
      if (button === 'light' && (this.declares(s, 'sliderJabLeft') || this.declares(s, 'sliderJabRight'))) {
        if (grounded && held.down && this.declares(s, 'sliderCrouchJab')) return 'sliderCrouchJab';
        return grounded && !held.down && !p.crouch && !held.block ? 'light' : null;
      }
      // Grandma's Light routes (#1027, #1028, #1032, #1036): the relative
      // Back → Forward + Light chord starts the approved Ticket No. 111 cast —
      // grounded, standing, out of the guard, with the chord's own window
      // consumed so one stamp starts one cast. The plain neutral standing
      // press resolves through the shared hand alternation across the near
      // and far palms, and the held-Down press keeps the approved crouching
      // light palm through the shared crouched route; the guard and the air
      // keep their own refusals, so a denied press never reaches the buffer
      // or the hand.
      if (button === 'light' && (this.declares(s, 'grandmaNearPalm') || this.declares(s, 'grandmaFarPalm'))) {
        const commands = rt.commands, now = s.time;
        const back = p.facing === 1 ? held.left && !held.right : held.right && !held.left;
        const ticketChord = grounded && !p.crouch && !held.block && !back
          && now - commands.backForward <= combatData.commands.specialWindow
          && commands.backForward >= commands.forwardDouble;
        if (ticketChord && this.declares(s, 'grandmaTicket')) {
          commands.forwardTap = commands.forwardDouble = commands.backTap = commands.backForward = -Infinity;
          return 'grandmaTicket';
        }
        if (this.declares(s, 'grandmaUmbrellaPop') && !p.crouch
          && grandmaUmbrellaPopChord(commands, held, p.facing, now, grounded)) return 'grandmaUmbrellaPop';
        // Low Tumble (#1144): grounded standing relative Forward → Forward + Light,
        // disjoint from Ticket (Back → Forward + Light) and Umbrella Pop (Forward → Back + Light).
        if (grounded && !p.crouch && this.declares(s, 'grandmaLowTumble')
          && grandmaLowTumbleChord(commands, held, p.facing, now, grounded)) return 'grandmaLowTumble';
        if (grounded && held.down && this.declares(s, 'grandmaLowPalm')) return 'grandmaLowPalm';
        return grounded && !held.down && !p.crouch && !held.block ? 'light' : null;
      }
      // Angelika's Light routes (#1094, #1098): the grounded held-Down press
      // starts the approved crouching palm shove through the shared crouched
      // route, which holds the crouch through its return and never spends the
      // standing Light hand selection; the plain neutral grounded standing
      // press resolves through the shared hand alternation to the approved
      // far-hand backhand. The held crouch under a neutral press, the guard
      // and the air keep their own refusals, so a denied press never reaches
      // the buffer or the hand. Until the near-hand slap (#1093) is granted,
      // both slots resolve to the installed far side.
      // Angelika's Back to Your Mark (#1178): the relative Forward → Forward +
      // Light chord starts the standing invitation out of the stance and
      // consumes its own taps so one sequence starts one attempt. It is asked
      // before the ordinary Light routes, so the plain neutral press keeps the
      // standing alternation and the held-Down press keeps the crouching palm
      // shove.
      if (button === 'light' && this.declares(s, 'angelikaBackToMark') && !p.crouch
        && angelikaBackToMarkChord(rt.commands, held, p.facing, s.time, grounded)) return 'angelikaBackToMark';
      if (button === 'light' && (this.declares(s, 'angelikaCrouchShoo') || this.declares(s, 'angelikaFarBackhand'))) {
        if (grounded && held.down && this.declares(s, 'angelikaCrouchShoo')) return 'angelikaCrouchShoo';
        return grounded && !held.down && !p.crouch && !held.block && this.declares(s, 'angelikaFarBackhand') ? 'light' : null;
      }
      // Angelika's Heavy routes: Last Dance (#1188) takes the complete Down → Back
      // history first, then Back → Forward + Heavy keeps Take It from the Top when
      // its standing chord opens, held Down keeps Crouch Elbow from the crouch,
      // relative Back + Heavy starts Lash Backhand (#1186) from the standing stance
      // when Last Dance's sequence is absent, and plain neutral Heavy starts
      // Overhead Crack. Held crouch under a standing press, Up/both-side directions,
      // the guard, the air and the shared ability gate refuse without reaching the
      // buffer. Heavy never moves the Light selector.
      if (button === 'heavy' && (this.declares(s, 'angelikaStartAgain') || this.declares(s, 'angelikaOverheadCrack') || this.declares(s, 'angelikaLashBackhand') || this.declares(s, 'angelikaCrouchElbow') || this.declares(s, 'angelikaLastDance'))) {
        // Last Dance (#1188): the complete Down → Back history takes the press
        // before every simpler heavy route; a refused chord consumes nothing.
        if (grounded && !p.crouch && this.declares(s, 'angelikaLastDance')
          && angelikaLastDanceChord(rt.commands, held, p.facing, s.time, grounded)) return 'angelikaLastDance';
        // Back → Forward + Heavy (#1179) answers only its own newer standing
        // chord, so a closed Last Dance history never leaks into it.
        if (grounded && !p.crouch && this.declares(s, 'angelikaStartAgain')
          && angelikaStartAgainChord(rt.commands, held, p.facing, s.time, grounded)) return 'angelikaStartAgain';
        if (grounded && held.down && this.declares(s, 'angelikaCrouchElbow')) return 'angelikaCrouchElbow';
        const back = p.facing === 1 ? held.left && !held.right : held.right && !held.left;
        if (grounded && !p.crouch && back && !held.up && !held.block && this.declares(s, 'angelikaLashBackhand')) return 'angelikaLashBackhand';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'angelikaOverheadCrack') ? 'angelikaOverheadCrack' : null;
      }
      // Bandit's Light routes (#1051, #1052, #1056, #1123): the relative
      // Back → Forward + Light chord starts the standing Belly Shove from the
      // standing stance out of the guard and consumes its own taps so one
      // sequence starts one shove; the held-Down grounded press starts the
      // approved crouching straight through the shared crouched route, which
      // holds the crouch through its return; the plain neutral standing press
      // resolves through the shared hand alternation across the near and far
      // straights; the guard and the air keep their own refusals, so a denied
      // press never reaches the buffer or the hand. Neither the special nor
      // the crouching press spends the standing Light side selection.
      if (button === 'light' && (this.declares(s, 'banditNearStraight') || this.declares(s, 'banditFarStraight') || this.declares(s, 'banditLowStraight') || this.declares(s, 'banditBellyShove') || this.declares(s, 'banditSideThrow'))) {
        if (this.declares(s, 'banditBellyShove') && !p.crouch
          && banditBellyShoveChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditBellyShove';
        if (this.declares(s, 'banditSideThrow') && !p.crouch
          && banditSideThrowChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditSideThrow';
        if (grounded && held.down && this.declares(s, 'banditLowStraight')) return 'banditLowStraight';
        return grounded && !held.down && !p.crouch && !held.block
          && (this.declares(s, 'banditNearStraight') || this.declares(s, 'banditFarStraight')) ? 'light' : null;
      }
      // Angelika's held-Down Light route (#1098): the grounded held-Down
      // press starts the approved crouching palm shove through the shared
      // crouched route, which holds the crouch through its return and never
      // spends the standing Light hand selection. The held-Down press takes
      // precedence over the standing slap, the crouch and the guard keep
      // their own refusals, so a denied press never reaches the buffer.
      if (button === 'light' && this.declares(s, 'angelikaCrouchShoo')) {
        if (grounded && held.down) return 'angelikaCrouchShoo';
      }
      // Angelika's standing Light route (#1093): the plain neutral grounded
      // standing press resolves through the shared hand alternation to the
      // approved near-hand shooing slap; the held crouch, the guard and the
      // air keep their own refusals, so a denied press never reaches the
      // buffer or the hand. Until the far-hand backhand (#1094) is granted,
      // both slots resolve to the installed near side.
      if (button === 'light' && this.declares(s, 'angelikaNearPalm')) {
        return grounded && !held.down && !p.crouch && !held.block ? 'light' : null;
      }
      // Bandit's Heavy routes (#1053, #1057, #1125): the relative Forward →
      // Forward + Heavy chord starts Running Headbutt from the standing stance
      // (forward held or released at the press, Back/Down/Up/guard refused) and
      // consumes its own forward stamps; the held-Down grounded press starts the
      // approved crouching rising heavy through the shared crouched route; the
      // plain neutral grounded standing press keeps the approved downward heavy
      // through the shared standing melee route. Held sideways on a non-chord
      // press, the crouch during a neutral press, the guard, the air and the
      // shared ability gate keep their refusals, so a denied press never reaches
      // the buffer. Heavy is no light hand and never moves the light selector.
      if (button === 'heavy' && (this.declares(s, 'banditHeavyDrop') || this.declares(s, 'banditLowRising') || this.declares(s, 'banditHeadlong') || this.declares(s, 'banditGroundWave') || this.declares(s, 'banditNineCan'))) {
        // Red '9' can (#1130): relative Forward → Back + Heavy owns its own history; held Back at the press stays legal.
        if (grounded && !p.crouch && this.declares(s, 'banditNineCan')
          && banditNineCanChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditNineCan';
        if (this.declares(s, 'banditGroundWave') && !p.crouch
          && banditGroundWaveChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditGroundWave';
        if (this.declares(s, 'banditHeadlong') && !p.crouch
          && banditHeadlongChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditHeadlong';
        if (grounded && held.down && this.declares(s, 'banditLowRising')) return 'banditLowRising';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'banditHeavyDrop') ? 'banditHeavyDrop' : null;
      }
      // Bandit's Lead Kick routes (#1054, #1058, #1128): the relative
      // Forward → Forward + Lead Kick chord starts the standing Tumble roll from
      // the standing stance (forward held or released at the press) and
      // consumes its forward stamps; the held-Down grounded press starts the
      // approved crouching low kick through the shared crouched route, which
      // holds the crouch through its return; the plain neutral standing press
      // starts the approved short shoe kick through the shared standing melee
      // route. The guard, the air and the shared ability gate keep their own
      // refusals, so a denied press never reaches the buffer.
      if (button === 'leadKick' && (this.declares(s, 'banditShoeNudge') || this.declares(s, 'banditLowShoe') || this.declares(s, 'banditTumble'))) {
        if (grounded && !p.crouch && this.declares(s, 'banditTumble')
          && banditTumbleChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditTumble';
        if (grounded && held.down && this.declares(s, 'banditLowShoe')) return 'banditLowShoe';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'banditShoeNudge') ? 'banditShoeNudge' : null;
      }
      // Angelika's standing Lead Kick route (#1096, #1100): the held-Down
      // grounded press starts the approved crouching slipper nudge through
      // the shared crouched route, the same Down + Lead Kick convention the
      // Grandma and Bandit crouching kicks answer, and it owns the held
      // crouch through its recovery. The plain neutral grounded standing
      // press starts the approved slipper toe nudge through the shared
      // standing melee route. The guard, the held crouch under a neutral
      // press, the air and the shared ability gate keep their own refusals,
      // so a denied press never reaches the buffer.
      if (button === 'leadKick' && (this.declares(s, 'angelikaToeNudge') || this.declares(s, 'angelikaCrouchSlipNudge') || this.declares(s, 'angelikaHotSet'))) {
        // Hot Set (#1180): grounded standing relative Back → Forward + Lead Kick.
        if (grounded && !p.crouch && this.declares(s, 'angelikaHotSet')
          && angelikaHotSetChord(rt.commands, held, p.facing, s.time, grounded)) return 'angelikaHotSet';
        if (grounded && held.down && this.declares(s, 'angelikaCrouchSlipNudge')) return 'angelikaCrouchSlipNudge';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'angelikaToeNudge') ? 'angelikaToeNudge' : null;
      }
      // Bandit's Rear Kick routes (#1055, #1059): the held-Down grounded press
      // starts the approved crouching sweep through the shared crouched route,
      // which holds the crouch through its return; the plain neutral standing
      // press starts the approved committed high-silhouette shoe kick through
      // the shared standing melee route. The guard, the air and the shared
      // ability gate keep their own refusals, so a denied press never reaches
      // the buffer.
      if (button === 'rearKick' && (this.declares(s, 'banditShoePress') || this.declares(s, 'banditLowSweep') || this.declares(s, 'banditSkyBelly') || this.declares(s, 'banditFloorTile'))) {
        if (grounded && !p.crouch && this.declares(s, 'banditFloorTile')
          && banditFloorTileChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditFloorTile';
        if (grounded && !p.crouch && this.declares(s, 'banditSkyBelly')
          && banditSkyBellyChord(rt.commands, held, p.facing, s.time, grounded)) return 'banditSkyBelly';
        if (grounded && held.down && this.declares(s, 'banditLowSweep')) return 'banditLowSweep';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'banditShoePress') ? 'banditShoePress' : null;
      }
      // Angelika's Rear Kick routes (#1097, #1101): the plain neutral
      // grounded standing press starts the approved rehearsal kick through
      // the shared standing melee route; the held-Down grounded press starts
      // the approved sweeping slipper through the shared crouched route,
      // which holds the crouch through its long recovery. Held sideways or
      // Up directions, the guard, the air and the shared ability gate keep
      // their own refusals, so a denied press never reaches the buffer. The
      // kick button never moves the Light hand selector.
      if (button === 'rearKick' && (this.declares(s, 'angelikaRehearsalKick') || this.declares(s, 'angelikaCrouchSweep') || this.declares(s, 'angelikaStarlight'))) {
        // Angelika's Starlight Entrance (#1184): the relative Back → Forward +
        // Rear Kick chord starts the standing lapel grip out of the stance and
        // consumes its own taps so one sequence starts one flash. It is asked
        // before the ordinary Rear Kick routes, disjoint from Start Again's
        // Back → Forward + Heavy, neutral Rear Kick and held-Down sweep.
        if (grounded && !p.crouch && this.declares(s, 'angelikaStarlight')
          && angelikaStarlightChord(rt.commands, held, p.facing, s.time, grounded)) return 'angelikaStarlight';
        if (grounded && held.down && this.declares(s, 'angelikaCrouchSweep')) return 'angelikaCrouchSweep';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain && this.declares(s, 'angelikaRehearsalKick') ? 'angelikaRehearsalKick' : null;
      }
      // Grandma's standing Heavy route (#1029, #1033): the held-Down grounded
      // press starts the approved crouching heavy palm through the shared
      // crouched route, the same Down precedence the crouching light palm
      // answers on the Light button, and it owns the held crouch through its
      // recovery. The plain neutral standing press starts the approved
      // double-palm. A press under a held sideways direction, the guard or
      // the air answers nothing, so a denied press never reaches the buffer,
      // and the resolved kind keeps the Light hand alternation and the
      // heavy-hand selector untouched.
      if (button === 'heavy' && (this.declares(s, 'grandmaDoublePalm') || this.declares(s, 'grandmaQueue') || this.declares(s, 'grandmaStoolBackflip') || this.declares(s, 'grandmaTrolleyWrap'))) {
        const commands = rt.commands, now = s.time;
        const back = p.facing === 1 ? held.left && !held.right : held.right && !held.left;
        const queueChord = grounded && !p.crouch && !held.block && !back
          && now - commands.forwardDouble <= combatData.commands.specialWindow
          && commands.forwardDouble > commands.backForward;
        if (queueChord && this.declares(s, 'grandmaQueue')) {
          commands.forwardTap = commands.forwardDouble = commands.backTap = commands.backForward = -Infinity;
          return 'grandmaQueue';
        }
        // Trolley Wrap (#1138): grounded standing relative Back → Forward + Heavy.
        // The Queue double-forward and Stool forward-back histories stay disjoint;
        // a denied chord (crouch, guard, Down, air, grant) never consumes stamps
        // and never falls into a plain Heavy while directions are held.
        if (grounded && !p.crouch && this.declares(s, 'grandmaTrolleyWrap')
          && grandmaTrolleyWrapChord(commands, held, p.facing, s.time, grounded)) return 'grandmaTrolleyWrap';
        // Stool Backflip (#1142): grounded standing relative Forward → Back + Heavy.
        // The Queue double-forward and plain neutral Heavy stay above/ahead only on
        // their own history; a denied chord (crouch, guard, Down, air, grant) never
        // consumes stamps and never falls into a plain Heavy while directions are held.
        if (grounded && !p.crouch && this.declares(s, 'grandmaStoolBackflip')
          && grandmaStoolBackflipChord(commands, held, p.facing, s.time, grounded)) return 'grandmaStoolBackflip';
        if (grounded && held.down && this.declares(s, 'grandmaLowRise')) return 'grandmaLowRise';
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain ? 'grandmaDoublePalm' : null;
      }
      // Grandma's Lead Kick routes (#1030, #1034): the held-Down grounded
      // press starts the approved crouching low nudge through the shared
      // crouched route, the same Down + Lead Kick convention the Officer's
      // crouching kick answers, and it owns the held crouch through its
      // recovery. The plain neutral standing press starts the approved Behind
      // the Line scuff. The guard and the air keep their refusals, so a
      // denied press never reaches the buffer.
      if (button === 'leadKick' && this.declares(s, 'grandmaScuff')) {
        if (grounded && held.down && this.declares(s, 'grandmaLowNudge')) return 'grandmaLowNudge';
        // Umbrella Poke (#1140): grounded standing relative Back → Forward + Lead Kick.
        if (grounded && !p.crouch && this.declares(s, 'grandmaUmbrellaPoke')
          && grandmaUmbrellaPokeChord(rt.commands, held, p.facing, s.time, grounded)) return 'grandmaUmbrellaPoke';
        if (this.declares(s, 'grandmaTrolleyRide') && !p.crouch
          && grandmaTrolleyRideChord(rt.commands, held, p.facing, s.time, grounded)) return 'grandmaTrolleyRide';
        return grounded && !held.down && !p.crouch && !held.block ? 'grandmaScuff' : null;
      }
      // Grandma's standing Rear Kick route (#1031): the plain neutral
      // grounded standing press starts the approved Clear the Way boot.
      // The held crouch keeps its own stance (no crouching kick exists), the
      // guard and the air keep their refusals, and a denied press never
      // reaches the buffer.
      // Grandma's standing Rear Kick route (#1031, #1035): the held-Down grounded
      // press starts the approved crouching sweep through the shared crouched
      // route, the same Down precedence the two crouching palms answer on the
      // Light and Heavy buttons, and it owns the held crouch through its
      // recovery. The plain neutral standing press starts the approved boot.
      // The guard and the air keep their refusals, so a denied press never
      // reaches the buffer.
      if (button === 'rearKick' && this.declares(s, 'grandmaBoot')) {
        if (grounded && held.down && this.declares(s, 'grandmaLowSweep')) return 'grandmaLowSweep';
        if (grounded && !p.crouch && this.declares(s, 'grandmaUmbrellaFlight')
          && grandmaUmbrellaFlightChord(rt.commands, held, p.facing, s.time, grounded)) return 'grandmaUmbrellaFlight';
        // Umbrella Boomerang (#1141): grounded standing relative Back → Forward + Rear Kick.
        if (grounded && !p.crouch && this.declares(s, 'grandmaUmbrellaBoomerang')
          && grandmaUmbrellaBoomerangChord(rt.commands, held, p.facing, s.time, grounded)) return 'grandmaUmbrellaBoomerang';
        return grounded && !held.down && !p.crouch && !held.block ? 'grandmaBoot' : null;
      }
      // The Slider's standing Mane Windmill (#977): the shared double-forward
      // taps asked with the Heavy button start the approved three-lash series
      // before the plain mapping, exactly like the Animator's Air Wheel chord.
      // The chord consumes its taps, so one sequence starts one finite series;
      // a press outside the chord falls through to the reserved chords and the
      // plain standing Encore mapping, and a denied press never reaches the
      // buffer. Hair Whirl owns Forward → Back + Heavy on the mirrored tap
      // pair, so the two chords never open on the same history.
      if (button === 'heavy' && this.declares(s, 'sliderManeWindmill')
        && sliderManeWindmillChord(rt.commands, held, p.facing, s.time, grounded)) {
        return p.crouch ? null : 'sliderManeWindmill';
      }
      if (button === 'heavy' && this.declares(s, 'sliderHairWhirl')
        && grounded && !held.down && !p.crouch && !held.block
        && sliderHairWhirlChord(rt.commands, held, p.facing, s.time, grounded)) {
        return 'sliderHairWhirl';
      }
      // The Slider's standing Normie Nightmare scream (#970): the shared
      // relative back → forward taps asked with the Heavy button start the
      // approved wave before the plain mapping, exactly like the Worker's
      // dirt flick. The chord consumes its taps, so one sequence starts one
      // move; a press outside the chord falls through to the plain standing
      // Encore mapping, and a denied press never reaches the buffer.
      if (button === 'heavy' && this.declares(s, 'sliderScream')
        && sliderScreamChord(rt.commands, held, p.facing, s.time, grounded)) {
        return p.crouch ? null : 'sliderScream';
      }
      // The Slider's standing double-palm Encore (#962): the plain neutral
      // standing Heavy press starts the approved heavy. A press under a held
      // direction, the crouch, the guard or the air answers nothing, so the
      // reserved chords stay refused and a denied press never reaches the
      // buffer.
      if (button === 'heavy' && this.declares(s, 'sliderEncore')) {
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain ? 'sliderEncore' : null;
      }
      // The Slider's Lead Kick routes (#973, #979, #981): grounded standing
      // Back → Forward + Lead Kick starts Underfoot; Forward → Forward + Lead
      // Kick starts Double Plunge; the plain neutral standing press starts the
      // standing knee. A press under a held direction, the crouch, the guard
      // or the air answers nothing, so the reserved chords keep their
      // precedence and a denied press never reaches the buffer.
      if (button === 'leadKick' && (this.declares(s, 'sliderKneeSlide') || this.declares(s, 'sliderDoublePlunge') || this.declares(s, 'sliderKnee'))) {
        if (!(grounded && !held.down && !p.crouch && !held.block)) return null;
        if (this.declares(s, 'sliderKneeSlide')
          && sliderKneeSlideChord(rt.commands, held, p.facing, s.time, grounded)) return 'sliderKneeSlide';
        if (this.declares(s, 'sliderDoublePlunge')
          && sliderDoublePlungeChord(rt.commands, held, p.facing, s.time, grounded)) return 'sliderDoublePlunge';
        if (this.declares(s, 'sliderKnee')) {
          const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
          return plain ? 'sliderKnee' : null;
        }
        return null;
      }
      // The Slider's Rear Kick route (#982): the plain neutral grounded
      // standing press starts the approved jumping knee. A press under a held
      // direction, the crouch, the guard or the air answers nothing, so the
      // standing knee's Lead Kick binding and the reserved directional chords
      // keep their own commands and a denied press never reaches the buffer.
      if (button === 'rearKick' && this.declares(s, 'sliderKneeJump')) {
        const plain = !held.left && !held.right && !held.up && !held.down && !held.block;
        return grounded && !p.crouch && plain ? 'sliderKneeJump' : null;
      }
      return workerCommand(rt.commands, held, p.facing, s.time, grounded, button);
    }
    if (button === 'light') return lightCommand(rt.commands, held, p.facing, s.time, grounded);
    if (button === 'heavy') {
      return heavyCommand(rt.commands, { ...held, down: held.down && grounded }, p.facing, s.time, grounded);
    }
    return kickCommand(rt.commands, held, p.facing, s.time, grounded, button === 'rearKick');
  }
  private frameInput(frame: DirectionFrame): Input {
    return { ...idleInput(), ...frame };
  }
  /**
   * Why the seat's character refuses an ordinary press of this button, or `null` when it
   * answers it (#529). The declared `commands` of the descriptor are the contract: an
   * undeclared button is refused before it is recognized or buffered, so it leaves the
   * action sequence and the pending input untouched. The mappings answered without a
   * declared button are the Officer chords of #521 and #522: a non-boxer seat answers
   * back → forward or the mirrored forward → back with any attack button, each aim only
   * while the character declares that very aim (#627). A shot-capable seat resolves an
   * open chord window to a firearm aim before anything else (#635): that aim's own grant
   * decides the press, even when the button itself is declared for ordinary melee, so an
   * ungranted chord consumes no command history and buffers nothing.
   */
  private refusal(s: Fight, button: PressButton, held: Input): 'undeclared-button' | 'ungranted-aim' | null {
    const p = this.me(s);
    if (!this.boxer(s) && this.shotCapable(s)) {
      const aim = officerChordAim(this.rt(s).commands, held, p.facing, s.time, p.y === 0);
      if (aim !== null) return this.declares(s, aim) ? null : 'ungranted-aim';
    }
    return this.context.fighters.descriptor(s.match[this.seat]).commands.includes(button) ? null : 'undeclared-button';
  }
  private answers(s: Fight, button: PressButton, held: Input): boolean {
    return this.refusal(s, button, held) === null;
  }
  /** A worker-family seat that answers the Officer chords at all: it declares one of the two aims. */
  private shotCapable(s: Fight): boolean {
    return this.declares(s, 'shot') || this.declares(s, 'shotDown');
  }
  /**
   * The Officer's distinct dog command (#569): a heavy press while up is held,
   * answered only by a seat that declares the call. Up is inert for the Officer
   * (no jump), so the chord never fights the crouch and guard grants (#599);
   * every device shares it, and the touch panel's direct button sends the
   * one-shot request.
   */
  private dogChord(s: Fight, button: PressButton, strike: DirectionFrame): boolean {
    return button === 'heavy' && strike.up && this.declares(s, 'dogSummon');
  }
  /**
   * Reads one ordered event list. `trusted` marks the diagnostic DTO channel: its
   * `attack` injections are fixture operations that bypass the ability gate. Every
   * ordinary path — the touch panels, the pads and the keyboard all emit direct
   * macro events — gates at activation like any voluntary request (#510).
   */
  private readEvents(s: Fight, events: readonly DeepReadonly<InputEvent>[], input: Input, trusted: boolean): number {
    let frame = directionFrame(input);
    let sampled = false;
    let accepted = 0;
    for (const event of events) {
      if (event.type === 'directions') {
        frame = event.frame;
        observeDirections(this.rt(s).commands, this.frameInput(frame), this.me(s).facing, s.time);
        sampled = true;
        continue;
      }
      // A deferred tap's chord decides this strike alone (#477): the press resolves
      // against the frame captured at its pointerdown, but the command history keeps
      // reading only the real frames — a replayed saved frame is not a direction edge.
      const strike = event.context ?? frame;
      if (strike.block) {
        if (event.trace !== undefined) this.trace.blocked.push(event.trace);
        continue;
      }
      if (event.type === 'press') {
        const refusal = this.refusal(s, event.button, this.frameInput(strike));
        if (refusal) {
          this.dropTrace(event.trace ?? null, refusal);
          continue;
        }
      }
      // The dog chord is a voluntary request, not a catalog action: it sets the
      // one-step flag and the shared gate revalidates it at the call itself.
      if (event.type === 'press' && this.dogChord(s, event.button, strike)) {
        this.rt(s).dogRequested = true;
        accepted++;
        continue;
      }
      if (event.type === 'press') {
        const command = this.commandFor(s, event.button, this.frameInput(strike));
        // A standing-only button pressed out of its stance answers no command at
        // all: it is refused before the buffer, so releasing the stance cannot
        // start a stored kick later (#688).
        if (command === null) { this.dropTrace(event.trace ?? null, 'standing-only'); continue; }
        this.acceptResolved(s, command, strike, event.trace ?? null, false);
      } else {
        // A direct macro names its own move kind: the same resolved-command
        // contract applies (#716), so a neutral macro carries no crouch of its own.
        this.acceptResolved(s, event.kind, strike, event.trace ?? null, trusted);
      }
      accepted++;
    }
    if (sampled && (frame.left !== input.left || frame.right !== input.right || frame.down !== input.down ||
      frame.up !== !!input.up || frame.block !== input.block)) {
      observeDirections(this.rt(s).commands, input, this.me(s).facing, s.time);
    }
    return accepted;
  }
  private prepare(input: Input, dt: number): void {
    const s = this.context.state, p = this.me(s), rt = this.rt(s);
    // A dash or dog request lives for exactly one step: an attempt that could not start is dropped here.
    rt.dashRequested = false; rt.dogRequested = false;
    rebaseDirections(rt.commands, input, p.facing);
    if (rt.buffered && p.stop <= 0) {
      rt.buffered.remaining -= dt;
      if (rt.buffered.remaining <= 0) {
        this.dropTrace(this.bufferedTrace, 'buffer-expired');
        this.bufferedTrace = null;
        this.scriptedBuffered = false;
        rt.buffered = null;
      }
    }
    const a = p.action;
    if (!a) rt.series = [];
    if (input.block || p.stun > 0 || p.reaction ||
      a && (a.result === 'block' || a.time > this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow) ||
      !a && !rt.buffered) {
      if (rt.comboQueue.length) for (const entry of this.queueTraces) this.dropTrace(entry, 'queue-cleared');
      this.queueTraces = [];
      this.scriptedQueue = [];
      rt.comboQueue = [];
    }
  }
  sample(frame: FightInput, dt: number, trusted = false): void {
    const input = heldInput(frame), s = this.context.state;
    this.beginSample(s);
    this.prepare(input, dt);
    this.consume(s, frame, input, trusted);
    this.rt(s).held = input;
  }
  /** True when the given directions point at the opponent: the dash half of the dodge press. */
  private toward(s: Fight, directions: { left: boolean; right: boolean }): boolean {
    const facing = this.me(s).facing;
    return facing === 1 ? directions.right && !directions.left : directions.left && !directions.right;
  }
  private consume(s: Fight, frame: FightInput, input: Input, trusted: boolean): void {
    if (frame.dog) this.rt(s).dogRequested = true;
    const accepted = this.readEvents(s, frame.events, input, trusted);
    if (frame.dodge) {
      // One command, one action. The fresh press is classified by the direction captured
      // at its edge (#770), never by the held frame of the consuming step: toward the
      // opponent the press asks for the dash, anywhere else for the Boxer's back dodge.
      // The Worker has no back dodge, so its request fails safely. The eligibility rules
      // keep reading the consuming step: the gate revalidates the dash, the buffer waits
      // for the ordinary dodge start.
      if (this.toward(s, frame.dodgeContext ?? input)) this.rt(s).dashRequested = true;
      else if (this.boxer(s)) this.acceptAttack(s, 'dodge');
      return;
    }
    if (!this.boxer(s)) return; // The Worker has no jump: the request fails safely without a hidden action.
    if (!accepted && frame.jump) this.acceptAttack(s, 'jump');
  }
  sampleLegacy(input: Input, dt: number): void {
    const s = this.context.state;
    this.beginSample(s);
    this.prepare(input, dt);
    if (input.events) {
      // The DTO event list is the trusted diagnostic channel: its attack injections
      // are fixture operations, not voluntary device requests.
      this.consume(s, { held: directionFrame(input), events: input.events,
        jump: input.jump && !this.rt(s).held.jump, dodge: !!input.dodge && !this.rt(s).held.dodge }, input, true);
    } else {
      observeDirections(this.rt(s).commands, input, this.me(s).facing, s.time);
      const dash = !!input.dodge && !this.rt(s).held.dodge && this.toward(s, input);
      if (dash) this.rt(s).dashRequested = true;
      for (const kind of legacyRequests(s, input, button => this.answers(s, button, input) ? this.commandFor(s, button, input) : null)) {
        // A dodge press toward the opponent is the dash; the back dodge belongs to the Boxer alone.
        if (kind === 'dodge' && (dash || !this.boxer(s))) continue;
        // The legacy DTO API is the scenario/diagnostic path, not a voluntary device request.
        this.acceptAttack(s, kind, null, true);
      }
    }
    this.rt(s).held = { ...input, events: undefined };
  }
  /** Advances this seat's knockdown → delay/getup → ready sequence; true while the seat has no control. */
  private stepGetup(s: Fight, input: Input, dt: number): boolean {
    return stepSeatGetup(s, this.seat, input.down, dt);
  }
  /** Whether the seat's character declares the ability at all, regardless of the live state. */
  private declares(s: Fight, ability: VoluntaryAbility): boolean {
    return this.context.abilities.declares(s.match[this.seat], ability);
  }
  act(input: Input, dt: number): void {
    const s = this.context.state;
    const p = this.me(s), rt = this.rt(s), opponent = this.opponent(s);
    // The dog call owns the caller for its whole sequence: he stands, whistles and
    // returns to stance without walking, guarding, crouching or starting anything.
    if (dogSummonCalling(s, this.seat)) {
      rt.dashRequested = false; p.blocking = false; p.crouch = false;
      this.entity().motion.move(0, dt);
      return;
    }
    // The dog request of this very step (#569): the shared gate revalidates the
    // grant, the standing stance, the remaining call and the absence of a live
    // dog; a refusal falls through to the ordinary step without a hidden action.
    if (rt.dogRequested) {
      rt.dogRequested = false;
      if (startDogSummon(this.context, this.seat)) { p.blocking = false; p.crouch = false; this.entity().motion.move(0, dt); return; }
    }
    // The dash request of this very step (#441): it starts now or never, and it owns the step.
    if (rt.dashRequested) {
      rt.dashRequested = false;
      if (this.context.abilities.request(s, this.seat, 'dash', () => { startDash(s, this.seat); })) {
        p.blocking = false; p.crouch = false; return;
      }
    }
    // A dash in flight owns the body: no block, no crouch, no walk and no buffered action.
    if (p.dash) { p.blocking = false; p.crouch = false; return; }
    if (this.stepGetup(s, input, dt)) { p.blocking = false; p.crouch = false; return; }
    if (p.stun > 0 || p.reaction) {
      // The guard transition honors the capability also in reactions (#510): a
      // character without the block grant never guards, in or out of a reaction.
      p.blocking = this.declares(s, 'block') && p.reaction === 'guard' && input.block && p.y === 0;
      if (p.reaction !== 'guard') p.crouch = false;
      return;
    }
    // Held down changes the stance only where the declaration owns a crouch (#510);
    // hold-to-get-up reads the raw direction and stays independent of the stance.
    // The crouch the legal input path authorized for this step (#716) counts as held.
    p.crouch = (input.down || this.crouchIntent) && this.declares(s, 'crouch') && p.y === 0;
    if (input.block && p.y === 0 && !p.action) this.context.abilities.request(s, this.seat, 'block', () => { p.blocking = true; });
    else p.blocking = false;
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    if (p.dodge > 0) { p.blocking = false; p.crouch = false; this.entity().motion.move(p.dodgeDirection * 500, dt); return; }
    const queued = !!p.action && rt.comboQueue.length > 0;
    const requested = queued ? rt.comboQueue[0] : rt.buffered?.kind;
    if (requested && !p.blocking) {
      if (requested === 'dodge') {
        // The back dodge belongs to the Boxer's profile only; the Worker seat refuses it without a hidden action.
        if (this.boxer(s) && p.y === 0 && !p.action && p.dodgeCooldown <= 0) {
          this.context.abilities.request(s, this.seat, 'dodge', () => {
            p.dodge = .18; p.dodgeCooldown = .65; p.dodgeDirection = -p.facing; p.invulnerable = Math.max(p.invulnerable, .08);
            p.crouch = false; this.scriptedBuffered = false; rt.buffered = null;
          });
        }
      } else if (requested === 'jump') {
        if (p.y === 0 && !p.action) {
          this.context.abilities.request(s, this.seat, 'jump', () => {
            p.vy = 950; p.y = .1; p.crouch = false; this.context.emit('jump', seatSlot[this.seat]); this.scriptedBuffered = false; rt.buffered = null;
          });
        }
      } else if (p.y === 0 || !['long', 'overhand', 'backfist', 'ram', 'counter', 'rising', 'leadKick', 'rearKick', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep', 'shot', 'shotDown', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise', 'sliderJabLeft', 'sliderJabRight', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaLowSweep', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditBellyShove', 'banditHeadlong', 'grandmaUmbrellaPop', 'grandmaUmbrellaPoke', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaBoomerang', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'hit'].includes(requested)) {
        const a = p.action;
        const cancel = a?.result === 'hit' && a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow &&
          (a.chain ?? 0) < maxChain && rt.linkDelay === 0 && rt.series.length > 0 && continuesRecipe(rt.series, requested);
        if (!a || cancel) {
          const chain = cancel && a ? (a.chain ?? 0) + 1 : 0;
          const lunge = requested === 'upper' || requested === 'rising' ? 0 : cancel && p.y === 0 && opponent.y === 0 && (opponent.x - p.x) * p.facing > 0
            ? clamp(Math.abs(opponent.x - p.x) + Math.abs(opponent.knockback) / 12 - this.context.moves[requested].range + 45, 24, 120)
            : requested === 'long' && p.y === 0 && (opponent.x - p.x) * p.facing > 0
              ? clamp(Math.abs(opponent.x - p.x) - 220, 0, 110)
              : 0;
          const hand = requested === 'heavy' ? rt.heavyHand : undefined;
          // A continuation enters mid-windup: its linked startup replaces the ordinary one, the poses stay the same.
          const lead = chain > 0 ? comboWindup(requested) : undefined;
          const time = lead === undefined ? 0 : Math.max(0, this.context.moves[requested].windup - lead);
          const startedTrace = queued ? this.queueTraces[0] ?? null : this.bufferedTrace;
          const scripted = queued ? this.scriptedQueue[0] ?? false : this.scriptedBuffered;
          const start = { chain, lunge, time, ...(hand ? { hand } : {}) };
          const consume = (): void => {
            if (queued) {
              rt.comboQueue.shift();
              this.queueTraces.shift();
              this.scriptedQueue.shift();
            }
            if (this.bufferedTrace !== null) {
              // The buffered slot is consumed by this start or taken over by the queued link.
              if (queued) this.dropTrace(this.bufferedTrace, 'queued-start');
              this.bufferedTrace = null;
            }
            if (startedTrace !== null) this.trace.started = startedTrace;
            this.scriptedBuffered = false;
            rt.buffered = null;
          };
          // The declared melee routes (#716) answer through the one authorized
          // start: the shared gate revalidates the route's grant, stance and
          // entry and the live cancel corridor right before the action id is
          // issued, and the start performs exactly this kind — no caller
          // callback can begin another action. A refusal leaves the buffer for
          // a later step. The trusted fixture staging keeps its own diagnostic
          // start without the gate; every other kind keeps the ordinary request
          // path with its own activation callback. The Boxer's plain heavy
          // alternates its hooks where it starts; the declared routes carry
          // their own alternation and rise inside the shared start.
          if (scripted) {
            if (requested === 'heavy') rt.heavyHand = rt.heavyHand === 'left' ? 'right' : 'left';
            playMelee(this.context, this.seat, requested, start);
            consume();
          }
          else if (meleeRoute(requested)) {
            if (requestMelee(this.context, this.seat, requested, start)) consume();
          } else {
            const activate = (): void => {
              const startedHand = lightHandOf(requested);
              if (startedHand) rt.lightHand = startedHand === 'jab' ? 'cross' : 'jab';
              if (requested === 'heavy') {
                rt.heavyHand = rt.heavyHand === 'left' ? 'right' : 'left';
              }
              if (chain === 0) rt.series = startsRecipe([requested]) ? [requested] : [];
              else rt.series = [...rt.series, requested];
              // The edge return (#896) commits the flight plan at the human
              // start too: the gate revalidated the corridor above, the held
              // crouch releases and the fighter turns to face the departure
              // edge, so the plan rides the action from its first step.
              const edge = requested === 'animatorEdgeReturn' ? edgeReturnPlan(s, this.seat) : undefined;
              if (edge) {
                p.crouch = false;
                p.facing = edge.d;
              }
              this.entity().action.play(requested, { chain, lunge, time, ...(hand ? { hand } : {}), ...(edge ? { edge } : {}) });
              consume();
            };
            this.context.abilities.request(s, this.seat, requested, activate);
          }
        }
      }
    }
    if (p.action?.kind === 'rising' || p.action?.kind === 'leadKick' || p.action?.kind === 'rearKick' || p.action?.kind === 'doublePiston' || p.action?.kind === 'officerRearKick' || p.action?.kind === 'officerLeadKick' || p.action?.kind === 'batonUpperStand' || p.action?.kind === 'animatorAirWheel' || p.action?.kind === 'animatorClawPounce' || p.action?.kind === 'animatorBrickPocket' || p.action?.kind === 'animatorEdgeReturn' || p.action?.kind === 'animatorHopDart' || p.action?.kind === 'animatorHopRise' || p.action?.kind === 'sliderKneeJump' || p.action?.kind === 'sliderDoublePlunge' || p.action?.kind === 'grandmaStoolBackflip' || p.action?.kind === 'grandmaLowTumble' || p.action?.kind === 'grandmaUmbrellaFlight' || p.action?.kind === 'grandmaUmbrellaPoke' || p.action?.kind === 'grandmaUmbrellaBoomerang' || p.action?.kind === 'banditSkyBelly' || p.action?.kind === 'banditTumble' || p.action?.kind === 'banditSideThrow' || p.action?.kind === 'angelikaBackToMark' || p.action?.kind === 'angelikaLastDance') p.crouch = false;
    if (p.action?.kind === 'crouchKick' || p.action?.kind === 'crouchSweep' || p.action?.kind === 'officerCrouchKick' || p.action?.kind === 'officerSweep' || p.action?.kind === 'officerCrouchPunch' || p.action?.kind === 'animatorCrouchKick' || p.action?.kind === 'animatorCrouchingBite' || p.action?.kind === 'sliderCrouchJab' || p.action?.kind === 'grandmaLowPalm' || p.action?.kind === 'grandmaLowNudge' || p.action?.kind === 'grandmaLowRise' || p.action?.kind === 'grandmaLowSweep' || p.action?.kind === 'banditLowStraight' || p.action?.kind === 'banditLowRising' || p.action?.kind === 'banditLowShoe' || p.action?.kind === 'banditLowSweep' || p.action?.kind === 'angelikaCrouchShoo' || p.action?.kind === 'angelikaCrouchElbow' || p.action?.kind === 'angelikaCrouchSlipNudge' || p.action?.kind === 'angelikaCrouchSweep') p.crouch = true;

    if (p.action?.kind === 'heelSlide') { this.entity().motion.slide(dt); return; }
    if (p.action?.kind === 'ram' || p.action?.kind === 'counter') {
      p.crouch = false;
      const a = p.action, cels = this.context.moves[a.kind].cels;
      const end = (index: number) => cels.slice(0, index).reduce((sum, c) => sum + c.duration, 0);
      const progress = (t: number, from: number, to: number) => clamp((t - from) / (to - from), 0, 1);
      const offset = (t: number) => a.kind === 'counter'
        ? -80 * progress(t, 0, end(1)) + 160 * progress(t, end(1), end(3)) + 100 * progress(t, end(5), end(7))
        : 250 * progress(t, end(1), end(2)) + (a.opening === 'hit' ? 190 * progress(t, end(2), end(6)) : 0) + (a.contacts?.includes(0) ? 27 * progress(t, end(3), end(4)) : 0);
      const before = p.x, delta = offset(a.time) - offset(Math.max(0, a.time - dt));
      this.entity().motion.move(p.facing * delta / dt, dt);
      if (a.kind === 'ram' && a.opening === 'hit' && !a.contacts?.includes(1) && opponent.stop <= 0 && opponent.stun > 0 && opponent.reaction !== 'down') {
        const push = 190 * (progress(a.time, end(2), end(6)) - progress(Math.max(0, a.time - dt), end(2), end(6)));
        this.context.fighter(seatSlot[opponentSeat(this.seat)]).motion.move(p.facing * Math.min(push, Math.max(0, (p.x - before) * p.facing)) / dt, dt);
      }
      return;
    }
    if (!this.boxer(s)) {
      // Human Worker: held directions walk at the character's catalog speed; thrust/spin keep their own travel.
      const direction = Number(input.right) - Number(input.left);
      const walk = !p.action && !p.blocking && !p.crouch && p.y === 0
        ? direction * fighterVitals(s.match[this.seat], this.context.fighters).walkSpeed : 0;
      if (walk !== 0) this.context.abilities.request(s, this.seat, 'walk', () => { this.entity().motion.move(walk, dt); });
      else this.entity().motion.move(0, dt);
      if (p.action) advanceWorkerTravel(this.context, seatSlot[this.seat], dt);
      return;
    }
    const direction = Number(input.right) - Number(input.left);
    const stepTime = (p.action?.chain ?? 0) > 0 ? .08 : p.action?.kind === 'long' ? .16 : .12;
    // A continuation starts mid-windup; its lunge still spans the full step window from that start.
    const windup = p.action ? this.context.moves[p.action.kind].windup : 0;
    const lead = p.action && (p.action.chain ?? 0) > 0 ? comboWindup(p.action.kind) : undefined;
    const elapsed = p.action ? p.action.time - (lead === undefined ? 0 : Math.max(0, windup - lead)) : 0;
    const follow = p.action && (p.action.lunge ?? 0) > 0 && elapsed < stepTime;
    const groundWalk = !p.action && !p.blocking && !p.crouch && direction !== 0 && p.y === 0;
    if (groundWalk) {
      const walk = direction * fighterVitals(s.match[this.seat], this.context.fighters).walkSpeed;
      if (!this.context.abilities.request(s, this.seat, 'walk', () => { this.entity().motion.move(walk, dt); })) this.entity().motion.move(0, dt);
      return;
    }
    this.entity().motion.move(follow ? p.facing * p.action!.lunge! / stepTime : p.action || p.blocking || p.crouch ? 0 : direction * (p.y > 0 ? 245 : fighterVitals(s.match[this.seat], this.context.fighters).walkSpeed),
      follow ? Math.min(dt, stepTime - elapsed) : dt);
  }
}
