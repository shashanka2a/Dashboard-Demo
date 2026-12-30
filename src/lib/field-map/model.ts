import rawFeatures from "./tupelo-features.json";
import {
  acres,
  bisect,
  bounds,
  cellsFor,
  diff,
  intersect,
  invalidRing,
  merge,
  sliceByArea,
  type Edge,
  type GridCell,
  type MultiPoly,
  type Pt,
  type Ring,
} from "./geometry";

export interface SiteFeature {
  type: "Feature";
  properties: { name: string; folder: string };
  geometry:
    | { type: "Point"; coordinates: Pt }
    | { type: "LineString"; coordinates: Pt[] }
    | { type: "Polygon"; coordinates: Ring[] };
}

export interface Block {
  id: string;
  name: string;
  g: MultiPoly;
  parent: string;
  area: number;
  /** Acreage stated in the KMZ label. Absent on split sub-blocks. */
  kmz?: number;
}

export type EditMode = "split" | "mark";
export type EditMethod = "cut" | "line" | "grid" | "strip" | "draw" | "all";

export interface WorkEntry {
  g: MultiPoly;
  area: number;
  method: EditMethod;
  cells: number[];
  id: string;
  parent: string;
  name: string;
  op: number;
  label: string;
  date: string;
  time: number;
}

export interface FieldMapData {
  splits: Record<string, Block[]>;
  entries: WorkEntry[];
}

export interface Inverter {
  index: number;
  id: string;
  name: string;
  p: Pt;
}

export const OPS = ["Site", "Mow", "Spray", "Wick"] as const;
export const VERBS = ["Site", "Mowing", "Spraying", "Wicking"] as const;
export const DEFAULT_OP = 1;
export const DEFAULT_BLOCK = "J";
export const DONE_TOLERANCE = 0.005;

export const LAYER_TITLES = {
  sat: "Satellite imagery",
  labels: "Block labels",
  inverters: "Inverters",
  water: "Water & wetlands",
  roads: "Roads & fence",
  restrict: "Do not mow",
  trenches: "Cable trenches",
  acres: "Acre grid",
};
export type LayerKey = keyof typeof LAYER_TITLES;
export type Layers = Record<LayerKey, boolean>;
export const DEFAULT_LAYERS: Layers = {
  sat: true,
  labels: true,
  inverters: true,
  water: true,
  roads: true,
  restrict: true,
  trenches: false,
  acres: false,
};

export const FEATURES = rawFeatures as unknown as SiteFeature[];
const lastWord = (s: string) => s.split(" ").pop() ?? s;

export const sum = <T,>(a: T[], fn: (item: T) => number) => a.reduce((s, p) => s + fn(p), 0);

export const SOURCES: Block[] = FEATURES.flatMap((f) => {
  if (!f.properties.folder.startsWith("PANELS") || f.geometry.type !== "Polygon") return [];
  const id = lastWord(f.properties.name);
  const g = [f.geometry.coordinates];
  const label = FEATURES.find((h) => h.properties.name.startsWith(f.properties.name + "-"));
  const kmz = label ? parseFloat(label.properties.name.split("-")[1]) : 0;
  return [{ id, name: id, g, parent: id, area: acres(g), kmz }];
});

export const INVERTERS: Inverter[] = FEATURES.flatMap((f) =>
  f.properties.folder.startsWith("INVERTERS") && f.geometry.type === "Point"
    ? [{ id: lastWord(f.properties.name), name: f.properties.name, p: f.geometry.coordinates }]
    : []
).map((inv, index) => ({ ...inv, index }));

export const MEASURED = sum(SOURCES, (s) => s.area);
export const STATED = sum(SOURCES, (s) => s.kmz ?? 0);
export const SITE_BOUNDS = bounds(SOURCES.flatMap((s) => s.g));
export const byParent = (id: string) => SOURCES.find((s) => s.id === id);

export const fmt = (n: number) => Number(n.toFixed(2)).toString();
export const ac = (n: number) => fmt(n) + " ac";
export const pct = (a: number, b: number) =>
  a > b - DONE_TOLERANCE ? 100 : Math.min(99, Math.round((100 * a) / b));
export const pctLabel = (a: number, b: number) => {
  const per = pct(a, b);
  return (a > 0 && per === 0 ? "<1" : per) + "%";
};

export function localDate() {
  const d = new Date();
  return new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
}

const STORAGE_KEY = "uv-tupelo-map-v1";
export const freshData = (): FieldMapData => ({ splits: {}, entries: [] });

export function loadData(): FieldMapData {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (parsed && typeof parsed.splits === "object" && parsed.splits && Array.isArray(parsed.entries)) {
      return parsed;
    }
  } catch {}
  return freshData();
}

export function saveData(data: FieldMapData) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export const blocksOf = (data: FieldMapData) => SOURCES.flatMap((b) => data.splits[b.id] || [b]);
export const logsOf = (data: FieldMapData, b: Block, op: number) =>
  data.entries.filter((e) => e.id === b.id && e.op === op);
