import type { Flags, TelemetryFrame } from "@overlay/sim-core/types";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OverlayInstanceSettings } from "../contract";
import { OverlayRuntimeContext, staticRuntime, type OverlayRuntime } from "../runtime";
import { applySettingsPatch, defaultInstanceSettings, sanitizeOptionValue } from "../settings";
import { FIXTURE_NAMES, driverRows, fixtureFrame, type DriverRow } from "../shared";
import { LeaderboardOverlay } from "./LeaderboardOverlay";
import { NOMINAL_TABLE_METRICS } from "@overlay/ui/fit";
import { tableWidthsFor } from "../shared/table-fit";
import { leaderboardManifest } from "./manifest";
import { BUNDLED_LOGOS } from "../shared/make-logos";
import {
  classFilterAt,
  leaderboardView,
  pickRows,
  reuseView,
  type DriversAround,
  type LeaderboardViewOptions,
} from "./view";

function noFlags(): Flags {
  return {
    green: false,
    yellow: false,
    fullCourseYellow: false,
    red: false,
    blue: false,
    white: false,
    checkered: false,
    black: false,
    disqualified: false,
    repair: false,
    furled: false,
  };
}

const OPTS: LeaderboardViewOptions = {
  showAll: true,
  around: 3,
  topMyClass: 3,
  topOtherClasses: 2,
  livePositions: false,
  gapDecimals: 1,
  lapDecimals: 3,
};

const CLASSES = [
  { id: "hy", name: "Hypercar", colour: "#ff3333" },
  { id: "p2", name: "LMP2", colour: "#3366ff" },
  { id: "gt", name: "GT3", colour: "#33cc66" },
] as const;

interface FieldCar {
  carIdx: number;
  classId: string;
  position: number | null;
  classPosition: number | null;
  livePosition?: number;
  liveClassPosition?: number;
}

/** Builds a frame from compact car specs; class info only when `multi`. */
function frameOf(cars: FieldCar[], player: number | null, multi = true): TelemetryFrame {
  const byId = new Map<string, (typeof CLASSES)[number]>(CLASSES.map((c) => [c.id, c]));
  return fixtureFrame({
    playerCarIdx: player,
    cars: cars.map((c) => {
      const cls = byId.get(c.classId);
      return {
        carIdx: c.carIdx,
        driverName: FIXTURE_NAMES[c.carIdx % FIXTURE_NAMES.length] ?? null,
        carNumber: String(c.carIdx + 1),
        classId: multi ? c.classId : null,
        className: multi ? (cls?.name ?? null) : null,
        classColour: multi ? (cls?.colour ?? null) : null,
        position: c.position,
        classPosition: c.classPosition,
        lapsCompleted: 3,
        lapDistPct: 0.5,
        lapInProgress: 4,
      };
    }),
    standings: cars.map((c) => ({
      carIdx: c.carIdx,
      position: c.position,
      classPosition: c.classPosition,
      livePosition: c.livePosition ?? c.position,
      liveClassPosition: c.liveClassPosition ?? c.classPosition,
      progressLaps: 3.5,
    })),
  });
}

/** 3 classes of 3 cars, interleaved overall: hy, p2, hy, gt, p2, gt, hy, ... */
function threeClasses(player: number | null = null): TelemetryFrame {
  const order: Array<[string, number]> = [
    ["hy", 1],
    ["p2", 1],
    ["hy", 2],
    ["gt", 1],
    ["p2", 2],
    ["gt", 2],
    ["hy", 3],
    ["p2", 3],
    ["gt", 3],
  ];
  return frameOf(
    order.map(([classId, classPosition], i) => ({
      carIdx: i,
      classId,
      position: i + 1,
      classPosition,
    })),
    player,
  );
}

function fakeRows(n: number, focus = -1): DriverRow[] {
  const frame = frameOf(
    Array.from({ length: n }, (_, i) => ({
      carIdx: i,
      classId: "hy",
      position: i + 1,
      classPosition: i + 1,
    })),
    focus >= 0 ? focus : null,
    false,
  );
  return driverRows(frame, OPTS);
}

const AROUND: DriversAround = { showAll: false, around: 2, topMyClass: 3, topOtherClasses: 2 };
const ids = (rows: readonly DriverRow[]): number[] => rows.map((r) => r.carIdx);

