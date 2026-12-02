import { existsSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Rule } from 'eslint';

/**
 * Executable import boundaries for scene-lab.
 *
 * The map below classifies the current sources explicitly. Mixed directories
 * (`fight`, `game`, `sound-lab`, the root) list every file; uniform directories
 * use a prefix. Any new file in a mixed directory fails `npm run lint` until it
 * is classified here. See `docs/ARCHITECTURE.md` for the layer contract.
 */
export type Layer = 'core' | 'shared' | 'presentation' | 'dev' | 'entry' | 'node-tool' | 'perf' | 'test';

const SCENE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SOURCE_ROOT = path.join(SCENE_ROOT, 'src');

const FILES: Readonly<Record<string, Layer>> = {
  // Pure simulation, data and codecs: no React, DOM, browser adapters, DEV or tests.
  'fight/boxer-animation.ts': 'core',
  'fight/commands.ts': 'core',
  'fight/difficulty.ts': 'core',
  'fight/geometry.ts': 'core',
  'fight/history.ts': 'core',
  'fight/lessons.ts': 'core',
  'fight/model.ts': 'core',
  'fight/session.ts': 'core',
  'fight/time.ts': 'core',
  'fight/control-input.ts': 'core',
  'fight/combat-data.ts': 'core',
  'fight/combat-data.json': 'core',
  'fight/legacy-input.ts': 'core',
  'fight/training-controls.ts': 'core',
  'fight/state.ts': 'core',
  'fight/types.ts': 'core',
  'fight/context.ts': 'core',
  'fight/fighter.ts': 'core',
  'fight/contacts.ts': 'core',
  'fight/player-controller.ts': 'core',
  'fight/round.ts': 'core',
  'fight/worker-brain.ts': 'core',
  'fight/math.ts': 'core',
  'fight/components/motion.ts': 'core',
  'fight/components/action.ts': 'core',
  'fight/components/defense.ts': 'core',
  'fight/components/reaction.ts': 'core',
  'fight/components/vitality.ts': 'core',
  'fight/move-guide.ts': 'core',
  'fight/move-preview.ts': 'core',
  'fight/scene-preview.ts': 'core',
  'fight/moves.ts': 'core',
  'fight/profile.ts': 'core',
  'fight/replay.ts': 'core',
  'fight/result.ts': 'core',
  'fight/snapshot.ts': 'core',
  'game/flow.ts': 'core',
  'game/legacy.ts': 'core',
  'game/route.ts': 'core',
  'game/settings.ts': 'core',

  // Pure runtime helper that lives beside a DEV tool and is used by the game.
  'sound-lab/synth.ts': 'shared',

  // Browser presentation: rendering, UI, input, audio adapters and story.
  'fight/app.ts': 'presentation',
  'fight/camera.ts': 'presentation',
  'fight/device-input.ts': 'presentation',
  'fight/guide.ts': 'presentation',
  'fight/guide-frame.ts': 'presentation',
  'fight/pad-input.ts': 'presentation',
  'fight/render.ts': 'presentation',
  'fight/shell.ts': 'presentation',
  'fight/sprite.ts': 'core',
  'fight/worker-hint.ts': 'presentation',
  'game/app.tsx': 'presentation',
  'game/cutscene-adapter.ts': 'presentation',
  'game/cutscene-hold.ts': 'presentation',
  'game/cutscene-screen.tsx': 'presentation',
  'game/dev-grid.ts': 'presentation',
  'game/dev-tools.ts': 'presentation',
  'game/fight-screen.tsx': 'presentation',
  'game/fullscreen.ts': 'presentation',
  'game/menu-nav.ts': 'presentation',
  'game/settings-screen.tsx': 'presentation',
  'game/settings-react.ts': 'presentation',
  'game/settings-store.ts': 'presentation',
  'sound-lab/engine.ts': 'presentation',
  'sound-lab/fight-trace.ts': 'presentation',
  'sound-lab/render-offline.ts': 'presentation',
  'sound-lab/scenarios.ts': 'presentation',
  'animator-scene.ts': 'presentation',
  'audio.ts': 'presentation',
  'bandit-scene.ts': 'presentation',
  'epilogue-scene.ts': 'presentation',
  'film.ts': 'presentation',
  'gsap-camera.ts': 'presentation',
  'gsap-scene.ts': 'presentation',
  'intro-scene.ts': 'presentation',
  'moo.ts': 'presentation',
  'observable-timeline.ts': 'presentation',
  'prologue-scene.ts': 'presentation',
  'queue-scene.ts': 'presentation',
  'scene.ts': 'presentation',
  'scenes.ts': 'presentation',
  'service-scene.ts': 'presentation',
  'slider-scene.ts': 'presentation',
  'speech.ts': 'presentation',
  'timeline.ts': 'presentation',
  'worker-scene.ts': 'presentation',

  // DEV pages and the browser-only parts of their tools.
  'fight/practice.ts': 'dev',
  'fight/training.ts': 'dev',
  'animation-viewer/catalog.ts': 'dev',
  'animation-viewer/player.ts': 'dev',
  'animation-viewer/scenarios.ts': 'dev',
  'animation-viewer/url.ts': 'dev',
  'camera-lab/scenarios.ts': 'dev',
  'getup-lab/scenarios.ts': 'dev',
  'lighting-lab/gl.ts': 'dev',
  'lighting-lab/lab.ts': 'dev',
  'lighting-lab/lights.ts': 'dev',
  'lighting-lab/normal-map.ts': 'dev',
  'lighting-lab/scenarios.ts': 'dev',
  'lighting-lab/world.ts': 'dev',
  'experiments/layers/app.tsx': 'dev',
  'experiments/layers/motion.ts': 'dev',
  'experiments/layers/store.ts': 'dev',

  // Node-only tooling inside src.
  'sound-lab/record-fight-trace.ts': 'node-tool',
  'sound-lab/render-ab-wav.ts': 'node-tool',

  // Page bootstraps. They may import anything below them; nothing imports them.
  'animation-viewer/main.ts': 'entry',
  'camera-lab/main.ts': 'entry',
  'experiments/layers/main.tsx': 'entry',
  'fight/main.ts': 'entry',
  'game/main.tsx': 'entry',
  'getup-lab/main.ts': 'entry',
  'lighting-lab/main.ts': 'entry',
  'main.tsx': 'entry',
  'practice/main.ts': 'entry',
  'replay/main.ts': 'entry',
  'sound-lab/main.ts': 'entry',
};

