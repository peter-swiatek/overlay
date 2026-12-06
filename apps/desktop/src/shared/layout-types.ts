/*
 * Layouts: each one holds the window bounds and the on/off state of
 * every overlay instance, plus conditions that say when it is picked automatically. Overlay
 * options stay shared.
 */

import type { CarType, SessionType, SimName } from "@overlay/sim-core/types";

/** Id of the fallback layout ("Everything else"), used when no other one matches; never deleted. */
export const DEFAULT_LAYOUT_ID = "default";

export const FALLBACK_GROUP_NAME = "Everything else";

export const LAYOUT_SIMS: readonly SimName[] = ["iracing", "lmu"];

export const LAYOUT_SESSION_TYPES: readonly SessionType[] = [
  "practice",
  "qualifying",
  "race",
  "warmup",
  "other",
];

export const SIM_LABELS: Readonly<Record<SimName, string>> = {
  iracing: "iRacing",
  lmu: "Le Mans Ultimate",
};

export const SESSION_TYPE_LABELS: Readonly<Record<SessionType, string>> = {
  practice: "Practice",
  qualifying: "Qualifying",
  race: "Race",
  warmup: "Warmup",
  other: "Testing",
};

export const CAR_TYPES: readonly CarType[] = ["formula", "sports", "oval", "dirt"];

export const CAR_TYPE_LABELS: Readonly<Record<CarType, string>> = {
  formula: "Formula",
  sports: "Sports car",
  oval: "Oval",
  dirt: "Dirt",
};

/** A series a layout is for: the sim's key and the name the user knows it by. */
export interface LayoutSeries {
  /** iRacing "series:<SeriesID>" or "league:<LeagueID>". */
  key: string;
  /** The sim reports only the id, so the user names it (defaults to "Series <id>"). */
  name: string;
}

/** When a layout is picked automatically. Null or an empty list means "any". */
export interface LayoutMatch {
  game: SimName | null;
  /** iRacing only: empty for a Le Mans Ultimate layout (it has no series). */
  series: LayoutSeries[];
  sessions: SessionType[];
  /** iRacing only: empty for a Le Mans Ultimate layout. */
  carTypes: CarType[];
  /** Car class names as the sim reports them (e.g. "GTP", "Hypercar", "LMGT3"). */
  classes: string[];
  /** Specific car names as the sim reports them for the player's car. */
  cars: string[];
  /** Track names as the sim reports them (any layout of the track). */
  tracks: string[];
}

/** The default name of a series the user has not named: "Series 4012" or "League 1234". */
export function defaultSeriesName(key: string): string {
  const [kind, id] = key.split(":");
  return `${kind === "league" ? "League" : "Series"} ${id ?? key}`;
}

/** What the automatic switch looks at: the sim, series, the player's car, session and track. */
export interface SimContext {
  sim: SimName | null;
  /** iRacing series or league key (see LayoutSeries); null otherwise. */
  seriesKey: string | null;
  carName: string | null;
  carClass: string | null;
  trackName: string | null;
  /** iRacing only; null for Le Mans Ultimate and while unknown. */
  carType: CarType | null;
  sessionType: SessionType | null;
  /** The frames come from test data (mock or a replayed recording). */
  testData: boolean;
}

export const EMPTY_SIM_CONTEXT: SimContext = {
  sim: null,
  seriesKey: null,
  carName: null,
  carClass: null,
  trackName: null,
  carType: null,
  sessionType: null,
  testData: false,
};

export function sameSimContext(a: SimContext, b: SimContext): boolean {
  return (
    a.sim === b.sim &&
    a.seriesKey === b.seriesKey &&
    a.carName === b.carName &&
    a.carClass === b.carClass &&
    a.trackName === b.trackName &&
    a.carType === b.carType &&
    a.sessionType === b.sessionType &&
    a.testData === b.testData
  );
}

/** True when nothing is known (no sim connected). */
export function isEmptySimContext(context: SimContext): boolean {
  return (
    context.sim === null &&
    context.seriesKey === null &&
    context.carName === null &&
    context.carClass === null &&
    context.trackName === null &&
    context.carType === null &&
    context.sessionType === null
  );
}

/** A layout as the main window lists it. */
export interface LayoutView {
  id: string;
  name: string;
  /** The fallback layout ("Everything else"). */
  isDefault: boolean;
  match: LayoutMatch;
  /** Instance id to on/off in this group (missing means off). */
  enabled: Record<string, boolean>;
}

export interface LayoutsState {
  layouts: LayoutView[];
  activeId: string;
  /** Switch layouts when the game, series, car, session type or track changes. */
  autoSwitch: boolean;
  context: SimContext;
  /** The layout whose positions are being edited (automatic switching paused), or null. */
  editingId: string | null;
}

/** Whether an overlay offered for `sims` (its manifest's list) is offered in a group for `game`. */
export function offeredForGame(sims: readonly SimName[], game: SimName | null): boolean {
  return game === null || sims.includes(game);
}

/** Longest layout name kept. */
export const MAX_LAYOUT_NAME = 40;
/** Most entries one condition list (cars, classes, tracks, series) keeps. */
export const MAX_LAYOUT_CARS = 50;
/** Longest car, class, track or series name kept. */
export const MAX_CAR_NAME = 80;
