import { readFileSync } from 'node:fs';

const moduleId = './render-offline.ts';

export async function run(): Promise<unknown> {
  const offline = await import(/* @vite-ignore */ moduleId);
  return { offline, readFileSync };
}
