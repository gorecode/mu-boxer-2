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
/** Squared 1D Euclidean distance transform (Felzenszwalb–Huttenlocher) with the nearest site index. */
function edt1d(f: Float64Array, d: Float64Array, arg: Int32Array): void {
  const n = f.length;
  d.fill(INF); arg.fill(-1);
  let first = 0;
  while (first < n && f[first] >= INF) first++;
  if (first === n) return;
  const v = new Int32Array(n), z = new Float64Array(n + 1);
  let k = 0;
  v[0] = first; z[0] = -Infinity; z[1] = Infinity;
  for (let q = first + 1; q < n; q++) {
    if (f[q] >= INF) continue;
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; arg[q] = v[k];
  }
}
interface Edt2 { distance: Float64Array; siteX: Int32Array; siteY: Int32Array }
/** Squared distance to the nearest zero of `cost` and that zero's coordinates. */
function edt2d(cost: Float64Array, w: number, h: number): Edt2 {
  const columnDistance = new Float64Array(w * h), columnSite = new Int32Array(w * h);
  const f = new Float64Array(h), d = new Float64Array(h), arg = new Int32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = cost[y * w + x];
    edt1d(f, d, arg);
    for (let y = 0; y < h; y++) { columnDistance[y * w + x] = d[y]; columnSite[y * w + x] = arg[y]; }
  }
  const distance = new Float64Array(w * h), siteX = new Int32Array(w * h), siteY = new Int32Array(w * h);
  const g = new Float64Array(w), e = new Float64Array(w), column = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) g[x] = columnDistance[y * w + x];
    edt1d(g, e, column);
    for (let x = 0; x < w; x++) {
      const sx = column[x];
      distance[y * w + x] = e[x]; siteX[y * w + x] = sx; siteY[y * w + x] = sx < 0 ? -1 : columnSite[y * w + sx];
    }
  }
  return { distance, siteX, siteY };
}

/**
 * RG8 normals (x, y encoded to 0..255; z is recovered in the shader) for an RGBA image.
 * `radius` is in source px, so callers divide the world radius by the frame scale.
 */
export function normalMap(width: number, height: number, rgba: ArrayLike<number>, radius: number): NormalMap {
  if (!(width > 0 && height > 0) || !(radius > 0)) throw new RangeError('Недопустимые размеры карты нормалей.');
  const w = width + 2, h = height + 2, inside = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4 + 3] >= 128) inside[(y + 1) * w + x + 1] = 1;
  const toEdge = new Float64Array(w * h), toBody = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) { toEdge[i] = inside[i] ? INF : 0; toBody[i] = inside[i] ? 0 : INF; }
  const outward = edt2d(toEdge, w, h), inward = edt2d(toBody, w, h);
  const distance = outward.distance;
  for (let i = 0; i < distance.length; i++) distance[i] = Math.sqrt(distance[i]);
  const data = new Uint8Array(width * height * 2).fill(128);
  const nx = new Float32Array(w * h), ny = new Float32Array(w * h);
  const gradient = (x: number, y: number): [number, number] => {
    const i = y * w + x;
    const gx = (distance[i + 1] - distance[i - 1]) / 2, gy = (distance[i + w] - distance[i - w]) / 2;
    const length = Math.hypot(gx, gy);
    return length < 1e-6 ? [0, 0] : [gx / length, gy / length];
  };
  let body = 0;
  for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
    const i = y * w + x;
    if (!inside[i]) continue;
    body++;
    const [gx, gy] = gradient(x, y), u = Math.max(0, 1 - distance[i] / radius);
    nx[i] = -gx * u; ny[i] = -gy * u;
  }
  for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
    const i = y * w + x;
    let sx = 0, sy = 0;
    if (!inside[i]) {
      // Transparent and anti-aliased pixels within the filter reach of the rim inherit the nearest
      // body pixel, so linear filtering never blends an edge normal towards a flat one.
      if (!body || Math.sqrt(inward.distance[i]) > DILATE) continue;
      sx = nx[inward.siteY[i] * w + inward.siteX[i]]; sy = ny[inward.siteY[i] * w + inward.siteX[i]];
    } else { sx = nx[i]; sy = ny[i]; }
    const out = ((y - 1) * width + (x - 1)) * 2;
    data[out] = Math.round((sx * .5 + .5) * 255); data[out + 1] = Math.round((sy * .5 + .5) * 255);
  }
  return { width, height, data };
}
