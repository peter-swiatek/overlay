import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDriverTag } from "@overlay/overlays/driver-tags";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DRIVER_TAGS, MAX_TAGS } from "../shared/driver-tags-types";
import { DriverTagsStore, sanitizeDriverTags, tagIdFor } from "./driver-tags-store";

function tmpFile(): string {
  return join(mkdtempSync(join(tmpdir(), "driver-tags-")), "driver-tags.json");
}

describe("sanitizeDriverTags", () => {
  it("gives the defaults for a missing, corrupt or unversioned file", () => {
    expect(sanitizeDriverTags(undefined)).toEqual(DEFAULT_DRIVER_TAGS);
    expect(sanitizeDriverTags("x")).toEqual(DEFAULT_DRIVER_TAGS);
    expect(sanitizeDriverTags({ tags: [], drivers: [] })).toEqual(DEFAULT_DRIVER_TAGS);
    expect(sanitizeDriverTags({ version: 2, tags: [] })).toEqual(DEFAULT_DRIVER_TAGS);
  });

  it("has the approved default tags", () => {
    expect(DEFAULT_DRIVER_TAGS.tags.map((t) => [t.name, t.colour])).toEqual([
      ["Teammate", "#16a34a"],
      ["Friend", "#2563eb"],
      ["Rival", "#9333ea"],
      ["Careful", "#ea580c"],
      ["Avoid", "#dc2626"],
    ]);
    expect(DEFAULT_DRIVER_TAGS.drivers).toEqual([]);
  });

  it("drops bad tags and drivers, and keys drivers per sim", () => {
    const config = sanitizeDriverTags({
      version: 1,
      tags: [
        { id: "rival", name: " Rival ", colour: "#9333EA" },
        { id: "rival", name: "Again", colour: "#000000" },
        { id: "Bad Id", name: "X", colour: "#000000" },
        { id: "nocolour", name: "X", colour: "red" },
        { id: "noname", name: "", colour: "#000000" },
      ],
      drivers: [
        { sim: "iracing", key: "123456", name: "Ada Testova", tagId: "rival", note: "fast\nT1" },
        { sim: "iracing", key: "123456", name: "Dup", tagId: "rival" },
        { sim: "lmu", key: "", name: "  Clara  FICTIONAL ", tagId: "rival" },
        { sim: "iracing", key: "", name: "Ben Sample", tagId: "rival" },
        { sim: "lmu", key: "x", name: "Unknown tag", tagId: "friend" },
        { sim: "rf2", key: "1", name: "Wrong sim", tagId: "rival" },
        { sim: "lmu", key: "", name: "", tagId: "rival" },
        "junk",
      ],
    });
    expect(config.tags).toEqual([{ id: "rival", name: "Rival", colour: "#9333ea" }]);
    expect(config.drivers).toEqual([
      { sim: "iracing", key: "123456", name: "Ada Testova", tagId: "rival", note: "fast T1" },
      { sim: "lmu", key: "clara fictional", name: "Clara  FICTIONAL", tagId: "rival", note: "" },
      { sim: "iracing", key: "ben sample", name: "Ben Sample", tagId: "rival", note: "" },
    ]);
  });

  it("makes tag ids from names", () => {
    expect(tagIdFor("Pit crew!", new Set())).toBe("pit-crew");
    expect(tagIdFor("Rival", new Set(["rival", "rival-2"]))).toBe("rival-3");
    expect(tagIdFor("???", new Set())).toBe("tag");
  });
});

