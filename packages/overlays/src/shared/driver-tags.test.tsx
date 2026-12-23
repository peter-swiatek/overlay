import type { TelemetryFrame, TrackOutline } from "@overlay/sim-core/types";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OverlayInstanceSettings, OverlayManifest } from "../contract";
import { battleBoxManifest } from "../battle-box/manifest";
import { BattleBoxOverlay } from "../battle-box/BattleBoxOverlay";
import { battleFrame } from "../battle-box/test-support";
import { flatTrackMapManifest } from "../flat-track-map/manifest";
import { FlatTrackMapOverlay } from "../flat-track-map/FlatTrackMapOverlay";
import { LeaderboardOverlay } from "../leaderboard/LeaderboardOverlay";
import { leaderboardManifest } from "../leaderboard/manifest";
import { relativeManifest } from "../relative/manifest";
import { RelativeOverlay } from "../relative/RelativeOverlay";
import { OverlayRuntimeContext, staticRuntime, type TrackMapData } from "../runtime";
import { applySettingsPatch, defaultInstanceSettings } from "../settings";
import { trackMapManifest } from "../track-map/manifest";
import { TrackMapOverlay } from "../track-map/TrackMapOverlay";
import {
  buildDriverTagMap,
  driverTagKey,
  EMPTY_DRIVER_TAG_MAP,
  normaliseDriverName,
  readableTextColour,
  readDriverTagsMarker,
  readDriverTagsMode,
  resolveDriverTag,
  TAG_TEXT_DARK,
  TAG_TEXT_LIGHT,
  type DriverTagMap,
} from "./driver-tags";
import { fixtureFrame } from "./fixtures";

const TAGS = [
  { id: "rival", name: "Rival", colour: "#9333ea" },
  { id: "friend", name: "Friend", colour: "#2563eb" },
  { id: "careful", name: "Careful", colour: "#facc15" },
];

/** Invented drivers: two by iRacing member id, one by LMU name, one iRacing name only. */
const MAP: DriverTagMap = buildDriverTagMap(TAGS, [
  { sim: "iracing", key: "101", name: "Ada Testova", tagId: "rival" },
  { sim: "iracing", key: "202", name: "Ben Sample", tagId: "friend" },
  { sim: "lmu", key: "clara fictional", name: "Clara Fictional", tagId: "careful" },
  { sim: "lmu", key: "ghost", name: "Ghost", tagId: "gone" },
]);

describe("driver tag keys and lookup", () => {
  it("normalises names: case, spaces and full-width forms", () => {
    expect(normaliseDriverName("  Clara   FICTIONAL ")).toBe("clara fictional");
    expect(normaliseDriverName("Ｃｌａｒａ Fictional")).toBe("clara fictional");
  });

  it("keys iRacing drivers by member id and LMU drivers by name", () => {
    expect(driverTagKey("iracing", 101, "Ada Testova")).toBe("101");
    expect(driverTagKey("iracing", null, "Ada Testova")).toBe("ada testova");
    expect(driverTagKey("lmu", 7, " Clara  Fictional")).toBe("clara fictional");
  });

  it("matches an iRacing car by member id, whatever its name", () => {
    expect(resolveDriverTag(MAP, "iracing", 101, "Renamed Driver")?.name).toBe("Rival");
    // Same name, another member: not the tagged driver.
    expect(resolveDriverTag(MAP, "iracing", 999, "Ada Testova")).toBeNull();
  });

  it("falls back to the name for an iRacing car without a member id", () => {
    expect(resolveDriverTag(MAP, "iracing", null, "ben sample")?.id).toBe("friend");
  });

  it("matches LMU cars by name in LMU only", () => {
    expect(resolveDriverTag(MAP, "lmu", null, "CLARA fictional")?.id).toBe("careful");
    expect(resolveDriverTag(MAP, "iracing", null, "Clara Fictional")).toBeNull();
    expect(resolveDriverTag(MAP, "lmu", null, "Ada Testova")).toBeNull();
  });

  it("searches every sim when the sim is unknown", () => {
    expect(resolveDriverTag(MAP, null, null, "Clara Fictional")?.id).toBe("careful");
  });

  it("drops drivers of a tag that no longer exists, and handles no map", () => {
    expect(resolveDriverTag(MAP, "lmu", null, "Ghost")).toBeNull();
    expect(resolveDriverTag(undefined, "lmu", null, "Clara Fictional")).toBeNull();
    expect(resolveDriverTag(EMPTY_DRIVER_TAG_MAP, "iracing", 101, null)).toBeNull();
  });

  it("returns the same object for the same tag, so rows compare equal", () => {
    expect(resolveDriverTag(MAP, "iracing", 101, null)).toBe(
      resolveDriverTag(MAP, "iracing", 101, "x"),
    );
  });

  it("picks readable badge text", () => {
    expect(readableTextColour("#9333ea")).toBe(TAG_TEXT_LIGHT);
    expect(readableTextColour("#facc15")).toBe(TAG_TEXT_DARK);
    expect(readableTextColour("not a colour")).toBe(TAG_TEXT_LIGHT);
    expect(resolveDriverTag(MAP, "lmu", null, "Clara Fictional")?.text).toBe(TAG_TEXT_DARK);
  });

  it("reads the overlay options, defaulting to bar + badge and the marker", () => {
    const settings = (v?: string): OverlayInstanceSettings =>
      ({ options: v === undefined ? {} : { "driver-tags": v } }) as OverlayInstanceSettings;
    expect(readDriverTagsMode(settings())).toBe("bar-badge");
    expect(readDriverTagsMode(settings("bar"))).toBe("bar");
    expect(readDriverTagsMode(settings("junk"))).toBe("bar-badge");
    expect(readDriverTagsMarker(settings())).toBe(true);
    expect(readDriverTagsMarker(settings("off"))).toBe(false);
  });

  it("is offered by the tables and the maps with the documented defaults", () => {
    for (const m of [relativeManifest, leaderboardManifest, battleBoxManifest]) {
      expect(defaultInstanceSettings(m).options["driver-tags"]).toBe("bar-badge");
    }
    for (const m of [trackMapManifest, flatTrackMapManifest]) {
      expect(defaultInstanceSettings(m).options["driver-tags"]).toBe("marker");
    }
  });
});

