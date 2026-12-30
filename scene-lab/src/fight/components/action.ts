import type { Fighter, FightSignal } from '../types.ts';
import { actionDeadline, doublePlungeHeight, edgeReturnHeight, hopBiteHeight, hopHeight, kneeJumpHeight, pounceHeight, risingHop, shotAimPoseStart, thrustPlan, type Attack, type MoveCatalog } from '../moves.ts';
import { stoolBackflipHeight } from '../grandma-stool.ts';

export class ActionComponent {
  private readonly state: Fighter;
  private readonly catalog: () => MoveCatalog;
  private readonly armDirt: (startedAt: number) => void;
  private readonly armShot: (startedAt: number, exec: number) => void;
  private readonly armFolder: (startedAt: number, exec: number) => void;
  private readonly armBrick: (startedAt: number, exec: number) => void;
  private readonly armQueue: (startedAt: number) => void;
  private readonly armTicket: (startedAt: number) => void;
  private readonly armStool: (startedAt: number, exec: number) => void;
  private readonly armFlight: () => void;
  private readonly issueExec: () => number;
  private get moves(): MoveCatalog { return this.catalog(); }
  constructor(state: Fighter, catalog: () => MoveCatalog, armDirt: (startedAt: number) => void, armShot: (startedAt: number, exec: number) => void, armFolder: (startedAt: number, exec: number) => void, armBrick: (startedAt: number, exec: number) => void, armTicket: (startedAt: number) => void, armQueue: (startedAt: number) => void, armStool: (startedAt: number, exec: number) => void, armFlight: () => void, issueExec: () => number) {
    this.state = state; this.catalog = catalog; this.armDirt = armDirt; this.armShot = armShot; this.armFolder = armFolder; this.armBrick = armBrick; this.armTicket = armTicket; this.armQueue = armQueue; this.armStool = armStool; this.armFlight = armFlight; this.issueExec = issueExec;
  }
  begin(kind: Attack, time = 0): void {
    const f = this.state;
    if (!f.action && f.stun <= 0 && !f.reaction) this.play(kind, { time });
  }
  play(kind: Attack, options: Partial<Pick<NonNullable<Fighter['action']>, 'time' | 'chain' | 'lunge' | 'hand'>> = {}): void {
    const f = this.state;
    // Every started execution carries its own id from its first frame (#446), so an attack that
    // never makes contact is still one identifiable execution.
    const exec = this.issueExec();
    f.action = { kind, time: 0, connected: false, ...options, exec }; f.blocking = false; f.velocity = 0;
    // The ranged launch rides the action: the window opens with the move, so a clod never spawns from a bare pose change.
    if (kind === 'dirtFlick') this.armDirt(options.time ?? 0);
    // The shot rides the action the same way: its release window belongs to this execution (#520, #575).
    if (kind === 'shot' || kind === 'shotDown') this.armShot(options.time ?? 0, exec);
    // Case Closed (#733): the folder release window belongs to this execution too.
    if (kind === 'folder') this.armFolder(options.time ?? 0, exec);
    // The brick toss (#891): the release window belongs to this execution too.
    if (kind === 'animatorBrickPocket') this.armBrick(options.time ?? 0, exec);
    // The Ticket No. 111 cast (#1036): the release window belongs to this execution too.
    if (kind === 'grandmaTicket') this.armTicket(options.time ?? 0);
    if (kind === 'grandmaQueue') this.armQueue(options.time ?? 0);
    // Stool Backflip (#1142): the placed floor stool belongs to this execution until separation or interruption.
    if (kind === 'grandmaStoolBackflip') this.armStool(options.time ?? 0, exec);
    // Umbrella Flight (#1143): the live control record belongs to this execution until it ends or is interrupted.
    if (kind === 'grandmaUmbrellaFlight') this.armFlight();
    // Sky Belly (#1127): every start carries its own launch root and pending exit snapshot.
    if (kind === 'banditSkyBelly') f.action.sky = { x0: f.x, landing: null };
  }
  advance(dt: number, emit: (type: FightSignal) => void, releasedWaveExec: number): void {
    const f = this.state;
    if (!f.action) return;
    // A Warmup story-CPU shot holds the aimed cel before the catalog release (#712).
    // The release window follows action.time, so the muzzle, the sound and the
    // bullet stay on that same boundary. Street and human shots carry no hold.
    let motion = dt;
    const aimHold = f.action.aimHold ?? 0;
    if (aimHold > 0 && (f.action.kind === 'shot' || f.action.kind === 'shotDown')) {
      const start = shotAimPoseStart(f.action.kind, this.moves);
      if (f.action.time < start) {
        const approach = start - f.action.time;
        if (motion <= approach) {
          f.action.time += motion;
          motion = 0;
        } else {
          f.action.time = start;
          motion -= approach;
        }
      }
      const left = f.action.aimHold ?? 0;
      if (motion > 0 && left > 0 && f.action.time >= start - 1e-12) {
        const spent = Math.min(left, motion);
        const next = left - spent;
        if (next <= 1e-12) delete f.action.aimHold;
        else f.action.aimHold = next;
        motion -= spent;
      }
    }
    f.action.time += motion;
    if (f.action.kind === 'rising') {
      const before = f.y;
      f.y = risingHop(f.action.time, this.moves); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    if (f.action.kind === 'animatorClawPounce') {
      const before = f.y;
      f.y = pounceHeight(f.action.time, this.moves); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    if (f.action.kind === 'animatorAirWheel') {
      const before = f.y;
      f.y = hopHeight(f.action.time, this.moves); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    // The Slider's jumping knee (#982) rides its own arc: the grounded dip
    // holds the body, the parabola lifts it off at the dip's end and touches
    // down where the grounded landing cel begins.
    if (f.action.kind === 'sliderKneeJump') {
      const before = f.y;
      f.y = kneeJumpHeight(f.action.time, this.moves); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    // The edge return (#896) rides its authored flight path: the pinned beats
    // lift the body through the departure, hold it past the edge and bring it
    // down through the visible reentry to the pinned recoil-bounce touchdown.
    if (f.action.kind === 'animatorEdgeReturn') {
      const before = f.y;
      f.y = edgeReturnHeight(f.action.time); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    // The two crouch-jump bites (#917) ride their pinned paths: the shared
    // launch crouch holds the body on the ground, the airborne beats lift it
    // through the open jaw, the one bite and the shared tuck, and the flight
    // touches down where the landing crouch cel begins.
    if (f.action.kind === 'animatorHopDart' || f.action.kind === 'animatorHopRise') {
      const before = f.y;
      f.y = hopBiteHeight(f.action.kind, f.action.time); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    // Double Plunge (#979) rides its authored forward arc: the reverse-load
    // stays grounded, the takeoff lifts both boots, the aim and the two-dagger
    // thrust stay airborne, and the landing reverse-load plants at the pinned
    // touchdown. The special owns this takeoff without granting ordinary jumping.
    if (f.action.kind === 'sliderDoublePlunge') {
      const before = f.y;
      f.y = doublePlungeHeight(f.action.time); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    // Stool Backflip (#1142) rides its authored mount, seat perch and backward-flip
    // elevation: the perch holds the stool seat height and the body touches down at
    // the start of the landing crouch, then stays planted through recovery.
    if (f.action.kind === 'grandmaStoolBackflip') {
      const before = f.y;
      f.y = stoolBackflipHeight(f.action.time); f.vy = 0;
      if (before === 0 && f.y > 0) emit('jump');
      if (before > 0 && f.y === 0) emit('land');
    }
    const m = this.moves[f.action.kind];
    if (f.action.kind === 'ram' && !f.action.contacts?.includes(0) && f.action.time - dt >= m.cels[0].duration + m.cels[1].duration - 1e-9) {
      f.action.time = Math.max(f.action.time, m.windup + m.active + m.cels[5].duration);
    }
    if (f.action.time >= actionDeadline(m, f.action.result)) {
      // Released shots and waves report contact or expiry on their own clock.
      const waveReleased = f.action.kind === 'banditGroundWave' && f.action.exec === releasedWaveExec;
      if (!f.action.connected && !f.action.launched && !waveReleased) emit('miss');
      f.action = null;
    }
  }
  connect(strike: number, defended: boolean): void {
    const a = this.state.action;
    if (!a) return;
    (a.contacts ??= []).push(strike); a.connected = true; a.result = defended ? 'block' : 'hit';
    if ((a.kind === 'ram' || a.kind === 'counter') && strike === 0) {
      a.opening = a.result;
      if (a.kind === 'ram') a.time = this.moves.ram.cels[0].duration + this.moves.ram.cels[1].duration;
    }
    if (a.kind === 'thrust') {
      const plan = thrustPlan(this.moves.thrust);
      if (plan) {
        a.time = Math.max(a.time, plan.followStart);
        if (!defended) a.slide = 0;
      }
    }
  }
}