describe("leaderboardView", () => {
  it("keeps a class section when there is only one class", () => {
    const frame = frameOf(
      [0, 1, 2].map((i) => ({ carIdx: i, classId: "x", position: 3 - i, classPosition: 3 - i })),
      1,
      false,
    );
    const view = leaderboardView(frame, OPTS);
    expect(view.multiClass).toBe(false);
    expect(view.sections).toHaveLength(1);
    expect(view.sections[0]?.label).toBe("Class");
    expect(ids(view.sections[0]?.rows ?? [])).toEqual([2, 1, 0]);
  });

  it("orders classes by their leaders' overall positions and rows by class position", () => {
    const view = leaderboardView(threeClasses(), OPTS);
    expect(view.multiClass).toBe(true);
    expect(view.sections.map((s) => s.label)).toEqual(["Hypercar", "LMP2", "GT3"]);
    expect(ids(view.sections[0]?.rows ?? [])).toEqual([0, 2, 6]);
    expect(ids(view.sections[1]?.rows ?? [])).toEqual([1, 4, 7]);
    expect(view.sections.map((s) => s.total)).toEqual([3, 3, 3]);
  });

  it("orders classes by the faster leader even when listed later", () => {
    const frame = frameOf(
      [
        { carIdx: 0, classId: "gt", position: 2, classPosition: 1 },
        { carIdx: 1, classId: "hy", position: 1, classPosition: 1 },
      ],
      null,
    );
    expect(leaderboardView(frame, OPTS).sections.map((s) => s.key)).toEqual([
      "class:hy",
      "class:gt",
    ]);
  });

  it("passes class colours through unchanged", () => {
    const view = leaderboardView(threeClasses(), OPTS);
    expect(view.sections.map((s) => s.colour)).toEqual(["#ff3333", "#3366ff", "#33cc66"]);
  });

  it("uses live or official positions as asked", () => {
    const frame = frameOf(
      [
        {
          carIdx: 0,
          classId: "x",
          position: 1,
          classPosition: 1,
          livePosition: 2,
          liveClassPosition: 2,
        },
        {
          carIdx: 1,
          classId: "x",
          position: 2,
          classPosition: 2,
          livePosition: 1,
          liveClassPosition: 1,
        },
      ],
      null,
      false,
    );
    const official = leaderboardView(frame, { ...OPTS, livePositions: false });
    const live = leaderboardView(frame, { ...OPTS, livePositions: true });
    expect(ids(official.sections[0]?.rows ?? [])).toEqual([0, 1]);
    expect(ids(live.sections[0]?.rows ?? [])).toEqual([1, 0]);
  });

  it("puts cars without a position last, by progress and then carIdx", () => {
    const frame = fixtureFrame({
      cars: [
        { carIdx: 0, lapsCompleted: 1, lapDistPct: 0.1 },
        { carIdx: 1, position: 1, classPosition: 1 },
        { carIdx: 2, lapsCompleted: 5, lapDistPct: 0.1 },
        { carIdx: 3, lapsCompleted: 1, lapDistPct: 0.1 },
      ],
      standings: [{ carIdx: 0 }, { carIdx: 1 }, { carIdx: 2 }, { carIdx: 3 }],
    });
    const view = leaderboardView(frame, OPTS);
    expect(ids(view.sections[0]?.rows ?? [])).toEqual([1, 2, 0, 3]);
  });

  it("is empty without a frame", () => {
    expect(leaderboardView(null, OPTS).sections).toEqual([]);
  });

  it("applies Drivers around per class and lists rows after a gap", () => {
    // Player is Hypercar car 6 (class P3): top 1 + 1 around.
    const view = leaderboardView(threeClasses(6), {
      ...OPTS,
      showAll: false,
      topMyClass: 1,
      around: 0,
      topOtherClasses: 1,
    });
    expect(view.sections.map((s) => ids(s.rows))).toEqual([[0, 6], [1], [3]]);
    expect(view.afterGap).toEqual([6]);
    expect(view.sections.map((s) => s.total)).toEqual([3, 3, 3]);
  });

  it("drops classes that end up with no rows", () => {
    const view = leaderboardView(threeClasses(0), {
      ...OPTS,
      showAll: false,
      topOtherClasses: 0,
    });
    expect(view.sections.map((s) => s.label)).toEqual(["Hypercar"]);
  });

  it("shows the top of every class when nobody is the focus car", () => {
    const view = leaderboardView(threeClasses(null), { ...OPTS, showAll: false, topMyClass: 2 });
    expect(view.sections.map((s) => s.rows.length)).toEqual([2, 2, 2]);
  });

  it("keeps row identity for unchanged cars", () => {
    const first = leaderboardView(threeClasses(), OPTS);
    const again = reuseView(first, leaderboardView(threeClasses(), OPTS));
    expect(again.sections[0]?.rows[0]).toBe(first.sections[0]?.rows[0]);
  });
});

