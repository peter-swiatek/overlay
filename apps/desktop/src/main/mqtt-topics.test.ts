import { fixtureFrame } from "@overlay/overlays/fixtures";
import type { FuelOutputs, TelemetryFrame } from "@overlay/sim-core/types";
import { describe, expect, it } from "vitest";
import {
  formatBool,
  formatGear,
  formatLapTime,
  formatNumber,
  fuelToFinish,
  groupValues,
  mainFlag,
  shiftLight,
  speedKmh,
  spotterWord,
  standingsJson,
  topicOf,
} from "./mqtt-topics";

function values(group: Parameters<typeof groupValues>[0], frame: TelemetryFrame) {
  return Object.fromEntries(groupValues(group, frame).map((v) => [v.topic, v.value]));
}

const FUEL: FuelOutputs = {
  fuelLastLap: 2.5,
  fuelAvgLap: 2.4,
  fuelMaxLap: 2.6,
  lapsRemainingAvg: 12.345,
  lapsRemainingConservative: 11,
  fuelDelta: null,
  plusOneLapTarget: null,
  fuelSavingNeeded: null,
  pitWindow: null,
  tankCapacityL: 100,
  validLapCount: 4,
  fuelAvg5Lap: null,
  fuelAvg10Lap: null,
  recentLaps: [],
  lapsToGo: 20,
  stintLaps: 4,
  stintTimeS: null,
  fuelPerHour: null,
};

describe("formatting", () => {
  it("formats numbers without trailing zeros or -0", () => {
    expect(formatNumber(12.345, 1)).toBe("12.3");
    expect(formatNumber(12, 2)).toBe("12");
    expect(formatNumber(12.5, 2)).toBe("12.5");
    expect(formatNumber(-0.01, 1)).toBe("0");
    expect(formatNumber(null, 1)).toBeNull();
    expect(formatNumber(Number.NaN, 1)).toBeNull();
  });

  it("gives lap times in seconds with 3 decimals", () => {
    expect(formatLapTime(83.4121)).toBe("83.412");
    expect(formatLapTime(90)).toBe("90.000");
    expect(formatLapTime(0)).toBeNull();
    expect(formatLapTime(-1)).toBeNull();
    expect(formatLapTime(null)).toBeNull();
  });

  it("formats gears, booleans and speed", () => {
    expect(formatGear(-1)).toBe("R");
    expect(formatGear(0)).toBe("N");
    expect(formatGear(4)).toBe("4");
    expect(formatGear(null)).toBeNull();
    expect(formatBool(true)).toBe("true");
    expect(formatBool(false)).toBe("false");
    expect(formatBool(null)).toBeNull();
    expect(speedKmh(10)).toBe(36);
    expect(speedKmh(null)).toBeNull();
  });

  it("joins the prefix and the topic", () => {
    expect(topicOf("overlay", "car/speed")).toBe("overlay/car/speed");
    expect(topicOf("home/sim", "status")).toBe("home/sim/status");
  });

  it("picks the main flag and spotter word", () => {
    const none = fixtureFrame({ cars: [], flags: {} }).state.flags!;
    expect(mainFlag(none)).toBe("none");
    expect(mainFlag({ ...none, green: true, blue: true })).toBe("blue");
    expect(mainFlag({ ...none, blue: true, fullCourseYellow: true })).toBe("yellow");
    expect(mainFlag({ ...none, checkered: true, yellow: true })).toBe("checkered");
    expect(spotterWord("twoLeft")).toBe("left");
    expect(spotterWord("twoRight")).toBe("right");
    expect(spotterWord("both")).toBe("both");
    expect(spotterWord("clear")).toBe("clear");
  });

  it("works out the shift light from the car's points or the redline", () => {
    const base = fixtureFrame({ cars: [] }).state.player;
    const sli = {
      ...base,
      shiftLights: { firstRpm: 6000, shiftRpm: 8000, lastRpm: 7800, blinkRpm: null },
    };
    expect(shiftLight(5000, sli)).toEqual({ pct: 0, shift: false });
    expect(shiftLight(7000, sli)).toEqual({ pct: 50, shift: false });
    expect(shiftLight(8100, sli)).toEqual({ pct: 100, shift: true });
    expect(shiftLight(9500, { ...base, redlineRpm: 10000 })).toEqual({ pct: 100, shift: true });
    expect(shiftLight(8500, { ...base, redlineRpm: 10000 })).toEqual({ pct: 50, shift: false });
    expect(shiftLight(8000, base)).toBeNull();
    expect(shiftLight(null, sli)).toBeNull();
  });

  it("works out the fuel still to add", () => {
    expect(fuelToFinish(10, 2.5, 20)).toBe(5);
    expect(fuelToFinish(10, 2.5, 30)).toBe(0);
    expect(fuelToFinish(null, 2.5, 30)).toBeNull();
    expect(fuelToFinish(10, 0, 30)).toBeNull();
  });
});

