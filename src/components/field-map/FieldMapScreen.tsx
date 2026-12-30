"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bolt,
  Check,
  ChevronDown,
  ChevronRight,
  Combine,
  Focus,
  History,
  Info,
  Layers as LayersIcon,
  List,
  Maximize,
  Minus,
  PenLine,
  Play,
  Plus,
  Search,
  Split,
  X,
} from "lucide-react";
import { cellsFor, inside, type MultiPoly, type Pt } from "@/lib/field-map/geometry";
import {
  ac,
  blocksOf,
  byParent,
  computePreview,
  DEFAULT_BLOCK,
  DEFAULT_LAYERS,
  DEFAULT_OP,
  doneOf,
  DONE_TOLERANCE,
  fmt,
  freshData,
  INVERTERS,
  LAYER_TITLES,
  loadData,
  localDate,
  logsOf,
  MEASURED,
  OPS,
  pct,
  pctLabel,
  remainingOf,
  saveData,
  SOURCES,
  startMethod,
  STATED,
  sum,
  VERBS,
  type EditMethod,
  type EditMode,
  type EditState,
  type FieldMapData,
  type Inverter,
  type LayerKey,
} from "@/lib/field-map/model";
import brand from "./brand.png";
import { FieldMapDialog, type DialogState } from "./FieldMapDialog";
import { FieldMapEditor } from "./FieldMapEditor";
import { FieldMapGuide, markGuideSeen, shouldAutoplayGuide, type GuideApi } from "./FieldMapGuide";
import { MapCanvas, type CameraCommand } from "./MapCanvas";
import { BlockShape, OP_ICONS, Progress, Ring } from "./ui";

const LAYER_GROUPS: { title: string; keys: [LayerKey, string][] }[] = [
  { title: "Map", keys: [["sat", ""], ["labels", ""], ["acres", "#ffeccc"]] },
  { title: "Site", keys: [["inverters", "#ffc15b"], ["water", "#67cdff"], ["roads", "#cdd6d4"], ["restrict", "#ff5d5d"], ["trenches", "#f896ff"]] },
];
/** Keep in sync with the compact container query in field-map.css. */
const COMPACT_MAX = 760;

type Tab = "blocks" | "inverters";