describe("DriverTagsStore", () => {
  it("starts with the defaults and saves only on change", () => {
    const file = tmpFile();
    const store = new DriverTagsStore(file);
    const listener = vi.fn();
    store.onChange(listener);
    expect(store.load()).toEqual(DEFAULT_DRIVER_TAGS);
    store.removeDriver("lmu", "nobody");
    expect(listener).not.toHaveBeenCalled();
    store.saveTag({ name: "Pit crew", colour: "#0D9488" });
    expect(listener).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { tags: { id: string }[] };
    expect(saved.tags.at(-1)).toEqual({ id: "pit-crew", name: "Pit crew", colour: "#0d9488" });
  });

  it("renames and recolours a tag, and deleting it untags its drivers", () => {
    const store = new DriverTagsStore(tmpFile());
    store.setDriver({ sim: "lmu", key: "", name: "Clara Fictional", tagId: "rival", note: "" });
    store.setDriver({ sim: "iracing", key: "7", name: "Ada Testova", tagId: "friend", note: "" });
    store.saveTag({ id: "rival", name: "Nemesis", colour: "#db2777" });
    expect(store.load().tags.find((t) => t.id === "rival")).toEqual({
      id: "rival",
      name: "Nemesis",
      colour: "#db2777",
    });
    store.saveTag({ id: "rival", name: "", colour: "#db2777" });
    expect(store.load().tags.find((t) => t.id === "rival")?.name).toBe("Nemesis");
    store.removeTag("rival");
    expect(store.load().tags.some((t) => t.id === "rival")).toBe(false);
    expect(store.load().drivers.map((d) => d.name)).toEqual(["Ada Testova"]);
  });

  it("keeps one tag per driver: tagging again replaces the tag and note", () => {
    const store = new DriverTagsStore(tmpFile());
    store.setDriver({ sim: "iracing", key: "7", name: "Ada", tagId: "friend", note: "a" });
    store.setDriver({ sim: "iracing", key: "7", name: "Ada T.", tagId: "avoid", note: "b" });
    expect(store.load().drivers).toEqual([
      { sim: "iracing", key: "7", name: "Ada T.", tagId: "avoid", note: "b" },
    ]);
    // An unknown tag is refused.
    store.setDriver({ sim: "iracing", key: "8", name: "Ben", tagId: "nope", note: "" });
    expect(store.load().drivers).toHaveLength(1);
    store.removeDriver("iracing", "7");
    expect(store.load().drivers).toEqual([]);
  });

  it("caps the number of tags", () => {
    const store = new DriverTagsStore(tmpFile());
    for (let i = 0; i < MAX_TAGS + 3; i++) store.saveTag({ name: `T${i}`, colour: "#000000" });
    expect(store.load().tags).toHaveLength(MAX_TAGS);
  });

  it("gives the overlays a map that matches iRacing by id and LMU by name", () => {
    const store = new DriverTagsStore(tmpFile());
    store.setDriver({ sim: "iracing", key: "42", name: "Ada Testova", tagId: "rival", note: "" });
    store.setDriver({ sim: "lmu", key: "", name: "Clara Fictional", tagId: "careful", note: "" });
    const map = store.map();
    expect(store.map()).toBe(map);
    expect(resolveDriverTag(map, "iracing", 42, "Someone Else")?.name).toBe("Rival");
    expect(resolveDriverTag(map, "lmu", null, "clara fictional")?.name).toBe("Careful");
    store.removeTag("careful");
    expect(store.map()).not.toBe(map);
    expect(resolveDriverTag(store.map(), "lmu", null, "Clara Fictional")).toBeNull();
  });

  it("reads a file written before, dropping what is no longer valid", () => {
    const file = tmpFile();
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        tags: [{ id: "x", name: "X", colour: "#123456" }],
        drivers: [{ sim: "lmu", key: "a", name: "A", tagId: "gone" }],
      }),
    );
    expect(new DriverTagsStore(file).load()).toEqual({
      version: 1,
      tags: [{ id: "x", name: "X", colour: "#123456" }],
      drivers: [],
    });
  });
});

describe("import and export", () => {
  it("round-trips: an export imported into a fresh store gives the same tags and drivers", () => {
    const source = new DriverTagsStore(tmpFile());
    source.saveTag({ name: "Pit crew", colour: "#0d9488" });
    source.setDriver({ sim: "iracing", key: "42", name: "Ada", tagId: "rival", note: "late" });
    source.setDriver({ sim: "lmu", key: "", name: "Clara", tagId: "pit-crew", note: "" });
    const exported = JSON.parse(JSON.stringify(source.load())) as unknown;

    const target = new DriverTagsStore(tmpFile());
    const result = target.importData(exported);
    expect(result).not.toBeNull();
    expect(result?.drivers).toBe(2);
    expect(result?.tags).toBe(1);
    expect(target.load()).toEqual(source.load());
    // Importing the same file again changes nothing.
    expect(target.importData(exported)).toMatchObject({ tags: 0, drivers: 0 });
  });

  it("merges tags by id or name and keeps our own drivers", () => {
    const store = new DriverTagsStore(tmpFile());
    store.setDriver({ sim: "lmu", key: "", name: "Mine", tagId: "friend", note: "" });
    const result = store.importData({
      version: 1,
      tags: [
        { id: "pals", name: "friend", colour: "#000000" },
        { id: "avoid", name: "Avoid", colour: "#111111" },
      ],
      drivers: [{ sim: "lmu", key: "", name: "Theirs", tagId: "pals", note: "" }],
    });
    const config = result?.config;
    expect(config?.tags.some((t) => t.id === "pals")).toBe(false);
    expect(config?.tags.find((t) => t.id === "avoid")?.colour).toBe("#111111");
    expect(config?.drivers.map((d) => [d.name, d.tagId])).toEqual([
      ["Mine", "friend"],
      ["Theirs", "friend"],
    ]);
  });

  it("refuses a file that is not an export", () => {
    const store = new DriverTagsStore(tmpFile());
    expect(store.importData({ tags: [] })).toBeNull();
    expect(store.importData("x")).toBeNull();
    expect(store.load()).toEqual(DEFAULT_DRIVER_TAGS);
  });
});