describe("group values", () => {
  it("publishes the session values retained and leaves out what the sim lacks", () => {
    const frame = fixtureFrame({
      cars: [],
      session: {
        type: "race",
        timing: "time",
        timeRemainingS: 1234.9,
        lapsRemaining: 20,
        trackName: "Spa",
        typeName: "RACE",
      },
    });
    const out = groupValues("session", frame);
    expect(out.every((v) => v.retain)).toBe(true);
    expect(values("session", frame)).toEqual({
      "session/sim": "iracing",
      "session/track": "Spa",
      "session/type": "race",
      "session/name": "RACE",
      "session/time_left": "1234",
    });
    const laps = fixtureFrame({ cars: [], session: { timing: "laps", lapsRemaining: 7 } });
    expect(values("session", laps)).toEqual({ "session/sim": "iracing", "session/laps_left": "7" });
  });

  it("publishes flags as the main flag and one boolean per flag", () => {
    const frame = fixtureFrame({ cars: [], flags: { green: true, blue: true } });
    expect(values("flags", frame)).toEqual({
      flag: "blue",
      "flags/red": "false",
      "flags/checkered": "false",
      "flags/black": "false",
      "flags/yellow": "false",
      "flags/blue": "true",
      "flags/white": "false",
      "flags/green": "true",
    });
    expect(groupValues("flags", fixtureFrame({ cars: [] }))).toEqual([]);
  });

  it("publishes my car in km/h", () => {
    const frame = fixtureFrame({
      cars: [],
      player: { speedMps: 50, gear: 3, rpm: 7012.4, pitLimiter: false, redlineRpm: 8000 },
    });
    expect(values("car", frame)).toEqual({
      "car/speed": "180",
      "car/gear": "3",
      "car/rpm": "7012",
      "car/shift_light": "63",
      "car/shift": "false",
      "car/pit_limiter": "false",
    });
    expect(groupValues("car", fixtureFrame({ cars: [] }))).toEqual([]);
  });

  it("publishes position and laps with 3-decimal lap times", () => {
    const frame = fixtureFrame({
      cars: [
        { carIdx: 3, position: 5, classPosition: 2, lapInProgress: 8, lastLapS: 99, bestLapS: 98 },
      ],
      playerCarIdx: 3,
      player: { lap: { currentLapS: 10, lastLapS: 83.4567, bestLapS: 82.1, delta: null } },
    });
    expect(values("race", frame)).toEqual({
      "race/position": "5",
      "race/class_position": "2",
      "race/lap": "8",
      "race/last_lap": "83.457",
      "race/best_lap": "82.100",
    });
  });

  it("publishes fuel in litres from the fuel calculator", () => {
    const frame = fixtureFrame({ cars: [], player: { fuelL: 30.456 } });
    expect(values("fuel", frame)).toEqual({ "fuel/level": "30.46" });
    const withFuel = { ...frame, derived: { ...frame.derived, fuel: FUEL } };
    expect(values("fuel", withFuel)).toEqual({
      "fuel/level": "30.46",
      "fuel/laps_left": "12.3",
      "fuel/to_finish": "17.5",
    });
  });

  it("publishes the spotter call from proximity, else the sim's own", () => {
    const frame = fixtureFrame({ cars: [], player: { carLeftRight: "twoRight" } });
    expect(values("spotter", frame)).toEqual({ spotter: "right" });
    const prox = {
      ...frame,
      derived: {
        ...frame.derived,
        proximity: {
          carLeftRight: "both" as const,
          left: 0,
          right: 0,
          nearby: [],
          carLengthM: 4.5,
        },
      },
    };
    expect(values("spotter", prox)).toEqual({ spotter: "both" });
    expect(groupValues("spotter", fixtureFrame({ cars: [] }))).toEqual([]);
  });

  it("builds the standings JSON in position order without unknown fields", () => {
    const frame = fixtureFrame({
      cars: [
        { carIdx: 1, driverName: "B Driver", carNumber: "22", position: 2, lastLapS: 90.1234 },
        { carIdx: 2, driverName: "A Driver", carNumber: "7", position: 1, className: "GT3" },
        { carIdx: 9, isPaceCar: true, position: null },
      ],
      playerCarIdx: 1,
      standings: [
        { carIdx: 1, livePosition: 2, gapToLeader: { laps: 0, seconds: 1.5 } },
        { carIdx: 2, livePosition: 1 },
      ],
    });
    const json = JSON.parse(standingsJson(frame) ?? "null") as { cars: Record<string, unknown>[] };
    expect(json.cars.map((c) => c["driver"])).toEqual(["A Driver", "B Driver"]);
    expect(json.cars[0]).toMatchObject({ position: 1, number: "7", class: "GT3" });
    expect(json.cars[0]).not.toHaveProperty("gap");
    expect(json.cars[1]).toMatchObject({ gap: 1.5, last_lap: 90.123, player: true });
    expect(Object.values(json.cars[1] ?? {})).not.toContain(null);
    expect(standingsJson(fixtureFrame({ cars: [] }))).toBeNull();
  });
});
