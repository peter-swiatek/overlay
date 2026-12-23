import { useEffect, useRef, useState } from "react";
import type { LayoutsState } from "../../../shared/layout-types";
import { Button } from "../controls";
import "./layouts.css";

/**
 * "Copy to layout" on the Overlays page: copies the overlay's settings as they are now to the
 * layouts picked (each gets them as its own settings, with the overlay turned on), and to the
 * shared settings when the layout on screen has its own.
 */
export function CopyToLayout({
  state,
  instanceId,
  title,
  onCopy,
}: {
  state: LayoutsState;
  instanceId: string;
  /** The overlay's name, for the menu heading. */
  title: string;
  onCopy(layoutIds: string[], shared: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [shared, setShared] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const targets = state.layouts.filter((l) => l.id !== state.activeId);
  const active = state.layouts.find((l) => l.id === state.activeId);
  // Without its own copy on screen, the settings shown already are the shared ones.
  const offerShared = active !== undefined && instanceId in active.own;
  const count = picked.length + (shared ? 1 : 0);
  const close = (): void => {
    setOpen(false);
    setPicked([]);
    setShared(false);
  };
  return (
    <div className="lay-copy" ref={ref}>
      <Button variant="primary" expanded={open} onClick={() => setOpen((o) => !o)}>
        ⧉ Copy to layout
      </Button>
      {open && (
        <div className="lay-menu lay-copy-menu" role="dialog" aria-label="Copy to layout">
          <div className="lay-copy-head">
            <b>Copy these {title} settings to…</b>
            <small>Each layout gets them as its own settings and turns the {title} on.</small>
          </div>
          <hr />
          {targets.map((l) => (
            <label key={l.id} className="lay-copy-row">
              <input
                type="checkbox"
                checked={picked.includes(l.id)}
                onChange={(e) =>
                  setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))
                }
              />
              {l.name}
              {instanceId in l.own && <em>has own settings</em>}
            </label>
          ))}
          {offerShared && (
            <label className="lay-copy-row">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
              />
              Shared settings (every layout without its own)
            </label>
          )}
          <hr />
          <div className="lay-copy-actions">
            <Button onClick={close}>Cancel</Button>
            <Button
              variant="primary"
              disabled={count === 0}
              onClick={() => {
                onCopy(picked, shared);
                close();
              }}
            >
              {count === 0 ? "Copy" : `Copy to ${count} ${count === 1 ? "layout" : "layouts"}`}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