/** iRacing: the player (car 0), Ada (member 101, Rival) and Ben (202, Friend), and an untagged car. */
function tableFrame(): TelemetryFrame {
  return fixtureFrame({
    playerCarIdx: 0,
    cars: [
      { carIdx: 0, driverName: "Max Example", carNumber: "11", position: 2, driverId: 1 },
      { carIdx: 1, driverName: "Ada Testova", carNumber: "22", position: 1, driverId: 101 },
      { carIdx: 2, driverName: "Ben Sample", carNumber: "33", position: 3, driverId: 202 },
      { carIdx: 3, driverName: "Dmitri Placeholder", carNumber: "44", position: 4, driverId: 9 },
    ],
    standings: [0, 1, 2, 3].map((i) => ({
      carIdx: i,
      position: [2, 1, 3, 4][i] ?? null,
      classPosition: [2, 1, 3, 4][i] ?? null,
    })),
    gaps: [
      { carIdx: 1, gapS: -1.2, tier: "position" },
      { carIdx: 2, gapS: 0.8, tier: "position" },
      { carIdx: 3, gapS: 1.6, tier: "position" },
    ],
    session: { timing: "time", timeRemainingS: 600 },
  });
}

function renderTable(
  manifest: OverlayManifest,
  Component: typeof RelativeOverlay,
  frame: TelemetryFrame,
  mode?: string,
  map: DriverTagMap | "none" = MAP,
): string {
  const base = defaultInstanceSettings(manifest);
  const settings =
    mode === undefined
      ? base
      : applySettingsPatch(manifest, base, { options: { "driver-tags": mode } });
  return renderToStaticMarkup(
    <OverlayRuntimeContext.Provider
      value={staticRuntime(frame, map === "none" ? {} : { driverTags: map })}
    >
      <Component settings={settings} />
    </OverlayRuntimeContext.Provider>,
  );
}

