"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MousePointer2, Pause, Play, RotateCcw, X } from "lucide-react";
import { cellsFor, center, type Pt } from "@/lib/field-map/geometry";
import { byParent, DEFAULT_BLOCK, DEFAULT_LAYERS, type Layers } from "@/lib/field-map/model";

export interface GuideApi {
  compact: boolean;
  project: (p: Pt) => { x: number; y: number };
  reset: (op: number, sel: string) => void;
  mapClick: (p: Pt) => void;
  setTarget: (acres: string) => void;
  setLayers: (l: Layers) => void;
  setLayersOpen: (open: boolean) => void;
  closeDialog: () => void;
}

const SEEN_KEY = "uv-tupelo-guide-seen";
export function shouldAutoplayGuide() {
  if (new URLSearchParams(location.search).has("guide")) return true;
  try {
    return !localStorage.getItem(SEEN_KEY);
  } catch {
    return false;
  }
}
export function markGuideSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {}
}

interface Stage {
  api: () => GuideApi;
  wait: (ms: number) => Promise<void>;
  click: (selector: string, ms?: number) => Promise<void>;
  clickMap: (p: Pt, ms?: number) => Promise<void>;
  moveTo: (selector: string, fx?: number) => Promise<void>;
  slide: (from: number, to: number, max: number) => Promise<void>;
  point: (selector: string | null) => void;
}

const MARK_BLOCK = byParent(DEFAULT_BLOCK)!;
const SPLIT_BLOCK = byParent("I")!;
const CELLS = (() => {
  const all = cellsFor(MARK_BLOCK.g);
  const best = Math.max(...all.map((c) => c.area));
  return all.filter((c) => c.area > best * 0.95).slice(1, 4);
})();

const STEPS: { title: string; text: string; run: (s: Stage) => Promise<void> }[] = [
  {
    title: "Pick an activity",
    text: "Choose Mow, Spray, or Wick.",
    run: async (s) => {
      await s.wait(500);
      await s.click(".fm-toolbar button:nth-child(2)");
      await s.wait(700);
    },
  },
  {
    title: "Select a block",
    text: "Click any block on the map or in the list.",
    run: async (s) => {
      await s.clickMap(center(MARK_BLOCK.g));
      await s.wait(900);
    },
  },
  {
    title: "Mark acres",
    text: "Open Mark acres and tap the cells you worked.",
    run: async (s) => {
      await s.click(".actions .primary");
      await s.wait(1000);
      for (const c of CELLS) await s.clickMap(center(c.g), 380);
      await s.wait(500);
    },
  },
  {
    title: "Save your work",
    text: "Coverage and progress update right away.",
    run: async (s) => {
      await s.click(".buttons .primary");
      await s.wait(1100);
      if (!s.api().compact) {
        s.point(".overview");
        await s.wait(1200);
        s.point(null);
      }
    },
  },
  {
    title: "Split a block",
    text: "Divide a block in two by acreage or with a line.",
    run: async (s) => {
      s.api().mapClick(center(SPLIT_BLOCK.g));
      await s.wait(300);
      await s.click(".actions .btn:first-child");
      await s.wait(1100);
      const half = SPLIT_BLOCK.area / 2;
      await s.moveTo(".fm-slider", 0.5);
      await s.slide(half, SPLIT_BLOCK.area * 0.3, SPLIT_BLOCK.area);
      await s.wait(500);
      await s.click(".buttons .primary");
      await s.wait(1200);
    },
  },
  {
    title: "Toggle layers",
    text: "Show or hide site features.",
    run: async (s) => {
      await s.click(".fm-zoom button:last-child");
      await s.wait(900);
      await s.click(".fm-tools button");
      await s.wait(400);
      await s.click(".layer-group:last-child label:last-child .switch");
      await s.wait(1400);
      s.api().setLayersOpen(false);
      s.api().setLayers(DEFAULT_LAYERS);
    },
  },
  {
    title: "Review the work log",
    text: "Find, revisit, or export everything you marked.",
    run: async (s) => {
      if (s.api().compact) {
        await s.click(".fm-meter");
        await s.wait(400);
      }
      await s.click(".footer button");
      await s.wait(2400);
      s.api().closeDialog();
      await s.wait(300);
    },
  },
];

const CANCELLED = Symbol("cancelled");

