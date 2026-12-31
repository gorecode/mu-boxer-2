import { combatData } from './combat-data.ts';
import { readContact } from './cpu-tactics.ts';
import { comboDamage } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { Fight, FightEvent, FightSignal, Fighter, Seat } from './types.ts';
import { celAt, strikeAt, strikeMove, heelSlideOffset, slideTravel, type Attack } from './moves.ts';
import { fighterGeometry, overlaps } from './geometry.ts';
import { boxerBodyJabCalibration } from './matchup-calibration.ts';
import { difficultyProfiles } from './difficulty.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';
import { dashPhase } from './dash.ts';
import { clamp } from './math.ts';
import { seatRuntime } from './state.ts';
import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import { startHairWhirl } from './hair-whirl.ts';
import { TUMBLE_TRANSFER, tumbleSwapSlots } from './bandit-tumble.ts';
import { canSideThrowCatch, startSideThrowCatch } from './bandit-side-throw.ts';
import { applyBlindness } from './angelika-starlight.ts';
import { canBackToMarkCatch, startBackToMarkCatch } from './angelika-back-to-mark.ts';
import { canLastDanceCatch, startLastDanceCatch } from './angelika-last-dance.ts';
// Classify both sides before either hit clears its victim's action.
// Active trades, holds and projectiles without a melee strike give no refund.
function opening(target: Fighter, moves: CombatContext['moves']): FightEvent['timing'] {
  const action = target.action;
  if (!action || target.reaction || action.result === 'hit' || (action.connected && !action.result)) return;
  const move = moves[action.kind];
  if (!move.damage || !move.cels.some(cel => cel.hit.length)) return;
  if (action.time < move.windup) return 'counter';
  if (action.time >= move.windup + move.active) return 'punish';
}

interface Contact {
  timing?: FightEvent['timing'];
  from: 'player' | 'worker'; to: 'player' | 'worker'; kind: Attack; direction: 1 | -1;
  defended: boolean; strike: number; chain: number; continuing: boolean; x: number; y: number;
  /** The live action that delivered the contact; the hit history groups by its identity (#410). */
  source: NonNullable<Fighter['action']>;
}
const TRANSFER = { duration: .62, peak: 190, clearance: 200, low: 350, high: 1250 } as const;
/** Body gap the separation keeps between standing fighters; `advanceWorkerTravel` reads the same number. */
const BODY_GAP = 140;
/**
 * Pixels per second at which a pair still overlapped when a dash stops crossing separates (#448).
 * The leftover overlap is a consequence of the committed travel, so it is resolved over several
 * steps from where both bodies really are instead of one jump to the symmetric layout. The speed
 * outpaces every ordinary closing speed and resolves the largest possible overlap inside the
 * recovery of the dash. `separate` runs twice per step, so one call spends half of the step budget.
 */
