// Pure files only: the desktop main process runs this without React or the DOM.
import type { Car, StandingsEntry, TelemetryFrame } from "@overlay/sim-core/types";
import { computeFuelDelta, lapsPerTank } from "@overlay/sim-core/pure";
import { DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from "@overlay/ui/types";
import { fuelView } from "../fuel/view";
import { averageLap, lapRows } from "../lap-times/view";
import { lapStatuses } from "../shared/laps";
import { driverRows, focusCarIdx, type DriverRow } from "../shared/rows";
import { CORNERS, tyresView } from "../tyres/view";
import {
  ENGINEER_SNAPSHOT_VERSION,
  type EngineerFuel,
  type EngineerLaps,
  type EngineerSession,
  type EngineerSnapshot,
  type EngineerStandings,
  type EngineerStandingsRow,
  type EngineerStint,
  type EngineerTyres,
  type EngineerWatching,
} from "./types";

/*
 * Builds the Engineer screen's snapshot from a telemetry frame. Every number comes from the
 * calculators the overlays already use (standings, gaps, fuel, lap history, tyre stint) and the
 * overlays' own view selectors (driver rows, Fuel, Lap Times, Tyres); this file only picks and
 * shapes them. A panel is null when the sim does not give what it needs.
 */

export interface EngineerSnapshotOptions {
  prefs?: DisplayPrefs;
  /** Settings > Performance > live positions. */
  livePositions: boolean;
  /** The Fuel overlay's safety margin, laps. */
  safetyMarginLaps: number;
  messages: EngineerSnapshot["messages"];
}

/** Lap history rows sent: the newest this many. */
export const ENGINEER_LAP_ROWS = 20;

const LAP_DECIMALS = 3;
const GAP_DECIMALS = 3;

const SESSION_LABELS: Readonly<Record<string, string>> = {
  race: "Race",
  qualifying: "Qualifying",
  practice: "Practice",
  warmup: "Warmup",
};

const round = (value: number, decimals: number): number => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f + 0;
};

function noticeOf(frame: TelemetryFrame | null): string | null {
  if (frame === null) return "Waiting for the sim";
  if (frame.status === "error") return frame.error ?? "Telemetry error";
  if (frame.status === "waiting") return "Waiting for the sim";
  return null;
}

function nullLast(a: number | null, b: number | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return a - b;
}

function watchingOf(car: Car | undefined, playerCarIdx: number | null): EngineerWatching | null {
  if (car === undefined) return null;
  return {
    carIdx: car.carIdx,
    driverName: car.driverName,
    carNumber: car.carNumber,
    className: car.className,
    classColour: car.classColour,
    isPlayer: car.carIdx === playerCarIdx,
  };
}

export function sessionOf(frame: TelemetryFrame, car: Car | undefined): EngineerSession {
  const s = frame.state.session;
  const lapsToGo = frame.derived.fuel?.lapsToGo ?? null;
  const progress =
    car?.lapsCompleted != null && car.lapDistPct != null
      ? car.lapsCompleted + car.lapDistPct
      : null;
  const lapLimited = s.timing === "laps" && s.lapsTotal !== null;
  return {
    trackName: s.trackName,
    sessionLabel: (s.type !== null ? SESSION_LABELS[s.type] : undefined) ?? s.typeName,
    lap: car?.lapInProgress ?? null,
    lapsTotal: lapLimited ? s.lapsTotal : null,
    lapsEstimate:
      !lapLimited && s.type === "race" && lapsToGo !== null && progress !== null
        ? Math.round(progress + lapsToGo)
        : null,
    timeRemainingS: s.timeRemainingS === null ? null : Math.max(0, Math.round(s.timeRemainingS)),
  };
}

function standingsRow(
  row: DriverRow,
  entry: StandingsEntry | undefined,
  status: ReturnType<typeof lapStatuses>,
): EngineerStandingsRow {
  return {
    carIdx: row.carIdx,
    position: row.position,
    overallPosition: row.overallPosition,
    carNumber: row.carNumber,
    driverName: row.driverName,
    className: row.className,
    classColour: row.classColour,
    gap: row.gapToClassLeader,
    interval: row.interval,
    lastLapS: row.lastLapS,
    bestLapS: row.bestLapS,
    classBest: entry?.classBest ?? false,
    pitStops: entry === undefined ? null : entry.pitStops,
    stintLaps: row.stintLaps,
    onPitRoad: row.onPitRoad,
    isWatched: row.isFocus,
    lapStatus: status.get(row.carIdx) ?? null,
  };
}

