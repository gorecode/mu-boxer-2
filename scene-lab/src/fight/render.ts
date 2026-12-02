import { combatData } from './combat-data.ts';
import { celAt, strikeAt, strikeMove, type MoveCatalog } from './moves.ts';
import { fighterGeometry } from './geometry.ts';
import { moves } from './moves.ts';
import type { FightView as Fight, FighterView as Fighter, DeepReadonly, FightEvent } from './types.ts';
import { fighterSprites, type SpriteManifest } from './sprite.ts';
import { baselinePreset, renderVoice, resolveEventSound } from '../audio/synth.ts';
import { i18n } from '../i18n/index.ts';

export type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite.ts';
export interface ViewTransform { scale: number; x: number; y: number }
export const identityView = (): ViewTransform => ({ scale: 1, x: 0, y: 0 });
/** Raster scales of the arena backing store; drawing always uses the 1600 × 900 logical coordinates. */
export type RasterScale = 1 | 0.25;
export const supportedRasterScale = (value: number | undefined): RasterScale => value === 0.25 ? 0.25 : 1;
export const logicalArena = { width: combatData.arena.width, height: combatData.arena.height } as const;
export interface Assets { arena: HTMLImageElement; boxer: HTMLImageElement[]; worker: HTMLImageElement[]; jab: HTMLImageElement[]; cross: HTMLImageElement[]; walk: HTMLImageElement[]; manifest: SpriteManifest }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
const assetBase = `${import.meta.env.BASE_URL}art/fight/`;
/** A cancelled load rejects with the caller's abort reason so the UI can tell timeout from error. */
function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Asset load aborted', 'AbortError');
}
function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortReason(signal)); return; }
    const image = new Image();
    const cleanup = (): void => { image.onload = null; image.onerror = null; signal.removeEventListener('abort', abort); };
    const abort = (): void => { cleanup(); image.removeAttribute('src'); reject(abortReason(signal)); };
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); reject(new Error(i18n.t('hud:load.image', { name: url.split('/').pop() }))); };
    signal.addEventListener('abort', abort, { once: true });
    image.src = url;
  });
}
export interface AssetLoadOptions {
  /** Cancels the manifest request and every unfinished image, releasing their handlers. */
  signal?: AbortSignal;
}
export async function loadAssets(options: AssetLoadOptions = {}): Promise<Assets> {
  const { signal } = options;
  if (signal?.aborted) throw abortReason(signal);
  // The first failed resource cancels its siblings, so a retry never races a stale batch.
  const controller = new AbortController();
  const external = signal;
  const forwardAbort = (): void => { if (external) controller.abort(abortReason(external)); };
  signal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    const response = await fetch(`${assetBase}manifest.json`, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) throw new Error(i18n.t('hud:load.manifest'));
    const manifest = await response.json() as Assets['manifest'];
    for (const name of ['boxer', 'worker', 'jab', 'walk', 'cross'] as const) {
      if (!Array.isArray(manifest[name]) || manifest[name].length !== ({ boxer: 28, worker: 13, jab: 2, walk: 4, cross: 1 }[name]) || manifest[name].some(f =>
        ![f.width, f.height, f.anchorX, f.anchorY, f.scale].every(Number.isFinite) || f.width <= 0 || f.height <= 0 || f.scale <= 0 || f.scale > 3)) {
        throw new Error(i18n.t('hud:load.poses'));
      }
    }
    const images = await Promise.all(['arena.webp', ...Array.from({ length: 28 }, (_, i) => `boxer-${i}.webp`),
      ...Array.from({ length: 13 }, (_, i) => `worker-${i}.webp`), ...Array.from({ length: 2 }, (_, i) => `jab-hybrid/jab-${i}.webp`),
      ...Array.from({ length: 4 }, (_, i) => `walk/walk-${i}.webp`), 'cross-hybrid/cross-0.webp'].map(path => loadImage(assetBase + path, controller.signal)
      .catch((error: unknown) => { controller.abort(error); throw error; })));
    return { arena: images[0], boxer: images.slice(1, 29), worker: images.slice(29, 42), jab: images.slice(42, 44), walk: images.slice(44, 48), cross: images.slice(48), manifest };
  } finally {
    signal?.removeEventListener('abort', forwardAbort);
  }
}
export class FightRenderer {
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private shake = 0;
  private flash = 0;
  private tags: { text: string; x: number; y: number; life: number; color: string }[] = [];
  private serial = 0;
  private visualTime = 0;
  private assets: Assets;
  private reducedMotion: boolean;
  private raster: RasterScale;
  /** Blob shadows under the fighters; the lighting lab turns them off and draws them itself under the lit sprites. */
  shadows = true;
  private readonly catalog: () => MoveCatalog;
  constructor(canvas: HTMLCanvasElement, assets: Assets, reducedMotion: boolean, catalog: () => MoveCatalog = () => moves, rasterScale: RasterScale = 1) {
    this.catalog = catalog;
    this.assets = assets; this.reducedMotion = reducedMotion;
    // Opt-in smaller backing store (browser tests that measure logic or input): a quarter of the
    // pixels per frame, the same logical coordinates, CSS size and input mapping.
    this.raster = supportedRasterScale(rasterScale);
    if (this.raster !== 1) {
      canvas.width = Math.round(logicalArena.width * this.raster);
      canvas.height = Math.round(logicalArena.height * this.raster);
    }
    const context = canvas.getContext('2d');
    if (!context) throw new Error(i18n.t('hud:load.canvas'));
    this.ctx = context;
  }
  clear(): void { this.particles = []; this.tags = []; this.shake = 0; this.flash = 0; this.visualTime = 0; }
  /** Есть ли временные эффекты, из-за которых кадр меняется без шага модели. */
  get animating(): boolean { return this.particles.length > 0 || this.tags.length > 0 || this.shake > 0 || this.flash > 0; }
  events(events: readonly DeepReadonly<FightEvent>[], s: Fight): void {
    for (const event of events) {
      const f = s[event.target];
      let y = combatData.arena.ground - event.y;
      const x = event.x;
      if (event.type === 'land' || event.type === 'jump') y = 817;
      else if (!event.attack) y = combatData.arena.ground - f.y - 350;
      const impact = event.type === 'hit' || event.type === 'break' || event.type === 'land' && f.hp === 0;
      if (impact) { this.shake = event.power >= 17 ? 10 : 5; this.flash = .07; }
      const color = event.type === 'block' ? '#c2c4e0' : event.type === 'land' || event.type === 'jump' ? '#ab8b82' : '#ffcd95';
      if (['hit', 'block', 'break', 'land', 'jump'].includes(event.type)) {
        for (let i = 0; i < (impact ? 14 : 7); i++) {
          const seed = ++this.serial;
          const angle = seed * 2.399963;
          const speed = impact ? 160 + seed % 190 : 65 + seed % 90;
          const life = .22 + (seed % 7) * .035;
          this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 65, life, max: life, color, size: impact ? 3 : 2 });
        }
      }
      if (event.type === 'hit') this.tags.push({ text: `−${event.power}`, x, y: y - 65, life: .65, color: '#ffb18a' });
      if (event.type === 'block') this.tags.push({ text: i18n.t('hud:canvas.block'), x, y: y - 50, life: .55, color: '#d3d4ed' });
      if (event.type === 'break') this.tags.push({ text: i18n.t('hud:canvas.guardBreak'), x, y: y - 50, life: .8, color: '#ffba85' });
    }
  }
  update(dt: number): void {
    this.visualTime += dt;
    this.shake = Math.max(0, this.shake - dt * 65); this.flash = Math.max(0, this.flash - dt);
    for (const p of this.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += dt * 500; }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const tag of this.tags) { tag.life -= dt; tag.y -= dt * 45; }
    this.tags = this.tags.filter(tag => tag.life > 0);
  }
  /** Screen-space camera shake for the current visual time; zero with reduced motion. */
  shakeOffset(): { x: number; y: number } {
    return this.reducedMotion ? { x: 0, y: 0 } : { x: Math.sin(this.visualTime * 91) * this.shake, y: Math.cos(this.visualTime * 73) * this.shake * .4 };
  }
  private fighter(f: Fighter, worker: boolean, time: number, ending: Fight['ending'], changing = false, flight?: number, rise?: number): void {
    const c = this.ctx, sprites = fighterSprites(f, worker, this.assets.manifest, time, ending, this.reducedMotion, changing, flight, rise, this.catalog());
    for (const s of sprites) {
      c.save(); c.translate(s.x, s.y); c.scale(s.facing * s.squash, 1);
      c.translate(s.offsetX, -220); c.rotate(s.rotation); c.translate(0, 220);
      c.scale(s.frame.scale, s.frame.scale); c.globalAlpha = s.alpha;
      if (s.hurt) c.filter = 'brightness(1.45) sepia(.22)';
      c.drawImage(this.assets[s.category][s.index], -s.frame.anchorX, -s.frame.anchorY + s.breath, s.frame.width, s.frame.height); c.restore();
    }
    if (f.hp === 0 || f.reaction === 'down' || f.reaction === 'getup') return;
    const ground = combatData.arena.ground, index = sprites[0].pose;
    if (f.action?.kind === 'heelSlide' && index === 20 && !this.reducedMotion) {
      c.save(); c.translate(f.x, combatData.arena.ground); c.scale(f.facing, 1); c.fillStyle = '#b2967d'; c.globalAlpha = .32;
      for (let i = 0; i < 7; i++) {
        const drift = (f.action.time * 60 + i) % 7;
        c.beginPath(); c.ellipse(-200 - i * 16, -4 - drift * 3, 10, 3, 0, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    }
    if (f.action && !this.reducedMotion) {
      const m = this.catalog()[f.action.kind], t = f.action.time;
      if (strikeAt(f.action.kind, t, this.catalog()) >= 0) {
        c.save(); c.globalAlpha = .28 * (1 - (t - m.windup) / m.active);
        c.strokeStyle = '#ffd1aa'; c.lineWidth = worker ? 5 : 8;
        const kick = f.action.kind === 'leadKick' || f.action.kind === 'rearKick' || f.action.kind === 'doublePiston' || f.action.kind === 'heelSlide' || f.action.kind === 'crouchKick' || f.action.kind === 'crouchSweep';
        const hit = celAt(f.action.kind, t, this.catalog()).cel.hit[0];
        const level = strikeMove(f.action.kind, strikeAt(f.action.kind, t, this.catalog()), this.catalog()).level;
        const y = ground - f.y - (kick ? (hit.bottom + hit.top) / 2 : level === 'low' ? 115 : 405);
        c.beginPath(); c.moveTo(f.x + f.facing * 90, y - 15);
        if (kick) c.quadraticCurveTo(f.x + f.facing * hit.right * .6, y, f.x + f.facing * hit.right, y);
        else if (f.action.kind === 'rising') c.quadraticCurveTo(f.x + f.facing * 115, ground - f.y - 430, f.x + f.facing * 126, ground - f.y - 520);
        else if (f.action.kind === 'overhand') c.quadraticCurveTo(f.x + f.facing * 200, y - 170, f.x + f.facing * m.range, y + 130);
        else c.quadraticCurveTo(f.x + f.facing * m.range * .8, y - (f.action.kind === 'backfist' ? 95 : 45), f.x + f.facing * m.range, y);
        c.stroke(); c.restore();
      }
    }
  }
  private workerCue(s: Fight): void {
    const f = s.worker, a = f.action, c = this.ctx;
    if (!a || f.hp <= 0 || f.reaction) return;
    const { cel, index } = celAt(a.kind, a.time, this.catalog()), winding = cel.phase === 'windup';
    if (!['thrust', 'sweep', 'spin', 'overhead', 'shove', 'lowHigh'].includes(a.kind)) return;
    c.save(); c.translate(f.x, combatData.arena.ground - f.y); c.scale(f.facing, 1);
    const height = a.kind === 'sweep' || a.kind === 'lowHigh' && index < 3 ? -65
      : a.kind === 'overhead' || a.kind === 'lowHigh' ? -525 : -330;
    c.strokeStyle = winding ? '#ffe0a6' : '#edb892'; c.lineWidth = winding ? 4 : 3;
    if (a.kind === 'spin') {
      c.globalAlpha = winding ? .8 : .45;
      for (const y of [height, -15]) {
        c.beginPath(); c.ellipse(0, y, winding ? 150 : 270, winding ? 35 : 65, 0, .15, Math.PI * 1.8); c.stroke();
      }
    } else if (winding) {
      c.beginPath(); c.moveTo(80, height); c.lineTo(130, height); c.lineTo(116, height - 12); c.moveTo(130, height); c.lineTo(116, height + 12); c.stroke();
    }
    c.restore();
  }
  private guard(f: Fighter): void {
    if (!f.blocking && f.reaction !== 'guard') return;
    const c = this.ctx, height = f.crouch ? 150 : 365;
    c.save(); c.translate(f.x, combatData.arena.ground - f.y); c.scale(f.facing, 1);
    c.strokeStyle = '#9df1ff'; c.fillStyle = '#52b7dc24'; c.lineWidth = 5;
    c.beginPath(); c.ellipse(70, -height, 65, f.crouch ? 75 : 110, 0, -Math.PI / 2, Math.PI / 2);
    c.closePath(); c.fill(); c.stroke(); c.restore();
  }
  private boxes(s: Fight): void {
    const c = this.ctx;
    c.save(); c.lineWidth = 2;
    for (const f of [s.worker, s.player]) {
      const geometry = fighterGeometry(f, this.catalog());
      for (const kind of ['hurt', 'hit'] as const) {
        c.strokeStyle = kind === 'hit' ? '#ff4264' : '#42e8ef';
        c.fillStyle = kind === 'hit' ? '#ff426433' : '#42e8ef18';
        for (const b of geometry[kind]) {
          c.fillRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
          c.strokeRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
        }
      }
    }
    c.font = 'bold 18px Arial'; c.textAlign = 'left';
    c.fillStyle = '#42e8ef'; c.fillText('ГОЛУБОЙ — УЯЗВИМОСТЬ', 48, 150);
    c.fillStyle = '#ff4264'; c.fillText('КРАСНЫЙ — УДАР', 48, 176);
    c.restore();
  }
  draw(s: Fight, showBoxes = false, view: ViewTransform = identityView()): void {
    const c = this.ctx;
    const shakeX = this.reducedMotion ? 0 : Math.sin(this.visualTime * 91) * this.shake;
    const shakeY = this.reducedMotion ? 0 : Math.cos(this.visualTime * 73) * this.shake * .4;
    c.setTransform(this.raster, 0, 0, this.raster, 0, 0);
    c.clearRect(0, 0, logicalArena.width, logicalArena.height); c.save();
    if (shakeX || shakeY) c.translate(shakeX, shakeY);
    c.save();
    c.translate(view.x, view.y); c.scale(view.scale, view.scale);
    c.drawImage(this.assets.arena, 0, 0, logicalArena.width, logicalArena.height);
    if (this.shadows) for (const f of [s.player, s.worker]) {
      c.save(); c.translate(f.x, 823); c.scale(1, .19);
      const shadow = c.createRadialGradient(0, 0, 5, 0, 0, 145);
      shadow.addColorStop(0, '#160e22b8'); shadow.addColorStop(1, '#160e2200');
      c.fillStyle = shadow; c.globalAlpha = Math.max(.3, 1 - f.y / 300); c.beginPath(); c.arc(0, 0, 145, 0, Math.PI * 2); c.fill(); c.restore();
    }
    if (s.phase === 'fighting') this.workerCue(s);
    const flight = s.transfer ? { victim: s.transfer.victim, progress: s.transfer.time / s.transfer.duration } : null;
    const rise = s.getup.state?.phase === 'getup' ? s.getup.state.progress : undefined;
    const pair: [Fighter, boolean][] = flight?.victim === 'worker' ? [[s.player, false], [s.worker, true]] : [[s.worker, true], [s.player, false]];
    for (const [f, worker] of pair) {
      const progress = flight && flight.victim === (worker ? 'worker' : 'player') ? flight.progress : undefined;
      this.fighter(f, worker, s.time, s.ending, worker && s.brain.stageTime > 0, progress, worker ? undefined : rise);
    }
    if (s.phase === 'fighting') { this.guard(s.worker); this.guard(s.player); }
    const glow = c.createRadialGradient(1295, 145, 10, 1295, 145, 160);
    glow.addColorStop(0, '#ffbc6c15'); glow.addColorStop(1, '#ffbc6c00');
    c.fillStyle = glow; c.fillRect(1120, 0, 350, 330);
    c.save(); c.globalAlpha = .24;
    for (let i = 0; i < 22; i++) {
      const x = 850 + (i * 113 + s.time * (5 + i % 4)) % 600;
      const y = 190 + (i * 79 - s.time * 8) % 500;
      c.fillStyle = '#ffd1a4'; c.fillRect(x, y, 1.5, 1.5);
    }
    c.restore();
    for (const p of this.particles) {
      c.globalAlpha = p.life / p.max; c.fillStyle = p.color;
      c.fillRect(p.x, p.y, p.size * 2, p.size); c.globalAlpha = 1;
    }
    c.textAlign = 'center'; c.font = 'bold italic 24px Arial'; c.lineWidth = 4;
    for (const tag of this.tags) { c.globalAlpha = Math.min(1, tag.life * 4); c.strokeStyle = '#301c2a'; c.strokeText(tag.text, tag.x, tag.y); c.fillStyle = tag.color; c.fillText(tag.text, tag.x, tag.y); }
    c.globalAlpha = 1;
    c.restore();
    const vignette = c.createRadialGradient(800, 430, 340, 800, 430, 1000);
    vignette.addColorStop(0, '#100d1900'); vignette.addColorStop(1, '#160f2266'); c.fillStyle = vignette; c.fillRect(0, 0, logicalArena.width, logicalArena.height);
    if (this.flash > 0 && !this.reducedMotion) { c.fillStyle = `rgba(255,195,145,${this.flash * .8})`; c.fillRect(0, 0, logicalArena.width, logicalArena.height); }
    if (showBoxes) {
      c.save(); c.translate(shakeX, shakeY); c.translate(view.x, view.y); c.scale(view.scale, view.scale);
      this.boxes(s); c.restore();
    }
    c.restore();
  }
}

export class FightAudio {
  private context: AudioContext | undefined;
  private enabled = false;
  async toggle(): Promise<boolean> {
    if (!this.context) this.context = new AudioContext();
    await this.context.resume(); this.enabled = !this.enabled; return this.enabled;
  }
  /** Applies the shared sound setting without waiting for a user gesture. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) { this.stop(); return; }
    if (!this.context) this.context = new AudioContext();
    void this.context.resume().catch(() => undefined);
  }
  stop(): void { void this.context?.suspend().catch(() => undefined); }
  resume(): void { if (this.enabled) void this.context?.resume().catch(() => undefined); }
  dispose(): void {
    const context = this.context;
    this.context = undefined;
    this.enabled = false;
    if (context) void context.close().catch(() => undefined);
  }
  event(event: FightEvent): void {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    const baseline = baselinePreset.voice(resolveEventSound(event));
    renderVoice(this.context, this.context.destination, baseline, this.context.currentTime);
  }
}
