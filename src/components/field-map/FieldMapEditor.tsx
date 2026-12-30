"use client";

import { useState } from "react";
import { ArrowLeft, CheckCheck, Grid3x3, MousePointerClick, PenLine, RotateCcw, Ruler, Slash, Undo2, type LucideIcon } from "lucide-react";
import type { Edge } from "@/lib/field-map/geometry";
import { ac, fmt, VERBS, type Block, type EditMethod, type EditState, type Preview } from "@/lib/field-map/model";

const SPLIT_METHODS: [EditMethod, string, LucideIcon][] = [
  ["cut", "By acres", Ruler],
  ["line", "Draw line", Slash],
];
const MARK_METHODS: [EditMethod, string, LucideIcon][] = [
  ["grid", "Grid", Grid3x3],
  ["strip", "Acres", Ruler],
  ["draw", "Draw", PenLine],
  ["all", "Rest", CheckCheck],
];
const EDGES: [Edge, string][] = [
  ["W", "West"],
  ["E", "East"],
  ["N", "North"],
  ["S", "South"],
];
const HINTS: Partial<Record<EditMethod, string>> = {
  grid: "Select the cells you worked.",
  line: "Place two points to cut across the block.",
  draw: "Place at least three points around the area.",
  all: "Marks all remaining acres in this block.",
};

interface Props {
  block: Block;
  op: number;
  remaining: number;
  edit: EditState;
  preview: Preview;
  onChange: (patch: Partial<EditState>) => void;
  onMethod: (method: EditMethod) => void;
  onCancel: () => void;
  /** Receives the two block names when splitting, or the work label when marking. */
  onCommit: (names: string[]) => void;
}

export function FieldMapEditor({ block, op, remaining, edit, preview, onChange, onMethod, onCancel, onCommit }: Props) {
  const split = edit.mode === "split";
  const { method } = edit;
  const [names, setNames] = useState(() => (split ? [block.parent + "1", block.parent + "2"] : [""]));
  const setName = (i: number, v: string) => setNames((prev) => prev.map((n, j) => (j === i ? v : n)));
  const max = split ? block.area : remaining;
  const sliderMax = max - (split ? 0.01 : 0);
  const fill = Math.min(100, Math.max(0, ((+edit.target || 0) / sliderMax) * 100));
  const { draft, error } = preview;
  const drawing = method === "draw" || method === "line";
  const clear = () => onChange({ points: [], picked: [] });
  const methods = split ? SPLIT_METHODS : MARK_METHODS;

  return (
    <div className="fm-panel">
      <div className="editor-head">
        <button className="icon-btn" onClick={onCancel} aria-label="Close editor" title="Back (Esc)">
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0">
          <h2>{split ? "Split" : "Mark"} Block {block.name}</h2>
          <p className="dim">{split ? `${ac(block.area)} measured` : `${VERBS[op]} · ${ac(remaining)} left`}</p>
        </div>
      </div>

      <div className="editor">
        <div className="methods" style={{ gridTemplateColumns: `repeat(${methods.length}, 1fr)` }}>
          {methods.map(([m, label, Icon]) => (
            <button key={m} className={method === m ? "active" : ""} aria-pressed={method === m} onClick={() => onMethod(m)}>
              <Icon size={18} />
              {label}
            </button>
          ))}
        </div>

        <div className="fm-inputs">
          {method === "cut" || method === "strip" ? (
            <>
              <label className="field">
                <span>{split ? "First block" : "New acres"}</span>
                <div className="input-wrap">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={fmt(max)}
                    inputMode="decimal"
                    value={edit.target}
                    onChange={(e) => onChange({ target: e.target.value })}
                  />
                  <i>ac</i>
                </div>
              </label>
              <input
                className="fm-slider"
                type="range"
                aria-label="Target acres"
                min=".01"
                step=".01"
                max={fmt(sliderMax)}
                value={edit.target}
                style={{ "--fill": `${fill}%` } as React.CSSProperties}
                onChange={(e) => onChange({ target: e.target.value })}
              />
              <div className="field" role="group" aria-label="From edge">
                <span>Start from</span>
                <div className="segment">
                  {EDGES.map(([e, label]) => (
                    <button key={e} className={edit.edge === e ? "active" : ""} aria-pressed={edit.edge === e} onClick={() => onChange({ edge: e })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="hint">
              <p>
                <MousePointerClick size={15} />
                {HINTS[method]}
              </p>
              {(drawing || method === "grid") && (
                <div className="hint-actions">
                  {drawing && (
                    <button className="btn sm" disabled={!edit.points.length} onClick={() => onChange({ points: edit.points.slice(0, -1) })}>
                      <Undo2 size={14} /> Undo
                    </button>
                  )}
                  <button className="btn sm" disabled={drawing ? !edit.points.length : !edit.picked.length} onClick={clear}>
                    <RotateCcw size={14} /> Clear
                  </button>
                  {method === "grid" && edit.picked.length > 0 && (
                    <span className="dim">
                      {edit.picked.length} {edit.picked.length === 1 ? "cell" : "cells"}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="fields">
          {split ? (
            names.map((n, i) => (
              <label key={i} className="field">
                <span>
                  <i className={`swatch p${i + 1}`} />
                  Block {i + 1}
                </span>
                <input value={n} maxLength={14} onChange={(e) => setName(i, e.target.value)} />
              </label>
            ))
          ) : (
            <label className="field">
              <span>
                Label <em>Optional</em>
              </span>
              <input value={names[0]} maxLength={32} placeholder="e.g. Pass 1" onChange={(e) => setName(0, e.target.value)} />
            </label>
          )}
        </div>
      </div>

      <div className="editor-foot">
        <div className={`fm-calc ${draft ? "ready" : ""}`} aria-live="polite">
          {draft?.kind === "split" ? (
            <>
              <div className="between">
                <strong>
                  <i className="swatch p1" />
                  {ac(draft.areas[0])}
                </strong>
                <strong>
                  {ac(draft.areas[1])}
                  <i className="swatch p2" />
                </strong>
              </div>
              <div className="split-bar">
                <i style={{ flex: draft.areas[0] }} />
                <i style={{ flex: draft.areas[1] }} />
              </div>
            </>
          ) : draft?.kind === "mark" ? (
            <div className="between">
              <strong className="good">+{ac(draft.area)}</strong>
              <span>{draft.overlap > 0.005 ? `${ac(draft.overlap)} overlap removed` : `${draft.after}% complete`}</span>
            </div>
          ) : (
            error
          )}
        </div>
        <div className="buttons">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary grow" disabled={!draft} onClick={() => onCommit(names.map((n) => n.trim()))}>
            {split ? "Save split" : draft?.kind === "mark" ? `Save ${ac(draft.area)}` : "Save coverage"}
          </button>
        </div>
      </div>
    </div>
  );
}
