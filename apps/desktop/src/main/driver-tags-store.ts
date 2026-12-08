import type { SimName } from "@overlay/sim-core/types";
import {
  buildDriverTagMap,
  normaliseDriverName,
  type DriverTagMap,
} from "@overlay/overlays/driver-tags";
import {
  DEFAULT_DRIVER_TAGS,
  MAX_DRIVER_NAME,
  MAX_DRIVERS,
  MAX_NOTE,
  MAX_TAG_NAME,
  MAX_TAGS,
  isHexColour,
  sameDriver,
  type DriverTag,
  type DriverTagsConfig,
  type DriverTagsImportResult,
  type TaggedDriver,
} from "../shared/driver-tags-types";
import { readJsonFile, writeJsonFileAtomic } from "./json-file";

const TAG_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSim(value: unknown): value is SimName {
  return value === "iracing" || value === "lmu";
}

/** Trimmed, single-line text of at most `max` characters; undefined when not text. */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, max);
}

export function sanitizeTag(raw: unknown): DriverTag | undefined {
  if (!isRecord(raw)) return undefined;
  const id = raw["id"];
  const name = text(raw["name"], MAX_TAG_NAME);
  const colour = raw["colour"];
  if (typeof id !== "string" || !TAG_ID_RE.test(id)) return undefined;
  if (name === undefined || name === "" || !isHexColour(colour)) return undefined;
  return { id, name, colour: colour.toLowerCase() };
}

/**
 * A stored driver, or undefined. iRacing keys are member ids (digits); an iRacing driver without
 * one, and every LMU driver, is keyed by the normalised name.
 */
export function sanitizeDriver(
  raw: unknown,
  tagIds: ReadonlySet<string>,
): TaggedDriver | undefined {
  if (!isRecord(raw) || !isSim(raw["sim"])) return undefined;
  const sim = raw["sim"];
  const name = text(raw["name"], MAX_DRIVER_NAME) ?? "";
  const tagId = raw["tagId"];
  if (typeof tagId !== "string" || !tagIds.has(tagId)) return undefined;
  const rawKey = typeof raw["key"] === "string" ? raw["key"].trim() : "";
  let key: string;
  if (sim === "iracing" && /^\d{1,12}$/.test(rawKey)) key = rawKey;
  else key = normaliseDriverName(rawKey !== "" && !/^\d+$/.test(rawKey) ? rawKey : name);
  if (key === "" || key.length > MAX_DRIVER_NAME * 2) return undefined;
  return {
    key,
    sim,
    name: name === "" ? key : name,
    tagId,
    note: text(raw["note"], MAX_NOTE) ?? "",
  };
}

/**
 * Reads a stored (or imported) file: missing or not version 1 means the defaults; bad tags,
 * drivers of unknown tags and repeated drivers are dropped.
 */
export function sanitizeDriverTags(raw: unknown): DriverTagsConfig {
  if (!isRecord(raw) || raw["version"] !== 1) return structuredClone(DEFAULT_DRIVER_TAGS);
  const tags: DriverTag[] = [];
  for (const t of Array.isArray(raw["tags"]) ? (raw["tags"] as unknown[]) : []) {
    const tag = sanitizeTag(t);
    if (tag && !tags.some((x) => x.id === tag.id) && tags.length < MAX_TAGS) tags.push(tag);
  }
  const ids = new Set(tags.map((t) => t.id));
  const drivers: TaggedDriver[] = [];
  for (const d of Array.isArray(raw["drivers"]) ? (raw["drivers"] as unknown[]) : []) {
    const driver = sanitizeDriver(d, ids);
    if (driver && !drivers.some((x) => sameDriver(x, driver)) && drivers.length < MAX_DRIVERS) {
      drivers.push(driver);
    }
  }
  return { version: 1, tags, drivers };
}

/** A tag id from its name ("Pit crew" -> "pit-crew"), made unique against `taken`. */
export function tagIdFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    normaliseDriverName(name)
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "tag";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** The overlays' lookup for a config. */
export function driverTagMapOf(config: DriverTagsConfig): DriverTagMap {
  return buildDriverTagMap(config.tags, config.drivers);
}

/** The tags file (`driver-tags.json` in userData). Every change goes to the listeners. */
export class DriverTagsStore {
  private current: DriverTagsConfig = structuredClone(DEFAULT_DRIVER_TAGS);
  private loaded = false;
  private cachedMap: DriverTagMap | null = null;
  private readonly listeners = new Set<(config: DriverTagsConfig) => void>();

  constructor(private readonly file: string) {}

  load(): DriverTagsConfig {
    if (!this.loaded) {
      this.current = sanitizeDriverTags(readJsonFile(this.file));
      this.loaded = true;
    }
    return this.current;
  }

