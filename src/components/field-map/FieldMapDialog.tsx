"use client";

import { useEffect, useRef } from "react";
import { Download, FileText, History, Trash2, X } from "lucide-react";
import {
  ac,
  exportGeoJSON,
  MEASURED,
  SOURCES,
  STATED,
  VERBS,
  type Block,
  type FieldMapData,
  type WorkEntry,
} from "@/lib/field-map/model";
import { formatDate, OP_ICONS } from "./ui";

export type DialogState =
  | { kind: "about" }
  | { kind: "history" }
  | { kind: "choose" }
  | { kind: "merge" }
  | { kind: "reset" }
  | { kind: "remove"; index: number };

const TITLES: Record<DialogState["kind"], string> = {
  about: "Map details",
  history: "Work log",
  choose: "Choose an activity",
  merge: "Merge blocks?",
  reset: "Reset demo?",
  remove: "Delete entry?",
};

interface Props {
  dialog: DialogState;
  inline?: boolean;
  data: FieldMapData;
  block: Block;
  onOpen: (dialog: DialogState | null) => void;
  onBegin: (op: number) => void;
  onLocate: (entry: WorkEntry) => void;
  onDelete: (index: number) => void;
  onMerge: () => void;
  onReset: () => void;
}

function Confirm({ text, action, danger, onCancel, onConfirm }: { text: string; action: string; danger?: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <>
      <p className="dialog-text">{text}</p>
      <div className="dialog-actions">
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className={`btn ${danger ? "danger" : "primary"}`} onClick={onConfirm}>
          {action}
        </button>
      </div>
    </>
  );
}

export function FieldMapDialog({ dialog, inline, data, block, onOpen, onBegin, onLocate, onDelete, onMerge, onReset }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => onOpen(null);

  useEffect(() => {
    const el = ref.current!;
    if (el.open) {
      if (inline || el.matches(":modal")) return;
      // Promote the guide's preview dialog once the user takes over.
      el.close();
    }
    if (inline) el.show();
    else el.showModal();
  }, [dialog, inline]);

  return (
    <dialog
      ref={ref}
      className={inline ? "inline-dialog" : undefined}
      aria-label={TITLES[dialog.kind]}
      onClose={() => {
        if (!ref.current?.open) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-body">
        <div className="between dialog-head">
          <h2>{TITLES[dialog.kind]}</h2>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>

        {dialog.kind === "about" && (
          <>
            <div className="file">
              <span className="tile neutral">
                <FileText size={18} />
              </span>
              <div className="min-w-0">
                <strong>WICKD_Tupelo_Panel_Mapping.kmz</strong>
                <span className="dim">Tupelo</span>
              </div>
            </div>
            <dl className="facts">
              <div>
                <dt>Panel folder</dt>
                <dd>338 ac</dd>
              </div>
              <div>
                <dt>{SOURCES.length} block labels</dt>
                <dd>{ac(STATED)}</dd>
              </div>
              <div>
                <dt>Measured boundaries</dt>
                <dd className="accent">{ac(MEASURED)}</dd>
              </div>
            </dl>
            <div className="dialog-actions spread">
              <button className="btn ghost" onClick={() => onOpen({ kind: "reset" })}>
                Reset demo
              </button>
              <button className="btn" onClick={() => exportGeoJSON(data)}>
                <Download size={16} />
                Export GeoJSON
              </button>
            </div>
          </>
        )}

        {dialog.kind === "history" &&
          (data.entries.length ? (
            <>
              <div className="entries">
                {data.entries
                  .map((e, i) => {
                    const Icon = OP_ICONS[e.op];
                    return (
                      <div className="entry" key={`${e.time}-${i}`}>
                        <button className="entry-main" onClick={() => onLocate(e)}>
                          <span className="tile done">
                            <Icon size={16} />
                          </span>
                          <span className="grow min-w-0">
                            <b>
                              Block {e.name} · {VERBS[e.op]}
                            </b>
                            <span className="dim">
                              {[formatDate(e.date), e.label, e.cells?.length ? `Cells ${e.cells.join(", ")}` : ""].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                          <strong className="good">{ac(e.area)}</strong>
                        </button>
                        <button className="icon-btn del" title="Delete entry" aria-label="Delete entry" onClick={() => onOpen({ kind: "remove", index: i })}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })
                  .reverse()}
              </div>
              <div className="dialog-actions">
                <button className="btn grow" onClick={() => exportGeoJSON(data)}>
                  <Download size={16} />
                  Export GeoJSON
                </button>
              </div>
            </>
          ) : (
            <div className="empty">
              <History size={22} />
              <p>No acres marked yet</p>
            </div>
          ))}

        {dialog.kind === "choose" && (
          <div className="choices">
            {[1, 2, 3].map((i) => {
              const Icon = OP_ICONS[i];
              return (
                <button key={i} onClick={() => onBegin(i)}>
                  <Icon size={20} />
                  {VERBS[i]}
                </button>
              );
            })}
          </div>
        )}

        {dialog.kind === "merge" && (
          <Confirm text={`The two parts will be combined back into Block ${block.parent}.`} action="Merge" onCancel={close} onConfirm={onMerge} />
        )}
        {dialog.kind === "remove" && (
          <Confirm
            danger
            text="This coverage will be removed from the map."
            action="Delete"
            onCancel={() => onOpen({ kind: "history" })}
            onConfirm={() => onDelete(dialog.index)}
          />
        )}
        {dialog.kind === "reset" && (
          <Confirm danger text="All splits and marked work will be cleared." action="Reset" onCancel={() => onOpen({ kind: "about" })} onConfirm={onReset} />
        )}
      </div>
    </dialog>
  );
}