export function FieldMapGuide({
  api,
  onClose,
  onTakeOver,
}: {
  api: React.MutableRefObject<GuideApi>;
  onClose: () => void;
  onTakeOver: (finished: boolean, pressing: boolean) => void;
}) {
  const [step, setStep] = useState(0);
  const [run, setRun] = useState(0);
  const [paused, setPaused] = useState(false);
  const [finished, setFinished] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number; ms: number } | null>(null);
  const [ripple, setRipple] = useState(0);
  const [spot, setSpot] = useState<DOMRect | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const stopped = useRef(false);
  const scripted = useRef(false);
  const takeOver = useRef((pressing: boolean) => {});
  takeOver.current = (pressing) => {
    if (stopped.current) return;
    stopped.current = true;
    flushSync(() => onTakeOver(finished, pressing));
  };

  // Any interaction outside the guide bar hands control to the user,
  // except the clicks the guide performs itself.
  useEffect(() => {
    const events = ["pointerdown", "mousedown", "touchstart", "click", "wheel", "keydown"] as const;
    const handler = (e: Event) => {
      if (scripted.current || (e.target as Element).closest?.(".guide-bar")) return;
      if (e instanceof KeyboardEvent && ["Escape", "Shift", "Meta", "Control", "Alt"].includes(e.key)) return;
      takeOver.current(["pointerdown", "mousedown", "touchstart", "keydown"].includes(e.type));
    };
    events.forEach((t) => window.addEventListener(t, handler, { capture: true, passive: true }));
    return () => events.forEach((t) => window.removeEventListener(t, handler, { capture: true }));
  }, []);

  useEffect(() => {
    let alive = true;
    const live = () => alive && !stopped.current;
    const find = (sel: string) => document.querySelector<HTMLElement>(`.field-map ${sel}`);

    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        let left = ms;
        let last = performance.now();
        const tick = () => {
          if (!live()) return reject(CANCELLED);
          const now = performance.now();
          if (!pausedRef.current) left -= now - last;
          last = now;
          if (left <= 0) return resolve();
          setTimeout(tick, Math.min(50, left));
        };
        tick();
      });

    const glide = async (x: number, y: number, ms: number) => {
      setCursor({ x, y, ms });
      await wait(ms + 80);
    };
    const press = async (act: () => void) => {
      setRipple((n) => n + 1);
      await wait(160);
      if (!live()) throw CANCELLED;
      act();
      // Let React commit before the next action reads state.
      await new Promise((r) => setTimeout(r, 60));
      if (!live()) throw CANCELLED;
      await wait(120);
    };
    const at = (sel: string, fx = 0.5) => {
      const r = find(sel)?.getBoundingClientRect();
      return r ? { x: r.left + r.width * fx, y: r.top + r.height / 2 } : null;
    };

    const stage: Stage = {
      api: () => api.current,
      wait,
      moveTo: async (sel, fx) => {
        const p = at(sel, fx);
        if (p) await glide(p.x, p.y, 550);
      },
      click: async (sel, ms = 550) => {
        const p = at(sel);
        if (!p) return;
        await glide(p.x, p.y, ms);
        await press(() => {
          scripted.current = true;
          try {
            find(sel)?.click();
          } finally {
            scripted.current = false;
          }
        });
      },
      clickMap: async (pt, ms = 550) => {
        const p = api.current.project(pt);
        await glide(p.x, p.y, ms);
        await press(() => api.current.mapClick(pt));
      },
      slide: async (from, to, max) => {
        const frames = 10;
        for (let i = 1; i <= frames; i++) {
          const v = from + ((to - from) * i) / frames;
          api.current.setTarget(v.toFixed(1));
          const p = at(".fm-slider", v / max);
          if (p) setCursor({ ...p, ms: 60 });
          await wait(60);
        }
      },
      point: (sel) => setSpot(sel ? find(sel)?.getBoundingClientRect() ?? null : null),
    };

    (async () => {
      try {
        setFinished(false);
        setSpot(null);
        setStep(0);
        api.current.reset(0, "Q");
        const map = find(".fm-map")!.getBoundingClientRect();
        setCursor({ x: map.left + map.width / 2, y: map.top + map.height / 2, ms: 0 });
        await wait(400);
        for (let i = 0; i < STEPS.length; i++) {
          setStep(i);
          await STEPS[i].run(stage);
        }
        setCursor(null);
        setFinished(true);
      } catch (e) {
        if (e !== CANCELLED) throw e;
      }
    })();

    return () => {
      alive = false;
    };
  }, [run, api]);

  const replay = () => {
    setPaused(false);
    setRun((n) => n + 1);
  };
  const current = STEPS[step];

  return (
    <>
      {spot && <div className="guide-spot" style={{ left: spot.left - 4, top: spot.top - 4, width: spot.width + 8, height: spot.height + 8 }} />}
      {cursor && (
        <div className="guide-cursor" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transitionDuration: `${cursor.ms}ms` }}>
          {ripple > 0 && <i key={ripple} />}
          <MousePointer2 size={26} />
        </div>
      )}
      <div className="guide-bar" role="region" aria-label="Quick guide">
        <div className="guide-steps" aria-hidden="true">
          {STEPS.map((s, i) => (
            <i key={s.title} className={finished || i < step ? "past" : i === step ? "now" : ""} />
          ))}
        </div>
        <div className="guide-copy" key={finished ? "end" : step} aria-live="polite">
          <strong>{finished ? "You’re all set" : current.title}</strong>
          <span>{finished ? "Your own map is ready to use." : current.text}</span>
        </div>
        {!finished && <span className="guide-hint">Click anywhere to take over</span>}
        <div className="guide-controls">
          {!finished && (
            <button className="icon-btn" aria-label={paused ? "Play" : "Pause"} title={paused ? "Play" : "Pause"} onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={17} /> : <Pause size={17} />}
            </button>
          )}
          <button className="icon-btn" aria-label="Replay" title="Replay" onClick={replay}>
            <RotateCcw size={17} />
          </button>
          {finished ? (
            <button className="btn primary" onClick={onClose}>
              Start using
            </button>
          ) : (
            <button className="icon-btn" aria-label="Close guide" title="Close (Esc)" onClick={onClose}>
              <X size={18} />
            </button>
          )}
        </div>
      </div>
    </>
  );
}
