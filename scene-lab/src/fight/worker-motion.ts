import { combatData } from './combat-data.ts';
import type { CombatContext, FighterId } from './context.ts';
import { celAt, doublePlungeTravel, edgeReturnX, hopBiteTravel, hopTravel, kneeJumpProgress, kneeJumpTravel, pounceProgress, pounceTravel, slideTravel, thrustPlan } from './moves.ts';
import { stoolBackflipTravel } from './grandma-stool.ts';
import { lowTumbleTravel } from './grandma-tumble.ts';
import { advanceTumbleTravel } from './bandit-tumble.ts';
import { advanceStartAgainTravel } from './angelika-start-again.ts';
import type { Fight } from './types.ts';

/** Same body gap `ContactResolver.separate` keeps between standing fighters. */
const BODY_GAP = 140;

/**
 * Physical approach of the Worker's thrust and spin, the Officer's closing baton
 * slide and the lights' approved steps, shared by every controller of a worker
 * seat. Distances come from combat data: the thrust slide is spent only while its
 * slide cel plays and the strike has not connected; the lunge spends one eased
 * slide across its declared cels and a guarded contact stops it; a light advances
 * to each cel's cumulative offset once. A step never replays distance the body or
 * the wall refused.
 */
export function advanceWorkerTravel(context: CombatContext, id: FighterId, dt: number): void {
  const s: Fight = context.state, moves = context.moves;
  const w = s[id];
  if (w.action?.kind === 'thrust') {
    const plan = thrustPlan(moves.thrust), action = w.action;
    if (plan && dt > 0 && s.phase === 'fighting') {
      const t = action.time;
      const overlap = (from: number, to: number) => Math.max(0, Math.min(t, to) - Math.max(t - dt, from));
      const used = action.slide ?? 0;
      let delta = 0;
      if (action.result === undefined && plan.slideSpan > 0) {
        delta = Math.min(Math.max(0, plan.slide - used), plan.slide / plan.slideSpan * overlap(plan.slideStart, plan.slideEnd));
      } else if (action.result === 'hit' && plan.followSpan > 0) {
        delta = Math.min(Math.max(0, plan.follow - used), plan.follow / plan.followSpan * overlap(plan.followStart, plan.followEnd));
      }
      const other = s[id === 'player' ? 'worker' : 'player'];
      const gap = (other.x - w.x) * w.facing;
      delta = Math.min(delta, Math.max(0, gap - BODY_GAP));
      if (Number.isFinite(delta) && delta > 0) {
        const before = w.x;
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
        const applied = (w.x - before) * w.facing;
        if (applied > 0) action.slide = used + applied;
      }
      // Skip the post-hit follow after this step's slide, so a whiff or block gains no extra reach.
      if (action.result !== 'hit' && t >= plan.followStart - 1e-9) action.time = Math.max(action.time, plan.followEnd);
    }
  }
  if (w.action?.kind === 'spin') {
    const t = w.action.time, m = moves.spin;
    const travelTime = Math.max(0, Math.min(t, m.windup + m.active) - Math.max(t - dt, m.windup));
    if (travelTime > 0) context.fighter(id).motion.move(w.facing * 720, travelTime);
  }
  // The Animator's two-paw claw pounce (#887) spends one cumulative forward
  // displacement across its airborne active window: the shared wall clamp and
  // body gap cap each step, and the spent distance rides the existing action
  // travel field so a restored moment continues the same arc. The step that
  // begins before touchdown keeps its final in-flight displacement; grounded
  // recovery spends none of the distance the wall or the body gap refused while
  // the body was in the air.
  if (w.action?.kind === 'animatorClawPounce') {
    const action = w.action;
    if (moves.animatorClawPounce.pounce && dt > 0 && s.phase === 'fighting'
      && pounceProgress(action.time - dt, moves.animatorClawPounce) < 1) {
      const target = pounceTravel(action.time, moves);
      const used = action.slide ?? 0;
      const other = s[id === 'player' ? 'worker' : 'player'];
      const gap = (other.x - w.x) * w.facing;
      const delta = Math.min(Math.max(0, target - used), Math.max(0, gap - BODY_GAP));
      if (Number.isFinite(delta) && delta > 0) {
        const before = w.x;
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
        const applied = (w.x - before) * w.facing;
        if (applied > 0) action.slide = used + applied;
      }
    }
  }
  // The Animator's forward hop (#885) commits one direction and spends its
  // bounded displacement across the airborne window: walls and the 140 px body
  // gap cap every step, and the spent budget rides `action.slide` so a restored
  // moment continues the same hop instead of replaying distance.
  if (w.action?.kind === 'animatorAirWheel') {
    const action = w.action;
    if (moves.animatorAirWheel.hop && dt > 0 && s.phase === 'fighting') {
      const target = hopTravel(action.time, moves);
      const used = action.slide ?? 0;
      const other = s[id === 'player' ? 'worker' : 'player'];
      const gap = (other.x - w.x) * w.facing;
      const delta = Math.min(Math.max(0, target - used), Math.max(0, gap - BODY_GAP));
      if (Number.isFinite(delta) && delta > 0) {
        const before = w.x;
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
        const applied = (w.x - before) * w.facing;
        if (applied > 0) action.slide = used + applied;
      }
    }
  }
  // The Slider's jumping knee (#982) spends its bounded forward arc across the
  // airborne window only: walls and the body gap cap every step like the hop,
  // and the spent budget rides `action.slide` so a restored moment continues
  // the same arc. Grounded recovery spends none of the distance the wall or
  // the body gap refused while the body was in the air, so the landing stays
  // where the committed arc put it.
  if (w.action?.kind === 'sliderKneeJump') {
    const action = w.action;
    if (moves.sliderKneeJump.kneeJump && dt > 0 && s.phase === 'fighting'
      && kneeJumpProgress(action.time - dt, moves.sliderKneeJump) < 1) {
      const target = kneeJumpTravel(action.time, moves);
      const used = action.slide ?? 0;
      const other = s[id === 'player' ? 'worker' : 'player'];
      const gap = (other.x - w.x) * w.facing;
      const delta = Math.min(Math.max(0, target - used), Math.max(0, gap - BODY_GAP));
      if (Number.isFinite(delta) && delta > 0) {
        const before = w.x;
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
        const applied = (w.x - before) * w.facing;
        if (applied > 0) action.slide = used + applied;
      }
    }
  }
  // The Animator's off-screen edge return (#896) flies the committed plan: the
  // world root is a pure function of the action time and the activation plan,
  // so walls never bind the flight and a restored moment lands where the
  // original fight was heading. The corridor and the landing were validated at
  // the request itself; a defender that moves mid-flight only decides whether
  // the single strike whiffs, never where the arc goes.
  const live = w.action;
  if (live?.kind === 'animatorEdgeReturn' && live.edge && dt > 0 && s.phase === 'fighting') {
    const target = edgeReturnX(live.edge, live.time);
    const delta = target - w.x;
    if (Number.isFinite(delta) && delta !== 0) {
      context.fighter(id).motion.flightMove(delta / dt, dt);
    }
  }
  // The two crouch-jump bites (#917) spend their pinned root displacement step
  // by step: the forward approach closes only while the shared body gap and the
  // arena wall allow it, and the pinned recoil bounce after the bite drifts
  // back through the same wall clamp. The path is a pure function of the
  // action time, so a restored moment continues the same arc without
  // replaying distance the wall or the body refused.
  if (live?.kind === 'animatorHopDart' || live?.kind === 'animatorHopRise') {
    if (dt > 0 && s.phase === 'fighting') {
      const delta = hopBiteTravel(live.kind, live.time) - hopBiteTravel(live.kind, Math.max(0, live.time - dt));
      if (delta > 0) {
        const other = s[id === 'player' ? 'worker' : 'player'];
        const gap = (other.x - w.x) * w.facing;
        const allowed = Math.min(delta, Math.max(0, gap - BODY_GAP));
        if (Number.isFinite(allowed) && allowed > 0) context.fighter(id).motion.move(w.facing * allowed / dt, dt);
      } else if (delta < 0) {
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
      }
    }
  }
  // Double Plunge (#979) spends its pinned forward arc step by step: walls and
  // the 140 px body gap cap every approach, and the path stays a pure function
  // of the action time so a restored moment continues the same flight.
  if (live?.kind === 'sliderDoublePlunge') {
    if (dt > 0 && s.phase === 'fighting') {
      const delta = doublePlungeTravel(live.time) - doublePlungeTravel(Math.max(0, live.time - dt));
      if (delta > 0) {
        const other = s[id === 'player' ? 'worker' : 'player'];
        const gap = (other.x - w.x) * w.facing;
        const allowed = Math.min(delta, Math.max(0, gap - BODY_GAP));
        if (Number.isFinite(allowed) && allowed > 0) context.fighter(id).motion.move(w.facing * allowed / dt, dt);
      } else if (delta < 0) {
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
      }
    }
  }
  // Grandma's Stool Backflip (#1142) spends its authored root displacement step
  // by step along the committed facing: forward to the stool during the mount,
  // flat on the seat during the perch, then backward along the somersault arc.
  // The ordinary motion.move wall clamp caps every step, so a rear wall stops
  // travel without warping scale, reversing cel rotation or pushing her through
  // the wall; spent displacement rides the wall-clamped root itself.
  if (w.action?.kind === 'grandmaStoolBackflip') {
    if (dt > 0 && s.phase === 'fighting') {
      const delta = stoolBackflipTravel(w.action.time) - stoolBackflipTravel(Math.max(0, w.action.time - dt));
      if (Number.isFinite(delta) && Math.abs(delta) > 1e-9) {
        context.fighter(id).motion.move(w.facing * delta / dt, dt);
      } else {
        w.velocity = 0;
      }
    } else {
      w.velocity = 0;
    }
    return;
  }
  // Grandma's Low Tumble (#1144) spends its authored forward ground-roll travel
  // incrementally: on a low-guard block forward advance stops at the contact point
  // so she uncoils in place on her entry side; otherwise each step is capped by
  // the shared body gap ahead of her and the arena walls, so she never crosses the
  // opponent (no side transfer) and never replays refused displacement. Her root
  // height f.y stays 0 so the rotating curled cel stays tangent to the floor.
  if (w.action?.kind === 'grandmaLowTumble') {
    if (dt <= 0 || s.phase !== 'fighting') {
      w.velocity = 0;
      return;
    }
    if (w.action.result === 'block') {
      w.velocity = 0;
      context.fighter(id).motion.move(0, dt);
      return;
    }
    const delta = lowTumbleTravel(w.action.time) - lowTumbleTravel(Math.max(0, w.action.time - dt));
    const other = s[id === 'player' ? 'worker' : 'player'];
    const ahead = (other.x - w.x) * w.facing;
    const allowedByBody = ahead > 0 ? Math.max(0, ahead - BODY_GAP) : 0;
    const step = Number.isFinite(delta) && delta > 1e-9 ? Math.min(delta, allowedByBody) : 0;
    if (step > 1e-9) context.fighter(id).motion.move(w.facing * step / dt, dt);
    else w.velocity = 0;
    return;
  }
  // Bandit's Rolling knockdown and side transfer (#1128): one shared roll
  // phase drives root travel while block, body gap, walls and active side
  // transport own their exact boundaries inside advanceTumbleTravel.
  if (w.action?.kind === 'banditTumble') {
    advanceTumbleTravel(context, id, dt);
    return;
  }
  // Angelika's Take It from the Top (#1179) moves the model root itself along one
  // finite backward retreat and committed forward return; walls and body gap cap
  // each step inside advanceStartAgainTravel.
  if (w.action?.kind === 'angelikaStartAgain') {
    advanceStartAgainTravel(context, id, dt);
    return;
  }
  // Angelika's Starlight Entrance (#1184): the attacker stays planted at her
  // cast root through the grip, the released flash and the closing recovery; the
  // flash volume reaches forward without moving her body.
  if (w.action?.kind === 'angelikaStarlight') {
    if (dt > 0 && s.phase === 'fighting') context.fighter(id).motion.move(0, dt);
    else w.velocity = 0;
    return;
  }
  // Bandit's Close grab and side throw (#1124): the attacker stays planted at
  // his cast root through the hold and release; the victim is aligned to the
  // hand socket and thrown by the side-throw component.
  if (w.action?.kind === 'banditSideThrow') {
    if (dt > 0 && s.phase === 'fighting') context.fighter(id).motion.move(0, dt);
    else w.velocity = 0;
    return;
  }
  // Angelika's Back to Your Mark (#1178): the attacker stays planted at her cast
  // root through the invitation, the linked pivot and the release; the rival is
  // carried by the back-to-mark component.
  if (w.action?.kind === 'angelikaBackToMark') {
    if (dt > 0 && s.phase === 'fighting') context.fighter(id).motion.move(0, dt);
    else w.velocity = 0;
    return;
  }
  // The Bandit's Running Headbutt (#1125): the planted load and the recovery
  // spend no travel. During the run cels (`slide.cels`) the root slides smoothly
  // along the committed facing toward the finite budget `slide.distance`,
  // capped each step by the arena walls and the 140 px body gap, and the spent
  // distance rides `action.slide` through hitstop, snapshots and replays.
  // Touching the wall or being forced to the body gap while run budget still
  // remains cuts the run straight to the braking recovery (skipping the active
  // terminal cel, so an obstructed run lands no contact and its `miss` still
  // resolves at the recovery end). An unobstructed run spends its full budget
  // and reaches the one active `run-hit` forehead cel planted at that stop.
  if (live?.kind === 'banditHeadlong') {
    if (dt <= 0 || s.phase !== 'fighting') {
      w.velocity = 0;
      return;
    }
    const action = live, m = moves.banditHeadlong, slide = m.slide;
    const firstCel = slide ? slide.cels[0] ?? 0 : 0;
    const runStart = m.cels.slice(0, firstCel).reduce((sum, cel) => sum + cel.duration, 0);
    const runEnd = m.windup, recoveryStart = m.windup + m.active;
    const overlapsRun = action.time - dt < runEnd - 1e-9 && action.time >= runStart - 1e-9;
    const used = action.slide ?? 0;
    if (overlapsRun && slide && action.result === undefined) {
      const target = slideTravel('banditHeadlong', Math.min(action.time, runEnd), moves);
      const other = s[id === 'player' ? 'worker' : 'player'];
      const ahead = (other.x - w.x) * w.facing;
      // A body ahead in the committed direction caps travel at the shared body
      // gap; a body already behind the runner never blocks forward ground.
      const allowedByBody = ahead > 0 ? Math.max(0, ahead - BODY_GAP) : Number.POSITIVE_INFINITY;
      const desired = Math.max(0, target - used);
      const delta = Math.min(desired, allowedByBody);
      const before = w.x;
      if (delta > 1e-9) context.fighter(id).motion.move(w.facing * delta / dt, dt);
      else context.fighter(id).motion.move(0, dt);
      const applied = Math.max(0, (w.x - before) * w.facing);
      if (applied > 0) action.slide = used + applied;
      w.velocity = applied / dt;
      const atWall = w.facing === 1 ? w.x >= combatData.arena.maxX - 1e-6 : w.x <= combatData.arena.minX + 1e-6;
      const budgetRemains = desired > 1 && used + applied < slide.distance - 1;
      const bodyStops = ahead > 0 && allowedByBody <= 1 && desired > 1;
      if (budgetRemains && (atWall || bodyStops)) {
        action.time = Math.max(action.time, recoveryStart);
        w.velocity = 0;
      }
      return;
    }
    context.fighter(id).motion.move(0, dt);
    w.velocity = 0;
    return;
  }
  // Grandma's Trolley Ride (#1137): the mounted rider spends the authored
  // `slide.distance` across the active ride cels toward the finite cap, capped
  // each step by the arena wall and the shared 140 px body gap. A contact
  // (clean low trip or low block), an obstruction at the body gap or a wall
  // stops the ride early: the action cuts straight to the braking cel so the
  // remaining active travel and contact window never linger, then plays the
  // distinct step-off and parked-cart recovery. The spent distance rides
  // `action.slide` through hitstop, snapshots and replays.
  if (live?.kind === 'grandmaTrolleyRide') {
    if (dt <= 0 || s.phase !== 'fighting') { w.velocity = 0; return; }
    const action = live, m = moves.grandmaTrolleyRide, slide = m.slide;
    if (!slide) { context.fighter(id).motion.move(0, dt); return; }
    const firstCel = slide.cels[0] ?? 0, lastCel = slide.cels.at(-1) ?? firstCel;
    const slideStart = m.cels.slice(0, firstCel).reduce((sum, cel) => sum + cel.duration, 0);
    const slideEnd = m.cels.slice(0, lastCel + 1).reduce((sum, cel) => sum + cel.duration, 0);
    const used = action.slide ?? 0;
    if (action.result !== undefined) {
      action.time = Math.max(action.time, slideEnd);
      action.slide = Math.max(used, slide.distance);
      w.velocity = 0;
      return;
    }
    if (!(action.time - dt < slideEnd - 1e-9 && action.time >= slideStart - 1e-9)) {
      context.fighter(id).motion.move(0, dt);
      return;
    }
    const target = slideTravel('grandmaTrolleyRide', Math.min(action.time, slideEnd), moves);
    const desired = Math.max(0, target - used);
    const other = s[id === 'player' ? 'worker' : 'player'];
    const ahead = (other.x - w.x) * w.facing;
    const allowedByBody = ahead > 0 ? Math.max(0, ahead - BODY_GAP) : Number.POSITIVE_INFINITY;
    const delta = Math.min(desired, allowedByBody);
    const before = w.x;
    if (delta > 1e-9) context.fighter(id).motion.move(w.facing * delta / dt, dt);
    else context.fighter(id).motion.move(0, dt);
    const applied = Math.max(0, (w.x - before) * w.facing);
    if (applied > 0) action.slide = used + applied;
    w.velocity = applied / dt;
    if (desired > 1e-6 && applied + 1e-6 < desired) {
      action.time = Math.max(action.time, slideEnd);
      action.slide = slide.distance;
      w.velocity = 0;
    }
    return;
  }
  // The Officer's closing baton lunge (#734) slides on one continuous ease
  // across its declared cels: a guarded contact stops the travel where the guard
  // met the thrust, and the body gap and the arena wall cap every step.
  const slide = w.action ? moves[w.action.kind].slide : undefined;
  if (w.action && slide && dt > 0 && s.phase === 'fighting') {
    const action = w.action, used = action.slide ?? 0;
    const target = action.result === 'block' ? used : slideTravel(action.kind, action.time, moves);
    const other = s[id === 'player' ? 'worker' : 'player'];
    const gap = (other.x - w.x) * w.facing;
    // A connected Underfoot hit lifts the victim: the committed slide keeps its
    // heading under the flying body. A whiff, a block or a pre-contact interrupt
    // still stops at the shared body gap so the sides stay intact.
    const passThrough = action.kind === 'sliderKneeSlide' && action.result === 'hit';
    const delta = Math.min(Math.max(0, target - used), passThrough ? Number.POSITIVE_INFINITY : Math.max(0, gap - BODY_GAP));
    if (Number.isFinite(delta) && delta > 0) {
      const before = w.x;
      context.fighter(id).motion.move(w.facing * delta / dt, dt);
      const applied = (w.x - before) * w.facing;
      if (applied > 0) action.slide = used + applied;
    }
  }
  // The Officer's left light (#651) accounts for its approved step once: the
  // cel's cumulative offset is the target, the body only covers the ground it
  // is allowed to, and the used distance is never replayed. The right declares
  // no advance and stays planted on the stance the left reached.
  const advance = w.action ? moves[w.action.kind].advance : undefined;
  if (w.action && advance && dt > 0 && s.phase === 'fighting') {
    const action = w.action, used = action.slide ?? 0;
    // A guarded Belly Shove (#1123) stops its remaining small step where the guard met it.
    const target = action.result === 'block' && action.kind === 'banditBellyShove' ? used : advance[Math.min(celAt(action.kind, action.time, moves).index, advance.length - 1)]!;
    const other = s[id === 'player' ? 'worker' : 'player'];
    const gap = (other.x - w.x) * w.facing;
    const delta = Math.min(Math.max(0, target - used), Math.max(0, gap - BODY_GAP));
    if (Number.isFinite(delta) && delta > 0) {
      const before = w.x;
      context.fighter(id).motion.move(w.facing * delta / dt, dt);
      const applied = (w.x - before) * w.facing;
      if (applied > 0) action.slide = used + applied;
    }
  }
}