/** The watched car's class in class order, and every car in overall order. */
export function standingsOf(
  frame: TelemetryFrame,
  livePositions: boolean,
): EngineerStandings | null {
  const rows = driverRows(frame, {
    livePositions,
    gapDecimals: GAP_DECIMALS,
    lapDecimals: LAP_DECIMALS,
  });
  if (rows.length === 0 || frame.derived.standings === null) return null;
  const entries = new Map(frame.derived.standings.entries.map((e) => [e.carIdx, e]));
  const status = lapStatuses(frame);
  const all = rows
    .slice()
    .sort(
      (a, b) =>
        nullLast(a.overallPosition, b.overallPosition) ||
        (b.progressLaps ?? -1) - (a.progressLaps ?? -1) ||
        a.carIdx - b.carIdx,
    );
  const rank = new Map(all.map((r, i) => [r.carIdx, i]));
  const watched = rows.find((r) => r.isFocus);
  const classKey = watched?.classKey ?? all[0]?.classKey ?? "";
  const multiClass = new Set(rows.map((r) => r.classKey)).size > 1;
  const cls = all
    .filter((r) => r.classKey === classKey)
    .sort(
      (a, b) =>
        nullLast(a.position, b.position) || (rank.get(a.carIdx) ?? 0) - (rank.get(b.carIdx) ?? 0),
    );
  const toRow = (r: DriverRow): EngineerStandingsRow =>
    standingsRow(r, entries.get(r.carIdx), status);
  return {
    className: multiClass ? (cls[0]?.className ?? null) : null,
    multiClass,
    rows: cls.map(toRow),
    allRows: all.map(toRow),
  };
}

/** The watched car's recent laps, with the incident points of each lap where the sim has them. */
export function lapsOf(frame: TelemetryFrame, carIdx: number): EngineerLaps | null {
  const history = frame.derived.laps;
  if (history === null || history.carIdx !== carIdx) return null;
  const own = carIdx === frame.state.playerCarIdx;
  const log = frame.derived.incidentLog;
  const hasIncidents = own && frame.state.player.incidentCount !== null && log !== null;
  const best = history.bestLapS;
  const rows = lapRows(history.laps, history.bestLapNumber, ENGINEER_LAP_ROWS, best).map((r) => {
    let incidents: number | null = null;
    if (hasIncidents) {
      incidents = 0;
      for (const e of log.events) {
        if (e.own && e.lap === r.lapNumber && e.points !== null) incidents += e.points;
      }
    }
    return {
      lapNumber: r.lapNumber,
      lapTimeS: r.lapTimeS,
      deltaToBestS:
        r.lapTimeS === null || best === null ? null : round(r.lapTimeS - best, LAP_DECIMALS),
      best: r.best,
      valid: r.valid,
      pit: r.pit,
      fuelUsedL: r.fuelUsedL,
      incidents,
      trackTempC: r.trackTempC,
    };
  });
  return {
    rows,
    bestLapS: best,
    bestLapNumber: history.bestLapNumber,
    avgLapS: averageLap(history.laps),
    optimalLapS: history.optimalLapS,
    hasIncidents,
  };
}

/** The player's fuel (or LMU virtual energy), from the Fuel overlay's view. */
export function fuelOf(frame: TelemetryFrame, safetyMarginLaps: number): EngineerFuel | null {
  const view = fuelView(frame, { safetyMarginLaps, liveUpdates: true });
  if (view === null) return null;
  // The same average the laps left and the amount to add use.
  const source = view.unit === "energy" ? frame.derived.energy : frame.derived.fuel;
  const avgPerLap = source?.fuelAvgLap ?? null;
  // Fuel still needed to finish with the margin (not capped at one tank), and the stops it takes.
  const need =
    view.current === null || view.lapsToGo === null || avgPerLap === null
      ? null
      : round(-computeFuelDelta(view.current, view.lapsToGo + safetyMarginLaps, avgPerLap), 2);
  let stopsLeft: number | null = null;
  if (need !== null) {
    if (need <= 0) stopsLeft = 0;
    else if (view.capacity !== null && view.capacity > 0) {
      stopsLeft = Math.ceil(need / view.capacity);
    }
  }
  return {
    unit: view.unit,
    current: view.current,
    capacity: view.capacity,
    lapsLeft: view.lapsLeft.avg,
    avgPerLap: avgPerLap === null ? null : round(avgPerLap, 2),
    lastLap: view.usage.last,
    toFinish: need,
    pitWindow: view.pitWindow,
    stopsLeft,
    lapsToGo: view.lapsToGo,
    validLapCount: view.validLapCount,
    history: view.history.map((h) => ({ lapNumber: h.lapNumber, used: h.used })),
    lapsPerTank: (() => {
      const laps = lapsPerTank(view.capacity, avgPerLap);
      return laps === null ? null : round(laps, 1);
    })(),
  };
}

