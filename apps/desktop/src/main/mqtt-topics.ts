import type { Car, CarLeftRight, Flags, TelemetryFrame } from "@overlay/sim-core/types";
import type { MqttGroupId } from "../shared/mqtt-types";

/*
 * Every topic the app publishes, after the topic prefix (default "overlay"). Values are plain
 * text; units are km/h, litres and seconds. A value the sim does not give is left out (never sent
 * as "null" or 0). docs/mqtt.md has the same list for users.
 *
 *   status                    online / offline (retained; offline is also the last will)
 *
 *   Session (retained, on change)
 *   session/sim               iracing / lmu
 *   session/track             track name
 *   session/track_config      layout name, e.g. "Grand Prix"
 *   session/type              practice / qualifying / race / warmup / other
 *   session/name              the sim's own session name, e.g. "RACE"
 *   session/time_left         seconds left, whole seconds (timed sessions)
 *   session/laps_left         laps left (lap-limited sessions)
 *
 *   Flags (on change)
 *   flag                      the main flag shown: red / checkered / black / yellow / blue /
 *                             white / green / none
 *   flags/<name>              true / false for green, yellow, blue, white, checkered, black, red
 *
 *   My car (at the chosen rate)
 *   car/speed                 km/h, whole
 *   car/gear                  R / N / 1, 2, ...
 *   car/rpm                   whole rpm
 *   car/shift_light           0..100, how far the shift lights are lit (100 = shift point)
 *   car/shift                 true at or above the shift point
 *   car/pit_limiter           true / false
 *
 *   Position and laps (on change)
 *   race/position             overall position
 *   race/class_position       position in class
 *   race/lap                  lap being driven
 *   race/last_lap             seconds, 3 decimals
 *   race/best_lap             seconds, 3 decimals
 *
 *   Fuel (on change, at most once a second)
 *   fuel/level                litres in the tank, 2 decimals
 *   fuel/laps_left            laps the fuel lasts at the average use, 1 decimal
 *   fuel/to_finish            litres still to add to reach the finish (0 when enough), 1 decimal
 *
 *   Spotter (on change)
 *   spotter                   clear / left / right / both
 *
 *   Full standings (at the chosen rate)
 *   standings                 one JSON message: {"cars":[{position, class_position, number,
 *                             driver, class, laps, last_lap, best_lap, gap, interval, in_pit,
 *                             player}, ...]} in position order; unknown fields are left out
 */

/** One value to publish: the topic after the prefix and its text. */
export interface TopicValue {
  topic: string;
  value: string;
  retain: boolean;
}

export const STATUS_TOPIC = "status";
export const STATUS_ONLINE = "online";
export const STATUS_OFFLINE = "offline";

/** Joins the prefix and a topic: `overlay` + `car/speed` = `overlay/car/speed`. */
export function topicOf(prefix: string, topic: string): string {
  return `${prefix}/${topic}`;
}

// --- formatting ---------------------------------------------------------------------------

/** A number with at most `decimals` decimals ("12.5", "12", "0.123"); null when not finite. */
export function formatNumber(value: number | null | undefined, decimals: number): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  // Avoid "-0".
  return String(Object.is(rounded, -0) ? 0 : Number(rounded.toFixed(decimals)));
}

/** Lap time in seconds with exactly 3 decimals ("83.412"); null when unknown or not positive. */
export function formatLapTime(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return seconds.toFixed(3);
}

export function formatBool(value: boolean | null | undefined): string | null {
  return value === null || value === undefined ? null : value ? "true" : "false";
}

/** -1 "R", 0 "N", n "n". */
export function formatGear(gear: number | null): string | null {
  if (gear === null || !Number.isFinite(gear)) return null;
  if (gear < 0) return "R";
  if (gear === 0) return "N";
  return String(Math.round(gear));
}

export function speedKmh(mps: number | null): number | null {
  return mps === null || !Number.isFinite(mps) ? null : Math.abs(mps) * 3.6;
}

export const FLAG_ORDER = [
  "red",
  "checkered",
  "black",
  "yellow",
  "blue",
  "white",
  "green",
] as const satisfies readonly (keyof Flags)[];

