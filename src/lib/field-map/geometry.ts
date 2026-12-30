import polygonClipping from "polygon-clipping";

/** Coordinate arrays are always [longitude, latitude]. Polygon ops use GeoJSON MultiPolygon arrays. */
export type Pt = [number, number];
export type Ring = Pt[];
export type MultiPoly = Ring[][];
export type Edge = "W" | "E" | "N" | "S";

export interface Bounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export interface Cut {
  a: Pt;
  b: Pt;
  parts: [MultiPoly, MultiPoly];
}

export interface GridCell {
  g: MultiPoly;
  num: number;
  area: number;
}

const SQM_PER_ACRE = 4046.8564224;
const RAD = Math.PI / 180;
const ECC = Math.sqrt(0.0066943799901413165);

// WGS84 ellipsoid, cylindrical equal-area. Center differences before taking the shoelace sum.
function authalic(lat: number) {
  const s = Math.sin(lat * RAD);
  const t = s * ECC;
  return 0.5 * (1 - ECC * ECC) * (s / (1 - t * t) + Math.atanh(t) / ECC);
}

function ringArea(ring: Ring) {
  const x0 = ring[0][0];
  const y0 = authalic(ring[0][1]);
  let a = 0;
  let x = 0;
  let y = 0;
  for (const p of ring) {
    const u = (p[0] - x0) * RAD;
    const v = authalic(p[1]) - y0;
    a += x * v - y * u;
    x = u;
    y = v;
  }
  return (Math.abs(a) * 6378137 ** 2) / (2 * SQM_PER_ACRE);
}

export function acres(mp: MultiPoly) {
  return mp.reduce((s, p) => s + p.reduce((a, r, i) => a + (i ? -1 : 1) * ringArea(r), 0), 0);
}

export function intersect(a: MultiPoly, b: MultiPoly | Ring[]): MultiPoly {
  return polygonClipping.intersection(a, b);
}

export function diff(a: MultiPoly, b: MultiPoly): MultiPoly {
  return b.length ? polygonClipping.difference(a, b) : a;
}

export function merge(arr: MultiPoly[]): MultiPoly {
  return arr.length > 1 ? polygonClipping.union(arr[0], ...arr.slice(1)) : arr[0] || [];
}

export function bounds(g: MultiPoly): Bounds {
  const b = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
  for (const poly of g)
    for (const ring of poly)
      for (const [x, y] of ring) {
        if (x < b.west) b.west = x;
        if (x > b.east) b.east = x;
        if (y < b.south) b.south = y;
        if (y > b.north) b.north = y;
      }
  return b;
}

export function inside([x, y]: Pt, g: MultiPoly) {
  return g.some((poly) =>
    poly.reduce((hit, r) => {
      for (let j = 1; j < r.length; j++) {
        const [x1, y1] = r[j - 1];
        const [x2, y2] = r[j];
        if (y1 > y !== y2 > y && x < x1 + ((x2 - x1) * (y - y1)) / (y2 - y1)) hit = !hit;
      }
      return hit;
    }, false)
  );
}

const centerCache = new WeakMap<MultiPoly, Pt>();

/** A label anchor that always lies inside the shape. */
export function center(g: MultiPoly): Pt {
  const cached = centerCache.get(g);
  if (cached) return cached;
  const box = bounds(g);
  let best: Pt = [(box.west + box.east) / 2, (box.south + box.north) / 2];
  if (!inside(best, g)) {
    let max = 0;
    for (let i = 1; i < 16; i++) {
      const y = box.south + ((box.north - box.south) * i) / 16;
      for (const poly of g) {
        const cuts: number[] = [];
        for (const r of poly)
          for (let j = 1; j < r.length; j++) {
            const [x1, y1] = r[j - 1];
            const [x2, y2] = r[j];
            if (y1 > y !== y2 > y) cuts.push(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
          }
        cuts.sort((a, b) => a - b);
        for (let j = 0; j < cuts.length - 1; j += 2) {
          const score = (cuts[j + 1] - cuts[j]) * (1 - Math.abs(i - 8) / 22);
          if (score > max) {
            max = score;
            best = [(cuts[j] + cuts[j + 1]) / 2, y];
          }
        }
      }
    }
  }
  centerCache.set(g, best);
  return best;
}

/** The line extends across the parcel. Intersections use the original rings including all irregular edges. */
export function bisect(g: MultiPoly, a: Pt, b: Pt): [MultiPoly, MultiPoly] {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-7) return [[], g];
  dx *= 0.2 / len;
  dy *= 0.2 / len;
  const [x, y] = a;
  const p: Pt = [x - dx, y - dy];
  const r: Pt = [x + dx, y + dy];
  const half: Ring[] = [[p, r, [r[0] - dy, r[1] + dx], [p[0] - dy, p[1] + dx], p]];
  return [polygonClipping.intersection(g, half), polygonClipping.difference(g, half)];
}

export function sliceByArea(g: MultiPoly, side: Edge, target: number): Cut {
  const { west: w, east: e, north: n, south: s } = bounds(g);
  const vertical = side === "W" || side === "E";
  const flip = side === "E" || side === "N";
  let lo = vertical ? w : s;
  let hi = vertical ? e : n;
  let result!: Cut;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    let a: Pt = vertical ? [m, s] : [e, m];
    let b: Pt = vertical ? [m, n] : [w, m];
    if (flip) [a, b] = [b, a];
    const parts = bisect(g, a, b);
    result = { a, b, parts };
    if (acres(parts[0]) < target !== flip) lo = m;
    else hi = m;
  }
  return result;
}

/** True when any two non-adjacent edges of a closed ring touch or cross. */
export function invalidRing(r: Ring) {
  const orient = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 1; i < r.length; i++)
    for (let j = i + 2; j < r.length; j++) {
      if (i === 1 && j === r.length - 1) continue;
      const a = r[i - 1];
      const b = r[i];
      const c = r[j - 1];
      const d = r[j];
      if (
        orient(a, b, c) * orient(a, b, d) <= 0 &&
        orient(c, d, a) * orient(c, d, b) <= 0 &&
        [0, 1].every(
          (k) =>
            Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <=
            Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k]))
        )
      )
        return true;
    }
  return false;
}

const cellCache = new WeakMap<MultiPoly, GridCell[]>();

/** Number cells locally within each work block, NW to SE. Divide the remainder between the two edges. */
export function cellsFor(g: MultiPoly): GridCell[] {
  const cached = cellCache.get(g);
  if (cached) return cached;
  const { west: w, east, north: n, south } = bounds(g);
  const lat = ((n + south) / 2) * RAD;
  const width = east - w;
  const height = n - south;
  const side = Math.sqrt(SQM_PER_ACRE);
  const k = 1 - ECC ** 2 * Math.sin(lat) ** 2;
  const dx = side / ((111319.49 * Math.cos(lat)) / Math.sqrt(k));
  const dy = side / ((111319.49 * (1 - ECC ** 2)) / k ** 1.5);
  const nx = Math.ceil(width / dx);
  const ny = Math.ceil(height / dy);
  const cx = w - (nx * dx - width) / 2;
  const cy = n + (ny * dy - height) / 2;
  const list: GridCell[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = cx + i * dx;
      const X = cx + (i + 1) * dx;
      const y = cy - j * dy;
      const Y = cy - (j + 1) * dy;
      const cell = intersect(g, [[[x, y], [X, y], [X, Y], [x, Y], [x, y]]]);
      const area = acres(cell);
      if (area > 1e-8) list.push({ g: cell, num: list.length + 1, area });
    }
  cellCache.set(g, list);
  return list;
}
