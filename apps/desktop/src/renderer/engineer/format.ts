import type { EngineerSession, EngineerWatching } from "@overlay/overlays/engineer";
import type { StandingsGap } from "@overlay/sim-core/types";
import {
  formatGap,
  formatLapTime,
  formatPercent,
  formatPressure,
  formatSessionTime,
  formatTemperature,
  formatVolume,
  toFixedClean,
} from "@overlay/ui/format";
import type { DisplayPrefs } from "@overlay/ui/types";

/** What the Engineer page shows for a value the sim does not give (or not yet). */
export const NONE = "—";

const orNone = (text: string): string => (text === "--" ? NONE : text);

/** Always 3 decimals: "1:47.998". */
export function lapText(seconds: number | null): string {
  return orNone(formatLapTime(seconds, 3));
}

/** "+4.2", "+1 L"; the leader (and an unknown gap) "—". */
export function gapText(gap: StandingsGap | null): string {
  return orNone(formatGap(gap, 1));
}

/** "+0.104"; 3 decimals like the lap times. */
export function deltaText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return NONE;
  const text = toFixedClean(seconds, 3);
  return seconds > 0 ? `+${text}` : text;
}

/** Litres (or gallons), or percent of LMU virtual energy. */
export function amountText(
  value: number | null,
  unit: "fuel" | "energy",
  prefs: DisplayPrefs,
  decimals: 1 | 2 = 1,
): string {
  if (value === null || !Number.isFinite(value)) return NONE;
  if (unit === "energy") return `${toFixedClean(value, decimals)} %`;
  const m = formatVolume(value, prefs, decimals);
  return `${m.value} ${m.unit}`;
}

/** Fuel still needed: "+38.2 L"; "12.0 L spare" when there is enough. */
export function toFinishText(
  value: number | null,
  unit: "fuel" | "energy",
  prefs: DisplayPrefs,
): string {
  if (value === null) return NONE;
  if (value <= 0) return `${amountText(-value, unit, prefs)} spare`;
  return `+${amountText(value, unit, prefs)}`;
}

export function lapsText(value: number | null): string {
  return value === null || !Number.isFinite(value) ? NONE : toFixedClean(value, 1);
}

/** "88°" in the user's units. */
export function tempText(celsius: number | null, prefs: DisplayPrefs): string {
  if (celsius === null) return NONE;
  return `${formatTemperature(celsius, prefs, 0).value}°`;
}

/** "31.4°" for the air and track. */
export function airTempText(celsius: number | null, prefs: DisplayPrefs): string {
  if (celsius === null) return NONE;
  return `${formatTemperature(celsius, prefs, 1).value}°`;
}

export function pressureText(kpa: number | null, prefs: DisplayPrefs): string {
  if (kpa === null) return NONE;
  const m = formatPressure(kpa, prefs, prefs.units === "imperial" ? 1 : 0);
  return `${m.value} ${m.unit}`;
}

export function treadText(tread: number | null): string {
  return orNone(formatPercent(tread, 0));
}

/** "Peter (car 15, GT3)"; the car number never has a "#". */
export function watchingText(w: EngineerWatching): string {
  const name = w.driverName ?? "Unknown driver";
  const parts = [w.carNumber === null ? null : `car ${w.carNumber}`, w.className].filter(
    (p): p is string => p !== null && p !== "",
  );
  return parts.length === 0 ? name : `${name} (${parts.join(", ")})`;
}

/** "Daytona · Race · Lap 34 / ~62 · 1:12:40 left". Unknown parts are left out. */
export function sessionText(s: EngineerSession): string {
  const parts: string[] = [];
  if (s.trackName) parts.push(s.trackName);
  if (s.sessionLabel) parts.push(s.sessionLabel);
  if (s.lap !== null) {
    const total =
      s.lapsTotal !== null
        ? ` / ${s.lapsTotal}`
        : s.lapsEstimate !== null
          ? ` / ~${s.lapsEstimate}`
          : "";
    parts.push(`Lap ${s.lap}${total}`);
  }
  if (s.timeRemainingS !== null) parts.push(`${formatSessionTime(s.timeRemainingS)} left`);
  return parts.join(" · ");
}