/** The flag that matters most of those shown; "none" when no flag is out. */
export function mainFlag(flags: Flags): string {
  for (const name of FLAG_ORDER) {
    if (flags[name] || (name === "yellow" && flags.fullCourseYellow)) return name;
  }
  return "none";
}

/** clear / left / right / both: two cars on one side count as that side. */
export function spotterWord(call: CarLeftRight): string {
  if (call === "twoLeft") return "left";
  if (call === "twoRight") return "right";
  return call;
}

/**
 * How far the shift lights are lit, 0..100: from the car's first light to its shift point, or
 * (cars without shift-light data) from 75 % to 95 % of the redline.
 */
export function shiftLight(
  rpm: number | null,
  player: TelemetryFrame["state"]["player"],
): { pct: number; shift: boolean } | null {
  if (rpm === null || !Number.isFinite(rpm)) return null;
  const sli = player.shiftLights;
  const redline = player.redlineRpm !== null && player.redlineRpm > 0 ? player.redlineRpm : null;
  const first = sli ? sli.firstRpm : redline !== null ? 0.75 * redline : null;
  const shift = sli ? sli.shiftRpm : redline !== null ? 0.95 * redline : null;
  if (first === null || shift === null || !(shift > first)) return null;
  const pct = Math.round(Math.min(1, Math.max(0, (rpm - first) / (shift - first))) * 100);
  return { pct, shift: rpm >= shift };
}

// --- values per group ---------------------------------------------------------------------

function push(out: TopicValue[], topic: string, value: string | null, retain = false): void {
  if (value !== null && value !== "") out.push({ topic, value, retain });
}

function playerCar(frame: TelemetryFrame): Car | undefined {
  const idx = frame.state.playerCarIdx;
  if (idx === null) return undefined;
  return frame.state.cars.find((c) => c.carIdx === idx);
}

function sessionValues(frame: TelemetryFrame): TopicValue[] {
  const { state } = frame;
  const s = state.session;
  const out: TopicValue[] = [];
  push(out, "session/sim", state.sim, true);
  push(out, "session/track", s.trackName, true);
  push(out, "session/track_config", s.trackConfig, true);
  push(out, "session/type", s.type, true);
  push(out, "session/name", s.typeName, true);
  if (s.timing !== "laps") {
    const left = s.timeRemainingS === null ? null : Math.max(0, Math.floor(s.timeRemainingS));
    push(out, "session/time_left", formatNumber(left, 0), true);
  }
  if (s.timing !== "time") push(out, "session/laps_left", formatNumber(s.lapsRemaining, 0), true);
  return out;
}

function flagValues(frame: TelemetryFrame): TopicValue[] {
  const flags = frame.state.flags;
  if (flags === null) return [];
  const out: TopicValue[] = [];
  push(out, "flag", mainFlag(flags));
  for (const name of FLAG_ORDER) {
    const on = name === "yellow" ? flags.yellow || flags.fullCourseYellow : flags[name];
    push(out, `flags/${name}`, formatBool(on));
  }
  return out;
}

function carValues(frame: TelemetryFrame): TopicValue[] {
  const p = frame.state.player;
  const out: TopicValue[] = [];
  push(out, "car/speed", formatNumber(speedKmh(p.speedMps), 0));
  push(out, "car/gear", formatGear(p.gear));
  push(out, "car/rpm", formatNumber(p.rpm, 0));
  const light = shiftLight(p.rpm, p);
  if (light) {
    push(out, "car/shift_light", String(light.pct));
    push(out, "car/shift", formatBool(light.shift));
  }
  push(out, "car/pit_limiter", formatBool(p.pitLimiter));
  return out;
}

function raceValues(frame: TelemetryFrame): TopicValue[] {
  const car = playerCar(frame);
  const lap = frame.state.player.lap;
  const out: TopicValue[] = [];
  push(out, "race/position", formatNumber(car?.position ?? null, 0));
  push(out, "race/class_position", formatNumber(car?.classPosition ?? null, 0));
  push(out, "race/lap", formatNumber(car?.lapInProgress ?? null, 0));
  push(out, "race/last_lap", formatLapTime(lap?.lastLapS ?? car?.lastLapS));
  push(out, "race/best_lap", formatLapTime(lap?.bestLapS ?? car?.bestLapS));
  return out;
}

