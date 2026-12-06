import { useEffect, useState } from "react";
import type { LayoutsState } from "../../../shared/layout-types";
import "./layouts.css";

/** Follows the layouts (main window): null until the first answer. */
export function useLayoutsState(): [LayoutsState | null, (next: LayoutsState) => void] {
  const [state, setState] = useState<LayoutsState | null>(null);
  useEffect(() => {
    const api = window.overlayApi.layouts;
    let alive = true;
    void api.get().then((s) => {
      if (alive) setState(s);
    });
    const off = api.onChanged(setState);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return [state, setState];
}

/**
 * Says whose settings the Overlays page is editing for one overlay: the layout on screen's own
 * copy, or the shared settings (and which layouts have their own instead), with the switch.
 */
export function LayoutSettingsNote({
  state,
  instanceId,
  onSetOwn,
}: {
  state: LayoutsState;
  instanceId: string;
  /** Gives the overlay its own settings in the layout on screen, or (false) shares them again. */
  onSetOwn(on: boolean): void;
}) {
  const active = state.layouts.find((l) => l.id === state.activeId);
  if (!active) return null;
  const ownHere = active.ownSettings.includes(instanceId);
  const others = state.layouts.filter(
    (l) => l.id !== active.id && l.ownSettings.includes(instanceId),
  );
  if (ownHere) {
    return (
      <div className="ov-layout-note" data-own="">
        <span>
          These settings are for the layout <b>{active.name}</b> only.
        </span>
        <button type="button" className="lay-link" onClick={() => onSetOwn(false)}>
          Use the shared settings
        </button>
      </div>
    );
  }
  return (
    <div className="ov-layout-note">
      <span>
        Shared by {others.length === 0 ? "all layouts" : "all layouts except "}
        {others.map((l, i) => (
          <span key={l.id}>
            {i > 0 && ", "}
            <b>{l.name}</b>
          </span>
        ))}
        .
      </span>
      <button type="button" className="lay-link" onClick={() => onSetOwn(true)}>
        Use own settings in {active.name}
      </button>
    </div>
  );
}
