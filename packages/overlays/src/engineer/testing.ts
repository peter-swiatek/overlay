// Test support only: a mid-race frame for the Engineer screen.
import type {
  Car,
  DerivedGap,
  FuelOutputs,
  IncidentLogEvent,
  LapRecord,
  StandingsEntry,
  TelemetryFrame,
} from "@overlay/sim-core/types";
import { fixtureFrame } from "../shared/fixtures";
import { designTyres } from "../tyres/testing";

const GT3 = { classId: "2", className: "GT3", classColour: "#ffda59" };
const PROTO = { classId: "1", className: "LMP2", classColour: "#3b82f6" };

/** [driver, car number, last lap, pit stops, class] in class order; index 3 is the player. */
const FIELD: readonly [string, string, number, number, typeof GT3][] = [
  ["Ada Testova", "3", 107.912, 1, GT3],
  ["Ben Sample", "21", 108.105, 1, GT3],
  ["Clara Fictional", "8", 108.33, 1, GT3],
  ["Max Example", "15", 107.998, 1, GT3],
  ["Dmitri Placeholder", "44", 108.441, 2, GT3],
  ["Elif Mockoglu", "7", 108.902, 1, GT3],
  ["Zofia Świątkowska", "62", 109.015, 1, GT3],
  ["José María Pérez", "11", 108.77, 2, GT3],
  ["Proto Leader", "5", 101.2, 1, PROTO],
  ["Proto Second", "6", 101.9, 1, PROTO],
];

const GAPS = [0, 4.2, 9.8, 12.1, 13.0, 18.7, 24.4, 31.0];

/** The player's last laps, newest first: lap 31 is the best, 30 had an incident. */
export const FIXTURE_LAPS: readonly LapRecord[] = [
  [33, 107.998, 2.81],
  [32, 108.21, 2.84],
  [31, 107.894, 2.79],
  [30, 109.402, 2.86],
  [29, 108.05, 2.8],
].map(([lapNumber, lapTimeS, fuelUsedL]) => ({
  lapNumber: lapNumber!,
  lapTimeS: lapTimeS!,
  valid: lapNumber !== 30,
  pit: false,
  trackTempC: 31.4,
  fuelUsedL: fuelUsedL!,
  sectorTimes: null,
}));

export function fixtureFuel(over: Partial<FuelOutputs> = {}): FuelOutputs {
  return {
    fuelLastLap: 2.81,
    fuelAvgLap: 2.82,
    fuelMaxLap: 2.86,
    lapsRemainingAvg: 14.75,
    lapsRemainingConservative: 14.5,
    fuelDelta: null,
    plusOneLapTarget: null,
    fuelSavingNeeded: null,
    pitWindow: { start: 40, end: 48, feasible: true },
    tankCapacityL: 100,
    validLapCount: 12,
    fuelAvg5Lap: 2.82,
    fuelAvg10Lap: 2.83,
    recentLaps: FIXTURE_LAPS.map((l) => ({
      lapNumber: l.lapNumber,
      used: l.fuelUsedL ?? 0,
      lapTimeS: l.lapTimeS,
    })),
    lapsToGo: 28.6,
    stintLaps: 13,
    stintTimeS: 1400,
    fuelPerHour: null,
    ...over,
  };
}

/**
 * Lap 34 of a timed GT3/LMP2 race at "Daytona": the player is fourth in GT3, the LMP2 leader
 * has lapped them and they have lapped the last GT3 car. iRacing by default.
 */
export function engineerFixtureFrame(opts: { sim?: "iracing" | "lmu" } = {}): TelemetryFrame {
  const cars: (Partial<Car> & { carIdx: number })[] = FIELD.map(
    ([driverName, carNumber, lastLapS, , cls], i) => ({
      carIdx: i,
      driverName,
      carNumber,
      ...cls,
      lastLapS,
      bestLapS: lastLapS - 0.1,
      lapsCompleted: i < 8 ? 33 : 36,
      lapInProgress: i < 8 ? 34 : 37,
      lapDistPct: 0.5 - i * 0.01,
      isOnTrack: true,
      onPitRoad: i === 6,
      isPlayer: i === 3,
    }),
  );
  const standings: (Partial<StandingsEntry> & { carIdx: number })[] = FIELD.map(
    ([, , , pitStops, cls], i) => {
      const inGt3 = cls === GT3;
      const classPos = inGt3 ? i + 1 : i - 7;
      const gap = inGt3 ? (GAPS[i] ?? 0) : (i - 8) * 3;
      const prev = inGt3 ? (GAPS[i - 1] ?? 0) : 0;
      return {
        carIdx: i,
        position: inGt3 ? i + 3 : i - 7,
        livePosition: inGt3 ? i + 3 : i - 7,
        classPosition: classPos,
        liveClassPosition: classPos,
        gapToClassLeader: classPos === 1 ? null : { laps: 0, seconds: gap },
        interval: classPos === 1 ? null : { laps: 0, seconds: gap - prev },
        pitStops,
        lastPitLap: 20,
        stintLaps: 13,
        classBest: i === 0,
      };
    },
  );
  const gaps: DerivedGap[] = FIELD.map((_, i) => i)
    .filter((i) => i !== 3)
    .map((i) => ({
      carIdx: i,
      gapS: (i - 3) * 2,
      tier: "position",
      lapDelta: i === 8 ? 1 : i === 7 ? -1 : 0,
    }));
  const frame = fixtureFrame({
    sim: opts.sim ?? "iracing",
    cars,
    playerCarIdx: 3,
    standings,
    gaps,
    session: {
      type: "race",
      timing: "time",
      trackName: "Daytona",
      timeRemainingS: 4360.4,
      incidentLimit: 25,
    },
    conditions: { trackTempC: 31.4, airTempC: 24.1 },
    player: {
      fuelL: 41.6,
      fuelCapacityL: 100,
      tyres: designTyres(),
      incidentCount: opts.sim === "lmu" ? null : 4,
    },
  });
  const incidents: IncidentLogEvent[] = [
    {
      id: 1,
      carIdx: 3,
      carNumber: "15",
      driverName: "Max Example",
      timeS: 3000,
      lap: 30,
      sector: null,
      corner: null,
      kind: "off-track",
      points: opts.sim === "lmu" ? null : 1,
      own: true,
    },
  ];
  frame.derived.fuel = fixtureFuel();
  frame.derived.laps = {
    carIdx: 3,
    laps: FIXTURE_LAPS,
    bestLapS: 107.894,
    bestLapNumber: 31,
    optimalLapS: 107.5,
  };
  frame.derived.tyreStint = { lapsOnSet: 13 };
  frame.derived.incidentLog = { events: incidents };
  return frame;
}