export default function FieldMapScreen() {
  const [data, setData] = useState<FieldMapData>(loadData);
  const [op, setOp] = useState(DEFAULT_OP);
  const [sel, setSel] = useState(() => data.splits[DEFAULT_BLOCK]?.[0]?.id ?? DEFAULT_BLOCK);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("blocks");
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const [layersOpen, setLayersOpen] = useState(false);
  const [listing, setListing] = useState(false);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [compact, setCompact] = useState(false);
  const [toast, setToast] = useState({ msg: "", show: false });
  const [camera, setCamera] = useState<CameraCommand>({ seq: 0, kind: "fit", target: null });
  const [reveal, setReveal] = useState(0);
  const [guiding, setGuiding] = useState(shouldAutoplayGuide);
  const saved = useRef({ data, op, sel, layers });
  const projector = useRef<(p: Pt) => { x: number; y: number }>(() => ({ x: 0, y: 0 }));
  const guideApi = useRef<GuideApi>(null!);
  const keepView = useRef(false);
  const [holding, setHolding] = useState(false);

  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const blocks = useMemo(() => blocksOf(data), [data]);
  const block = blocks.find((b) => b.id === sel) ?? blocks[0];
  const done = doneOf(data, block, op);
  const remaining = Math.max(0, block.area - done);
  const total = sum(blocks, (b) => doneOf(data, b, op));
  const isSplit = !!data.splits[block.parent];
  const preview = useMemo(() => (edit ? computePreview(edit, block, logsOf(data, block, op)) : null), [edit, block, data, op]);
  const editing = !!edit;

  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setCompact(el.clientWidth <= COMPACT_MAX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (header.current) header.current.inert = editing && !guiding;
  }, [editing, guiding]);

  useEffect(() => {
    const list = rows.current;
    const row = list?.querySelector<HTMLElement>(".selected");
    if (list && row) list.scrollTop = Math.max(0, row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2);
  }, [reveal]);

  useEffect(() => {
    if (!layersOpen || guiding) return;
    const close = (e: Event) => {
      if (!(e.target as Element).closest?.(".fm-layers, .fm-tools")) setLayersOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("click", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("click", close);
    };
  }, [layersOpen, guiding]);

  const revealSelection = () => setReveal((n) => n + 1);
  const fit = (target: MultiPoly | null) => setCamera((c) => ({ seq: c.seq + 1, kind: "fit", target }));
  const zoom = (dir: 1 | -1) => setCamera((c) => ({ seq: c.seq + 1, kind: "zoom", dir }));

  const note = (msg: string) => {
    clearTimeout(toastTimer.current);
    setToast({ msg, show: true });
    toastTimer.current = setTimeout(() => setToast((t) => ({ ...t, show: false })), 2700);
  };

  const persist = (next: FieldMapData) => {
    setData(next);
    return guiding || saveData(next);
  };

  const select = (id: string, target: MultiPoly | null | false) => {
    setSel(id);
    setQuery("");
    setTab("blocks");
    setListing(false);
    revealSelection();
    if (target !== false) fit(target);
  };

  const openInverter = (inv: Inverter) => {
    setListing(false);
    setCamera((c) => ({ seq: c.seq + 1, kind: "inverter", inv }));
  };

  const start = (mode: EditMode, forOp = op) => {
    if (mode === "split" && (isSplit || data.entries.some((e) => e.id === block.id)))
      return note("Use an unworked block. Existing work stays with its original boundary.");
    if (!forOp && mode === "mark") return setDialog({ kind: "choose" });
    const left = remainingOf(data, block, forOp);
    if (mode === "mark" && left < DONE_TOLERANCE) return setDialog({ kind: "history" });
    setDialog(null);
    setLayersOpen(false);
    setToast((t) => ({ ...t, show: false }));
    setEdit(startMethod(mode, mode === "split" ? "cut" : "grid", block, left));
    fit(block.g);
  };

  const back = () => {
    setEdit(null);
    setListing(false);
    revealSelection();
    fit(block.g);
  };

  const patch = (p: Partial<EditState>) => setEdit((e) => (e ? { ...e, ...p } : e));

  const commit = (names: string[]) => {
    const draft = preview?.draft;
    if (!edit || !draft) return;
    let next: FieldMapData;
    let msg: string;
    if (draft.kind === "split") {
      const taken = blocks.map((b) => b.name.toLowerCase());
      const [a, b] = names.map((n) => n.toLowerCase());
      if (!a || !b || a === b || taken.includes(a) || taken.includes(b)) return note("Use two unique block names.");
      const parts = draft.parts.map((g, i) => ({
        id: `${block.id}-${i + 1}`,
        parent: block.id,
        g,
        area: draft.areas[i],
        name: names[i],
      }));
      next = { ...data, splits: { ...data.splits, [block.id]: parts } };
      setSel(parts[0].id);
      msg = "Split saved · original KMZ preserved";
    } else {
      const entry = {
        g: draft.g,
        area: draft.area,
        method: edit.method,
        cells: edit.method === "grid" ? edit.picked : [],
        id: block.id,
        parent: block.parent,
        name: block.name,
        op,
        label: names[0],
        date: localDate(),
        time: Date.now(),
      };
      next = { ...data, entries: [...data.entries, entry] };
      msg = `${ac(draft.area)} marked · ${VERBS[op]}`;
    }
    const saved = persist(next);
    back();
    note(saved ? msg : "Saved for this session only");
  };

  const onMapClick = (p: Pt, inv: Inverter | null) => {
    if (edit) {
      if (edit.method === "grid") {
        const cell = cellsFor(block.g).find((c) => inside(p, c.g));
        if (!cell) return note("Tap a numbered cell inside the selected block.");
        patch({ picked: edit.picked.includes(cell.num) ? edit.picked.filter((n) => n !== cell.num) : [...edit.picked, cell.num] });
      } else if (edit.method === "draw" || edit.method === "line") {
        patch({ points: edit.method === "line" && edit.points.length === 2 ? [p] : [...edit.points, p] });
      }
      return;
    }
    if (inv) return openInverter(inv);
    const hit = blocks.find((b) => inside(p, b.g));
    if (hit) select(hit.id, false);
  };

  const onEscape = useRef(() => {});
  const openGuide = () => {
    saved.current = { data, op, sel, layers };
    keepView.current = false;
    setHolding(false);
    setGuiding(true);
  };

  const clearView = () => {
    setEdit(null);
    setDialog(null);
    setQuery("");
    setTab("blocks");
    setListing(false);
    setLayersOpen(false);
    setToast((t) => ({ ...t, show: false }));
    revealSelection();
    fit(null);
  };

  const closeGuide = () => {
    const prev = saved.current;
    markGuideSeen();
    setGuiding(false);
    clearView();
    setData(prev.data);
    setOp(prev.op);
    setSel(prev.sel);
    setLayers(prev.layers);
  };

  // Reserve the guide bar's space until the click finishes so the target doesn't move.
  useEffect(() => {
    if (!holding) return;
    let timer: ReturnType<typeof setTimeout>;
    const release = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setHolding(false), 80);
    };
    const events = ["pointerup", "pointercancel", "keyup", "wheel"];
    events.forEach((t) => window.addEventListener(t, release, true));
    return () => {
      clearTimeout(timer);
      events.forEach((t) => window.removeEventListener(t, release, true));
    };
  }, [holding]);

  const takeOver = (finished: boolean, pressing: boolean) => {
    if (finished) return closeGuide();
    const prev = saved.current;
    markGuideSeen();
    keepView.current = true;
    setGuiding(false);
    setHolding(pressing);
    // Continue from the guide's state unless that would displace the user's own work.
    if (prev.data.entries.length || Object.keys(prev.data.splits).length) {
      const own = blocksOf(prev.data);
      const match = own.find((b) => b.id === block.id) ?? own.find((b) => b.parent === block.parent) ?? own[0];
      setData(prev.data);
      setSel(match.id);
      if (edit) {
        const left = remainingOf(prev.data, match, op);
        const blocked =
          edit.mode === "split"
            ? !!prev.data.splits[match.parent] || prev.data.entries.some((e) => e.id === match.id)
            : left < DONE_TOLERANCE;
        setEdit(blocked ? null : match.g === block.g || match.id === block.parent ? edit : startMethod(edit.mode, edit.method, match, left));
      }
    }
  };

  guideApi.current = {
    compact,
    project: (p) => projector.current(p),
    reset: (nextOp, nextSel) => {
      clearView();
      setData(freshData());
      setLayers(DEFAULT_LAYERS);
      setOp(nextOp);
      setSel(nextSel);
    },
    mapClick: (p) => onMapClick(p, null),
    setTarget: (target) => patch({ target }),
    setLayers,
    setLayersOpen,
    closeDialog: () => {
      setDialog(null);
      setListing(false);
    },
  };

  onEscape.current = () => {
    if (guiding) return closeGuide();
    if (dialog) return;
    if (edit) back();
    setListing(false);
    setLayersOpen(false);
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEscape.current();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const toggleLayer = (k: LayerKey, on: boolean) => {
    setLayers((l) => ({ ...l, [k]: on }));
    if (k === "acres" && on) fit(block.g);
  };

  const askMerge = () => {
    if (data.entries.some((e) => e.parent === block.parent))
      return note("Both parts must be free of work entries to merge.");
    setDialog({ kind: "merge" });
  };

  const mergeBlocks = () => {
    const splits = { ...data.splits };
    delete splits[block.parent];
    persist({ ...data, splits });
    setDialog(null);
    select(block.parent, byParent(block.parent)?.g ?? null);
  };

  const reset = () => {
    persist(freshData());
    setDialog(null);
    setOp(DEFAULT_OP);
    select(DEFAULT_BLOCK, null);
  };

  const q = query.trim().toLowerCase();
  const match = (s: string) => s.toLowerCase().includes(q);
  const shownBlocks = tab === "blocks" || q ? blocks.filter((b) => match(`Panel Block ${b.name} ${b.parent}`)) : [];
  const shownInverters = tab === "inverters" || q ? INVERTERS.filter((i) => match(i.name)) : [];
  const about = () => setDialog({ kind: "about" });
  const history = () => setDialog({ kind: "history" });
  const completed = blocks.filter((b) => remainingOf(data, b, op) < DONE_TOLERANCE).length;
  const finished = op > 0 && remaining < DONE_TOLERANCE;
  const parentPct = isSplit
    ? pct(sum(blocks.filter((b) => b.parent === block.parent), (b) => doneOf(data, b, op)), byParent(block.parent)?.area ?? block.area)
    : 0;
  const OpIcon = OP_ICONS[op];

  const switcher = (
    <div className="fm-toolbar" role="group" aria-label="Activity">
      {OPS.map((label, i) => {
        const Icon = OP_ICONS[i];
        return (
          <button
            key={label}
            className={op === i ? "active" : ""}
            aria-pressed={op === i}
            onClick={() => {
              setOp(i);
              revealSelection();
            }}
          >
            <Icon size={15} />
            {label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div ref={root} className={`field-map ${editing ? "editing" : ""} ${listing ? "listing" : ""} ${guiding ? "guiding" : ""} ${holding ? "holding" : ""}`}>
      <div className="fm-shell">
        <header ref={header} className="fm-header">
          <div className="crumbs">
            <div className="brand">
              <Image src={brand} width={28} height={28} alt="" priority />
              <span>Utility Vision</span>
            </div>
            <i aria-hidden="true">/</i>
            <h1>Tupelo</h1>
          </div>
          {!compact && switcher}
          <div className="header-actions">
            <button className="btn ghost guide-open" onClick={openGuide} aria-label="Play quick guide" title="Play quick guide">
              <Play size={14} />
              <span>Quick guide</span>
            </button>
            <button className="btn ghost" onClick={about} aria-label="Map details" title="Map details">
              <Info size={16} />
              <span>Map details</span>
            </button>
          </div>
        </header>

        <div className="fm-body">
          <aside className="fm-side">
            {edit && preview ? (
              <FieldMapEditor
                block={block}
                op={op}
                remaining={remaining}
                edit={edit}
                preview={preview}
                onChange={patch}
                onMethod={(m: EditMethod) => setEdit(startMethod(edit.mode, m, block, remaining))}
                onCancel={back}
                onCommit={commit}
              />
            ) : (
              <div className="fm-panel">
                <div className="summary">
                  <div className="between sheet-head">
                    <h2>Blocks</h2>
                    <button className="icon-btn" onClick={() => setListing(false)} aria-label="Close list">
                      <X size={18} />
                    </button>
                  </div>
                  <div className="overview">
                    <div className="overview-top">
                      <div>
                        <div className="eyebrow">
                          <OpIcon size={14} />
                          {op ? `${VERBS[op]} progress` : "Site overview"}
                        </div>
                        <div className="amount">
                          {op ? fmt(total) : STATED}
                          <span>{op ? `/ ${fmt(MEASURED)} ac` : "ac"}</span>
                        </div>
                      </div>
                      {op > 0 && <Ring value={total > 0 ? Math.max(1, pct(total, MEASURED)) : 0}>{pctLabel(total, MEASURED)}</Ring>}
                    </div>
                    <dl className="stats">
                      {op ? (
                        <>
                          <div>
                            <dt>Remaining</dt>
                            <dd>{ac(Math.max(0, MEASURED - total))}</dd>
                          </div>
                          <div>
                            <dt>Completed</dt>
                            <dd>
                              {completed} of {blocks.length}
                            </dd>
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <dt>Measured</dt>
                            <dd>{ac(MEASURED)}</dd>
                          </div>
                          <div>
                            <dt>Blocks</dt>
                            <dd>{SOURCES.length}</dd>
                          </div>
                          <div>
                            <dt>Inverters</dt>
                            <dd>{INVERTERS.length}</dd>
                          </div>
                        </>
                      )}
                    </dl>
                  </div>
                  <label className="search">
                    <Search size={16} />
                    <input
                      type="search"
                      placeholder="Search blocks or inverters"
                      aria-label="Search blocks or inverters"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    {query && (
                      <button className="clear" aria-label="Clear search" onClick={() => setQuery("")}>
                        <X size={14} />
                      </button>
                    )}
                  </label>
                  {!q && (
                    <div className="segment tabs">
                      {(
                        [
                          ["blocks", "Blocks", blocks.length],
                          ["inverters", "Inverters", INVERTERS.length],
                        ] as const
                      ).map(([id, label, count]) => (
                        <button key={id} className={tab === id ? "active" : ""} aria-pressed={tab === id} onClick={() => setTab(id)}>
                          {label} <em>{count}</em>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="fm-rows" ref={rows}>
                  {shownBlocks.map((b) => {
                    const d = doneOf(data, b, op);
                    const per = pct(d, b.area);
                    const on = b.id === block.id;
                    return (
                      <button key={b.id} className={`row ${on ? "selected" : ""} ${per === 100 ? "complete" : ""}`} aria-current={on} onClick={() => select(b.id, b.g)}>
                        <span className="tile">
                          <BlockShape g={b.g} size={22} />
                        </span>
                        <span className="row-main">
                          <strong>Block {b.name}</strong>
                          <span className="dim">{d > 0 ? `${ac(d)} marked` : b.kmz ? `${ac(b.area)} measured` : `Part of ${b.parent}`}</span>
                          {d > 0 && <Progress value={per} />}
                        </span>
                        <span className="row-end">
                          {d > 0 ? (
                            <strong className="good">
                              {per === 100 && <Check size={14} />}
                              {per}%
                            </strong>
                          ) : (
                            <strong>{b.kmz ? `${b.kmz} ac` : ac(b.area)}</strong>
                          )}
                        </span>
                      </button>
                    );
                  })}
                  {shownInverters.length > 0 && (
                    <div className="inv-grid">
                      {shownInverters.map((inv) => (
                        <button key={inv.name} className="inv-cell" aria-label={`Inverter ${inv.id}`} onClick={() => openInverter(inv)}>
                          <Bolt size={14} />
                          <span>INV</span> {inv.id}
                        </button>
                      ))}
                    </div>
                  )}
                  {!shownBlocks.length && !shownInverters.length && (
                    <div className="empty">
                      <Search size={20} />
                      <p>No results for “{query.trim()}”</p>
                    </div>
                  )}
                </div>
                <div className="footer">
                  <button onClick={history}>
                    <History size={16} />
                    <span className="grow">Work log</span>
                    <em>{data.entries.length}</em>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </aside>

          <section className="fm-scene">
            <MapCanvas
              blocks={blocks}
              selected={block}
              data={data}
              op={op}
              layers={layers}
              edit={edit}
              preview={preview}
              camera={camera}
              compact={compact}
              guiding={guiding}
              projector={projector}
              keepView={keepView}
              onMapClick={onMapClick}
              onMovePoint={(i, p) => setEdit((e) => (e ? { ...e, points: e.points.map((old, j) => (j === i ? p : old)) } : e))}
            />

            {!editing && (
              <>
                {compact && (
                  <>
                    <div className="fm-float fm-topbar">{switcher}</div>
                    <button
                      className="fm-float fm-meter"
                      onClick={() => {
                        setListing(true);
                        revealSelection();
                      }}
                    >
                      <span>
                        <List size={16} /> Blocks
                      </span>
                      <span>{op ? `${ac(total)} · ${pctLabel(total, MEASURED)}` : ac(STATED)}</span>
                    </button>
                  </>
                )}
                <div className="fm-float fm-tools">
                  <button className={layersOpen ? "active" : ""} title="Map layers" aria-label="Map layers" aria-expanded={layersOpen} onClick={() => setLayersOpen((o) => !o)}>
                    <LayersIcon size={16} />
                    <span>Layers</span>
                    <ChevronDown size={14} />
                  </button>
                </div>
                {layersOpen && (
                  <div className="fm-float fm-layers">
                    {LAYER_GROUPS.map((group) => (
                      <div key={group.title} className="layer-group">
                        <div className="eyebrow">{group.title}</div>
                        {group.keys.map(([k, color]) => (
                          <label key={k}>
                            {color && <i style={{ background: color }} />}
                            <span className="grow">{LAYER_TITLES[k]}</span>
                            <input type="checkbox" role="switch" className="switch" checked={layers[k]} onChange={(e) => toggleLayer(k, e.target.checked)} />
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            <div className="fm-float fm-zoom">
              <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1)}>
                <Plus size={17} />
              </button>
              <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(-1)}>
                <Minus size={17} />
              </button>
              <button
                title={editing ? "Refit block" : "Show full site"}
                aria-label={editing ? "Refit block" : "Show full site"}
                onClick={() => fit(editing ? block.g : null)}
              >
                <Maximize size={16} />
              </button>
            </div>

            {!editing && (
              <>
                <div className="fm-float fm-legend">
                  <span>
                    <b className="key sel" /> Selected
                  </span>
                  {op > 0 && (
                    <span>
                      <b className="key green" /> Marked
                    </span>
                  )}
                  {layers.restrict && (
                    <span>
                      <b className="key red" /> Do not mow
                    </span>
                  )}
                </div>
                <div className="fm-float fm-dock" key={block.id}>
                  <div className="dock-id">
                    <button className="tile lg" title="Zoom to block" aria-label="Zoom to selected block" onClick={() => fit(block.g)}>
                      <BlockShape g={block.g} size={28} />
                      <Focus size={18} />
                    </button>
                    <div className="min-w-0">
                      <div className="title">Block {block.name}</div>
                      <div className="dim">
                        {isSplit ? (op ? `All of ${block.parent}: ${parentPct}%` : `Part of ${block.parent}`) : `${block.kmz} ac KMZ`}
                      </div>
                    </div>
                  </div>
                  <dl className="stats dock-stats">
                    <div>
                      <dt>Measured</dt>
                      <dd>{ac(block.area)}</dd>
                    </div>
                    {op > 0 && (
                      <div>
                        <dt>Marked</dt>
                        <dd className={done > 0 ? "good" : ""}>{done > 0 ? `${ac(done)} · ${pct(done, block.area)}%` : "0 ac"}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="actions">
                    <button className="btn" onClick={isSplit ? askMerge : () => start("split")}>
                      {isSplit ? <Combine size={16} /> : <Split size={16} />}
                      {isSplit ? "Merge" : "Split"}
                    </button>
                    <button className="btn primary" onClick={() => start("mark")}>
                      {finished ? <History size={16} /> : <PenLine size={16} />}
                      {finished ? "Review work" : "Mark acres"}
                    </button>
                  </div>
                </div>
              </>
            )}

            <div className={`fm-float fm-toast ${toast.show ? "show" : ""}`} role="status">
              {toast.msg}
            </div>
          </section>
        </div>
        {guiding && <FieldMapGuide api={guideApi} onClose={closeGuide} onTakeOver={takeOver} />}
        {holding && <div className="guide-bar" />}
      </div>
      {dialog && (
        <FieldMapDialog
          dialog={dialog}
          inline={guiding}
          data={data}
          block={block}
          onOpen={setDialog}
          onBegin={(i) => {
            setOp(i);
            start("mark", i);
          }}
          onLocate={(e) => {
            setOp(e.op);
            setDialog(null);
            select(e.id, blocks.find((b) => b.id === e.id)?.g ?? null);
          }}
          onDelete={(i) => {
            persist({ ...data, entries: data.entries.filter((_, j) => j !== i) });
            setDialog({ kind: "history" });
          }}
          onMerge={mergeBlocks}
          onReset={reset}
        />
      )}
    </div>
  );
}