const bars = (html: string): number => html.split("ov-row--tagged").length - 1;
const badges = (html: string): string[] =>
  [...html.matchAll(/class="ov-tag-badge"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");

describe.each([
  ["Relative", relativeManifest, RelativeOverlay],
  ["Leaderboard", leaderboardManifest, LeaderboardOverlay],
])("%s driver tags", (_name, manifest, Component) => {
  it("draws the bar and the badge by default", () => {
    const html = renderTable(manifest, Component, tableFrame());
    expect(bars(html)).toBe(2);
    expect(badges(html)).toEqual(["Rival", "Friend"]);
    expect(html).toContain("--ov-tag-colour:#9333ea");
    expect(html).toContain("background:#2563eb;color:#ffffff");
  });

  it("draws the bar only in Bar mode", () => {
    const html = renderTable(manifest, Component, tableFrame(), "bar");
    expect(bars(html)).toBe(2);
    expect(badges(html)).toEqual([]);
  });

  it("draws nothing when off, or without tags", () => {
    for (const html of [
      renderTable(manifest, Component, tableFrame(), "off"),
      renderTable(manifest, Component, tableFrame(), undefined, "none"),
      renderTable(manifest, Component, tableFrame(), undefined, EMPTY_DRIVER_TAG_MAP),
    ]) {
      expect(bars(html)).toBe(0);
      expect(badges(html)).toEqual([]);
      expect(html).not.toContain("--ov-tag-colour");
    }
  });

  it("leaves names and gaps in their status colours and car numbers without #", () => {
    const html = renderTable(manifest, Component, tableFrame());
    // The badge carries the tag colour; the name text itself is never styled by the tag.
    expect(html).not.toMatch(/ov-cell-text"[^>]*style="[^"]*#9333ea/);
    expect(html).not.toContain("#22");
  });
});

describe("Battle Box driver tags", () => {
  it("shows the badge after the name of a tagged car", () => {
    const frame = battleFrame();
    const name = frame.state.cars.find((c) => c.carIdx === 2)?.driverName ?? "";
    const map = buildDriverTagMap(TAGS, [{ sim: "iracing", key: "x", name, tagId: "rival" }]);
    const html = renderTable(battleBoxManifest, BattleBoxOverlay, frame, undefined, map);
    expect(badges(html)).toEqual(["Rival"]);
    expect(bars(html)).toBe(1);
  });
});

function circle(): TrackOutline {
  const points: [number, number][] = [];
  for (let k = 0; k < 400; k++) {
    const a = (k / 400) * 2 * Math.PI;
    points.push([0.5 + 0.5 * Math.sin(a), 0.5 - 0.5 * Math.cos(a)]);
  }
  return {
    version: 1,
    trackKey: "lmu_ring",
    points,
    scaleM: 1000,
    lengthM: 3141,
    source: "world",
    closureErrorM: 0,
    gapPct: 0,
    bridgeM: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/** LMU: the player and Clara (tagged Careful by name) on track. */
function mapFrame(): TelemetryFrame {
  const f = fixtureFrame({
    sim: "lmu",
    playerCarIdx: 0,
    cars: [
      { carIdx: 0, lapDistPct: 0.5, carNumber: "1", driverName: "Max Example", isOnTrack: true },
      {
        carIdx: 1,
        lapDistPct: 0.2,
        carNumber: "7",
        driverName: "Clara Fictional",
        isOnTrack: true,
      },
      { carIdx: 2, lapDistPct: 0.7, carNumber: "9", driverName: "Elif Mockoglu", isOnTrack: true },
    ],
  });
  f.derived.track = {
    trackKey: "lmu_ring",
    outlineReady: true,
    pitExitLapDistPct: null,
    pitExitDistanceM: null,
  };
  return f;
}

function renderMap(Component: typeof TrackMapOverlay, manifest: OverlayManifest, mode?: string) {
  const settings = defaultInstanceSettings(manifest);
  if (mode !== undefined) settings.options["driver-tags"] = mode;
  const track: TrackMapData = { outline: circle(), corners: [] };
  return renderToStaticMarkup(
    <OverlayRuntimeContext.Provider value={staticRuntime(mapFrame(), { driverTags: MAP }, track)}>
      <Component settings={settings} />
    </OverlayRuntimeContext.Provider>,
  );
}

describe("track map driver tags", () => {
  it("marks a tagged car with a dot in the tag colour, beside the lap rings", () => {
    const html = renderMap(TrackMapOverlay, trackMapManifest);
    expect(html.split('class="track-map-tag"').length - 1).toBe(1);
    expect(html).toContain("fill:#facc15");
    expect(renderMap(TrackMapOverlay, trackMapManifest, "off")).not.toContain("track-map-tag");
  });

  it("marks a tagged car on the flat map too", () => {
    const html = renderMap(FlatTrackMapOverlay, flatTrackMapManifest);
    expect(html.split('class="flat-track-map-tag"').length - 1).toBe(1);
    expect(html).toContain("background:#facc15");
    expect(renderMap(FlatTrackMapOverlay, flatTrackMapManifest, "off")).not.toContain(
      "flat-track-map-tag",
    );
  });
});
