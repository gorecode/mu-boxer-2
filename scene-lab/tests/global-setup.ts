import { resolveBrowserHarness } from '../browser-harness.ts';
import { sceneLabRoot, startBrowserServers } from '../browser-servers.ts';

/** Starts the preview and dev servers before the workers; returns their teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const servers = await startBrowserServers(resolveBrowserHarness(process.env), process.env, sceneLabRoot);
  return () => servers.stop();
}
