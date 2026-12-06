import type { SimName } from "@overlay/sim-core/types";
import { normaliseDriverName } from "@overlay/overlays/driver-tags";
import {
  SIM_LABEL,
  TAG_PALETTE,
  isHexColour,
  sameDriver,
  type DriverTag,
  type DriverTagsConfig,
  type SessionDriver,
  type TaggedDriver,
} from "../../../shared/driver-tags-types";

/** "All tags" in the tag filter. */
export const ALL_TAGS = "";

/**
 * One row of the tagged drivers table: the drivers with the same name and tag, one per sim
 * (iRacing by member id, LMU by name), shown as "iRacing · LMU". Edits apply to each of them.
 */
export interface DriverGroup {
  /** Stable React key. */
  id: string;
  name: string;
  tagId: string;
  note: string;
  sims: SimName[];
  members: TaggedDriver[];
}

/** The table's rows: matching the search (name, note, tag name or member id) and tag filter, by name. */
export function driverGroups(
  config: DriverTagsConfig,
  search: string,
  tagFilter: string,
): DriverGroup[] {
  const q = normaliseDriverName(search);
  const tagName = new Map(config.tags.map((t) => [t.id, t.name.toLowerCase()]));
  const groups = new Map<string, DriverGroup>();
  for (const d of config.drivers) {
    const id = `${normaliseDriverName(d.name)}\u0000${d.tagId}`;
    const group = groups.get(id);
    if (group === undefined) {
      groups.set(id, {
        id,
        name: d.name,
        tagId: d.tagId,
        note: d.note,
        sims: [d.sim],
        members: [d],
      });
    } else {
      if (!group.sims.includes(d.sim)) group.sims.push(d.sim);
      if (group.note === "") group.note = d.note;
      group.members.push(d);
    }
  }
  return [...groups.values()]
    .filter((g) => tagFilter === ALL_TAGS || g.tagId === tagFilter)
    .filter(
      (g) =>
        q === "" ||
        normaliseDriverName(g.name).includes(q) ||
        g.note.toLowerCase().includes(q) ||
        (tagName.get(g.tagId) ?? "").includes(q) ||
        g.members.some((m) => m.key === q),
    )
    .map((g) => ({ ...g, sims: (["iracing", "lmu"] as const).filter((s) => g.sims.includes(s)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** "iRacing", "LMU" or "iRacing · LMU". */
export function simsLabel(sims: readonly SimName[]): string {
  return sims.map((s) => SIM_LABEL[s]).join(" · ");
}

/** How many drivers carry each tag. */
export function tagCounts(config: DriverTagsConfig): Map<string, number> {
  const counts = new Map<string, number>();
  for (const d of config.drivers) counts.set(d.tagId, (counts.get(d.tagId) ?? 0) + 1);
  return counts;
}

/** The tag a session driver already has; null when untagged. */
export function tagOfSessionDriver(
  config: DriverTagsConfig,
  driver: SessionDriver,
): DriverTag | null {
  const stored = config.drivers.find((d) => sameDriver(d, driver));
  return stored === undefined ? null : (config.tags.find((t) => t.id === stored.tagId) ?? null);
}

/** The stored driver for a session driver tagged `tagId` (keeps an existing note). */
export function taggedFromSession(
  config: DriverTagsConfig,
  driver: SessionDriver,
  tagId: string,
): TaggedDriver {
  const stored = config.drivers.find((d) => sameDriver(d, driver));
  return { sim: driver.sim, key: driver.key, name: driver.name, tagId, note: stored?.note ?? "" };
}

/**
 * A driver typed in by hand: iRacing with a member id is keyed by it, otherwise by the name.
 * Null when the name is empty or the member id is not a number.
 */
export function manualDriver(
  sim: SimName,
  name: string,
  memberId: string,
  tagId: string,
): TaggedDriver | null {
  const n = name.trim();
  const id = memberId.trim();
  if (n === "" || tagId === "") return null;
  if (sim === "iracing" && id !== "") {
    if (!/^\d{1,12}$/.test(id)) return null;
    return { sim, key: id, name: n, tagId, note: "" };
  }
  return { sim, key: normaliseDriverName(n), name: n, tagId, note: "" };
}

/** A colour for a new tag: the first palette colour no tag uses yet. */
export function nextTagColour(tags: readonly DriverTag[]): string {
  const used = new Set(tags.map((t) => t.colour.toLowerCase()));
  return (TAG_PALETTE.find((p) => !used.has(p.colour)) ?? TAG_PALETTE[0])?.colour ?? "#16a34a";
}

/** A name for a new tag that no tag has yet: "New tag", "New tag 2", ... */
export function nextTagName(tags: readonly DriverTag[]): string {
  const names = new Set(tags.map((t) => t.name.toLowerCase()));
  let name = "New tag";
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `New tag ${n}`;
  return name;
}

/** Whether a tag draft can be saved: a name and a #rrggbb colour. */
export function validTagDraft(name: string, colour: string): boolean {
  return name.trim() !== "" && isHexColour(colour);
}

/** One car of the page's Relative preview. */
export interface PreviewCar {
  name: string;
  carNumber: string;
  /** The tag to show; null for an untagged car (and the own car). */
  tagId: string | null;
}

const SAMPLE_NAMES = ["R. Jensen", "T. Brandt", "M. Okafor"];
const OWN_CAR: PreviewCar = { name: "You", carNumber: "15", tagId: null };
const UNTAGGED: PreviewCar = { name: "L. Moreau", carNumber: "8", tagId: null };

/**
 * The five cars of the preview: a tagged car and an untagged one ahead, you, and two tagged cars
 * behind. They are your first tagged drivers (by name), else sample names with your first tags.
 */
export function previewCars(config: DriverTagsConfig): PreviewCar[] {
  const tags = config.tags.filter((t) => isHexColour(t.colour));
  const known = new Set(tags.map((t) => t.id));
  const tagged = driverGroups(config, "", ALL_TAGS)
    .filter((g) => known.has(g.tagId))
    .slice(0, 3)
    .map((g) => ({ name: g.name, tagId: g.tagId as string | null }));
  for (let i = 0; tagged.length < 3 && i < SAMPLE_NAMES.length; i++) {
    const tag = tags[tagged.length] ?? tags[0];
    tagged.push({ name: SAMPLE_NAMES[i] ?? "Driver", tagId: tag?.id ?? null });
  }
  const numbers = ["3", "44", "21"];
  const [a, b, c] = tagged.map((t, i) => ({ ...t, carNumber: numbers[i] ?? "1" }));
  return [a, UNTAGGED, OWN_CAR, b, c].filter((x): x is PreviewCar => x !== undefined);
}