/** The player's tyres, from the Tyres overlay's view; null without temperatures or wear. */
export function tyresOf(frame: TelemetryFrame): EngineerTyres | null {
  const view = tyresView(frame);
  if (view === null) return null;
  const corners = {} as EngineerTyres["corners"];
  let hasTemps = false;
  let hasWear = false;
  for (const id of CORNERS) {
    const c = view.corners[id];
    const t = c.surface;
    if (t.inner !== null || t.middle !== null || t.outer !== null) hasTemps = true;
    if (c.tread !== null) hasWear = true;
    corners[id] = {
      temps: t,
      tread: c.tread,
      pressureKpa: c.pressureKpa,
      brakeC: c.brakeC,
      compound: c.compound,
    };
  }
  if (!hasTemps && !hasWear) return null;
  return {
    corners,
    lapsOnSet: view.lapsOnSet,
    updatesInPitsOnly: frame.state.sim === "iracing",
    hasTemps,
    hasWear,
  };
}

export function stintOf(frame: TelemetryFrame, carIdx: number): EngineerStint {
  const { state } = frame;
  const entry = frame.derived.standings?.entries.find((e) => e.carIdx === carIdx);
  const history = frame.derived.laps;
  const since = entry?.lastPitLap ?? null;
  const laps =
    history !== null && history.carIdx === carIdx
      ? history.laps.filter((l) => since === null || l.lapNumber > since)
      : [];
  const own = carIdx === state.playerCarIdx;
  const team = state.session.teamRacing === true;
  const incidents = own
    ? team
      ? (state.player.teamIncidentCount ?? state.player.incidentCount)
      : state.player.incidentCount
    : null;
  return {
    laps: entry?.stintLaps ?? null,
    avgLapS: averageLap(laps, Number.POSITIVE_INFINITY),
    incidents,
    incidentLimit: incidents === null ? null : state.session.incidentLimit,
    trackTempC: state.conditions.trackTempC,
    airTempC: state.conditions.airTempC,
  };
}

/** The whole snapshot. Without a live frame only the notice, the prefs and the message state. */
export function engineerSnapshot(
  frame: TelemetryFrame | null,
  options: EngineerSnapshotOptions,
): EngineerSnapshot {
  const base: EngineerSnapshot = {
    version: ENGINEER_SNAPSHOT_VERSION,
    status: frame?.status ?? "waiting",
    notice: noticeOf(frame),
    sim: frame?.state.sim ?? null,
    prefs: options.prefs ?? DEFAULT_DISPLAY_PREFS,
    watching: null,
    session: null,
    standings: null,
    laps: null,
    fuel: null,
    tyres: null,
    stint: null,
    messages: options.messages,
  };
  if (frame === null || frame.status !== "live") return base;
  const idx = focusCarIdx(frame.state);
  const car = idx === null ? undefined : frame.state.cars.find((c) => c.carIdx === idx);
  // Fuel and tyres are the player's own: none while the camera is on someone else.
  const own = idx !== null && idx === frame.state.playerCarIdx;
  return {
    ...base,
    watching: watchingOf(car, frame.state.playerCarIdx),
    session: sessionOf(frame, car),
    standings: standingsOf(frame, options.livePositions),
    laps: idx === null ? null : lapsOf(frame, idx),
    fuel: own ? fuelOf(frame, options.safetyMarginLaps) : null,
    tyres: own ? tyresOf(frame) : null,
    stint: idx === null ? null : stintOf(frame, idx),
  };
}