export const doneOf = (data: FieldMapData, b: Block, op: number) => sum(logsOf(data, b, op), (e) => e.area);
export const remainingOf = (data: FieldMapData, b: Block, op: number) => Math.max(0, b.area - doneOf(data, b, op));

export function exportGeoJSON(data: FieldMapData) {
  const features = [
    ...blocksOf(data).map(({ g, ...v }) => ({
      type: "Feature",
      properties: { kind: "block", ...v },
      geometry: { type: "MultiPolygon", coordinates: g },
    })),
    ...data.entries.map(({ g, ...v }) => ({
      type: "Feature",
      properties: { kind: "coverage", ...v, op: VERBS[v.op] },
      geometry: { type: "MultiPolygon", coordinates: g },
    })),
  ];
  const a = document.createElement("a");
  a.download = "Tupelo-UV-" + localDate() + ".geojson";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ type: "FeatureCollection", features })], { type: "application/geo+json" })
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ─── Editing ────────────────────────────────────────────────────────────────

export interface EditState {
  mode: EditMode;
  method: EditMethod;
  points: Pt[];
  picked: number[];
  target: string;
  edge: Edge;
}

export function startMethod(mode: EditMode, method: EditMethod, b: Block, remaining: number): EditState {
  const target = method === "cut" ? fmt(b.area / 2) : method === "strip" ? fmt(Math.min(1, remaining)) : "";
  return { mode, method, points: [], picked: [], target, edge: "W" };
}

export type Draft =
  | { kind: "split"; parts: [MultiPoly, MultiPoly]; areas: [number, number] }
  | { kind: "mark"; g: MultiPoly; area: number; overlap: number; after: number };

export interface Preview {
  error: string;
  draft: Draft | null;
  /** Dashed guide line drawn over the map. */
  guide: Pt[] | null;
  cells: GridCell[];
}

export function computePreview(edit: EditState, b: Block, logs: WorkEntry[]): Preview {
  const { mode, method, points, picked, target, edge } = edit;
  const split = mode === "split";
  const done = sum(logs, (e) => e.area);
  const remaining = Math.max(0, b.area - done);
  const out: Preview = { error: "", draft: null, guide: null, cells: [] };
  const fail = (error: string) => ({ ...out, error });

  try {
    let parts: MultiPoly[] = [];
    let g: MultiPoly = [];
    const worked = () => merge(logs.map((e) => e.g));

    if (method === "grid") {
      out.cells = cellsFor(b.g);
      if (!picked.length) return fail("Select one or more cells on the map.");
      g = merge(out.cells.filter((c) => picked.includes(c.num)).map((c) => c.g));
    } else if (method === "strip" || method === "cut") {
      const n = +target;
      const max = split ? b.area : remaining;
      if (!(n >= 0.01) || n > max + 0.005 || (split && n >= b.area - 0.005))
        return fail("Enter a size within the measured block area.");
      if (n >= max - 0.005 && !split) g = b.g;
      else {
        const cut = sliceByArea(split ? b.g : diff(b.g, worked()), edge, n);
        parts = cut.parts;
        g = parts[0];
        out.guide = [cut.a, cut.b];
      }
    } else if (method === "all") {
      g = diff(b.g, worked());
    } else {
      if (points.length > 1) {
        let guide = [...points];
        if (method === "line") {
          parts = bisect(b.g, points[0], points[1]);
          const [[x, y], [u, v]] = points;
          const k = 0.009 / Math.max(1e-8, Math.hypot(x - u, y - v));
          guide = [
            [x + (x - u) * k, y + (y - v) * k],
            [u + (u - x) * k, v + (v - y) * k],
          ];
        } else if (points.length >= 3) {
          const r = [...points, points[0]];
          guide = r;
          if (invalidRing(r)) out.error = "Edges cross. Move a corner or undo the last point.";
          else g = intersect(b.g, [r]);
        }
        out.guide = guide;
      }
      const needed = split ? 2 : 3;
      if (points.length < needed) return fail(`${points.length} of ${needed} points placed`);
      if (out.error) return out;
    }

    if (split) {
      const areas = parts.map(acres);
      if (parts.length !== 2 || areas.some((a) => a < 0.005)) return fail("Cut through the block to create two areas.");
      if (parts.some((p) => p.length !== 1)) return fail("This creates disconnected pieces. Move the line.");
      out.draft = { kind: "split", parts: [parts[0], parts[1]], areas: [areas[0], areas[1]] };
      return out;
    }

    const raw = acres(g);
    g = g.length ? diff(g, worked()) : [];
    const area = acres(g);
    if (area < 0.005)
      return fail(raw < 0.005 ? "Draw inside the selected block." : "Already marked. No new coverage here.");
    out.draft = { kind: "mark", g, area, overlap: raw - area, after: pct(done + area, b.area) };
    return out;
  } catch (e) {
    console.warn(e);
    return fail("Adjust the shape and try again.");
  }
}
