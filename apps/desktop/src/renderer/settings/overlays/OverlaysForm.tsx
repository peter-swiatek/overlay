import type { OverlayInstanceSettings, OverlayManifest } from "@overlay/overlays/contract";
import type { OverlaySize } from "../../../shared/types";
import type { DisplayPrefs } from "@overlay/ui/types";
import { OverlayPreview, type PreviewMeasure } from "../preview/OverlayPreview";
import { useState, type ReactNode } from "react";
import "./overlays.css";
import { OverlayPanel, type SendPatch } from "./OverlayPanel";
import {
  canAddInstance,
  listOverlays,
  settingsOf,
  simState,
  type OverlayEntry,
  type SimContext,
} from "./model";

export interface OverlaysFormProps {
  /** The note on whose settings the panel edits (see LayoutSettingsNote). */
  layoutNote?: (instanceId: string) => ReactNode;
  /** More header buttons for the selected overlay (Copy to layout). */
  headerActions?: (instanceId: string, title: string) => ReactNode;
  manifests: readonly OverlayManifest[];
  /** Settings by instance id. */
  all: Readonly<Record<string, OverlayInstanceSettings>>;
  developerEnabled: boolean;
  selectedId: string | null;
  sim: SimContext;
  /** Real on-screen overlay sizes, by overlay id; empty until known. */
  sizes: Readonly<Record<string, OverlaySize>>;
  prefs: DisplayPrefs;
  onSelect(id: string): void;
  onToggle(id: string, enabled: boolean): void;
  send(id: string, patch: Parameters<SendPatch>[0], debounceKey?: string): void;
  onReset(id: string): void;
  /** Adds another instance of the overlay `id` is an instance of. */
  onAddInstance(id: string): void;
  /** Removes an added instance. */
  onRemoveInstance(id: string): void;
}

/** The first active overlay instance, else the first listed one. */
export function defaultSelection(
  manifests: readonly OverlayManifest[],
  all: OverlaysFormProps["all"],
  developerEnabled: boolean,
): string | null {
  const { active, available } = listOverlays(manifests, all, developerEnabled);
  return (active[0] ?? available[0])?.id ?? null;
}

/** True when the overlay's name or description contains every word of the search. */
export function matchesQuery(e: OverlayEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${e.title} ${e.manifest.title} ${e.manifest.description}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

export function OverlaysForm(props: OverlaysFormProps) {
  const { manifests, all, developerEnabled, sim, prefs } = props;
  const [measure, setMeasure] = useState<{ id: string; m: PreviewMeasure } | null>(null);
  const [query, setQuery] = useState("");
  const { active, available } = listOverlays(manifests, all, developerEnabled);
  const matches = (e: OverlayEntry): boolean => matchesQuery(e, query);
  const selected =
    [...active, ...available].find((m) => m.id === props.selectedId) ?? active[0] ?? available[0];
  const group = (title: string, list: OverlayEntry[]) => (
    <section className="ov-group" aria-label={title}>
      <h2>
        {title}
        <span className="ov-group-count">{list.length}</span>
      </h2>
      {list.length === 0 && <p className="muted">{query ? "No matches" : "None"}</p>}
      <ul className="ov-list">
        {list.map((e) => {
          const m = e.manifest;
          const state = simState(m.sims, sim);
          const enabled = settingsOf(m, all, e.id).enabled;
          return (
            <li
              key={e.id}
              className="ov-item"
              data-selected={e.id === selected?.id || undefined}
              data-instance={e.added || undefined}
              aria-disabled={state.disabled || undefined}
            >
              <button
                type="button"
                className="ov-item-main"
                aria-current={e.id === selected?.id ? "true" : undefined}
                onClick={() => props.onSelect(e.id)}
              >
                <span className="ov-item-title">
                  {e.title}
                  {state.badge && <em className="ctl-badge">{state.badge}</em>}
                </span>
                <small className="muted ov-item-desc">
                  {e.added ? `Another ${m.title} window` : m.description}
                </small>
              </button>
              {enabled ? (
                <button
                  type="button"
                  className="ov-item-act"
                  data-kind="remove"
                  aria-label={`Remove ${e.title}`}
                  title={`Remove ${e.title} from the screen`}
                  onClick={() => props.onToggle(e.id, false)}
                >
                  <TrashIcon />
                </button>
              ) : (
                <button
                  type="button"
                  className="ov-item-act"
                  data-kind="add"
                  aria-label={`Add ${e.title}`}
                  title={state.disabled ? state.badge : `Add ${e.title} to the screen`}
                  disabled={state.disabled}
                  onClick={() => props.onToggle(e.id, true)}
                >
                  <PlusIcon />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <div className="ov-container">
      <div className="ov-page">
        <div className="ov-left">
          <input
            type="search"
            className="ov-search"
            aria-label="Find an overlay"
            placeholder="Find an overlay"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {group("Active overlays", active.filter(matches))}
          {group("Available overlays", available.filter(matches))}
        </div>
        <div className="ov-right">
          {selected ? (
            <OverlayPanel
              key={selected.id}
              manifest={selected.manifest}
              instanceId={selected.id}
              layoutNote={props.layoutNote?.(selected.id)}
              headerActions={props.headerActions?.(selected.id, selected.title)}
              canAddInstance={canAddInstance(selected.manifest, all)}
              onAddInstance={() => props.onAddInstance(selected.id)}
              onRemoveInstance={() => props.onRemoveInstance(selected.id)}
              settings={settingsOf(selected.manifest, all, selected.id)}
              enabled={settingsOf(selected.manifest, all, selected.id).enabled}
              enableDisabled={simState(selected.manifest.sims, sim).disabled}
              onToggle={(next) => props.onToggle(selected.id, next)}
              sim={sim}
              prefs={prefs}
              measure={measure?.id === selected.id ? measure.m : null}
              send={(patch, key) => props.send(selected.id, patch, key)}
              onReset={() => props.onReset(selected.id)}
              preview={
                <aside className="ov-preview" aria-label="Preview">
                  <OverlayPreview
                    key={selected.id}
                    manifest={selected.manifest}
                    settings={settingsOf(selected.manifest, all, selected.id)}
                    size={props.sizes[selected.id] ?? null}
                    onMeasure={(next) =>
                      setMeasure((prev) =>
                        prev &&
                        prev.id === selected.id &&
                        prev.m.tableWidthPx === next.tableWidthPx &&
                        prev.m.chPx === next.chPx
                          ? prev
                          : { id: selected.id, m: next },
                      )
                    }
                  />
                </aside>
              }
            />
          ) : (
            <p className="muted">No overlays.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M6 2h4M2.5 4h11M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4M6.5 6.5v5M9.5 6.5v5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M8 3v10M3 8h10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
