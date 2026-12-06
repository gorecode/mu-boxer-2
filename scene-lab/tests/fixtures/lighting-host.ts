import { createLightingLab, type LightingLab, type LabStats } from '../../src/lighting-lab/lab.ts';
import { shaderSources } from '../../src/lighting-lab/gl.ts';

const host = document.getElementById('host-root')!;
const log = document.getElementById('host-log')!;
const params = new URLSearchParams(location.search);
const broken = { ...shaderSources, fragment: shaderSources.fragment.replace('vec3 lighting(vec3 p, vec3 n, float strength, float wrap)', 'vec3 lightingBroken(vec3 p, vec3 n, float strength, float wrap)') };
let lab: LightingLab | undefined;
let lastStats: LabStats | undefined;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}
function mount(): void {
  close();
  host.replaceChildren();
  for (const id of ['baseline', 'lit', 'lit-overlay']) {
    const canvas = document.createElement('canvas');
    canvas.id = id; canvas.width = 1600; canvas.height = 900;
    host.append(canvas);
  }
  lab = createLightingLab({
    root: host, autoplay: params.get('autoplay') !== '0', reducedMotion: params.get('reduced') === '1',
    scenario: params.get('scenario') ?? undefined,
    shaders: params.get('shader') === 'broken' ? broken : undefined,
    light: { preset: params.get('light') === 'off' ? 'off' : params.get('light') === 'strong' ? 'strong' : 'moderate' },
  });
  lab.load().catch(() => undefined);
  note('mounted');
}
function close(): void {
  lab?.dispose();
  lastStats = lab?.stats();
  lab = undefined;
  note('closed');
}
const api = {
  mount,
  close,
  stats: (): LabStats | undefined => lab?.stats() ?? lastStats,
  lab: (): LightingLab | undefined => lab,
  gl: (): WebGL2RenderingContext | null => host.querySelector<HTMLCanvasElement>('#lit')?.getContext('webgl2') ?? null,
};
(window as unknown as { lightingHost: typeof api }).lightingHost = api;
document.getElementById('host-mount')!.addEventListener('click', mount);
document.getElementById('host-close')!.addEventListener('click', close);
if (params.get('auto') !== '0') mount();