/** Litres to add to reach the finish at the average use: 0 when the tank already does. */
export function fuelToFinish(
  lapsToGo: number | null,
  perLap: number | null,
  fuelL: number | null,
): number | null {
  if (lapsToGo === null || perLap === null || fuelL === null || !(perLap > 0)) return null;
  return Math.max(0, lapsToGo * perLap - fuelL);
}

function fuelValues(frame: TelemetryFrame): TopicValue[] {
  const fuel = frame.derived.fuel;
  const fuelL = frame.state.player.fuelL;
  const out: TopicValue[] = [];
  push(out, "fuel/level", formatNumber(fuelL, 2));
  if (fuel !== null) {
    push(out, "fuel/laps_left", formatNumber(fuel.lapsRemainingAvg, 1));
    push(
      out,
      "fuel/to_finish",
      formatNumber(fuelToFinish(fuel.lapsToGo, fuel.fuelAvgLap, fuelL), 1),
    );
  }
  return out;
}

function spotterValues(frame: TelemetryFrame): TopicValue[] {
  const call = frame.derived.proximity?.carLeftRight ?? frame.state.player.carLeftRight;
  return call === null ? [] : [{ topic: "spotter", value: spotterWord(call), retain: false }];
}

/** Drops null and undefined fields so the JSON has only what the sim gives. */
function compact(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== null && v !== undefined));
}

function roundTo(value: number | null | undefined, decimals: number): number | null {
  const text = formatNumber(value, decimals);
  return text === null ? null : Number(text);
}

/** The standings JSON: every non-pace car in position order. */
export function standingsJson(frame: TelemetryFrame): string | null {
  const standings = frame.derived.standings;
  const cars = new Map(frame.state.cars.map((c) => [c.carIdx, c]));
  const rows: { order: number; entry: Record<string, unknown> }[] = [];
  const entries = standings?.entries ?? [];
  const source = entries.length > 0 ? entries.map((e) => e.carIdx) : [...cars.keys()];
  const byIdx = new Map(entries.map((e) => [e.carIdx, e]));
  for (const idx of source) {
    const car = cars.get(idx);
    if (!car || car.isPaceCar === true) continue;
    const e = byIdx.get(idx);
    const position = e?.livePosition ?? e?.position ?? car.position;
    const gap = e?.gapToLeader;
    const interval = e?.interval;
    rows.push({
      order: position ?? Number.MAX_SAFE_INTEGER,
      entry: compact({
        position,
        class_position: e?.liveClassPosition ?? e?.classPosition ?? car.classPosition,
        number: car.carNumber,
        driver: car.driverName,
        class: car.className,
        laps: car.lapsCompleted,
        last_lap: roundTo(car.lastLapS !== null && car.lastLapS > 0 ? car.lastLapS : null, 3),
        best_lap: roundTo(car.bestLapS !== null && car.bestLapS > 0 ? car.bestLapS : null, 3),
        gap: gap ? (gap.laps > 0 ? `${gap.laps}L` : roundTo(gap.seconds, 3)) : null,
        interval: interval
          ? interval.laps > 0
            ? `${interval.laps}L`
            : roundTo(interval.seconds, 3)
          : null,
        in_pit: car.onPitRoad,
        player: car.carIdx === frame.state.playerCarIdx ? true : null,
      }),
    });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => a.order - b.order);
  return JSON.stringify({ cars: rows.map((r) => r.entry) });
}

function standingsValues(frame: TelemetryFrame): TopicValue[] {
  const json = standingsJson(frame);
  return json === null ? [] : [{ topic: "standings", value: json, retain: false }];
}

const BUILDERS: Readonly<Record<MqttGroupId, (frame: TelemetryFrame) => TopicValue[]>> = {
  session: sessionValues,
  flags: flagValues,
  car: carValues,
  race: raceValues,
  fuel: fuelValues,
  spotter: spotterValues,
  standings: standingsValues,
};

/** The values of one group in this frame (topics without the prefix). */
export function groupValues(group: MqttGroupId, frame: TelemetryFrame): TopicValue[] {
  return BUILDERS[group](frame);
}
