import type { Assets } from '../fight/render.ts';
import { spriteMatrix, type SpriteCategory, type SpriteDraw } from '../fight/sprite.ts';
import { spriteCategories } from '../fight/sprite-sets.ts';
import type { NormalMap } from './normal-map.ts';
import { MAX_POINT_LIGHTS, SPRITE_WRAP, type ResolvedLights } from './lights.ts';
import { ARENA, BLEND, DEPTH_PER_PX, FIGHTER_DEPTH } from './world.ts';

export type DebugView = 'color' | 'light' | 'mask' | 'normal';
export type GlStatus = 'ok' | 'lost' | 'error' | 'unavailable';
export interface ShadowSpec { x: number; alpha: number }
export interface LitFrame {
  plate: HTMLImageElement | HTMLCanvasElement;
  sprites: SpriteDraw[];
  shadows: ShadowSpec[];
  lights: ResolvedLights;
  shake: { x: number; y: number };
  debug: DebugView;
  fighters: boolean;
}
export interface GlStats {
  status: GlStatus; message: string; renderer: string;
  /** Live GL objects: leaks show up as growing counts across restarts and restores. */
  textures: number; programs: number; buffers: number;
  created: { textures: number; programs: number; buffers: number };
  lost: number; restored: number; draws: number;
  /** Context event listeners still attached. */
  listeners: number;
}
export interface ShaderSources { vertex: string; fragment: string }

export const shaderSources: ShaderSources = {
  vertex: `#version 300 es
layout(location = 0) in vec2 a_corner;
uniform mat3 u_matrix;
uniform vec2 u_size;
uniform vec2 u_shake;
out vec2 v_uv;
out vec2 v_world;
void main() {
  vec3 world = u_matrix * vec3(a_corner * u_size, 1.0);
  v_world = world.xy;
  v_uv = a_corner;
  vec2 screen = world.xy + u_shake;
  gl_Position = vec4(screen.x / ${ARENA.width / 2}.0 - 1.0, 1.0 - screen.y / ${ARENA.height / 2}.0, 0.0, 1.0);
}`,
  fragment: `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
in vec2 v_world;
out vec4 fragColor;
uniform sampler2D u_albedo;
uniform sampler2D u_normal;
uniform int u_layer;
uniform int u_debug;
uniform float u_mirror;
uniform float u_alpha;
uniform float u_hurt;
uniform float u_depth;
uniform vec3 u_ambient;
uniform float u_minLight;
uniform float u_maxLight;
uniform float u_normalStrength;
uniform int u_pointCount;
uniform vec3 u_pointPos[${MAX_POINT_LIGHTS}];
uniform vec4 u_pointParams[${MAX_POINT_LIGHTS}];
uniform vec3 u_pointColor[${MAX_POINT_LIGHTS}];
uniform vec3 u_dirDir;
uniform vec3 u_dirColor;
uniform vec3 u_shadow[2];

const float GROUND = ${ARENA.ground}.0;
const float WALL_BASE = ${ARENA.wallBase}.0;
const float BLEND = ${BLEND}.0;
const float DEPTH_PER_PX = ${DEPTH_PER_PX};
const float WRAP = ${SPRITE_WRAP};

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 linearToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float windowLight(float r) {
  float q = clamp(r, 0.0, 1.0);
  float s = 1.0 - q * q;
  return s * s;
}
// Half-lambert wrap: WRAP for sprites, none for the arena.
float diffuse(vec3 n, vec3 l, float wrap) {
  return clamp((dot(n, l) + wrap) / (1.0 + wrap), 0.0, 1.0);
}
// Linear-light factor in world px: x right, y up from the floor, z towards the camera.
vec3 lighting(vec3 p, vec3 n, float strength, float wrap) {
  vec3 nd = normalize(mix(vec3(0.0, 0.0, 1.0), n, strength));
  vec3 light = u_ambient + u_dirColor * diffuse(nd, u_dirDir, wrap);
  for (int i = 0; i < ${MAX_POINT_LIGHTS}; i++) {
    if (i >= u_pointCount) break;
    vec3 toLight = u_pointPos[i] - p;
    float dist = length(toLight);
    float att = u_pointParams[i].x * windowLight(dist / u_pointParams[i].y);
    light += u_pointColor[i] * (att * diffuse(nd, toLight / max(dist, 1e-4), wrap));
  }
  return clamp(light, vec3(u_minLight), vec3(u_maxLight));
}

void main() {
  if (u_layer == 0) {
    vec3 albedo = texture(u_albedo, v_uv).rgb;
    float t = smoothstep(WALL_BASE - BLEND, WALL_BASE + BLEND, v_world.y);
    vec3 p = mix(vec3(v_world.x, WALL_BASE - v_world.y, 0.0), vec3(v_world.x, 0.0, (v_world.y - WALL_BASE) * DEPTH_PER_PX), t);
    vec3 n = normalize(mix(vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0), t));
    vec3 light = lighting(p, n, 1.0, 0.0);
    // The light view shows the linear factor itself: more contrast than its sRGB encoding.
    vec3 color = u_debug == 1 ? light : linearToSrgb(srgbToLinear(albedo) * light);
    if (u_debug == 0) {
      // Blob shadows of the Canvas 2D renderer, composited in the same order.
      for (int i = 0; i < 2; i++) {
        float r = length(vec2(v_world.x - u_shadow[i].x, (v_world.y - ${ARENA.shadowY}.0) / ${ARENA.shadowSquash}));
        float a = 0.7216 * (1.0 - clamp((r - 5.0) / 140.0, 0.0, 1.0)) * u_shadow[i].z;
        color = vec3(22.0, 14.0, 34.0) / 255.0 * a + color * (1.0 - a);
      }
    }
    fragColor = vec4(color, 1.0);
    return;
  }
  // Textures are uploaded premultiplied; straight albedo is recovered only for the colour filters.
  vec4 tex = texture(u_albedo, v_uv);
  float a = tex.a * u_alpha;
  vec3 albedo = tex.a > 0.0 ? tex.rgb / tex.a : vec3(0.0);
  if (u_hurt > 0.5) {
    const mat3 sepia = mat3(0.393, 0.349, 0.272, 0.769, 0.686, 0.534, 0.189, 0.168, 0.131);
    vec3 bright = clamp(albedo * 1.45, 0.0, 1.0);
    albedo = mix(bright, sepia * bright, 0.22);
  }
  vec2 nxy = texture(u_normal, v_uv).rg * 2.0 - 1.0;
  vec3 nSrc = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
  vec3 n = normalize(vec3(u_mirror * nSrc.x, -nSrc.y, nSrc.z));
  vec3 light = lighting(vec3(v_world.x, GROUND - v_world.y, u_depth), n, u_normalStrength, WRAP);
  if (u_debug == 2) { fragColor = vec4(a, a, a, a); return; }
  // World-space normals of the drawings, for the method illustration.
  if (u_debug == 3) { fragColor = vec4((n * 0.5 + 0.5) * a, a); return; }
  vec3 color = u_debug == 1 ? light : linearToSrgb(srgbToLinear(albedo) * light);
  fragColor = vec4(color * a, a);
}`,
};

