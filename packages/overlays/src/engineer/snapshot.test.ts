import { describe, expect, it } from "vitest";
import { DEFAULT_DISPLAY_PREFS } from "@overlay/ui/types";
import { fixtureFrame } from "../shared/fixtures";
import { cleanMessageText } from "./message";
import { engineerSnapshot, type EngineerSnapshotOptions } from "./snapshot";
import { engineerFixtureFrame, fixtureFuel } from "./testing";

const OPTS: EngineerSnapshotOptions = {
  livePositions: true,
  safetyMarginLaps: 1,
  messages: { enabled: true, overlayOn: true },
};

describe("engineerSnapshot", () => {
  it("without a live frame has only the notice, the prefs and the message state", () => {
    const s = engineerSnapshot(null, OPTS);
    expect(s).toMatchObject({
      version: 1,
      status: "waiting",
      notice: "Waiting for the sim",
      prefs: DEFAULT_DISPLAY_PREFS,
      watching: null,
      standings: null,
      laps: null,
      fuel: null,
      tyres: null,
      stint: null,
      messages: { enabled: true, overlayOn: true },
    });
    const error = { ...engineerFixtureFrame(), status: "error" as const, error: "Sim lost" };
    expect(engineerSnapshot(error, OPTS)).toMatchObject({ status: "error", notice: "Sim lost" });
  });

  it("watches the player's car and words the session", () => {
    const s = engineerSnapshot(engineerFixtureFrame(), OPTS);
    expect(s.status).toBe("live");
    expect(s.watching).toEqual({
      carIdx: 3,
      driverName: "Max Example",
      carNumber: "15",
      className: "GT3",
      classColour: "#ffda59",
      isPlayer: true,
    });
    // Timed race: lap 34 of about 33.5 + 28.6 = 62.
    expect(s.session).toEqual({
      trackName: "Daytona",
      sessionLabel: "Race",
      lap: 34,
      lapsTotal: null,
      lapsEstimate: 62,
      timeRemainingS: 4360,
    });
  });

  it("lists the watched car's class in class order, and every car overall", () => {
    const s = engineerSnapshot(engineerFixtureFrame(), OPTS);
    const st = s.standings!;
    expect(st.className).toBe("GT3");
    expect(st.multiClass).toBe(true);
    expect(st.rows.map((r) => r.carNumber)).toEqual(["3", "21", "8", "15", "44", "7", "62", "11"]);
    expect(st.rows[0]).toMatchObject({ position: 1, gap: null, interval: null, classBest: true });
    expect(st.rows[3]).toMatchObject({
      position: 4,
      driverName: "Max Example",
      gap: { laps: 0, seconds: 12.1 },
      interval: { laps: 0, seconds: 2.3 },
      lastLapS: 107.998,
      pitStops: 1,
      isWatched: true,
      lapStatus: null,
    });
    // Lapped colours: the last GT3 car is lapped by the player.
    expect(st.rows[7]?.lapStatus).toBe("behind");
    expect(st.rows[6]?.onPitRoad).toBe(true);
    expect(st.allRows.map((r) => r.carNumber).slice(0, 3)).toEqual(["5", "6", "3"]);
    // The LMP2 leader has lapped the player.
    expect(st.allRows[0]?.lapStatus).toBe("ahead");
  });

  it("gives the last laps with the time lost to the best lap and the incidents", () => {
    const laps = engineerSnapshot(engineerFixtureFrame(), OPTS).laps!;
    expect(laps.hasIncidents).toBe(true);
    expect(laps.bestLapS).toBe(107.894);
    expect(laps.rows.slice(0, 4)).toEqual([
      expect.objectContaining({ lapNumber: 33, lapTimeS: 107.998, deltaToBestS: 0.104 }),
      expect.objectContaining({ lapNumber: 32, deltaToBestS: 0.316, fuelUsedL: 2.84 }),
      expect.objectContaining({ lapNumber: 31, deltaToBestS: 0, best: true, incidents: 0 }),
      expect.objectContaining({ lapNumber: 30, deltaToBestS: 1.508, valid: false, incidents: 1 }),
    ]);
  });

  it("works out the fuel panel from the Fuel overlay's numbers", () => {
    const fuel = engineerSnapshot(engineerFixtureFrame(), OPTS).fuel!;
    expect(fuel).toMatchObject({
      unit: "fuel",
      current: 41.6,
      capacity: 100,
      lapsLeft: 14.8,
      avgPerLap: 2.82,
      lastLap: 2.81,
      pitWindow: { start: 40, end: 48, feasible: true },
      lapsToGo: 28.6,
      lapsPerTank: 35.5,
    });
    // (28.6 + 1 margin) x 2.82 - 41.6 = 41.87 more to finish: one stop.
    expect(fuel.toFinish).toBeCloseTo(41.87, 2);
    expect(fuel.stopsLeft).toBe(1);
  });

  it("counts the stops at full tanks, and none when the fuel lasts", () => {
    const long = engineerFixtureFrame();
    long.derived.fuel = fixtureFuel({ lapsToGo: 80 });
    expect(engineerSnapshot(long, OPTS).fuel?.stopsLeft).toBe(2);
    const short = engineerFixtureFrame();
    short.derived.fuel = fixtureFuel({ lapsToGo: 5 });
    const fuel = engineerSnapshot(short, OPTS).fuel!;
    expect(fuel.stopsLeft).toBe(0);
    expect(fuel.toFinish).toBeLessThan(0);
  });

  it("shows LMU virtual energy in place of fuel", () => {
    const frame = engineerFixtureFrame({ sim: "lmu" });
    frame.state.player.energyFraction = 0.55;
    frame.derived.energy = fixtureFuel({ fuelAvgLap: 4.1, tankCapacityL: 100 });
    const fuel = engineerSnapshot(frame, OPTS).fuel!;
    expect(fuel.unit).toBe("energy");
    expect(fuel.current).toBe(55);
    expect(fuel.avgPerLap).toBe(4.1);
  });

  it("gives the tyres, and says iRacing only updates them in the pits", () => {
    const iracing = engineerSnapshot(engineerFixtureFrame(), OPTS).tyres!;
    expect(iracing.updatesInPitsOnly).toBe(true);
    expect(iracing.hasTemps).toBe(true);
    expect(iracing.hasWear).toBe(true);
    expect(iracing.lapsOnSet).toBe(13);
    expect(iracing.corners.fl.temps).toEqual({ inner: 97, middle: 94, outer: 90 });
    expect(iracing.corners.fl.tread).toBeCloseTo(0.93, 5);
    const lmu = engineerSnapshot(engineerFixtureFrame({ sim: "lmu" }), OPTS).tyres!;
    expect(lmu.updatesInPitsOnly).toBe(false);
  });

  it("gives the stint: laps, average of its valid laps, incidents and track temperature", () => {
    const stint = engineerSnapshot(engineerFixtureFrame(), OPTS).stint!;
    expect(stint).toMatchObject({
      laps: 13,
      incidents: 4,
      incidentLimit: 25,
      trackTempC: 31.4,
      airTempC: 24.1,
    });
    // Laps 33, 32, 31, 29 (30 is invalid).
    expect(stint.avgLapS).toBeCloseTo((107.998 + 108.21 + 107.894 + 108.05) / 4, 6);
  });

  describe("only real data", () => {
    it("has no incidents where the sim gives no incident points (LMU)", () => {
      const s = engineerSnapshot(engineerFixtureFrame({ sim: "lmu" }), OPTS);
      expect(s.laps?.hasIncidents).toBe(false);
      expect(s.laps?.rows.every((r) => r.incidents === null)).toBe(true);
      expect(s.stint?.incidents).toBeNull();
      expect(s.stint?.incidentLimit).toBeNull();
    });

    it("has no fuel or tyres while spectating another car", () => {
      const frame = engineerFixtureFrame();
      frame.state.playerCarIdx = null;
      frame.state.focusCarIdx = 0;
      const s = engineerSnapshot(frame, OPTS);
      expect(s.watching).toMatchObject({ carIdx: 0, isPlayer: false });
      expect(s.fuel).toBeNull();
      expect(s.tyres).toBeNull();
      expect(s.stint?.incidents).toBeNull();
      // The lap history belongs to another car.
      expect(s.laps).toBeNull();
    });

    it("hides panels the sim has no data for", () => {
      const frame = engineerFixtureFrame();
      frame.derived.fuel = null;
      frame.derived.laps = null;
      frame.state.player.tyres = null;
      frame.derived.standings = null;
      const s = engineerSnapshot(frame, OPTS);
      expect(s.fuel).toBeNull();
      expect(s.laps).toBeNull();
      expect(s.tyres).toBeNull();
      expect(s.standings).toBeNull();
    });

    it("drops a tyre set without temperatures or wear", () => {
      const frame = engineerFixtureFrame();
      for (const c of Object.values(frame.state.player.tyres!)) {
        if (typeof c !== "object" || c === null || !("temps" in c)) continue;
        c.temps = { inner: null, middle: null, outer: null };
        c.wear = null;
      }
      expect(engineerSnapshot(frame, OPTS).tyres).toBeNull();
    });

    it("gives no lap estimate outside timed races, and the total in lap races", () => {
      const practice = fixtureFrame({
        cars: [{ carIdx: 0, lapInProgress: 3, lapsCompleted: 2, lapDistPct: 0.3 }],
        playerCarIdx: 0,
        session: { type: "practice", timing: "time", timeRemainingS: 600 },
      });
      expect(engineerSnapshot(practice, OPTS).session).toMatchObject({
        sessionLabel: "Practice",
        lapsTotal: null,
        lapsEstimate: null,
      });
      const laps = engineerFixtureFrame();
      laps.state.session.timing = "laps";
      laps.state.session.lapsTotal = 60;
      expect(engineerSnapshot(laps, OPTS).session).toMatchObject({
        lapsTotal: 60,
        lapsEstimate: null,
      });
    });
  });

  it("is plain JSON", () => {
    const s = engineerSnapshot(engineerFixtureFrame(), OPTS);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe("cleanMessageText", () => {
  it("trims and folds whitespace", () => {
    expect(cleanMessageText("  Box\n this   lap ")).toBe("Box this lap");
  });
  it("refuses empty, too long and non-text messages", () => {
    expect(cleanMessageText("   ")).toBeNull();
    expect(cleanMessageText("x".repeat(121))).toBeNull();
    expect(cleanMessageText("x".repeat(120))).toBe("x".repeat(120));
    expect(cleanMessageText(null)).toBeNull();
    expect(cleanMessageText(5)).toBeNull();
  });
  it("counts characters, not UTF-16 units", () => {
    expect(cleanMessageText("🏁".repeat(120))).toBe("🏁".repeat(120));
  });
});
