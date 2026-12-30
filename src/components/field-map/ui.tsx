import { Droplets, Map as MapIcon, Scissors, Sprout } from "lucide-react";
import { bounds, type MultiPoly } from "@/lib/field-map/geometry";

export const OP_ICONS = [MapIcon, Scissors, Droplets, Sprout];

const outlines = new WeakMap<MultiPoly, string>();

function outline(g: MultiPoly) {
  const cached = outlines.get(g);
  if (cached) return cached;
  const b = bounds(g);
  const k = Math.cos((((b.north + b.south) / 2) * Math.PI) / 180);
  const w = (b.east - b.west) * k;
  const h = b.north - b.south;
  const s = 20 / Math.max(w, h);
  const ox = (24 - w * s) / 2;
  const oy = (24 - h * s) / 2;
  const d = g
    .flatMap((poly) => poly)
    .map((r) => "M" + r.map(([x, y]) => `${(ox + (x - b.west) * k * s).toFixed(1)} ${(oy + (b.north - y) * s).toFixed(1)}`).join("L") + "Z")
    .join("");
  outlines.set(g, d);
  return d;
}

/** Miniature of a block's real boundary. */
export function BlockShape({ g, size = 24 }: { g: MultiPoly; size?: number }) {
  return (
    <svg className="shape" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={outline(g)} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Ring({ value, children }: { value: number; children: React.ReactNode }) {
  const c = 2 * Math.PI * 26;
  return (
    <div className="ring-meter">
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="26" />
        {value > 0 && <circle className="fill" cx="32" cy="32" r="26" strokeDasharray={`${(c * Math.max(value, 2)) / 100} ${c}`} />}
      </svg>
      <strong>{children}</strong>
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <span className="bar">
      <i style={{ width: `${value}%` }} />
    </span>
  );
}

export function formatDate(iso: string) {
  const d = new Date(iso + "T00:00:00");
  return isNaN(+d) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