describe("pickRows", () => {
  it("shows everyone with showAll", () => {
    const rows = fakeRows(10, 4);
    expect(pickRows(rows, true, 4, { ...AROUND, showAll: true })).toHaveLength(10);
  });

  it("joins the top N, the cars around me and me, without duplicates", () => {
    const rows = fakeRows(20, 9);
    expect(ids(pickRows(rows, true, 9, AROUND))).toEqual([0, 1, 2, 7, 8, 9, 10, 11]);
    // Overlap between the top and the cars around me.
    const near = fakeRows(20, 4);
    expect(ids(pickRows(near, true, 4, AROUND))).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("copes with the focus car in first and in last place", () => {
    const first = fakeRows(12, 0);
    expect(ids(pickRows(first, true, 0, AROUND))).toEqual([0, 1, 2]);
    const last = fakeRows(12, 11);
    expect(ids(pickRows(last, true, 11, AROUND))).toEqual([0, 1, 2, 9, 10, 11]);
  });

  it("shows the top K of other classes", () => {
    expect(ids(pickRows(fakeRows(8), false, -1, AROUND))).toEqual([0, 1]);
  });

  it("shows the top N of my class when there is no focus car", () => {
    expect(ids(pickRows(fakeRows(8), true, -1, AROUND))).toEqual([0, 1, 2]);
  });

  it("handles zero for N or M", () => {
    const rows = fakeRows(12, 6);
    expect(ids(pickRows(rows, true, 6, { ...AROUND, topMyClass: 0 }))).toEqual([4, 5, 6, 7, 8]);
    expect(ids(pickRows(rows, true, 6, { ...AROUND, around: 0 }))).toEqual([0, 1, 2, 6]);
    expect(ids(pickRows(rows, true, 6, { ...AROUND, around: 0, topMyClass: 0 }))).toEqual([6]);
    expect(pickRows(rows, false, -1, { ...AROUND, topOtherClasses: 0 })).toEqual([]);
  });
});

describe("afterGap", () => {
  it("lists only rows that follow skipped rows", () => {
    const view = leaderboardView(
      frameOf(
        Array.from({ length: 20 }, (_, i) => ({
          carIdx: i,
          classId: "x",
          position: i + 1,
          classPosition: i + 1,
        })),
        9,
        false,
      ),
      { ...OPTS, ...AROUND },
    );
    expect(ids(view.sections[0]?.rows ?? [])).toEqual([0, 1, 2, 7, 8, 9, 10, 11]);
    expect(view.afterGap).toEqual([7]);
  });

  it("is empty when nothing is skipped", () => {
    expect(leaderboardView(threeClasses(), OPTS).afterGap).toEqual([]);
  });
});

describe("manifest", () => {
  it("declares every driver field with the kit defaults", () => {
    const visible = leaderboardManifest.fields.filter((f) => f.defaultVisible).map((f) => f.id);
    expect(visible).toEqual([
      "position",
      "car-number",
      "driver",
      "licence",
      "irating",
      "gap",
      "interval",
      "last-lap",
    ]);
    const ids = leaderboardManifest.fields.map((f) => f.id);
    expect(ids).toContain("p2p");
    expect(ids).toContain("flag");
  });

  it("opens at the width its default columns fit", () => {
    const widths = tableWidthsFor(
      leaderboardManifest,
      defaultInstanceSettings(leaderboardManifest),
      NOMINAL_TABLE_METRICS,
    );
    if (widths?.fitPx == null) throw new Error("table manifest has a fit");
    expect(leaderboardManifest.defaultSize.width).toBe(Math.ceil(widths.fitPx));
  });

  it("has the board's header fields by default, up to eight, and no footer", () => {
    const settings = defaultInstanceSettings(leaderboardManifest);
    expect(settings.options["header-fields"]).toEqual([
      "current-lap",
      "session-remaining",
      "sof",
      "incidents",
      "track-temp",
    ]);
    const header = leaderboardManifest.settings.find((s) => s.key === "header-fields");
    expect(header?.kind === "multi" ? header.max : null).toBe(8);
    expect(leaderboardManifest.settings.some((s) => s.key.includes("footer"))).toBe(false);
  });

  it("sanitises its defaults and limits the header fields to eight", () => {
    const settings = defaultInstanceSettings(leaderboardManifest);
    expect(settings.options["around"]).toBe(3);
    expect(settings.options["top-other-classes"]).toBe(2);
    const field = leaderboardManifest.settings.find((s) => s.key === "header-fields");
    expect(field?.kind).toBe("multi");
    if (field === undefined) throw new Error("missing header-fields");
    const nine = [
      "sof",
      "incidents",
      "session-remaining",
      "sim-time",
      "real-time",
      "air-temp",
      "track-temp",
      "wetness",
      "brake-bias",
    ];
    expect(sanitizeOptionValue(field, nine)).toEqual(nine.slice(0, 8));
  });
});

function render(
  frame: TelemetryFrame | null,
  patch: Parameters<typeof applySettingsPatch>[2] = {},
  runtime: Partial<OverlayRuntime> = {},
): string {
  const settings: OverlayInstanceSettings = applySettingsPatch(
    leaderboardManifest,
    defaultInstanceSettings(leaderboardManifest),
    patch,
  );
  return renderToStaticMarkup(
    <OverlayRuntimeContext.Provider value={staticRuntime(frame, runtime)}>
      <LeaderboardOverlay settings={settings} />
    </OverlayRuntimeContext.Provider>,
  );
}

const ALL = { options: { "show-all": true } };

describe("LeaderboardOverlay", () => {
  it("offers team over driver and draws the team above a smaller driver line", () => {
    const field = leaderboardManifest.settings.find((f) => f.key === "name-display");
    if (field?.kind !== "select") throw new Error("name-display");
    expect(field.options.map((o) => o.value)).toContain("team-over-driver");
    const frame = threeClasses(1);
    for (const car of frame.state.cars) car.teamName = `Team ${car.carIdx}`;
    const html = render(frame, {
      options: { "show-all": true, "name-display": "team-over-driver" },
    });
    expect(html).toContain("leaderboard--stacked-names");
    expect(html).toMatch(/ov-name-stack__top">Team 0</);
    expect(html.match(/ov-name-stack__bottom/g)?.length).toBe(frame.state.cars.length);
    expect(render(frame, ALL)).not.toContain("ov-name-stack");
    const car0 = frame.state.cars.find((c) => c.carIdx === 0);
    if (car0 === undefined) throw new Error("fixture");
    car0.driverName = "Max Example";
    const stacked = (format: string): string =>
      render(frame, {
        options: { "show-all": true, "name-display": "team-over-driver", "name-format": format },
      });
    expect(stacked("f-last")).toContain('ov-name-stack__bottom">M. Example<');
    expect(stacked("full")).toContain('ov-name-stack__bottom">Max Example<');
    expect(stacked("last-f")).toContain('ov-name-stack__bottom">Example, M.<');
  });

  it("shows the driver name only outside team events, whatever the name display", () => {
    const frame = threeClasses(1);
    for (const car of frame.state.cars) {
      car.driverName = "Max Example";
      car.teamName = "Team Name";
    }
    const shown = (teamRacing: boolean | null, display: string): string => {
      frame.state.session.teamRacing = teamRacing;
      return render(frame, { options: { "show-all": true, "name-display": display } });
    };
    for (const display of ["team", "driver-team", "team-over-driver"]) {
      const solo = shown(false, display);
      expect(solo).toContain("M. Example");
      expect(solo).not.toContain("Team Name");
      expect(solo).not.toContain("stacked-names");
      expect(shown(true, display)).toContain("Team Name");
      expect(shown(null, display)).toContain("Team Name");
    }
    expect(shown(true, "team-over-driver")).toContain("leaderboard--stacked-names");
  });

  it("draws a class bar per class in multi-class sessions", () => {
    const html = render(threeClasses(1), ALL);
    expect(html.match(/ov-section-bar/g)).toHaveLength(3);
    expect(html.match(/class="ov-class-tab"/g)).toHaveLength(3);
    for (const name of ["Hypercar", "LMP2", "GT3"]) expect(html).toContain(name);
    expect(html).toContain('aria-label="3 cars"');
    expect(html).toContain("ov-helmet");
    expect(html).toContain("--class-color:#ff3333");
    expect(html).not.toContain("ov-lb-count");
  });

  it("shows the class strength of field in the band", () => {
    const frame = threeClasses(1);
    if (frame.derived.standings === null) throw new Error("fixture");
    frame.derived.standings.classSof = { hy: 2600, p2: 1900 };
    const html = render(frame, ALL);
    expect(html).toContain("SoF 2.6k");
    expect(html).toContain("SoF 1.9k");
    expect(html.match(/SoF /g)).toHaveLength(2);
  });

  it("draws the yellow row for an off-track or yellow-flagged car, not one on pit road", () => {
    const frame = threeClasses(1);
    const car = (i: number) => {
      const c = frame.state.cars.find((x) => x.carIdx === i);
      if (c === undefined) throw new Error("fixture");
      return c;
    };
    expect(render(frame, ALL)).not.toContain("ov-row--yellow");
    car(0).trackSurface = "offTrack";
    expect(render(frame, ALL).match(/ov-row--yellow/g)).toHaveLength(1);
    car(2).flags = { ...noFlags(), yellow: true };
    expect(render(frame, ALL).match(/ov-row--yellow/g)).toHaveLength(2);
    car(2).onPitRoad = true;
    expect(render(frame, ALL).match(/ov-row--yellow/g)).toHaveLength(1);
  });

  it("puts the position cell class and class colour on the position cells", () => {
    const html = render(threeClasses(1), ALL);
    expect(html).toContain("ov-cell--pos");
    expect(html).toContain("ov-cell--pos-fade");
  });

  it("draws the class bar in a single-class session too", () => {
    const frame = frameOf(
      [0, 1].map((i) => ({ carIdx: i, classId: "x", position: i + 1, classPosition: i + 1 })),
      0,
      false,
    );
    expect(render(frame, ALL)).toContain("ov-section-bar");
  });

  it("marks the own row", () => {
    const html = render(threeClasses(4), ALL);
    expect(html.match(/ov-row--own/g)).toHaveLength(1);
  });

  it("shows the session header only when switched on", () => {
    const frame = threeClasses(1);
    frame.state.conditions.trackTempC = 31;
    expect(render(frame, ALL)).toContain("ov-info-strip");
    expect(
      render(frame, {
        options: { "show-all": true, "session-header": false },
      }),
    ).not.toContain("ov-info-strip");
  });

  it("shows row labels only when switched on", () => {
    const frame = threeClasses(1);
    expect(render(frame, ALL)).toContain("ov-row--header");
    expect(render(frame, { options: { "show-all": true, "row-labels": false } })).not.toContain(
      "ov-row--header",
    );
  });

  it("shows lapped gaps as +1 L", () => {
    const frame = threeClasses(1);
    const entry = frame.derived.standings?.entries.find((e) => e.carIdx === 2);
    if (entry === undefined) throw new Error("fixture");
    entry.gapToClassLeader = { laps: 1, seconds: 4 };
    expect(render(frame, ALL)).toContain("+1 L");
  });

  it("passes the class colour to the car number cells", () => {
    const html = render(threeClasses(1), ALL);
    expect(html).toMatch(
      /--class-color:#33cc66[^>]*>(?:(?!<\/div><div class="ov-row)[\s\S])*ov-car-plate/,
    );
  });

  it("waits for standings when there are no rows", () => {
    expect(render(null)).toContain("Waiting for standings");
  });
});

describe("leaderboardView timing", () => {
  it("builds a 60-car three-class field well inside the budget", () => {
    const cars: FieldCar[] = Array.from({ length: 60 }, (_, i) => ({
      carIdx: i,
      classId: CLASSES[i % 3]?.id ?? "hy",
      position: i + 1,
      classPosition: Math.floor(i / 3) + 1,
    }));
    const frame = frameOf(cars, 30);
    const options = { ...OPTS, showAll: false };
    const run = (): number => {
      const start = performance.now();
      leaderboardView(frame, options);
      return performance.now() - start;
    };
    run();
    const samples = Array.from({ length: 21 }, run).sort((a, b) => a - b);
    const median = samples[10] ?? 0;
    console.log(`leaderboardView 60 cars, 3 classes: median ${median.toFixed(3)} ms`);
    expect(median).toBeLessThan(10);
  });
});

describe("LeaderboardOverlay restyle", () => {
  function withColumns(ids: string[]) {
    const fields = defaultInstanceSettings(leaderboardManifest).common.fields.map((f) => ({
      ...f,
      visible: ids.includes(f.id),
    }));
    return { common: { fields }, options: { "show-all": true } };
  }
  const BASE = ["position", "car-number", "driver", "gap", "last-lap"];

  function setup() {
    const frame = threeClasses(1);
    frame.state.conditions.trackTempC = 31;
    frame.state.conditions.airTempC = 20;
    frame.state.player.brakeBias = 0.55;
    frame.state.session.timeRemainingS = 1800;
    const car = (i: number) => {
      const c = frame.state.cars.find((x) => x.carIdx === i);
      if (c === undefined) throw new Error("fixture");
      return c;
    };
    return { frame, car };
  }

  it("shows the default columns", () => {
    const html = render(threeClasses(1), ALL);
    for (const label of ["Pos", "Driver", "Gap", "Int", "Last"]) expect(html).toContain(label);
    expect(html).not.toContain(">Best<");
  });

  it("splits the header into two groups, shows the session best there and has no footer", () => {
    const { frame } = setup();
    const entry = frame.derived.standings?.entries.find((e) => e.carIdx === 2);
    const best = frame.state.cars.find((c) => c.carIdx === 2);
    if (entry === undefined || best === undefined) throw new Error("fixture");
    entry.sessionBest = true;
    best.bestLapS = 83.456;
    const eight = [
      "current-lap",
      "session-remaining",
      "sof",
      "incidents",
      "track-temp",
      "session-best",
      "brake-bias",
      "air-temp",
    ];
    const html = render(frame, { options: { "show-all": true, "header-fields": eight } });
    expect(html.match(/class="ov-info-group"/g)).toHaveLength(2);
    expect(html.match(/class="ov-info-item/g)).toHaveLength(8);
    expect(html).not.toContain("ov-info-strip--footer");
    expect(html).toContain("ov-fastest");
    expect(html).toContain("1:23.456");
    const off = render(frame, {
      options: { "show-all": true, "header-fields": eight, "session-header": false },
    });
    expect(off).not.toContain("ov-fastest");
  });

  it("shows OFF after the name when the Flag column is hidden, but never a PIT tag", () => {
    const { frame, car } = setup();
    car(0).trackSurface = "offTrack";
    car(2).onPitRoad = true;
    const html = render(frame, withColumns(BASE));
    expect(html).toContain("OFF");
    expect(html).not.toContain("ov-badge-flag--pit");
    expect(html).not.toContain(">PIT<");
    expect(html).toContain("ov-cell-text");
  });

  it("greys out the name and dims the row of every car not out on track", () => {
    const { frame, car } = setup();
    car(2).onPitRoad = true; // pit road
    car(3).inPitStall = true; // pit stall
    car(4).connected = false; // garage / disconnected
    car(5).trackSurface = "notInWorld";
    const html = render(frame, withColumns(BASE));
    expect(html.match(/ov-name--off-track/g)).toHaveLength(4);
    expect(html.match(/ov-lb-off-track/g)).toHaveLength(4);
    // Cars on track (and approaching the pits) keep the normal name.
    car(2).onPitRoad = false;
    car(3).inPitStall = false;
    car(4).connected = true;
    car(5).trackSurface = "approachingPits";
    const back = render(frame, withColumns(BASE));
    expect(back).not.toContain("ov-name--off-track");
    expect(back).not.toContain("ov-lb-off-track");
  });

  it("greys out the own car's name off track and keeps the own-row highlight", () => {
    const { frame, car } = setup();
    car(1).onPitRoad = true;
    const html = render(frame, withColumns(BASE));
    expect(html).toMatch(/class="ov-row[^"]*ov-row--own[^"]*ov-lb-off-track"/);
    expect(html).toContain("ov-name--off-track");
  });

  it("puts the badge in the Flag column, not inline, when Flag is visible", () => {
    const { frame, car } = setup();
    car(0).trackSurface = "offTrack";
    const html = render(frame, withColumns([...BASE, "flag"]));
    expect(html.match(/>OFF</g)).toHaveLength(1);
    expect(html).toMatch(/ov-cell[^"]*"[^>]*><span class="ov-badge[^"]*ov-badge-flag/);
    expect(html).not.toMatch(/ov-cell-text[^>]*>[^<]*<\/span><span class="ov-badge/);
  });

  it("shows push to pass counts", () => {
    const { frame, car } = setup();
    car(0).p2pCount = 7;
    car(2).p2pCount = 3;
    car(2).p2pActive = true;
    const html = render(frame, withColumns([...BASE, "p2p"]));
    expect(html).toContain(">P2P<");
    expect(html).toContain(">7<");
    expect(html).toContain("font-weight:700");
  });

  it("reads IN PIT in the Last lap cell for a pit-road car in a race", () => {
    const { frame, car } = setup();
    frame.state.session.type = "race";
    car(2).onPitRoad = true;
    expect(render(frame, ALL)).toContain("IN PIT");
  });

  it.each(["qualifying", "practice", null] as const)(
    "keeps the last lap of a pit-road car when the session is %s",
    (type) => {
      const { frame, car } = setup();
      frame.state.session.type = type;
      car(2).onPitRoad = true;
      car(2).lastLapS = 92.345;
      const html = render(frame, ALL);
      expect(html).not.toContain("IN PIT");
      expect(html).toContain("1:32.345");
      expect(html).toContain("ov-lb-off-track");
    },
  );

  it("writes an empty data-hidden-columns on the root when nothing is measured", () => {
    expect(render(threeClasses(1), ALL)).toContain('data-hidden-columns=""');
  });
});

describe("Leaderboard combined safety & iRating", () => {
  const COLS = {
    options: { "show-all": true },
  };
  it("shows separate SR and iR columns with the switch off", () => {
    const frame = threeClasses(1);
    for (const c of frame.state.cars) c.license = "B 2.50";
    const html = render(frame, COLS);
    expect(html).toContain(">SR<");
    expect(html).toContain(">iR<");
    expect(html).not.toContain("SR/IR");
    expect(html).toContain("ov-pill--lic-");
    expect(html).not.toContain("ov-pill--ir-tinted");
  });

  it("shows one SR/IR column of licence-coloured iRating pills with the switch on", () => {
    const frame = threeClasses(1);
    for (const c of frame.state.cars) {
      c.license = "B 2.50";
      c.iRating = 1700;
    }
    const html = render(frame, COLS, { combinedLicencePill: true });
    expect(html).toContain(">SR/IR<");
    expect(html).not.toContain(">SR<");
    expect(html).not.toContain(">iR<");
    expect(html).not.toContain("ov-pill--lic-");
    expect(html).toContain("ov-pill--ir-tinted");
    expect(html).toContain("1.7k");
    expect(html).toContain("ov-tone--b");
  });

  it("shows the SR/IR column when only the SR column was chosen", () => {
    const fields = defaultInstanceSettings(leaderboardManifest).common.fields.map((f) => ({
      ...f,
      visible: f.id === "irating" ? false : f.visible,
    }));
    const html = render(
      threeClasses(1),
      { common: { fields }, options: { "show-all": true } },
      {
        combinedLicencePill: true,
      },
    );
    expect(html).toContain(">SR/IR<");
    expect(html).toContain("ov-pill--ir");
  });

  it("fits one column narrower with the switch on", () => {
    const settings = defaultInstanceSettings(leaderboardManifest);
    const off = tableWidthsFor(leaderboardManifest, settings, NOMINAL_TABLE_METRICS);
    const on = tableWidthsFor(leaderboardManifest, settings, NOMINAL_TABLE_METRICS, null, true);
    if (off?.fitPx == null || on?.fitPx == null) throw new Error("no fit");
    expect(on.fitPx).toBeLessThan(off.fitPx);
    expect(on.minPx).toBeLessThanOrEqual(off.minPx);
  });
});

describe("Leaderboard iRating pill size", () => {
  it("uses the wide pill by default and the narrow one with iRating change off", () => {
    expect(render(threeClasses(1), ALL)).toContain("ov-pill--ir-wide");
    const off = render(threeClasses(1), { options: { "show-all": true, "irating-change": false } });
    expect(off).toContain("ov-pill--ir-narrow");
    expect(off).not.toContain("ov-pill--ir-wide");
  });
});

describe("Leaderboard Make and Nat. columns", () => {
  const withColumns = (ids: readonly string[]) => ({
    common: {
      fields: defaultInstanceSettings(leaderboardManifest).common.fields.map((f) => ({
        ...f,
        visible: ids.includes(f.id) ? true : f.visible,
      })),
    },
    options: { "show-all": true },
  });

  function makesFrame(sim: "iracing" | "lmu" = "iracing"): TelemetryFrame {
    const frame = threeClasses(1);
    frame.state.sim = sim;
    const makes = [
      "porsche",
      "riley",
      "ferrari",
      "vanwall",
      null,
      "ligier",
      "oreca",
      "bmw",
      "toyota",
    ];
    const flags = ["de", "it", "gb-sct", "us", null, "fr", "zz", "au", "jp"];
    frame.state.cars.forEach((c, i) => {
      c.make = makes[i] ?? null;
      c.nationality = flags[i] ?? null;
    });
    return frame;
  }

  it("offers both columns, off by default, and only Make for LMU", () => {
    const ids = leaderboardManifest.fields.map((f) => f.id);
    expect(ids).toContain("make");
    expect(ids).toContain("nationality");
    const defaults = defaultInstanceSettings(leaderboardManifest).common.fields;
    expect(defaults.find((f) => f.id === "make")?.visible).toBe(false);
    expect(defaults.find((f) => f.id === "nationality")?.visible).toBe(false);
    expect(leaderboardManifest.fields.find((f) => f.id === "make")?.help).toContain("logos");
    expect(leaderboardManifest.fields.find((f) => f.id === "nationality")?.sims).toEqual([
      "iracing",
    ]);
  });

  it("shows neither column by default", () => {
    const html = render(makesFrame(), ALL);
    expect(html).not.toContain("ov-make-logo");
    expect(html).not.toContain("ov-flag");
    expect(html).not.toContain(">Make<");
  });

  it("shows logos and flags with both switched on", () => {
    const html = render(makesFrame(), withColumns(["make", "nationality"]));
    expect(html).not.toContain(">Make<"); // the logo column has no header, to stay narrow
    expect(html).toContain(">Nat.<");
    expect(html).toContain('alt="Porsche"');
    expect(html).toContain('alt="Ferrari"');
    expect(html).toContain('alt="Riley"');
    expect(html).toContain('alt="Vanwall"');
    expect(html).toContain('alt="Ligier"');
    expect(html).toContain('alt="GB-SCT"');
    expect(html).not.toContain('alt="ZZ"');
    expect(html.match(/class="ov-flag"/g)).toHaveLength(7);
  });

  it("uses the user's logo and the light-row variant on a light own row", () => {
    const own = "data:image/svg+xml;base64,PHN2Zy8+";
    const html = render(makesFrame(), withColumns(["make"]), {
      makeLogos: { porsche: own },
      rowTones: { row: "dark", own: "light" },
    });
    expect(html).toContain(`src="${own}"`);
    // Car 1 is the player and drives the Riley.
    expect(html).toContain(`src="${BUNDLED_LOGOS["riley"]?.light}"`);
    expect(html).not.toContain(`src="${BUNDLED_LOGOS["riley"]?.dark}"`);
  });

  it("drops the Nat. column in LMU, which has no nationality", () => {
    const html = render(makesFrame("lmu"), withColumns(["make", "nationality"]));
    expect(html).toContain("ov-make-logo");
    expect(html).not.toContain(">Nat.<");
    expect(html).not.toContain("ov-flag");
  });
});

describe("Leaderboard class hotkey", () => {
  // The overlay's own options: two of other classes, three of mine (plus around me).
  const OWN: LeaderboardViewOptions = { ...OPTS, showAll: false, around: 0, topMyClass: 1 };

  it("cycles own options, all classes, then each class in turn, and wraps", () => {
    const keys = ["gt", "hy", "p2"];
    expect(classFilterAt(0, keys)).toBeNull();
    expect(classFilterAt(1, keys)).toEqual({ kind: "all" });
    expect(classFilterAt(2, keys)).toEqual({ kind: "class", classKey: "gt" });
    expect(classFilterAt(4, keys)).toEqual({ kind: "class", classKey: "p2" });
    expect(classFilterAt(5, keys)).toBeNull();
    expect(classFilterAt(6, keys)).toEqual({ kind: "all" });
    expect(classFilterAt(-1, keys)).toEqual({ kind: "class", classKey: "p2" });
    expect(classFilterAt(3, [])).toEqual({ kind: "all" });
  });

  it("keeps the overlay's own options at step 0", () => {
    const frame = threeClasses(1);
    expect(leaderboardView(frame, { ...OWN, classStep: 0 })).toEqual(leaderboardView(frame, OWN));
  });

  it("lists every driver of every class at the all-classes step", () => {
    const view = leaderboardView(threeClasses(1), { ...OWN, classStep: 1 });
    expect(view.sections.map((s) => s.rows.length)).toEqual([3, 3, 3]);
    expect(view.afterGap).toEqual([]);
  });

  it("lists only the chosen class, every driver of it, under its class bar", () => {
    const frame = threeClasses(1);
    const gt = leaderboardView(frame, { ...OWN, classStep: 2 });
    expect(gt.multiClass).toBe(true);
    expect(gt.sections.map((s) => s.label)).toEqual(["GT3"]);
    expect(ids(gt.sections[0]?.rows ?? [])).toEqual([3, 5, 8]);
    const hy = leaderboardView(frame, { ...OWN, classStep: 3 });
    expect(hy.sections.map((s) => s.key)).toEqual(["class:hy"]);
    expect(ids(hy.sections[0]?.rows ?? [])).toEqual([0, 2, 6]);
  });

  it("takes the step from the runtime", () => {
    const html = render(threeClasses(1), {}, { leaderboardClassStep: 4 });
    expect(html.match(/ov-section-bar/g)).toHaveLength(1);
    expect(html).toContain("LMP2");
    expect(html).not.toContain("Hypercar");
  });
});