export const SETTLE_SPEED = 900;
const seatOf = (slot: Contact['from']): Seat => slot === 'player' ? 'p1' : 'p2';
export class ContactResolver {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  resolve(): void {
    const s = this.context.state;
    // Clod contacts join the melee list before anything is applied: a simultaneous hit and clod land as one trade.
    const clods = this.context.projectiles.collect();
    // Shot contacts were gathered at their releases, before any damage of this step: a
    // simultaneous pair of releases resolves as one trade with the melee contacts (#520).
    const shots = this.context.shots.collect();
    // The folder passes were swept at their own step, before any damage of this step: they join the same trade (#733).
    const folders = this.context.folders.collect();
    // The brick throws were swept at their own step, before any damage of this step: they join the same trade (#891).
    const bricks = this.context.bricks.collect();
    const contacts = [this.contact(s, 'player', 'worker'), this.contact(s, 'worker', 'player')];
    // Both contacts exist before any damage: a trade lands for both seats or for neither.
    for (const contact of contacts) if (contact) this.applyContact(s, contact);
    for (const clod of clods) this.context.projectiles.apply(clod);
    for (const contact of shots) this.context.shots.apply(contact);
    for (const contact of folders) this.context.folders.apply(contact);
    for (const contact of bricks) this.context.bricks.apply(contact);
    this.context.projectiles.expire();
  }
  private contact(s: Fight, from: Contact['from'], to: Contact['to']): Contact | null {
    const a = s[from], b = s[to], attack = a.action;
    if (!attack || (attack.connected && attack.kind !== 'spin' && !this.context.moves[attack.kind].strikes) || a.stop > 0 || b.hp <= 0 ||
      (b.invulnerable > 0 && (attack.chain ?? 0) === 0) || b.reaction === 'down' ||
      // A defender inside the protected hand-back of a terminal knockdown (#818) is not touched:
      // the strike stays pending and may connect once the finite release step has passed.
      handback(seatRuntime(s, seatOf(to)).sequence)) return null;
    if (attack.kind === 'banditSideThrow') return this.sideThrowContact(s, from, to, attack);
    if (attack.kind === 'angelikaBackToMark') return this.backToMarkContact(s, from, to, attack);
    if (attack.kind === 'angelikaStarlight') return this.starlightContact(s, from, to, attack);
    if (attack.kind === 'angelikaLastDance') return this.lastDanceContact(s, from, to, attack);
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || attack.contacts?.includes(strike)) return null;
    const fromCharacter = s.match[seatOf(from)], toCharacter = s.match[seatOf(to)];
    const fromBodyJab = boxerBodyJabCalibration(a, b, fromCharacter, toCharacter, this.context.moves, this.context.fighters);
    const toBodyJab = boxerBodyJabCalibration(b, a, toCharacter, fromCharacter, this.context.moves, this.context.fighters);
    const geometry = fighterGeometry(a, fromCharacter === 'worker', this.context.moves, fromCharacter, this.context.fighters, fromBodyJab), target = fighterGeometry(b, toCharacter === 'worker', this.context.moves, toCharacter, this.context.fighters, toBodyJab);
    const hit = geometry.hit.find(h => target.hurt.some(b => overlaps(h, b)));
    if (!hit) return null;
    const m = strikeMove(attack.kind, strike, this.context.moves);
    // A Sky Belly landing (#1127) drops onto the locked point itself: a defender standing on that point still guards it when facing it.
    const facingAttacker = attack.kind === 'banditSkyBelly' ? (a.x - b.x) * b.facing >= 0 : (a.x - b.x) * b.facing > 0;
    const defended = b.blocking && facingAttacker && (m.level === 'low' ? b.crouch : m.level === 'overhead' ? !b.crouch : true);
    const hurt = target.hurt.find(b => overlaps(hit, b))!;
    return {
      timing: defended ? undefined : opening(b, this.context.moves),
      from, to, kind: attack.kind, direction: a.facing, defended, strike, chain: attack.chain ?? 0, source: attack,
      continuing: seatRuntime(s, seatOf(from)).comboActive && b.stun > 0, x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2
    };
  }
  /**
   * Bandit's Close grab and side throw (#1124) catches grounded active
   * opponents in front through a held standing or low guard; it never applies
   * normal strike damage here, only starts the hold whose damage lands once at
   * the release boundary.
   */
  private sideThrowContact(s: Fight, from: Contact['from'], to: Contact['to'], attack: NonNullable<Fighter['action']>): Contact | null {
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || (attack.contacts?.includes(strike) ?? false)) return null;
    if (s.sideThrow?.live || s.transfer) return null;
    if (!canSideThrowCatch(s, from, to)) return null;
    const a = s[from], b = s[to];
    const fromCharacter = s.match[seatOf(from)], toCharacter = s.match[seatOf(to)];
    const geometry = fighterGeometry(a, fromCharacter === 'worker', this.context.moves, fromCharacter, this.context.fighters);
    const target = fighterGeometry(b, toCharacter === 'worker', this.context.moves, toCharacter, this.context.fighters);
    const hit = geometry.hit.find(box => target.hurt.some(zone => overlaps(box, zone)));
    if (!hit) return null;
    const hurt = target.hurt.find(zone => overlaps(hit, zone))!;
    return {
      from, to, kind: attack.kind, direction: a.facing, defended: false, strike, chain: 0, source: attack, continuing: false,
      x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2,
    };
  }
  /**
   * Angelika's Back to Your Mark (#1178) catches a grounded active rival in
   * front through either held guard; it never applies normal strike damage
   * here, only starts the link whose damage lands once at the release boundary.
   */
  private backToMarkContact(s: Fight, from: Contact['from'], to: Contact['to'], attack: NonNullable<Fighter['action']>): Contact | null {
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || (attack.contacts?.includes(strike) ?? false)) return null;
    if (s.backToMark?.live || s.sideThrow?.live || s.transfer) return null;
    if (!canBackToMarkCatch(s, from, to)) return null;
    const a = s[from], b = s[to];
    const fromCharacter = s.match[seatOf(from)], toCharacter = s.match[seatOf(to)];
    const geometry = fighterGeometry(a, fromCharacter === 'worker', this.context.moves, fromCharacter, this.context.fighters);
    const target = fighterGeometry(b, toCharacter === 'worker', this.context.moves, toCharacter, this.context.fighters);
    const hit = geometry.hit.find(box => target.hurt.some(zone => overlaps(box, zone)));
    if (!hit) return null;
    const hurt = target.hurt.find(zone => overlaps(hit, zone))!;
    return {
      from, to, kind: attack.kind, direction: a.facing, defended: false, strike, chain: 0, source: attack, continuing: false,
      x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2,
    };
  }
  /**
   * Angelika's Starlight Entrance (#1184) reads guard and hit eligibility at the
   * released flash. A rival in front of her and inside the front-only volume is
   * a candidate; a rival behind the flash or outside the volume is not touched at
   * all. It never applies strike damage here: an open target receives the timed
   * blind status, and a legal guard takes only the visual block response.
   */
  private starlightContact(s: Fight, from: Contact['from'], to: Contact['to'], attack: NonNullable<Fighter['action']>): Contact | null {
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || (attack.contacts?.includes(strike) ?? false)) return null;
    const a = s[from], b = s[to];
    if ((b.x - a.x) * a.facing <= 0) return null;
    const fromCharacter = s.match[seatOf(from)], toCharacter = s.match[seatOf(to)];
    const geometry = fighterGeometry(a, fromCharacter === 'worker', this.context.moves, fromCharacter, this.context.fighters);
    const target = fighterGeometry(b, toCharacter === 'worker', this.context.moves, toCharacter, this.context.fighters);
    const hit = geometry.hit.find(box => target.hurt.some(zone => overlaps(box, zone)));
    if (!hit) return null;
    const hurt = target.hurt.find(zone => overlaps(hit, zone))!;
    // Both held guards protect at this contact: the flash is a mid-level release,
    // so a standing or crouching guard facing it is a legal block.
    const defended = b.blocking && (a.x - b.x) * b.facing > 0;
    return {
      from, to, kind: attack.kind, direction: a.facing, defended, strike, chain: 0, source: attack, continuing: false,
      x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2,
    };
  }
  /**
   * Angelika's Last Dance (#1188) casts low: the single active window takes an
   * eligible grounded rival in forward ankle range into the latch, while a legal
   * low guard answers with the ordinary block response and never starts it.
   */
  private lastDanceContact(s: Fight, from: Contact['from'], to: Contact['to'], attack: NonNullable<Fighter['action']>): Contact | null {
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || (attack.contacts?.includes(strike) ?? false)) return null;
    if (s.lastDance?.live || s.sideThrow?.live || s.backToMark?.live || s.transfer) return null;
    const a = s[from], b = s[to];
    const fromCharacter = s.match[seatOf(from)], toCharacter = s.match[seatOf(to)];
    const geometry = fighterGeometry(a, fromCharacter === 'worker', this.context.moves, fromCharacter, this.context.fighters);
    const target = fighterGeometry(b, toCharacter === 'worker', this.context.moves, toCharacter, this.context.fighters);
    const hit = geometry.hit.find(box => target.hurt.some(zone => overlaps(box, zone)));
    if (!hit) return null;
    const hurt = target.hurt.find(zone => overlaps(hit, zone))!;
    const defended = b.blocking && (a.x - b.x) * b.facing > 0 && b.crouch;
    if (!defended && !canLastDanceCatch(s, from, to)) return null;
    return {
      from, to, kind: attack.kind, direction: a.facing, defended, strike, chain: 0, source: attack, continuing: false,
      x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2,
    };
  }
  /**
   * Applies the one resolved Starlight Entrance contact (#1184): the short
   * readable stop of the contact beat on both sides, the visual block response at
   * the actual guard contact for a legal guard, and the timed blind status with
   * zero direct damage for an open target. No hitstun, push, guard damage or
   * reaction is applied, so the target keeps manual movement, attack and guard.
   */
  private applyStarlightContact(s: Fight, c: Contact): void {
    const a = s[c.from], b = s[c.to];
    this.context.fighter(c.from).action.connect(c.strike, c.defended);
    a.stop = Math.max(a.stop, 0.03); b.stop = Math.max(b.stop, 0.05);
    if (c.defended) {
      s.events.push({ type: 'block', target: c.to, x: c.x, y: c.y, power: 0, attack: c.kind, direction: c.direction, strike: c.strike });
      return;
    }
    applyBlindness(s, c.to);
  }
  private applyContact(s: Fight, c: Contact): void {
    if (c.kind === 'banditSideThrow') {
      startSideThrowCatch(this.context, c.from, c.to);
      return;
    }
    if (c.kind === 'angelikaStarlight') {
      this.applyStarlightContact(s, c);
      return;
    }
    if (c.kind === 'angelikaBackToMark') {
      startBackToMarkCatch(this.context, c.from, c.to);
      return;
    }
    // A blocked low cast keeps the ordinary block response; an unblocked legal
    // catch starts the latch instead of an ordinary strike.
    if (c.kind === 'angelikaLastDance' && !c.defended) {
      startLastDanceCatch(this.context, c.from, c.to);
      return;
    }
    const a = s[c.from], b = s[c.to], m = strikeMove(c.kind, c.strike, this.context.moves);
    const fromSeat = seatOf(c.from), toSeat = seatOf(c.to);
    const attacker = seatRuntime(s, fromSeat), victim = seatRuntime(s, toSeat);
    // A fresh hit supersedes a confirmed dirt-clod stun: no stale face source survives another contact.
    s.dirtFlick.faceStun[c.to] = null;
    this.context.fighter(c.from).action.connect(c.strike, c.defended);
    const guardRestored = c.timing ? Math.min(100 - a.guard, c.timing === 'counter' ? 10 : 15) : 0;
    a.guard += guardRestored;
    const event = (type: FightSignal, power: number, coda = false) => s.events.push({
      type, target: c.to, x: c.x, y: c.y, power, attack: c.kind, direction: c.direction, strike: c.strike,
      ...(coda ? { coda: true } : {}),
      ...(type === 'hit' && c.timing ? { timing: c.timing, guardRestored } : {}),
    });
    if (c.defended) {
      // The first contact, blocked or not, ends a prepared window (#407); the block still earns the regular counter.
      if (toSeat === 'p2' && aiWorkerControlled(s)) { clearPreparedDefense(s); s.brain.counter = true; s.brain.defendUntil = s.time + .85; }
      if (s.training.enabled && c.to === 'worker' && s.training.firstHit) s.training.gap = true;
      victim.blocked++;
      const held = this.context.fighter(c.to).defense.block(m.damage);
      if (held) readContact(s, toSeat, c.kind, c.source.exec ?? 0, m.level === 'low', true);
      event(held ? 'block' : 'break', m.damage);
      a.stop = Math.max(a.stop, .025); b.stop = Math.max(b.stop, .04);
      b.knockback = c.direction * (m.guardPush !== undefined ? m.guardPush * 12 : c.kind === 'shove' ? 480 : 140);
      // A no-gap blockstun or guard-break refresh denies the defensive turn the same way a hit does (#818);
      // a qualifying block keeps its usual HP and guard-meter outcome and never plans a terminal knockdown.
      acceptGuardRefresh(seatRuntime(s, toSeat).sequence);
      return;
    }
    readContact(s, toSeat, c.kind, c.source.exec ?? 0, m.level === 'low', false);
    const continuation = c.chain > 0;
    // Difficulty damage scaling belongs to the AI controller, never to a human seat.
    const scale = s.match.controllers[fromSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil((continuation ? comboDamage(c.kind) ?? m.damage : m.damage) * scale);
    const victimEntity = this.context.fighter(c.to);
    victimEntity.vitality.damage(damage, s.training.enabled);
    // The defender's own sequence decides whether this contact keeps its authored
    // response, launches with a diminished stage or ends the sequence as the terminal
    // knockdown (#818): damage and hit feedback stay, the new launch does not.
    const sequence = seatRuntime(s, toSeat).sequence;
    const plan = planContact(sequence, m.lift);
    const invulnerable = c.chain > 0 || this.context.moves[c.kind].strikes && c.strike === 0 ? .06 : .19;
    if (plan.terminal) {
      victimEntity.reaction.terminal({ stun: m.hitstun, push: m.push }, c.direction, invulnerable);
      // An already active hold keeps its bounded lifecycle unless superseded by the terminal recovery.
      releaseHeldVictim(s, c.to);
    } else {
      const interrupted = b.action;
      victimEntity.reaction.hit(m, c.direction, invulnerable, plan.liftScale);
      if (interrupted?.kind === 'animatorCrouchKick' && b.hp > 0 && b.y === 0 && m.stop[1] > 0
        && (b.reaction === 'light' || b.reaction === 'heavy')) {
        b.interruptedKickPose = celAt(interrupted.kind, interrupted.time, this.context.moves).cel.pose;
      }
    }
    acceptContact(sequence, plan, m.lift);
    // Confirmed Slider jab contacts (#948) mark the Boxer comic recoil after the
    // ordinary light reaction has cleared any previous pose context.
    if ((c.kind === 'sliderJabLeft' || c.kind === 'sliderJabRight')
      && s.match[toSeat] === 'boxer' && !plan.terminal) b.sliderJabReact = true;
    a.stop = Math.max(a.stop, m.stop[0]); b.stop = Math.max(b.stop, m.stop[1]);
    attacker.hits++;
    attacker.combo = c.continuing ? attacker.combo + 1 : 1;
    attacker.comboDamage = c.continuing ? attacker.comboDamage + damage : damage;
    attacker.comboTime = 1.05; attacker.comboActive = true;
    attacker.linkDelay = combatData.commands.combo.delay;
    victim.comboQueue = []; victim.series = []; victim.comboActive = false; victim.combo = 0; victim.comboDamage = 0;
    if (toSeat === 'p2' && aiWorkerControlled(s)) {
      // The damaging contact joins the hit history (#407) under the identity of the action that
      // delivered it (#410): every started action already carries its execution id (#446), the
      // fallback issues one for an action that has none, later contacts of the same action keep it,
      // and the projectile records none.
      const exec = c.source.exec ?? ++s.actionSeq;
      c.source.exec = exec;
      recordOpponentHit(s, c.kind, m.level, c.strike, exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = c.kind; s.brain.observedOutcome = 'hit'; s.brain.observedExec = exec; s.brain.low = m.level === 'low';
    }
    if (s.training.enabled && toSeat === 'p2') s.training.firstHit = true;
    const pairCoda = continuation && (c.kind === 'sliderJabLeft' || c.kind === 'sliderJabRight')
      && a.y === 0 && b.y === 0;
    event('hit', damage, pairCoda);
    if ((c.kind === 'heelSlide' || c.kind === 'sliderKneeSlide') && !plan.terminal) this.startTransfer(s, c.from, c.to, c.direction, c.kind);
    // Tumble (#1128): one clean contact sends the target over Bandit into ordinary knockdown only
    // when both legal landing slots fit; near a wall (or on terminal sequence budget) the already
    // applied `reaction: 'down'` contact lands as same-side ordinary knockdown with no transfer.
    if (c.kind === 'banditTumble' && !plan.terminal && b.hp > 0) this.startTumbleTransfer(s, c.from, c.to, c.direction);
    if (c.kind === 'sliderHairWhirl' && !plan.terminal) startHairWhirl(s, c.from, c.to);
    const downed = plan.terminal || m.reaction === 'down';
    const knockdown = victim.getup.policy !== null && downed && b.hp > 0;
    victim.getup.state = knockdown ? { phase: b.y > 0 ? 'airborne' : 'down', armed: false, landing: b.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
  }
  /** Clearance behind the attacker, the arc peak and the composition band the renderer keeps a downed body inside. */
  private startTransfer(s: Fight, from: 'player' | 'worker', to: 'player' | 'worker', direction: 1 | -1, kind: Attack = 'heelSlide'): void {
    if (s.transfer) return;
    const a = s[from], b = s[to];
    const move = this.context.moves[kind];
    const total = move.windup + move.active + move.recovery;
    const at = a.action?.kind === kind ? a.action.time : total;
    const remaining = kind === 'sliderKneeSlide'
      ? slideTravel(kind, total, this.context.moves) - slideTravel(kind, at, this.context.moves)
      : heelSlideOffset(total, this.context.moves) - heelSlideOffset(at, this.context.moves);
    const finalX = clamp(a.x + direction * remaining, combatData.arena.minX, combatData.arena.maxX);
    const raw = finalX - direction * TRANSFER.clearance;
    const endX = clamp(raw, TRANSFER.low, TRANSFER.high);
    s.transfer = { victim: to, time: 0, duration: TRANSFER.duration, startX: b.x, startY: Math.max(0, b.y), endX, peak: TRANSFER.peak, shift: endX - raw };
    b.vy = 0; b.knockback = 0; b.walk = null;
    b.invulnerable = Math.max(b.invulnerable, TRANSFER.duration);
  }
  /** Bounded side transfer of Tumble (#1128): target arcs over Bandit on the shared `s.transfer` contract, zero attacker shift. */
  private startTumbleTransfer(s: Fight, from: 'player' | 'worker', to: 'player' | 'worker', direction: number): void {
    if (s.transfer) return;
    const a = s[from], b = s[to];
    const at = a.action?.kind === 'banditTumble' ? a.action.time : 0;
    const slots = tumbleSwapSlots(a.x, at, direction);
    if (!slots) return;
    s.transfer = {
      victim: to, time: 0, duration: TUMBLE_TRANSFER.duration, startX: b.x, startY: Math.max(0, b.y),
      endX: slots.victimEndX, peak: TUMBLE_TRANSFER.peak, shift: 0,
    };
    b.vy = 0; b.knockback = 0; b.walk = null;
    b.invulnerable = Math.max(b.invulnerable, TUMBLE_TRANSFER.duration);
  }
  advanceTransfer(dt: number): void {
    const s = this.context.state;
    const transfer = s.transfer!;
    const before = transfer.time / transfer.duration;
    transfer.time = Math.min(transfer.duration, transfer.time + dt);
    const progress = transfer.time / transfer.duration;
    const victim = s[transfer.victim], attacker = s[transfer.victim === 'player' ? 'worker' : 'player'];
    victim.stun = Math.max(0, victim.stun - dt); victim.invulnerable = Math.max(0, victim.invulnerable - dt);
    victim.x = transfer.startX + (transfer.endX - transfer.startX) * progress;
    victim.y = Math.max(0, transfer.startY * (1 - progress) + 4 * transfer.peak * progress * (1 - progress));
    victim.vy = 0;
    if (transfer.shift && progress > before) attacker.x = clamp(attacker.x + transfer.shift * (progress - before), combatData.arena.minX, combatData.arena.maxX);
    if (transfer.time < transfer.duration) return;
    victim.x = transfer.endX; victim.y = 0; victim.vy = 0; victim.knockback = 0; victim.walk = null;
    victim.stun = Math.max(victim.stun, .3); victim.lowHurt = false; victim.sliderJabReact = false; victim.reaction = 'down';
    // The flight bypassed motion.flight, so the thrown victim's airborne knockdown lands here.
    const getup = seatRuntime(s, seatOf(transfer.victim)).getup.state;
    if (getup?.phase === 'airborne') { getup.phase = 'down'; getup.landing = s.time; }
    s.transfer = null;
    this.context.emit('land', transfer.victim);
  }
  separate(dt: number): void {
    const s = this.context.state;
    const p = s.player, w = s.worker, facing1 = p.facing, facing2 = w.facing;
    // A body in the travel phase of a dash (#441) passes through the opponent: the pair may
    // overlap for exactly that phase, and the ordinary separation resumes right after it.
    const crossing = dashPhase(p.dash) === 'travel' || dashPhase(w.dash) === 'travel';
    // An off-screen edge return (#896) passes over the arena by design: its
    // corridor was validated at the request, so the one-step layout never
    // relocates a body mid-flight — the ordinary separation resumes at touchdown.
    const edgeFlight = (f: typeof p): boolean => f.action?.kind === 'animatorEdgeReturn' && f.y > 0;
    const umbrellaFlight = (f: typeof p): boolean => f.action?.kind === 'grandmaUmbrellaFlight' && f.y > 0;
    // Sky Belly (#1127) flies its committed vertical drop without mid-air body relocation; ordinary separation resumes at touchdown.
    const skyFlight = (f: typeof p): boolean => f.action?.kind === 'banditSkyBelly' && f.y > 0;
    // Close grab and side throw (#1124) holds the victim at the hand socket: ordinary separation resumes after release.
    const sideHold = !!s.sideThrow?.live && !s.sideThrow.live.released;
    // Back to Your Mark (#1178) links the rival through the committed pivot: ordinary separation resumes after the release.
    const markHold = !!s.backToMark?.live && !s.backToMark.live.released;
    // Last Dance (#1188) holds the caught rival on the authored rope: ordinary separation resumes after the release.
    const danceHold = !!s.lastDance?.live && s.lastDance.live.stage !== 'released';
    if (!s.transfer && !sideHold && !markHold && !danceHold && !crossing && !edgeFlight(p) && !edgeFlight(w) && !umbrellaFlight(p) && !umbrellaFlight(w) && !skyFlight(p) && !skyFlight(w) && Math.abs(w.x - p.x) < BODY_GAP && Math.abs(p.y - w.y) < 125) {
      // A dash whose travel ends inside the opponent's body (#448) hands the leftover overlap to
      // its recovery: the pair then separates at a bounded speed from the positions both bodies
      // really have, so neither body jumps on the exit. Every other overlap keeps the one-step layout.
      if (p.dash || w.dash || s.dashResidual) {
        this.settle(p, w, SETTLE_SPEED * dt / 2);
        // The leftover overlap outlives the recovery timer (#461): the bounded rule stays
        // responsible for it until the pair is a body gap apart, also when a wall pins one body.
        s.dashResidual = Math.abs(w.x - p.x) < BODY_GAP;
      } else {
        const delta = w.x - p.x, direction = delta >= 0 ? 1 : -1, middle = clamp((p.x + w.x) / 2, 285, 1315);
        p.x = middle - direction * 70; w.x = middle + direction * 70;
      }
    } else if (Math.abs(w.x - p.x) >= BODY_GAP) s.dashResidual = false;
    // A dashing fighter keeps the vector it committed to until its recovery, where it turns
    // to the new side like any free fighter. A strike in progress never turns mid-execution.
    for (const [f, other] of [[p, w], [w, p]]) {
      if (f.dash && dashPhase(f.dash) !== 'recovery') continue;
      // A blinded fighter (#1184) keeps the facing it had when the flash landed:
      // automatic opponent tracking returns when the status expires.
      if (!f.action && f.reaction !== 'down' && !(f.blind > 0)) f.facing = other.x >= f.x ? 1 : -1;
    }
    // A side change invalidates the seat's planned links and buffered request, per seat.
    if (p.facing !== facing1) { seatRuntime(s, 'p1').comboQueue = []; seatRuntime(s, 'p1').buffered = null; }
    if (w.facing !== facing2) { seatRuntime(s, 'p2').comboQueue = []; seatRuntime(s, 'p2').buffered = null; }
  }
  /**
   * Moves the pair apart by at most `budget` px of the overlap left between them, from the
   * positions the bodies really have: each one takes half of the shift, clamped to the arena, and a
   * body stopped by its wall hands the rest to the other one, so the pair never stays overlapped.
   */
  private settle(p: Fighter, w: Fighter, budget: number): void {
    const direction = w.x >= p.x ? 1 : -1, shift = Math.min(BODY_GAP - Math.abs(w.x - p.x), budget);
    const away = (f: Fighter, amount: number): number => {
      const before = f.x;
      f.x = clamp(f.x + (f === p ? -direction : direction) * amount, combatData.arena.minX, combatData.arena.maxX);
      return Math.abs(f.x - before);
    };
    let rest = shift - away(p, shift / 2) - away(w, shift / 2);
    if (rest > 0) rest -= away(p, rest);
    if (rest > 0) away(w, rest);
  }
}