/** `.frame` background of the pages: the strip left bare by the camera shake shows the same colour as the Canvas 2D baseline. */
const FRAME_BACKGROUND = [46, 32, 41] as const;
export type NormalMaps = Record<string, NormalMap>;
export const spriteKey = (category: SpriteCategory, index: number): string => `${category}:${index}`;
const uniformNames = ['u_matrix', 'u_size', 'u_shake', 'u_albedo', 'u_normal', 'u_layer', 'u_debug', 'u_mirror', 'u_alpha', 'u_hurt', 'u_depth', 'u_ambient',
  'u_minLight', 'u_maxLight', 'u_normalStrength', 'u_pointCount', 'u_pointPos', 'u_pointParams', 'u_pointColor', 'u_dirDir', 'u_dirColor', 'u_shadow'];

/** Isolated WebGL2 pipeline: one program, one quad, textures uploaded once per context. */
export class LitRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private flat: WebGLTexture | null = null;
  private uploadedPlate?: LitFrame['plate'];
  private arenaTexture: WebGLTexture | null = null;
  private textures: WebGLTexture[] = [];
  private albedo = new Map<string, WebGLTexture>();
  private normals = new Map<string, WebGLTexture>();
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly controller = new AbortController();
  private readonly sources: ShaderSources;
  private readonly assets: Assets;
  private readonly normalMaps: NormalMaps;
  private readonly scratch = new Float32Array(9);
  private status: GlStatus = 'unavailable';
  private message = 'WebGL2 ещё не создан.';
  private renderer = '';
  private created = { textures: 0, programs: 0, buffers: 0 };
  private lostCount = 0;
  private restoredCount = 0;
  private draws = 0;
  private listenerCount = 0;
  private disposed = false;
  readonly canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement, assets: Assets, normalMaps: NormalMaps, sources: ShaderSources = shaderSources) {
    this.canvas = canvas; this.assets = assets; this.normalMaps = normalMaps; this.sources = sources;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) { this.message = 'WebGL2 недоступен: показан только Canvas 2D baseline.'; return; }
    this.gl = gl;
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    this.renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    this.controller.signal.addEventListener('abort', () => { this.listenerCount = 0; });
    this.listenerCount = 2;
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      if (this.disposed) return;
      this.lostCount++; this.forget();
      this.status = 'lost'; this.message = 'Контекст WebGL потерян: baseline работает, свет восстановится автоматически.';
    }, { signal: this.controller.signal });
    canvas.addEventListener('webglcontextrestored', () => {
      if (this.disposed) return;
      this.restoredCount++; this.init();
    }, { signal: this.controller.signal });
    this.init();
  }

  get state(): GlStats {
    return {
      status: this.status, message: this.message, renderer: this.renderer,
      textures: this.textures.length, programs: this.program ? 1 : 0, buffers: this.buffer ? 1 : 0,
      created: { ...this.created }, lost: this.lostCount, restored: this.restoredCount, draws: this.draws, listeners: this.listenerCount,
    };
  }
  private uniform(name: string): WebGLUniformLocation | null {
    return this.uniforms.get(name) ?? null;
  }
  /** Drops JS references; a lost context has already invalidated the objects. */
  private forget(): void {
    this.program = null; this.buffer = null; this.flat = null; this.arenaTexture = null; this.uploadedPlate = undefined;
    this.textures = []; this.albedo.clear(); this.normals.clear(); this.uniforms.clear();
  }
  private init(): void {
    const gl = this.gl!;
    this.forget();
    try {
      this.program = this.build(gl);
    } catch (error) {
      this.status = 'error'; this.message = `Шейдер света не собрался: ${error instanceof Error ? error.message : String(error)} Показан Canvas 2D baseline.`;
      this.forget();
      return;
    }
    this.status = 'ok'; this.message = 'WebGL2 работает.';
    try { this.upload(gl); } catch (error) {
      this.status = 'error'; this.message = `Ресурсы WebGL не создались: ${error instanceof Error ? error.message : String(error)} Показан Canvas 2D baseline.`;
      for (const texture of this.textures) gl.deleteTexture(texture);
      if (this.buffer) gl.deleteBuffer(this.buffer);
      if (this.program) gl.deleteProgram(this.program);
      this.forget();
    }
  }
  private upload(gl: WebGL2RenderingContext): void {
    this.buffer = gl.createBuffer();
    this.created.buffers++;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.arenaTexture = this.texture(gl, this.assets.arena, true);
    this.uploadedPlate = this.assets.arena;
    this.flat = this.texture(gl, { width: 1, height: 1, data: new Uint8Array([128, 128]) });
    for (const category of spriteCategories) {
      this.assets[category].forEach((image, index) => {
        const key = spriteKey(category, index);
        this.albedo.set(key, this.texture(gl, image, true));
        const map = this.normalMaps[key];
        if (map) this.normals.set(key, this.texture(gl, map));
      });
    }
    gl.enable(gl.BLEND);
    gl.clearColor(FRAME_BACKGROUND[0] / 255, FRAME_BACKGROUND[1] / 255, FRAME_BACKGROUND[2] / 255, 1);
  }
  private build(gl: WebGL2RenderingContext): WebGLProgram {
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader); gl.deleteShader(shader);
        throw new Error(log ?? 'ошибка компиляции');
      }
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, this.sources.vertex), fragment = compile(gl.FRAGMENT_SHADER, this.sources.fragment);
    const program = gl.createProgram()!;
    this.created.programs++;
    gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    gl.deleteShader(vertex); gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program); gl.deleteProgram(program);
      throw new Error(log ?? 'ошибка линковки');
    }
    this.uniforms.clear();
    for (const name of uniformNames) this.uniforms.set(name, gl.getUniformLocation(program, name));
    return program;
  }
  private texture(gl: WebGL2RenderingContext, source: TexImageSource | NormalMap, premultiply = false): WebGLTexture {
    const texture = gl.createTexture()!;
    this.created.textures++; this.textures.push(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    if ('data' in source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, source.width, source.height, 0, gl.RG, gl.UNSIGNED_BYTE, source.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return texture;
  }
  private setLights(gl: WebGL2RenderingContext, lights: ResolvedLights): void {
    const pos = new Float32Array(MAX_POINT_LIGHTS * 3), params = new Float32Array(MAX_POINT_LIGHTS * 4), color = new Float32Array(MAX_POINT_LIGHTS * 3);
    lights.points.slice(0, MAX_POINT_LIGHTS).forEach((p, i) => {
      pos.set(p.position, i * 3); params.set([p.intensity, p.radius, 0, 0], i * 4); color.set(p.color, i * 3);
    });
    gl.uniform3fv(this.uniform('u_pointPos'), pos); gl.uniform4fv(this.uniform('u_pointParams'), params); gl.uniform3fv(this.uniform('u_pointColor'), color);
    gl.uniform1i(this.uniform('u_pointCount'), Math.min(lights.points.length, MAX_POINT_LIGHTS));
    gl.uniform3fv(this.uniform('u_ambient'), new Float32Array(lights.ambient));
    gl.uniform3fv(this.uniform('u_dirDir'), new Float32Array(lights.direction)); gl.uniform3fv(this.uniform('u_dirColor'), new Float32Array(lights.directionalColor));
    gl.uniform1f(this.uniform('u_minLight'), lights.minLight); gl.uniform1f(this.uniform('u_maxLight'), lights.maxLight); gl.uniform1f(this.uniform('u_normalStrength'), lights.normalStrength);
  }
  /** Arena with shadows, then the fighters in draw order. Returns false when nothing was drawn. */
  draw(frame: LitFrame): boolean {
    const gl = this.gl;
    if (!gl || this.status !== 'ok' || !this.program || gl.isContextLost()) return false;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(this.uniform('u_shake'), frame.shake.x, frame.shake.y);
    gl.uniform1i(this.uniform('u_debug'), frame.debug === 'light' ? 1 : frame.debug === 'mask' ? 2 : frame.debug === 'normal' ? 3 : 0);
    this.setLights(gl, frame.lights);
    // The mask view is coverage only: black background, no arena.
    if (frame.debug === 'mask') { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    else { gl.clearColor(FRAME_BACKGROUND[0] / 255, FRAME_BACKGROUND[1] / 255, FRAME_BACKGROUND[2] / 255, 1); this.drawArena(gl, frame); }
    if (!frame.fighters) return true;
    // Fighters: premultiplied source over premultiplied target.
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(this.uniform('u_layer'), 1);
    gl.uniform1i(this.uniform('u_normal'), 1);
    for (const sprite of frame.sprites) {
      const key = spriteKey(sprite.category, sprite.index), albedo = this.albedo.get(key);
      if (!albedo) continue;
      this.scratch.set(spriteMatrix(sprite));
      gl.uniformMatrix3fv(this.uniform('u_matrix'), false, this.scratch);
      gl.uniform2f(this.uniform('u_size'), sprite.frame.width, sprite.frame.height);
      gl.uniform1f(this.uniform('u_mirror'), Math.sign(sprite.facing * sprite.squash) || 1);
      gl.uniform1f(this.uniform('u_alpha'), sprite.alpha); gl.uniform1f(this.uniform('u_hurt'), sprite.hurt ? 1 : 0); gl.uniform1f(this.uniform('u_depth'), FIGHTER_DEPTH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, albedo);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.normals.get(key) ?? this.flat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      this.draws++;
    }
    return true;
  }
  private drawArena(gl: WebGL2RenderingContext, frame: LitFrame): void {
    const arena = this.assets.arena;
    const shadow = new Float32Array(6);
    frame.shadows.slice(0, 2).forEach((s, i) => { shadow[i * 3] = s.x; shadow[i * 3 + 2] = s.alpha; });
    gl.uniform3fv(this.uniform('u_shadow'), shadow);
    gl.disable(gl.BLEND);
    gl.uniform1i(this.uniform('u_layer'), 0);
    this.scratch.set([ARENA.width / arena.naturalWidth, 0, 0, 0, ARENA.height / arena.naturalHeight, 0, 0, 0, 1]);
    gl.uniformMatrix3fv(this.uniform('u_matrix'), false, this.scratch);
    gl.uniform2f(this.uniform('u_size'), arena.naturalWidth, arena.naturalHeight);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.arenaTexture);
    if (frame.plate !== this.uploadedPlate) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame.plate);
      this.uploadedPlate = frame.plate;
    }
    gl.uniform1i(this.uniform('u_albedo'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.draws++;
  }
  /** Forces the queued GPU work to finish; used only by the frame-time measurement. */
  finish(): void {
    if (!this.gl || this.status !== 'ok') return;
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
  /** Top-down RGBA of the drawing buffer; valid right after `draw`. */
  readPixels(): Uint8Array {
    const gl = this.gl, width = this.canvas.width, height = this.canvas.height;
    const out = new Uint8Array(width * height * 4);
    if (!gl || this.status !== 'ok') return out;
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    const row = width * 4, flip = new Uint8Array(row);
    for (let y = 0; y < height / 2; y++) {
      const top = y * row, bottom = (height - 1 - y) * row;
      flip.set(out.subarray(top, top + row)); out.copyWithin(top, bottom, bottom + row); out.set(flip, bottom);
    }
    return out;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.abort();
    const gl = this.gl;
    this.gl = null;
    this.status = 'unavailable'; this.message = 'WebGL2 закрыт.';
    if (!gl) return;
    if (!gl.isContextLost()) {
      for (const texture of this.textures) gl.deleteTexture(texture);
      if (this.program) gl.deleteProgram(this.program);
      if (this.buffer) gl.deleteBuffer(this.buffer);
    }
    this.forget();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
