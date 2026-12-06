import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import { defaultInstanceSettings } from "@overlay/overlays/settings";
import type { ActiveTheme } from "@overlay/theme/types";
import { useEffect, useState } from "react";
import type { OverlaySize } from "../../../shared/types";
import { Segmented } from "../controls";
import { OverlayPreview } from "../preview/OverlayPreview";

/** Overlays the theme preview can show, in picker order. */
export const SHOWCASE_IDS = ["relative", "leaderboard", "fuel", "delta-bar", "inputs"] as const;
type ShowcaseId = (typeof SHOWCASE_IDS)[number];

const LABELS: Record<ShowcaseId, string> = {
  relative: "Relative",
  leaderboard: "Leaderboard",
  fuel: "Fuel",
  "delta-bar": "Delta Bar",
  inputs: "Inputs",
};

const noop = (): void => undefined;

/**
 * A real overlay on demo data, drawn in the theme being looked at, using the overlay's own
 * stored settings and size so it looks the way it will on screen.
 */
export function ThemeShowcase({ theme, label }: { theme: ActiveTheme; label: string }) {
  const [id, setId] = useState<ShowcaseId>("relative");
  const [all, setAll] = useState<Record<string, OverlayInstanceSettings>>({});
  const [sizes, setSizes] = useState<Record<string, OverlaySize>>({});
  useEffect(() => {
    const api = window.overlayApi.overlays;
    let alive = true;
    void api.getAll().then((s) => {
      if (alive) setAll(s);
    });
    void api.getSizes().then((s) => {
      if (alive) setSizes(s);
    });
    const offSizes = api.onSizesChanged(setSizes);
    const offChanged = api.onChanged((changed, s) => setAll((prev) => ({ ...prev, [changed]: s })));
    return () => {
      alive = false;
      offSizes();
      offChanged();
    };
  }, []);
  const manifest = OVERLAY_MANIFESTS.find((m) => m.id === id);
  if (!manifest) return null;
  return (
    <div className="ap-showcase">
      <div className="ap-showcase-head">
        <span className="ap-showcase-label">{label}</span>
        <Segmented<ShowcaseId>
          label="Preview overlay"
          value={id}
          options={SHOWCASE_IDS.map((v) => ({ value: v, label: LABELS[v] }))}
          onChange={setId}
        />
      </div>
      <OverlayPreview
        key={id}
        manifest={manifest}
        settings={all[id] ?? defaultInstanceSettings(manifest)}
        size={sizes[id] ?? null}
        onMeasure={noop}
        theme={theme}
        maxHeightShare={0.5}
      />
    </div>
  );
}