  /** The lookup the overlays get; the same object until the config changes. */
  map(): DriverTagMap {
    this.cachedMap ??= driverTagMapOf(this.load());
    return this.cachedMap;
  }

  /** Adds a tag (no id) or renames / recolours one (known id). Invalid input changes nothing. */
  saveTag(raw: unknown): DriverTagsConfig {
    const config = this.load();
    if (!isRecord(raw)) return config;
    const name = text(raw["name"], MAX_TAG_NAME);
    const colour = raw["colour"];
    if (name === undefined || name === "" || !isHexColour(colour)) return config;
    const id = raw["id"];
    if (typeof id === "string" && config.tags.some((t) => t.id === id)) {
      const tags = config.tags.map((t) =>
        t.id === id ? { id, name, colour: colour.toLowerCase() } : t,
      );
      return this.commit({ ...config, tags });
    }
    if (config.tags.length >= MAX_TAGS) return config;
    const newId = tagIdFor(name, new Set(config.tags.map((t) => t.id)));
    return this.commit({
      ...config,
      tags: [...config.tags, { id: newId, name, colour: colour.toLowerCase() }],
    });
  }

  /** Deletes a tag and untags its drivers. */
  removeTag(id: unknown): DriverTagsConfig {
    const config = this.load();
    if (typeof id !== "string" || !config.tags.some((t) => t.id === id)) return config;
    return this.commit({
      ...config,
      tags: config.tags.filter((t) => t.id !== id),
      drivers: config.drivers.filter((d) => d.tagId !== id),
    });
  }

  /** Tags a driver, or changes a tagged driver's tag, name or note (matched by sim and key). */
  setDriver(raw: unknown): DriverTagsConfig {
    const config = this.load();
    const driver = sanitizeDriver(raw, new Set(config.tags.map((t) => t.id)));
    if (driver === undefined) return config;
    const at = config.drivers.findIndex((d) => sameDriver(d, driver));
    if (at < 0 && config.drivers.length >= MAX_DRIVERS) return config;
    const drivers =
      at < 0 ? [...config.drivers, driver] : config.drivers.map((d, i) => (i === at ? driver : d));
    return this.commit({ ...config, drivers });
  }

  removeDriver(sim: unknown, key: unknown): DriverTagsConfig {
    const config = this.load();
    if (!isSim(sim) || typeof key !== "string") return config;
    const drivers = config.drivers.filter((d) => !sameDriver(d, { sim, key }));
    return drivers.length === config.drivers.length ? config : this.commit({ ...config, drivers });
  }

  /**
   * Merges an exported file: its tags join ours (same id: renamed and recoloured as in the file;
   * same name as one of ours: taken as ours), its drivers are added or replace ours.
   */
  importData(raw: unknown): DriverTagsImportResult | null {
    if (!isRecord(raw) || raw["version"] !== 1) return null;
    const incoming = sanitizeDriverTags(raw);
    const config = this.load();
    const tags = config.tags.map((t) => ({ ...t }));
    const idMap = new Map<string, string>();
    let tagCount = 0;
    for (const t of incoming.tags) {
      const same =
        tags.find((x) => x.id === t.id) ??
        tags.find((x) => x.name.toLowerCase() === t.name.toLowerCase());
      if (same !== undefined) {
        idMap.set(t.id, same.id);
        if (same.id === t.id && (same.name !== t.name || same.colour !== t.colour)) {
          same.name = t.name;
          same.colour = t.colour;
          tagCount++;
        }
        continue;
      }
      if (tags.length >= MAX_TAGS) continue;
      const id = tagIdFor(t.id, new Set(tags.map((x) => x.id)));
      tags.push({ ...t, id });
      idMap.set(t.id, id);
      tagCount++;
    }
    const drivers = [...config.drivers];
    let driverCount = 0;
    for (const d of incoming.drivers) {
      const tagId = idMap.get(d.tagId);
      if (tagId === undefined) continue;
      const next = { ...d, tagId };
      const at = drivers.findIndex((x) => sameDriver(x, next));
      if (at >= 0) {
        if (JSON.stringify(drivers[at]) === JSON.stringify(next)) continue;
        drivers[at] = next;
      } else if (drivers.length < MAX_DRIVERS) {
        drivers.push(next);
      } else {
        continue;
      }
      driverCount++;
    }
    const result = this.commit({ version: 1, tags, drivers });
    return { config: result, tags: tagCount, drivers: driverCount };
  }

  private commit(next: DriverTagsConfig): DriverTagsConfig {
    const before = this.load();
    if (JSON.stringify(next) === JSON.stringify(before)) return before;
    this.current = next;
    this.cachedMap = null;
    try {
      writeJsonFileAtomic(this.file, next);
    } catch (err) {
      console.error("Could not save driver tags", err);
    }
    for (const listener of this.listeners) listener(next);
    return next;
  }

  onChange(listener: (config: DriverTagsConfig) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
