import type { FuelPitWindow, SimName, StandingsGap, TyreTemps } from "@overlay/sim-core/types";
import type { DisplayPrefs } from "@overlay/ui/types";

/*
 * The Engineer screen's data: one compact snapshot that main builds from the telemetry frame a
 * few times a second and sends to the Engineer page. Plain JSON. Every panel is null when the
 * running sim does not provide what it needs; a value inside a panel is null when unknown.
 */

export const ENGINEER_SNAPSHOT_VERSION = 1;

/** Who the screen follows: the player's car (the camera car while spectating). */
export interface EngineerWatching {
  carIdx: number;
  driverName: string | null;
  carNumber: string | null;
  className: string | null;
  classColour: string | null;
  /** The car driven on this PC (false while spectating): fuel and tyres are only for it. */
  isPlayer: boolean;
}

export interface EngineerSession {
  trackName: string | null;
  /** "Race", "Qualifying", "Practice", "Warmup", or the sim's own name. */
  sessionLabel: string | null;
  /** The watched car's lap in progress. */
  lap: number | null;
  /** Laps in a lap-limited race. */
  lapsTotal: number | null;
  /** A timed race: the expected total from the laps still to run (shown with "~"). */
  lapsEstimate: number | null;
  timeRemainingS: number | null;
}

/** Lap marker against the watched car: "ahead" has lapped it (red), "behind" is lapped (blue). */
export type EngineerLapStatus = "ahead" | "behind" | null;

export interface EngineerStandingsRow {
  carIdx: number;
  /** Class position (live or official, as Settings > Performance says). */
  position: number | null;
  overallPosition: number | null;
  carNumber: string | null;
  driverName: string | null;
  className: string | null;
  classColour: string | null;
  /** To the class leader. */
  gap: StandingsGap | null;
  /** To the car one place ahead in the class. */
  interval: StandingsGap | null;
  lastLapS: number | null;
  bestLapS: number | null;
  /** This car's best is the fastest of its class. */
  classBest: boolean;
  pitStops: number | null;
  stintLaps: number | null;
  onPitRoad: boolean;
  isWatched: boolean;
  lapStatus: EngineerLapStatus;
}

export interface EngineerStandings {
  /** The watched car's class name; null in a single-class session or when unknown. */
  className: string | null;
  multiClass: boolean;
  /** The watched car's class, in class order. */
  rows: EngineerStandingsRow[];
  /** Every car, in overall order (the Timing tab). */
  allRows: EngineerStandingsRow[];
}

export interface EngineerLapRow {
  lapNumber: number;
  lapTimeS: number | null;
  /** This lap minus the best lap, 3 decimals; 0 on the best lap; null without a time or best. */
  deltaToBestS: number | null;
  best: boolean;
  valid: boolean;
  pit: boolean;
  fuelUsedL: number | null;
  /** Incident points gained on the lap; null when the sim gives no points (LMU). */
  incidents: number | null;
  trackTempC: number | null;
}

export interface EngineerLaps {
  /** Newest first. */
  rows: EngineerLapRow[];
  bestLapS: number | null;
  bestLapNumber: number | null;
  avgLapS: number | null;
  optimalLapS: number | null;
  /** The sim gives incident points per lap (iRacing). */
  hasIncidents: boolean;
}

export interface EngineerFuel {
  /** "energy": LMU virtual energy in percent instead of litres. */
  unit: "fuel" | "energy";
  current: number | null;
  capacity: number | null;
  /** Laps the tank lasts at the average use. */
  lapsLeft: number | null;
  avgPerLap: number | null;
  lastLap: number | null;
  /** Fuel still needed to finish with the Fuel overlay's safety margin; negative: to spare. */
  toFinish: number | null;
  pitWindow: FuelPitWindow | null;
  /** Stops still needed at full tanks; null without the tank size or the amount to add. */
  stopsLeft: number | null;
  lapsToGo: number | null;
  validLapCount: number;
  /** Valid laps, oldest first. */
  history: { lapNumber: number; used: number }[];
  /** Laps one tank lasts at the average use. */
  lapsPerTank: number | null;
}

export interface EngineerTyreCorner {
  temps: TyreTemps;
  /** Tread left 0..1 (1 = new); null when unknown. */
  tread: number | null;
  pressureKpa: number | null;
  brakeC: number | null;
  compound: string | null;
}

export interface EngineerTyres {
  corners: Record<"fl" | "fr" | "rl" | "rr", EngineerTyreCorner>;
  lapsOnSet: number | null;
  /** True when the sim only refreshes the values in the pits (iRacing). */
  updatesInPitsOnly: boolean;
  hasTemps: boolean;
  hasWear: boolean;
}

export interface EngineerStint {
  /** Laps since the last pit exit. */
  laps: number | null;
  /** Mean of the valid laps of this stint. */
  avgLapS: number | null;
  /** The driver's incidents (iRacing); null when the sim counts none. */
  incidents: number | null;
  incidentLimit: number | null;
  trackTempC: number | null;
  airTempC: number | null;
}

export interface EngineerSnapshot {
  version: typeof ENGINEER_SNAPSHOT_VERSION;
  /** "live" with a sim; otherwise the screen shows `notice`. */
  status: "live" | "waiting" | "error";
  notice: string | null;
  sim: SimName | null;
  prefs: DisplayPrefs;
  watching: EngineerWatching | null;
  session: EngineerSession | null;
  standings: EngineerStandings | null;
  laps: EngineerLaps | null;
  fuel: EngineerFuel | null;
  tyres: EngineerTyres | null;
  stint: EngineerStint | null;
  messages: {
    /** The Streaming page's "Messages to the driver" switch. */
    enabled: boolean;
    /** The driver's Engineer message overlay is switched on. */
    overlayOn: boolean;
  };
}
