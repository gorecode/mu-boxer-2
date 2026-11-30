export async function load(): Promise<unknown> {
  const target = './render.ts';
  const literal = await import('./render.ts');
  const dynamic = await import(target);
  return { literal, dynamic };
}