const PREFIXES: ReadonlyArray<readonly [string, Layer]> = [
  ['player/', 'presentation'],
  ['input/', 'presentation'],
  ['i18n/', 'presentation'],
  ['animation-viewer/', 'dev'],
  ['lab-shell/', 'dev'],
  ['camera-lab/', 'dev'],
  ['getup-lab/', 'dev'],
  ['lab-common/', 'dev'],
  ['lighting-lab/', 'dev'],
  ['replay/', 'dev'],
  ['experiments/layers/', 'dev'],
];

export function classifySource(relativePath: string): Layer | undefined {
  const normalized = relativePath.split(path.sep).join('/');
  const exact = FILES[normalized];
  if (exact) return exact;
  for (const [prefix, layer] of PREFIXES) {
    if (normalized.startsWith(prefix)) return layer;
  }
  return undefined;
}

const ALLOWED: Readonly<Record<Layer, ReadonlySet<Layer>>> = {
  core: new Set(['core']),
  shared: new Set(['core', 'shared']),
  presentation: new Set(['core', 'shared', 'presentation']),
  dev: new Set(['core', 'shared', 'presentation', 'dev', 'perf']),
  entry: new Set(['core', 'shared', 'presentation', 'dev']),
  'node-tool': new Set(['core', 'shared', 'node-tool']),
  perf: new Set(['core', 'shared', 'perf']),
  test: new Set(['core', 'shared', 'presentation', 'dev', 'entry', 'node-tool', 'perf', 'test']),
};

/** Reviewed pure packages a core/shared module may import. Keep empty unless truly pure. */
const CORE_PACKAGES: readonly string[] = [];

const NO_HOST_GLOBALS: ReadonlySet<Layer> = new Set(['core']);
const NO_PACKAGES: ReadonlySet<Layer> = new Set(['core', 'shared']);
const ASSET_LAYERS: ReadonlySet<Layer> = new Set(['presentation', 'dev', 'entry']);
const NODE_LAYERS: ReadonlySet<Layer> = new Set(['node-tool', 'perf']);
const EXEMPT_DYNAMIC_LAYERS: ReadonlySet<Layer> = new Set(['node-tool', 'perf']);
const CORE_INTERNAL = new Set(['fight/context.ts', 'fight/fighter.ts', 'fight/contacts.ts', 'fight/player-controller.ts',
  'fight/worker-brain.ts', 'fight/round.ts', 'fight/training-controls.ts', 'fight/legacy-input.ts',
  'fight/components/motion.ts', 'fight/components/action.ts', 'fight/components/defense.ts',
  'fight/components/reaction.ts', 'fight/components/vitality.ts']);

const NODE_BUILTINS = new Set(builtinModules);

