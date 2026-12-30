"use client";

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { bounds, center, cellsFor, inside, type Bounds, type GridCell, type MultiPoly, type Pt } from "@/lib/field-map/geometry";
import {
  ac,
  fmt,
  pct,
  DONE_TOLERANCE,
  FEATURES,
  INVERTERS,
  logsOf,
  SITE_BOUNDS,
  sum,
  type Block,
  type EditState,
  type FieldMapData,
  type Inverter,
  type Layers,
  type Preview,
} from "@/lib/field-map/model";

export type CameraCommand =
  | { seq: number; kind: "fit"; target: MultiPoly | null }
  | { seq: number; kind: "zoom"; dir: 1 | -1 }
  | { seq: number; kind: "inverter"; inv: Inverter };

interface Props {
  blocks: Block[];
  selected: Block;
  data: FieldMapData;
  op: number;
  layers: Layers;
  edit: EditState | null;
  preview: Preview | null;
  camera: CameraCommand;
  compact: boolean;
  guiding: boolean;
  projector: React.MutableRefObject<(p: Pt) => { x: number; y: number }>;
  keepView: React.MutableRefObject<boolean>;
  onMapClick: (p: Pt, inverter: Inverter | null) => void;
  onMovePoint: (index: number, p: Pt) => void;
}

interface Rig {
  map: L.Map;
  imagery: L.TileLayer;
  context: L.LayerGroup;
  plot: L.LayerGroup;
  hover: L.LayerGroup;
  front: L.LayerGroup;
  ink: L.LayerGroup;
}

const ll = (p: Pt): L.LatLngTuple => [p[1], p[0]];
const xy = (l: L.LatLng): Pt => [l.lng, l.lat];
const toLatLngBounds = (b: Bounds) => L.latLngBounds([b.south, b.west], [b.north, b.east]);

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

const BOLT_SVG =
  '<svg class="ico" aria-hidden="true" width="11" height="11" viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><circle cx="12" cy="12" r="4"/></svg>';

const TRENCH_COLORS: Record<string, string> = { GREEN: "#56e594", BLUE: "#479bff", MAGENTA: "#f896ff", RED: "#ff7365" };

function shape(g: MultiPoly, opt: L.PolylineOptions, layer: L.LayerGroup) {
  if (!g.length) return;
  L.polygon(
    g.map((p) => p.map((r) => r.map(ll))),
    { weight: 1.4, interactive: false, smoothFactor: 0, ...opt }
  ).addTo(layer);
}

function pin(p: Pt, html: string, layer: L.LayerGroup, zIndexOffset = 0) {
  return L.marker(ll(p), {
    interactive: false,
    keyboard: false,
    zIndexOffset,
    icon: L.divIcon({ className: "uvpin", html, iconSize: [0, 0] }),
  }).addTo(layer);
}

function pixelSize(map: L.Map, g: MultiPoly) {
  const box = toLatLngBounds(bounds(g));
  return map.latLngToContainerPoint(box.getSouthEast()).subtract(map.latLngToContainerPoint(box.getNorthWest()));
}

function showCells(map: L.Map, list: GridCell[], picked: number[], layer: L.LayerGroup) {
  for (const c of list) {
    const marked = picked.includes(c.num);
    shape(c.g, { weight: 1.1, color: marked ? "#fff" : "#ffeccc", fillOpacity: 0, dashArray: marked ? undefined : "4 3" }, layer);
    const v = pixelSize(map, c.g);
    if (v.x > 16 && v.y > 14 && c.area >= 0.005) {
      const area = v.x > 44 && v.y > 34 ? `<span>${ac(c.area)}</span>` : "";
      pin(center(c.g), `<div class="cell ${marked ? "marked" : ""}">${c.num}${area}</div>`, layer);
    }
  }
}

