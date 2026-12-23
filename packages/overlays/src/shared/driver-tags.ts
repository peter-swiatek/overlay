import type { SimName } from "@overlay/sim-core/types";
import type { OverlayInstanceSettings, SettingField } from "../contract";

/*
 * Driver tags: the user labels drivers they race with (Teammate, Rival...). Main keeps the list
 * and pushes a lookup (DriverTagMap) to every overlay; the overlays resolve a tag per car, by the
 * iRacing member id when the car has one, else by the driver's name. Pure: manifests import it.
 */

/** One tag as the overlays see it. */
export interface DriverTagStyle {
  name: string;
  /** "#rrggbb". */
  colour: string;
}

/** A tagged driver as stored (see the desktop's driver-tags.json). */
export interface DriverTagEntry {
  /** iRacing: the member id as text. LMU: the normalised name (normaliseDriverName). */
  key: string;
  sim: SimName;
  name: string;
  tagId: string;
}

/**
 * The lookup main pushes to the overlays: plain JSON, so it also travels over the browser-source
 * event stream. `ids` holds iRacing member ids; `names` holds normalised names per sim (iRacing
 * names too, for cars without a member id such as old recordings).
 */
export interface DriverTagMap {
  tags: Readonly<Record<string, DriverTagStyle>>;
  ids: Readonly<Record<string, string>>;
  names: Readonly<Partial<Record<SimName, Readonly<Record<string, string>>>>>;
}

/** A tag resolved for one car: its name and colour, and the text colour that reads on it. */
export interface ResolvedDriverTag {
  id: string;
  name: string;
  colour: string;
  /** Text colour for a badge filled with `colour`. */
  text: string;
}

export const EMPTY_DRIVER_TAG_MAP: DriverTagMap = { tags: {}, ids: {}, names: {} };

/** Lower case, trimmed, single spaces, compatibility forms folded ("Ｍax  Example " = "max example"). */
export function normaliseDriverName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The stored key of a driver: the iRacing member id, else the normalised name. */
export function driverTagKey(sim: SimName, driverId: number | null, name: string): string {
  return sim === "iracing" && driverId !== null ? String(driverId) : normaliseDriverName(name);
}

/** The overlays' lookup from the stored tags and drivers; drivers of an unknown tag are left out. */
export function buildDriverTagMap(
  tags: readonly ({ id: string } & DriverTagStyle)[],
  drivers: readonly DriverTagEntry[],
): DriverTagMap {
  const styles: Record<string, DriverTagStyle> = {};
  for (const t of tags) styles[t.id] = { name: t.name, colour: t.colour };
  const ids: Record<string, string> = {};
  const names: Partial<Record<SimName, Record<string, string>>> = {};
  for (const d of drivers) {
    if (styles[d.tagId] === undefined) continue;
    if (d.sim === "iracing" && /^\d+$/.test(d.key)) ids[d.key] = d.tagId;
    const name = normaliseDriverName(d.name);
    if (name === "") continue;
    const bySim = (names[d.sim] ??= {});
    bySim[name] ??= d.tagId;
  }
  return { tags: styles, ids, names };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (m === null) return null;
  const n = parseInt(m[1] ?? "0", 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

export const TAG_TEXT_LIGHT = "#ffffff";
export const TAG_TEXT_DARK = "#0b0d12";
const DARK_LUMINANCE = luminance(TAG_TEXT_DARK) ?? 0;

/**
 * White text while it keeps a 3:1 contrast with the tag colour (the pills are small bold text,
 * like the class colours' badges); near-black on light colours such as yellow.
 */
export function readableTextColour(colour: string): string {
  const l = luminance(colour);
  if (l === null) return TAG_TEXT_LIGHT;
  const onWhite = 1.05 / (l + 0.05);
  if (onWhite >= 3) return TAG_TEXT_LIGHT;
  const onDark = (l + 0.05) / (DARK_LUMINANCE + 0.05);
  return onWhite >= onDark ? TAG_TEXT_LIGHT : TAG_TEXT_DARK;
}

const resolvedCache = new WeakMap<DriverTagMap, Map<string, ResolvedDriverTag>>();

function resolvedTag(map: DriverTagMap, id: string | undefined): ResolvedDriverTag | null {
  if (id === undefined) return null;
  const style = map.tags[id];
  if (style === undefined) return null;
  let cache = resolvedCache.get(map);
  if (cache === undefined) {
    cache = new Map();
    resolvedCache.set(map, cache);
  }
  let tag = cache.get(id);
  if (tag === undefined) {
    // One object per tag and map, so rows that keep their tag compare equal between frames.
    tag = { id, name: style.name, colour: style.colour, text: readableTextColour(style.colour) };
    cache.set(id, tag);
  }
  return tag;
}

/**
 * The tag of one car. A car with an iRacing member id is matched by that id only (a name change
 * keeps the tag); otherwise by name, among the drivers tagged in the car's sim (any sim when the
 * sim is unknown).
 */
export function resolveDriverTag(
  map: DriverTagMap | undefined,
  sim: SimName | null,
  driverId: number | null | undefined,
  driverName: string | null,
): ResolvedDriverTag | null {
  if (map === undefined) return null;
  if (driverId !== null && driverId !== undefined && sim !== "lmu") {
    return resolvedTag(map, map.ids[String(driverId)]);
  }
  if (driverName === null) return null;
  const name = normaliseDriverName(driverName);
  if (name === "") return null;
  if (sim !== null) return resolvedTag(map, map.names[sim]?.[name]);
  for (const bySim of Object.values(map.names)) {
    const id = bySim?.[name];
    if (id !== undefined) return resolvedTag(map, id);
  }
  return null;
}

/** How a table shows tags: nothing, the bar at the row's left edge, or the bar and a badge. */
export type DriverTagsMode = "off" | "bar" | "bar-badge";

export const DRIVER_TAGS_KEY = "driver-tags";

/** The "Driver tags" option of the Relative, Leaderboard and Battle Box. */
export const DRIVER_TAGS_TABLE_FIELD: SettingField = {
  key: DRIVER_TAGS_KEY,
  label: "Driver tags",
  kind: "select",
  section: "Drivers",
  default: "bar-badge",
  options: [
    { value: "off", label: "Off" },
    { value: "bar", label: "Bar" },
    { value: "bar-badge", label: "Bar + badge" },
  ],
  help: "Drivers you tagged on the Driver tags page: a bar in the tag colour at the row's left edge, and the tag after the name.",
};

/** The "Driver tags" option of the track maps. */
export const DRIVER_TAGS_MAP_FIELD: SettingField = {
  key: DRIVER_TAGS_KEY,
  label: "Driver tags",
  kind: "select",
  section: "Cars",
  default: "marker",
  options: [
    { value: "off", label: "Off" },
    { value: "marker", label: "Marker" },
  ],
  help: "A small dot in the tag colour next to the cars of drivers you tagged on the Driver tags page.",
};

function stored(settings: OverlayInstanceSettings): unknown {
  return settings.options[DRIVER_TAGS_KEY];
}

/** The table option; "bar-badge" when the manifest does not declare it. */
export function readDriverTagsMode(settings: OverlayInstanceSettings): DriverTagsMode {
  const v = stored(settings);
  return v === "off" || v === "bar" || v === "bar-badge" ? v : "bar-badge";
}

/** The track map option: whether tagged cars get their marker. */
export function readDriverTagsMarker(settings: OverlayInstanceSettings): boolean {
  return stored(settings) !== "off";
}
