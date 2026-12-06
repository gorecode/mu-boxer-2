/**
 * Procedural height hint from the alpha silhouette only: the drawing is treated as an inflated
 * pillow of `radius` world px. Edge pixels face outwards, the interior faces the camera. Luminance,
 * hatching and cloth folds never enter the normal, so inking stays flat and nothing boils between
 * frames beyond what the silhouette itself changes.
 */
export interface NormalMap { width: number; height: number; data: Uint8Array }

const INF = 1e30;
/** Transparent pixels up to this far from the body copy the nearest body normal. */
const DILATE = 3;
/** Squared 1D Euclidean distance transform (Felzenszwalb–Huttenlocher) with the nearest site index; scratch buffers are reused. */
function edt1d(f: Float64Array, d: Float64Array, arg: Int32Array, v: Int32Array, z: Float64Array, n: number, o = 0): void {
  d.fill(INF, o, o + n); arg.fill(-1, o, o + n);
  let first = 0;
  while (first < n && f[o + first] >= INF) first++;
  if (first === n) return;
  let k = 0;
  v[0] = first; z[0] = -Infinity; z[1] = Infinity;
  for (let q = first + 1; q < n; q++) {
    const fq = f[o + q];
    if (fq >= INF) continue;
    const c = fq + q * q;
    let vk = v[k]!, s = (c - (f[o + vk] + vk * vk)) / (2 * q - 2 * vk);
    while (s <= z[k]!) { k--; vk = v[k]!; s = (c - (f[o + vk] + vk * vk)) / (2 * q - 2 * vk); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const vk = v[k]!;
    d[o + q] = (q - vk) * (q - vk) + f[o + vk]!; arg[o + q] = vk;
  }
}
/** Squared distance from every inside pixel to the nearest outside pixel. */
function distanceToEdge(inside: Uint8Array, w: number, h: number): Float64Array {
  const column = new Float64Array(w * h), out = new Float64Array(w * h);
  const f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h)), arg = new Int32Array(Math.max(w, h)), v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = inside[y * w + x] ? INF : 0;
    edt1d(f, d, arg, v, z, h);
    for (let y = 0; y < h; y++) column[y * w + x] = d[y]!;
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = column[row + x]!;
    edt1d(f, d, arg, v, z, w);
    out.set(d.subarray(0, w), row);
  }
  return out;
}

/**
 * RG8 normals (x, y encoded to 0..255; z is recovered in the shader) for an RGBA image.
 * `radius` is in source px, so callers divide the world radius by the frame scale.
 */
export function normalMap(width: number, height: number, rgba: ArrayLike<number>, radius: number): NormalMap {
  if (!(width > 0 && height > 0) || !(radius > 0)) throw new RangeError('Недопустимые размеры карты нормалей.');
  const w = width + 2, h = height + 2, inside = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4 + 3] >= 128) inside[(y + 1) * w + x + 1] = 1;
  const distance = distanceToEdge(inside, w, h);
  const nx = new Float32Array(w * h), ny = new Float32Array(w * h);
  let body = 0;
  for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
    const i = y * w + x;
    if (!inside[i]) continue;
    body++;
    if (distance[i] >= radius * radius) continue;
    const gx = (Math.sqrt(distance[i + 1]!) - Math.sqrt(distance[i - 1]!)) / 2, gy = (Math.sqrt(distance[i + w]!) - Math.sqrt(distance[i - w]!)) / 2;
    const length = Math.hypot(gx, gy), u = 1 - Math.sqrt(distance[i]!) / radius;
    if (length < 1e-6) continue;
    nx[i] = -gx / length * u; ny[i] = -gy / length * u;
  }
  // Transparent pixels up to the filter reach of the rim inherit the nearest body normal (a few dilation
  // passes), so linear filtering never blends an edge normal towards a flat one.
  for (let pass = 0; pass < DILATE && body; pass++) {
    const sx = Float32Array.from(nx), sy = Float32Array.from(ny);
    for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
      const i = y * w + x;
      if (inside[i] || nx[i] !== 0 || ny[i] !== 0) continue;
      const source = [i - 1, i + 1, i - w, i + w].find(j => sx[j] !== 0 || sy[j] !== 0);
      if (source === undefined) continue;
      nx[i] = sx[source]!; ny[i] = sy[source]!;
    }
  }
  const data = new Uint8Array(width * height * 2).fill(128);
  for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
    const i = y * w + x;
    if (!inside[i] && nx[i] === 0 && ny[i] === 0) continue;
    const out = ((y - 1) * width + (x - 1)) * 2;
    data[out] = Math.round((nx[i]! * .5 + .5) * 255); data[out + 1] = Math.round((ny[i]! * .5 + .5) * 255);
  }
  return { width, height, data };
}