const BROWSER_GLOBALS = new Set([
  'document', 'window', 'self', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
  'fetch', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'performance', 'globalThis',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask',
  'AudioContext', 'OfflineAudioContext', 'BaseAudioContext', 'AudioBuffer',
  'HTMLElement', 'HTMLCanvasElement', 'HTMLImageElement', 'HTMLVideoElement', 'HTMLAudioElement',
  'Image', 'WebSocket', 'Worker', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver',
  'getComputedStyle', 'matchMedia',
]);

const ASSET_EXTENSIONS = new Set([
  '.css', '.html', '.json', '.webp', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.mp4', '.wav', '.mp3', '.woff', '.woff2', '.ttf',
]);

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

function relativeInside(root: string, file: string): string | null {
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return toPosix(relative);
}

function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true;
  return NODE_BUILTINS.has(specifier.split('/')[0]!);
}

function isBareSpecifier(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('/');
}

function isAssetSpecifier(specifier: string): boolean {
  if (/\?(raw|url|inline)\b/.test(specifier)) return true;
  const clean = specifier.split('?')[0]!.split('#')[0]!;
  return ASSET_EXTENSIONS.has(path.posix.extname(clean).toLowerCase());
}

function resolveFile(base: string): string | null {
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function classifyRepoFile(file: string): Layer | undefined {
  const relative = toPosix(path.relative(SCENE_ROOT, file));
  if (relative.startsWith('src/')) return classifySource(relative.slice('src/'.length));
  if (relative.startsWith('tests/')) return 'test';
  if (relative.startsWith('scripts/perf/')) return 'perf';
  if (relative.startsWith('scripts/')) return 'node-tool';
  return undefined;
}

function allowedList(layer: Layer): string {
  return [...ALLOWED[layer]].join(', ');
}

interface ArchitectureOptions {
  sourceRoot?: string;
}

interface CheckedNode {
  source?: { value?: unknown; type?: string; quasis?: Array<{ value: { cooked?: string | null } }>; expressions?: unknown[] };
}

export const architecturePlugin = {
  meta: { name: 'architecture' },
  rules: {
    imports: {
      meta: {
        type: 'problem' as const,
        docs: { description: 'Enforce scene-lab layer boundaries and pure core imports.' },
        schema: [{
          type: 'object',
          properties: { sourceRoot: { type: 'string' } },
          additionalProperties: false,
        }],
        messages: {
          unknownFile: "Unclassified source file '{{file}}'. Add it to the layer map in eslint/architecture.ts and document the layer in docs/ARCHITECTURE.md.",
          unknownTarget: "Import resolves to unclassified source '{{target}}'. Add it to the layer map in eslint/architecture.ts.",
          layer: "'{{importer}}' ({{importerLayer}}) must not import '{{target}}' ({{targetLayer}}). Allowed targets: {{allowed}}. See docs/ARCHITECTURE.md.",
          entryAsLibrary: "Entry module '{{target}}' cannot be imported as a library. Move shared code below the entry layer.",
          packageInCore: "Module '{{importerLayer}}' '{{file}}' must not import package '{{name}}'. Add a reviewed pure dependency to CORE_PACKAGES or move the code to a browser layer.",
          nodeBuiltin: "Layer '{{importerLayer}}' must not import Node built-in '{{name}}'.",
          asset: "Layer '{{importerLayer}}' must not import asset '{{specifier}}'.",
          unresolved: "Cannot resolve import '{{specifier}}' to a source file.",
          dynamicUnresolved: "Dynamic import in '{{importerLayer}}' must be a static literal so its boundary can be checked.",
          externalSource: "Import '{{specifier}}' resolves outside src to unregistered source '{{target}}'.",
          browserGlobal: "Pure '{{importerLayer}}' module must not use browser/runtime global '{{name}}'.",
          coreInternal: "'{{target}}' is internal to the simulation. Use FightSession, its readonly view and explicit operations.",
        },
      },
      create(context: Rule.RuleContext) {
        const filename = context.filename;
        if (!path.isAbsolute(filename)) return {};

        const options = context.options[0] as ArchitectureOptions | undefined;
        const sourceRoot = path.resolve(options?.sourceRoot ?? DEFAULT_SOURCE_ROOT);
        const file = relativeInside(sourceRoot, filename);

        function report(node: unknown, messageId: string, data: Record<string, string>): void {
          context.report({ node: node as never, messageId: messageId as never, data });
        }

        if (!file) return {};
        const sourceFile: string = file;

        const importer = classifySource(file);
        if (!importer) {
          return {
            Program(node: unknown) {
              report(node, 'unknownFile', { file: sourceFile });
            },
          };
        }

        function checkTarget(node: unknown, targetLayer: Layer, target: string): void {
          if (importer !== 'core' && importer !== 'test' && CORE_INTERNAL.has(target)) {
            report(node, 'coreInternal', { target });
            return;
          }
          if (targetLayer === 'entry') {
            report(node, 'entryAsLibrary', { target });
            return;
          }
          if (!ALLOWED[importer!].has(targetLayer)) {
            report(node, 'layer', {
              importer: sourceFile,
              importerLayer: importer!,
              target,
              targetLayer,
              allowed: allowedList(importer!),
            });
          }
        }

        function checkSpecifier(node: unknown, specifier: string): void {
          if (isNodeBuiltin(specifier)) {
            if (!NODE_LAYERS.has(importer!)) {
              report(node, 'nodeBuiltin', { importerLayer: importer!, name: specifier });
            }
            return;
          }

          const dataPath = specifier.endsWith('.json') && !isBareSpecifier(specifier)
            ? relativeInside(sourceRoot, path.resolve(path.dirname(filename), specifier)) : null;
          if (dataPath && classifySource(dataPath) === 'core') {
            if (!existsSync(path.resolve(sourceRoot, dataPath))) report(node, 'unresolved', { specifier });
            else checkTarget(node, 'core', dataPath);
            return;
          }
          if (isAssetSpecifier(specifier)) {
            if (!ASSET_LAYERS.has(importer!)) {
              report(node, 'asset', { importerLayer: importer!, specifier });
            }
            return;
          }

          if (isBareSpecifier(specifier)) {
            if (NO_PACKAGES.has(importer!) && !CORE_PACKAGES.some(packageName => specifier === packageName || specifier.startsWith(`${packageName}/`))) {
              report(node, 'packageInCore', { importerLayer: importer!, file: sourceFile, name: specifier });
            }
            return;
          }

          const clean = specifier.split('?')[0]!.split('#')[0]!;
          const base = clean.startsWith('/src/')
            ? path.join(SCENE_ROOT, clean)
            : path.resolve(path.dirname(filename), clean);
          const resolved = resolveFile(base);

          if (!resolved) {
            if (relativeInside(sourceRoot, base)) {
              report(node, 'unresolved', { specifier });
              return;
            }
            const targetLayer = classifyRepoFile(base);
            if (!targetLayer) {
              report(node, 'externalSource', { specifier, target: toPosix(path.relative(SCENE_ROOT, base)) });
              return;
            }
            checkTarget(node, targetLayer, toPosix(path.relative(SCENE_ROOT, base)));
            return;
          }

          const target = relativeInside(sourceRoot, resolved);
          if (!target) {
            const targetLayer = classifyRepoFile(resolved);
            if (!targetLayer) {
              report(node, 'externalSource', { specifier, target: toPosix(path.relative(SCENE_ROOT, resolved)) });
              return;
            }
            checkTarget(node, targetLayer, toPosix(path.relative(SCENE_ROOT, resolved)));
            return;
          }

          const targetLayer = classifySource(target);
          if (!targetLayer) {
            report(node, 'unknownTarget', { target });
            return;
          }
          checkTarget(node, targetLayer, target);
        }

        function literalSpecifier(node: CheckedNode): string | null {
          const source = node.source;
          if (!source) return null;
          if (source.type === 'Literal' && typeof source.value === 'string') return source.value;
          if (source.type === 'TemplateLiteral' && source.expressions?.length === 0) {
            return source.quasis?.[0]?.value.cooked ?? null;
          }
          return null;
        }

        return {
          Program() {
            if (!NO_HOST_GLOBALS.has(importer!)) return;
            const scopeManager = context.sourceCode.scopeManager;
            for (const scope of scopeManager.scopes) {
              for (const reference of scope.references) {
                const name = reference.identifier.name;
                if (!BROWSER_GLOBALS.has(name)) continue;
                const resolved = reference.resolved;
                const isGlobal = !resolved || (resolved.scope.type === 'global' && resolved.defs.length === 0);
                if (isGlobal) report(reference.identifier, 'browserGlobal', { importerLayer: importer!, name });
              }
            }
          },
          ImportDeclaration(node: CheckedNode) {
            const specifier = literalSpecifier(node);
            if (specifier !== null) checkSpecifier(node, specifier);
          },
          ExportNamedDeclaration(node: CheckedNode) {
            const specifier = literalSpecifier(node);
            if (specifier !== null) checkSpecifier(node, specifier);
          },
          ExportAllDeclaration(node: CheckedNode) {
            const specifier = literalSpecifier(node);
            if (specifier !== null) checkSpecifier(node, specifier);
          },
          ImportExpression(node: CheckedNode) {
            const specifier = literalSpecifier(node);
            if (specifier !== null) {
              checkSpecifier(node, specifier);
            } else if (!EXEMPT_DYNAMIC_LAYERS.has(importer!)) {
              report(node, 'dynamicUnresolved', { importerLayer: importer! });
            }
          },
        };
      },
    },
  },
};

export default architecturePlugin;
