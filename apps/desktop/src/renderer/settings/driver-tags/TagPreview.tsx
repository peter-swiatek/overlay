import { useMemo } from "react";
import { OverlayRuntimeContext, moduleById, staticRuntime } from "@overlay/overlays";
import { buildDriverTagMap, normaliseDriverName } from "@overlay/overlays/driver-tags";
import { fixtureFrame } from "@overlay/overlays/fixtures";
import { applySettingsPatch, defaultInstanceSettings } from "@overlay/overlays/settings";
import type { TelemetryFrame } from "@overlay/sim-core/types";
import type { DriverTagsConfig } from "../../../shared/driver-tags-types";
import { ThemeScope } from "../appearance/ThemeScope";
import { useActiveTheme } from "../preview/OverlayPreview";
import "../preview/preview.css";
import { previewCars, type PreviewCar } from "./model";

const OWN_INDEX = 2;

/** The preview's frame: five cars in a row on track, the middle one yours, one second apart. */
function previewFrame(cars: readonly PreviewCar[]): TelemetryFrame {
  return fixtureFrame({
    // Matched by name, as in LMU, so drivers of either sim show their tag.
    sim: "lmu",
    playerCarIdx: OWN_INDEX,
    cars: cars.map((car, i) => ({
      carIdx: i,
      driverName: car.name,
      carNumber: car.carNumber,
      position: i + 3,
      classPosition: i + 3,
      lapsCompleted: 6,
      lapInProgress: 7,
      lapDistPct: 0.6 - i * 0.01,
      isOnTrack: true,
    })),
    standings: cars.map((_, i) => ({ carIdx: i, position: i + 3, classPosition: i + 3 })),
    gaps: cars
      .map((_, i) => ({
        carIdx: i,
        gapS: [-2.4, -1.1, 0, 0.8, 3.2][i] ?? 0,
        tier: "position" as const,
      }))
      .filter((g) => g.carIdx !== OWN_INDEX),
  });
}

/** A Relative with your tags, drawn by the real overlay in the active theme. */
export function TagPreview({ config }: { config: DriverTagsConfig }) {
  const theme = useActiveTheme();
  const module = moduleById("relative");
  const cars = useMemo(() => previewCars(config), [config]);
  const runtime = useMemo(() => {
    const map = buildDriverTagMap(
      config.tags,
      cars.flatMap((c) =>
        c.tagId === null
          ? []
          : [
              {
                sim: "lmu" as const,
                key: normaliseDriverName(c.name),
                name: c.name,
                tagId: c.tagId,
              },
            ],
      ),
    );
    return staticRuntime(previewFrame(cars), { driverTags: map });
  }, [config.tags, cars]);
  const settings = useMemo(() => {
    if (module === undefined) return null;
    const base = defaultInstanceSettings(module.manifest);
    return applySettingsPatch(module.manifest, base, {
      options: { "weather-header": false, "session-footer": false, "row-labels": false },
    });
  }, [module]);
  if (module === undefined || settings === null) return null;
  const { Component } = module;
  return (
    <div className="dt-preview" aria-label="Relative preview">
      <ThemeScope theme={theme.theme} typography={theme.typography} className="pv-window">
        <OverlayRuntimeContext.Provider value={runtime}>
          <Component settings={settings} />
        </OverlayRuntimeContext.Provider>
      </ThemeScope>
    </div>
  );
}