function fit(map: L.Map, target: MultiPoly | null, editing: boolean, compact: boolean, fly = false) {
  const pad: [L.PointTuple, L.PointTuple] = editing
    ? [[33, 52], [33, 35]]
    : compact
      ? [[20, 110], [20, 190]]
      : [[72, 72], [72, map.getContainer().clientWidth < 760 ? 180 : 120]];
  const ready = map.getZoom() !== undefined;
  if (ready) map.stop();
  map.invalidateSize({ pan: false });
  const box = toLatLngBounds(target ? bounds(target) : SITE_BOUNDS);
  const opts = { paddingTopLeft: pad[0], paddingBottomRight: pad[1], maxZoom: editing ? 20 : 19 };
  if (fly && ready && !matchMedia("(prefers-reduced-motion: reduce)").matches) map.flyToBounds(box, { ...opts, duration: 0.8 });
  else map.fitBounds(box, { ...opts, animate: false });
}

export function MapCanvas(props: Props) {
  const { blocks, selected, data, op, layers, edit, preview, camera, compact } = props;
  const el = useRef<HTMLDivElement>(null);
  const rig = useRef<Rig | null>(null);
  const latest = useRef(props);
  const [zoom, setZoom] = useState(0);
  const editing = !!edit;
  const drawing = edit?.method === "draw" || edit?.method === "line";

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const node = el.current!;
    const map = L.map(node, {
      zoomControl: false,
      zoomSnap: 0.1,
      zoomDelta: 0.65,
      preferCanvas: false,
      attributionControl: false,
      doubleClickZoom: false,
      minZoom: 13,
      maxZoom: 22,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
    });
    L.control.attribution({ prefix: false, position: "bottomright" }).addTo(map);
    const imagery = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxNativeZoom: 19,
        maxZoom: 22,
        attribution: "Esri World Imagery · Maxar, Earthstar Geographics, GIS User Community",
        updateWhenIdle: true,
      }
    );
    rig.current = {
      map,
      imagery,
      context: L.layerGroup().addTo(map),
      plot: L.layerGroup().addTo(map),
      hover: L.layerGroup().addTo(map),
      front: L.layerGroup().addTo(map),
      ink: L.layerGroup().addTo(map),
    };

    latest.current.projector.current = (p) => {
      const c = map.latLngToContainerPoint(ll(p));
      const r = node.getBoundingClientRect();
      return { x: r.left + c.x, y: r.top + c.y };
    };

    map.on("zoomend", () => setZoom(map.getZoom()));
    map.on("click", (ev: L.LeafletMouseEvent) => {
      const { layers, edit, onMapClick } = latest.current;
      const inv =
        !edit && layers.inverters && map.getZoom() >= 16.7
          ? INVERTERS.find((i) => map.latLngToContainerPoint(ll(i.p)).distanceTo(ev.containerPoint) < 13)
          : undefined;
      onMapClick(xy(ev.latlng), inv ?? null);
    });

    let hovered: string | null = null;
    const setHover = (b: Block | null) => {
      if ((b?.id ?? null) === hovered) return;
      hovered = b?.id ?? null;
      const hover = rig.current?.hover;
      if (!hover) return;
      hover.clearLayers();
      node.style.cursor = b ? "pointer" : "";
      if (b) shape(b.g, { color: "#ffffff", weight: 2, opacity: 1, fillColor: "#ffffff", fillOpacity: 0.14 }, hover);
    };
    map.on("mousemove", (ev: L.LeafletMouseEvent) => {
      const { edit, blocks, selected } = latest.current;
      const hit = edit ? undefined : blocks.find((b) => inside(xy(ev.latlng), b.g));
      setHover(hit && hit.id !== selected.id ? hit : null);
    });
    map.on("mouseout click movestart", () => setHover(null));

    let size = `${node.clientWidth}x${node.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const next = `${node.clientWidth}x${node.clientHeight}`;
      if (next === size || !node.clientWidth || !node.clientHeight) return;
      size = next;
      const { edit, selected, compact, guiding } = latest.current;
      const { keepView } = latest.current;
      if (keepView.current && !guiding) {
        // Keep the point the user just clicked under their cursor.
        keepView.current = false;
        map.invalidateSize({ pan: false, animate: false });
        return;
      }
      fit(map, edit ? selected.g : null, !!edit, compact);
    });
    observer.observe(node);

    return () => {
      observer.disconnect();
      map.off();
      map.remove();
      rig.current = null;
    };
  }, []);

  useEffect(() => {
    const { map } = rig.current!;
    const { edit, compact, guiding } = latest.current;
    if (camera.kind === "fit") fit(map, camera.target, !!edit, compact, guiding);
    else if (camera.kind === "zoom") camera.dir > 0 ? map.zoomIn() : map.zoomOut();
    else {
      const p = ll(camera.inv.p);
      map.setView(p, 18.5, { animate: false });
      L.popup({ offset: [0, -9] })
        .setLatLng(p)
        .setContent(
          `<div class="inv-pop"><span class="inv-badge">${BOLT_SVG}</span><div><strong>Inverter ${esc(camera.inv.id)}</strong><small>${p[0].toFixed(5)}, ${p[1].toFixed(5)}</small></div></div>`
        )
        .openOn(map);
    }
  }, [camera]);

  useEffect(() => {
    if (editing) rig.current!.map.closePopup();
  }, [editing]);

  useEffect(() => {
    const { map, imagery } = rig.current!;
    if (layers.sat) imagery.addTo(map);
    else imagery.remove();
  }, [layers.sat]);

  useEffect(() => {
    const { context } = rig.current!;
    context.clearLayers();
    for (const f of FEATURES) {
      const k = f.properties.folder;
      let style: L.PathOptions;
      if (k === "Road" || k === "Fence") {
        if (!layers.roads) continue;
        style = k === "Road" ? { color: "#cdd6d4", weight: 2 } : { color: "#f7d399", weight: 1.5, dashArray: "4 4" };
      } else if (/Wetlands|Canals|pond/.test(k)) {
        if (!layers.water) continue;
        style = { color: "#67cdff", fillOpacity: 0.21, weight: 1.4 };
      } else if (k.startsWith("AC TRENCH")) {
        if (!layers.trenches) continue;
        style = { color: TRENCH_COLORS[k.split(" ").pop()!], weight: 2.5 };
      } else if (k === "Inverter" && layers.inverters) {
        style = { color: "#ffbc55", weight: 1.5 };
      } else continue;
      L.geoJSON(f as GeoJSON.Feature, {
        interactive: false,
        style: { opacity: 0.73, fillOpacity: 0.22, ...style },
      }).addTo(context);
    }
  }, [layers.roads, layers.water, layers.trenches, layers.inverters]);

  useEffect(() => {
    const { map, plot, front } = rig.current!;
    front.clearLayers();
    plot.clearLayers();
    const z = map.getZoom();
    const tags: { marker: L.Marker; rank: number }[] = [];
    // Draw the selection last so its outline sits on top.
    const ordered = [...blocks.filter((b) => b.id !== selected.id), selected];
    for (const b of ordered) {
      const pick = b.id === selected.id;
      const logs = logsOf(data, b, op);
      const d = sum(logs, (e) => e.area);
      const full = d >= b.area - DONE_TOLERANCE;
      shape(
        b.g,
        {
          color: pick ? "#ff8a55" : "#eef4f8",
          weight: pick ? 2.6 : 1.2,
          opacity: pick ? 1 : editing ? 0.4 : 0.75,
          fillColor: pick ? "#ff6a2b" : "#5b8fd0",
          fillOpacity: pick ? (editing ? 0.22 : 0.32) : editing ? 0.08 : 0.16,
        },
        plot
      );
      if (op)
        for (const e of logs) {
          shape(e.g, { color: "#6ff5b0", weight: 1.4, fillColor: "#22c77a", fillOpacity: editing && !pick ? 0.25 : 0.5 }, plot);
          if (z > 17.25 && e.label && !editing && !layers.acres)
            pin(center(e.g), `<div class="worktag">${esc(e.label)} <span>${ac(e.area)}</span></div>`, front);
        }
      if (!editing && pick && layers.acres && z >= 16.5) {
        showCells(map, cellsFor(b.g), [], plot);
        continue;
      }
      if (editing || !layers.labels) continue;
      const size = pixelSize(map, b.g);
      const roomy = size.x >= 84 && size.y >= 30;
      const label = !roomy && b.name.length > 4 ? esc(b.name.slice(0, 3)) + "…" : esc(b.name);
      const meta = d > 0 ? `${pct(d, b.area)}%` : `${fmt(b.kmz || b.area)} ac`;
      const cls = `blocktag ${pick ? "on" : ""} ${roomy ? "" : "mini"} ${full ? "full" : d > 0 ? "partial" : ""}`;
      const marker = pin(center(b.g), `<div class="${cls}"><b>${label}</b>${roomy ? `<span>${meta}</span>` : ""}</div>`, front, pick ? 1000 : 0);
      tags.push({ marker, rank: pick ? Infinity : size.x * size.y });
    }
    // Hide labels that collide, keeping the selection and the largest blocks.
    const taken: DOMRect[] = [];
    for (const { marker, rank } of tags.sort((a, b) => b.rank - a.rank)) {
      const el = marker.getElement()?.firstElementChild as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const hit = taken.some((t) => r.left < t.right + 2 && r.right > t.left - 2 && r.top < t.bottom + 2 && r.bottom > t.top - 2);
      if (hit && rank !== Infinity) el.style.visibility = "hidden";
      else taken.push(r);
    }
    if (layers.restrict)
      for (const f of FEATURES)
        if (f.properties.folder.startsWith("DO NOT MOW") && f.geometry.type === "LineString")
          L.polyline(f.geometry.coordinates.map(ll), { color: "#ff5d5d", weight: 2.6, dashArray: "7 4", interactive: false }).addTo(plot);
    if (layers.inverters && !editing)
      for (const inv of INVERTERS)
        pin(inv.p, z < 16.7 ? '<div class="inv small"></div>' : `<div class="inv">${BOLT_SVG}${esc(inv.id)}</div>`, front);
  }, [blocks, selected, data, op, layers, editing, zoom]);

  useEffect(() => {
    const { map, ink } = rig.current!;
    ink.clearLayers();
    if (!edit || !preview) return;
    showCells(map, preview.cells, edit.picked, ink);
    const { draft, guide } = preview;
    if (draft?.kind === "split") {
      draft.parts.forEach((p, i) => {
        shape(p, { color: i ? "#66bdff" : "#ff803f", weight: 2, fillColor: i ? "#1685ef" : "#fc661f", fillOpacity: 0.54 }, ink);
        pin(center(p), `<div class="worktag part p${i + 1}"><b>${i + 1}</b>${ac(draft.areas[i])}</div>`, ink);
      });
    } else if (draft?.kind === "mark") {
      shape(draft.g, { color: "#75ffbf", weight: 2, fillColor: "#13ef8f", fillOpacity: 0.58 }, ink);
    }
    if (guide) {
      const cut = edit.method === "cut" || edit.method === "strip";
      L.polyline(guide.map(ll), { interactive: false, weight: cut ? 2 : 2.2, color: "#fff", dashArray: cut ? "5 4" : "5 5" }).addTo(ink);
    }
    edit.points.forEach((p, i) => {
      const marker = L.marker(ll(p), {
        draggable: true,
        icon: L.divIcon({ className: "handle", iconSize: [18, 18] }),
        title: "Move point " + (i + 1),
      }).addTo(ink);
      marker.on("dragend", () => latest.current.onMovePoint(i, xy(marker.getLatLng())));
    });
  }, [edit, preview, zoom]);

  // Leaflet owns this element's class list, so the drawing state lives on a wrapper.
  return (
    <div className={`fm-canvas ${drawing ? "draw" : ""}`}>
      <div ref={el} className="fm-map" aria-label="Tupelo panel boundaries" />
    </div>
  );
}
