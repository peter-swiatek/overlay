import type { SimName } from "@overlay/sim-core/types";

/*
 * Driver tags (driver-tags.json in userData): the user's tags and the drivers they tagged. One
 * tag per driver. iRacing drivers are keyed by member id, LMU drivers by their normalised name
 * (see driverTagKey in @overlay/overlays/driver-tags).
 */

export interface DriverTag {
  id: string;
  name: string;
  /** "#rrggbb". */
  colour: string;
}

export interface TaggedDriver {
  key: string;
  sim: SimName;
  /** The name as last seen; shown on the page (and matched for cars without a member id). */
  name: string;
  tagId: string;
  note: string;
}

export interface DriverTagsConfig {
  version: 1;
  tags: DriverTag[];
  drivers: TaggedDriver[];
}

/** A driver in the current session, for "Tag a driver from this session". */
export interface SessionDriver {
  sim: SimName;
  /** iRacing member id; null in LMU or when unknown. */
  driverId: number | null;
  name: string;
  /** Without any "#"; null when unknown. */
  carNumber: string | null;
  /** The key the driver is (or would be) stored under. */
  key: string;
  isPlayer: boolean;
}

/** What an import did: the new config and how many tags and drivers it added or changed. */
export interface DriverTagsImportResult {
  config: DriverTagsConfig;
  tags: number;
  drivers: number;
}

export const MAX_TAGS = 32;
export const MAX_DRIVERS = 2000;
export const MAX_TAG_NAME = 24;
export const MAX_DRIVER_NAME = 80;
export const MAX_NOTE = 200;

/** Readable tag colours (white or dark text reads on each); the page also has a custom picker. */
export const TAG_PALETTE: readonly { colour: string; label: string }[] = [
  { colour: "#16a34a", label: "Green" },
  { colour: "#2563eb", label: "Blue" },
  { colour: "#9333ea", label: "Purple" },
  { colour: "#ea580c", label: "Orange" },
  { colour: "#dc2626", label: "Red" },
  { colour: "#0d9488", label: "Teal" },
  { colour: "#db2777", label: "Pink" },
  { colour: "#facc15", label: "Yellow" },
  { colour: "#0891b2", label: "Cyan" },
  { colour: "#64748b", label: "Slate" },
];

export const DEFAULT_TAGS: readonly DriverTag[] = [
  { id: "teammate", name: "Teammate", colour: "#16a34a" },
  { id: "friend", name: "Friend", colour: "#2563eb" },
  { id: "rival", name: "Rival", colour: "#9333ea" },
  { id: "careful", name: "Careful", colour: "#ea580c" },
  { id: "avoid", name: "Avoid", colour: "#dc2626" },
];

export const DEFAULT_DRIVER_TAGS: DriverTagsConfig = {
  version: 1,
  tags: DEFAULT_TAGS.map((t) => ({ ...t })),
  drivers: [],
};

export const SIM_LABEL: Record<SimName, string> = { iracing: "iRacing", lmu: "LMU" };

export function isHexColour(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/** The same driver: same sim and key. */
export function sameDriver(
  a: Pick<TaggedDriver, "sim" | "key">,
  b: Pick<TaggedDriver, "sim" | "key">,
): boolean {
  return a.sim === b.sim && a.key === b.key;
}
