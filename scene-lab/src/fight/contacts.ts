import { combatData } from './combat-data.ts';
import { comboDamage } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { Fight, FightEvent } from './types.ts';
import { strikeAt, strikeMove, heelSlideOffset, type Attack } from './moves.ts';
import { fighterGeometry, overlaps } from './geometry.ts';
import { difficultyProfiles } from './difficulty.ts';
import { clamp } from './math.ts';
interface Contact {
  from: 'player' | 'worker'; to: 'player' | 'worker'; kind: Attack; direction: 1 | -1;
  defended: boolean; strike: number; chain: number; continuing: boolean; x: number; y: number;
}
const TRANSFER = { duration: .62, peak: 190, clearance: 200, low: 350, high: 1250 } as const;
export class ContactResolver {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  resolve(): void {
    const s = this.context.state;
    const contacts = [this.contact(s, 'player', 'worker'), this.contact(s, 'worker', 'player')];
    for (const contact of contacts) if (contact) this.applyContact(s, contact);
  }
  private contact(s: Fight, from: Contact['from'], to: Contact['to']): Contact | null {
    const a = s[from], b = s[to], attack = a.action;
    if (!attack || (attack.connected && attack.kind !== 'spin' && !this.context.moves[attack.kind].strikes) || a.stop > 0 || b.hp <= 0 ||
      (b.invulnerable > 0 && (attack.chain ?? 0) === 0) || b.reaction === 'down') return null;
    const strike = strikeAt(attack.kind, attack.time, this.context.moves);
    if (strike < 0 || attack.contacts?.includes(strike)) return null;
    const geometry = fighterGeometry(a, this.context.moves), target = fighterGeometry(b, this.context.moves);
    const hit = geometry.hit.find(h => target.hurt.some(b => overlaps(h, b)));
    if (!hit) return null;
    const m = strikeMove(attack.kind, strike, this.context.moves);
    const facingAttacker = (a.x - b.x) * b.facing > 0;
    const defended = b.blocking && facingAttacker && (m.level === 'low' ? b.crouch : m.level === 'overhead' ? !b.crouch : true);
    const hurt = target.hurt.find(b => overlaps(hit, b))!;
    return {
      from, to, kind: attack.kind, direction: a.facing, defended, strike, chain: attack.chain ?? 0,
      continuing: s.comboActive && b.stun > 0, x: (Math.max(hit.left, hurt.left) + Math.min(hit.right, hurt.right)) / 2,
      y: (Math.max(hit.bottom, hurt.bottom) + Math.min(hit.top, hurt.top)) / 2
    };
  }
  private applyContact(s: Fight, c: Contact): void {
    const a = s[c.from], b = s[c.to], m = strikeMove(c.kind, c.strike, this.context.moves);
    this.context.fighter(c.from).action.connect(c.strike, c.defended);
    const event = (type: FightEvent['type'], power: number) => s.events.push({
      type, target: c.to, x: c.x, y: c.y, power, attack: c.kind, direction: c.direction, strike: c.strike,
    });
    if (c.defended) {
      if (c.to === 'worker' && (!s.training.enabled || s.training.dummy === 'cpu')) { s.brain.counter = true; s.brain.defendUntil = s.time + .85; }
      if (s.training.enabled && c.to === 'worker' && s.training.firstHit) s.training.gap = true;
      s.blocked += c.to === 'player' ? 1 : 0;
      const held = this.context.fighter(c.to).defense.block(m.damage);
      event(held ? 'block' : 'break', m.damage);
      a.stop = Math.max(a.stop, .025); b.stop = Math.max(b.stop, .04);
      b.knockback = c.direction * (c.kind === 'shove' ? 480 : 140);
      return;
    }
    const continuation = c.chain > 0;
    const damage = Math.ceil((continuation ? comboDamage(c.kind) ?? m.damage : m.damage) * (c.from === 'worker' ? difficultyProfiles[s.difficulty].damageScale : 1));
    const victim = this.context.fighter(c.to);
    victim.vitality.damage(damage, s.training.enabled);
    victim.reaction.hit(m, c.direction, c.chain > 0 || this.context.moves[c.kind].strikes && c.strike === 0 ? .06 : .19);
    a.stop = Math.max(a.stop, m.stop[0]); b.stop = Math.max(b.stop, m.stop[1]);
    if (c.to === 'worker') {
      if (!s.training.enabled || s.training.dummy === 'cpu') { s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = c.kind; s.brain.low = m.level === 'low'; }
      if (s.training.enabled) s.training.firstHit = true;
      s.hits++; s.combo = c.continuing ? s.combo + 1 : 1; s.comboDamage = c.continuing ? s.comboDamage + damage : damage; s.comboTime = 1.05; s.comboActive = true;
      s.linkDelay = combatData.commands.combo.delay;
    } else { s.comboQueue = []; s.series = []; s.comboActive = false; s.combo = 0; s.comboDamage = 0; }
    event('hit', damage);
    if (c.kind === 'heelSlide') this.startTransfer(s, c.from, c.to, c.direction);
    if (c.to === 'player') {
      const knockdown = s.getup.policy !== null && m.reaction === 'down' && b.hp > 0;
      s.getup.state = knockdown ? { phase: b.y > 0 ? 'airborne' : 'down', armed: false, landing: b.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
    }
  }
  /** Clearance behind the attacker, the arc peak and the composition band the renderer keeps a downed body inside. */
  private startTransfer(s: Fight, from: 'player' | 'worker', to: 'player' | 'worker', direction: 1 | -1): void {
    if (s.transfer) return;
    const a = s[from], b = s[to];
    const total = this.context.moves.heelSlide.windup + this.context.moves.heelSlide.active + this.context.moves.heelSlide.recovery;
    const remaining = heelSlideOffset(total, this.context.moves) - heelSlideOffset(a.action?.kind === 'heelSlide' ? a.action.time : total, this.context.moves);
    const finalX = clamp(a.x + direction * remaining, combatData.arena.minX, combatData.arena.maxX);
    const raw = finalX - direction * TRANSFER.clearance;
    const endX = clamp(raw, TRANSFER.low, TRANSFER.high);
    s.transfer = { victim: to, time: 0, duration: TRANSFER.duration, startX: b.x, startY: Math.max(0, b.y), endX, peak: TRANSFER.peak, shift: endX - raw };
    b.vy = 0; b.knockback = 0; b.walk = null;
    b.invulnerable = Math.max(b.invulnerable, TRANSFER.duration);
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
    victim.stun = Math.max(victim.stun, .3); victim.reaction = 'down';
    s.transfer = null;
    this.context.emit('land', transfer.victim);
  }
  separate(): void {
    const s = this.context.state;
    const p = s.player, w = s.worker, delta = w.x - p.x, facing = p.facing;
    if (!s.transfer && Math.abs(delta) < 140 && Math.abs(p.y - w.y) < 125) {
      const direction = delta >= 0 ? 1 : -1, middle = clamp((p.x + w.x) / 2, 285, 1315);
      p.x = middle - direction * 70; w.x = middle + direction * 70;
    }
    for (const [f, other] of [[p, w], [w, p]]) if (!f.action && f.reaction !== 'down') f.facing = other.x >= f.x ? 1 : -1;
    if (p.facing !== facing) { s.comboQueue = []; s.buffered = null; }
  }
}
