import { useEffect, useMemo, useState } from "react";
import type { OverlayInstanceSettings, OverlayManifest } from "@overlay/overlays/contract";
import { manifestForInstance } from "@overlay/overlays/instances";
import { defaultCommonSettings, defaultOptions } from "@overlay/overlays/settings";
import type { DisplayPrefs } from "@overlay/ui/types";
import { SHARED_SETTINGS, type LayoutView, type LayoutsState } from "../../../shared/layout-types";
import type { OverlaySize } from "../../../shared/types";
import { browserTimer, createDebouncer } from "../overlays/debounce";
import { OverlayPanel } from "../overlays/OverlayPanel";
import { createOverlaySender, type AllSettings } from "../overlays/sender";
import { OverlayPreview, type PreviewMeasure } from "../preview/OverlayPreview";

/** Where edits of `instanceId` in `layout` go: its own copy, or the shared settings. */
export function settingsTarget(layout: LayoutView, instanceId: string): string {
  return instanceId in layout.own ? layout.id : SHARED_SETTINGS;
}

/**
 * The settings `layout` shows `instanceId` with: its own copy, else the shared settings (set
 * aside while the layout on screen has its own copy, else the overlay's live settings). The name
 * and on/off always come from the live settings.
 */
export function settingsInLayout(
  state: LayoutsState,
  layout: LayoutView,
  instanceId: string,
  live: OverlayInstanceSettings,
): OverlayInstanceSettings {
  const copy = layout.own[instanceId] ?? state.shared[instanceId];
  return copy ? { ...live, common: copy.common, options: copy.options } : live;
}

/**
 * One overlay's full settings editor inside the Layouts page, editing what `layout` uses for
 * it: its own copy or the shared settings, chosen with the switch at the top.
 */
export function LayoutOverlayEditor({
  state,
  layout,
  instanceId,
  live,
  manifests,
  prefs,
  size,
  onSetOwn,
}: {
  state: LayoutsState;
  layout: LayoutView;
  instanceId: string;
  /** Every instance's live settings. */
  live: Readonly<Record<string, OverlayInstanceSettings>>;
  manifests: readonly OverlayManifest[];
  prefs: DisplayPrefs;
  size: OverlaySize | null;
  onSetOwn(on: boolean): void;
}) {
  const manifest = manifestForInstance(instanceId, manifests);
  const current = live[instanceId];
  const target = settingsTarget(layout, instanceId);
  const shown = current ? settingsInLayout(state, layout, instanceId, current) : undefined;
  const [local, setLocal] = useState<AllSettings>({});
  const [measure, setMeasure] = useState<PreviewMeasure | null>(null);
  const debouncer = useMemo(() => createDebouncer(browserTimer), []);
  // One sender per place the edits go; a new target starts from what it holds.
  const sender = useMemo(() => {
    debouncer.flush();
    return createOverlaySender({
      manifests,
      debouncer,
      update: (id, patch) => window.overlayApi.layouts.updateSettings(target, id, patch),
      publish: setLocal,
    });
  }, [debouncer, manifests, target]);
  const shownKey = JSON.stringify(shown ?? null);
  useEffect(() => {
    if (shown) sender.load({ [instanceId]: shown });
    // Loaded once per sender; later changes arrive below as echoes.
  }, [sender, instanceId]);
  useEffect(() => {
    if (shown) sender.incoming(instanceId, shown);
  }, [shownKey]);
  useEffect(() => () => debouncer.flush(), [debouncer]);
  if (!manifest || !shown) return <p className="muted">This overlay no longer exists.</p>;
  const settings = local[instanceId] ?? shown;
  const own = target !== SHARED_SETTINGS;
  const others = state.layouts.filter((l) => l.id !== layout.id && instanceId in l.own);
  return (
    <div className="lay-editor">
      <OverlayPanel
        key={`${layout.id}:${instanceId}:${target}`}
        manifest={manifest}
        instanceId={instanceId}
        settings={settings}
        sim={layout.match.game}
        prefs={prefs}
        measure={measure}
        send={(patch, key) => sender.send(instanceId, patch, key)}
        onReset={() =>
          sender.send(instanceId, {
            common: defaultCommonSettings(manifest),
            options: defaultOptions(manifest),
          })
        }
        layoutNote={
          <div className="lay-editor-switch">
            <div className="lay-seg" role="group" aria-label="Whose settings">
              <button
                type="button"
                aria-pressed={!own}
                onClick={() => {
                  debouncer.flush();
                  onSetOwn(false);
                }}
              >
                Shared settings
              </button>
              <button
                type="button"
                aria-pressed={own}
                onClick={() => {
                  debouncer.flush();
                  onSetOwn(true);
                }}
              >
                Own settings for this layout
              </button>
            </div>
            <p className="ov-layout-note" data-own={own || undefined}>
              {own ? (
                <span>
                  Changes here apply to <b>{layout.name}</b> only. The other layouts keep their
                  settings.
                </span>
              ) : (
                <span>
                  Changes here apply to every layout without its own settings
                  {others.length > 0 ? ` (not ${others.map((l) => l.name).join(", ")})` : ""}.
                </span>
              )}
            </p>
          </div>
        }
        preview={
          <aside className="ov-preview" aria-label="Preview">
            <OverlayPreview
              key={instanceId}
              manifest={manifest}
              settings={settings}
              size={size}
              onMeasure={(next) =>
                setMeasure((prev) =>
                  prev && prev.tableWidthPx === next.tableWidthPx && prev.chPx === next.chPx
                    ? prev
                    : next,
                )
              }
            />
          </aside>
        }
      />
    </div>
  );
}
