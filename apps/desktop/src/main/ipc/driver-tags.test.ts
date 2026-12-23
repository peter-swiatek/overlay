import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DRIVER_TAGS } from "../../shared/driver-tags-types";
import { IPC } from "../../shared/types";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: {},
  BrowserWindow: { fromWebContents: () => null },
}));

const { driverTagsHandlers } = await import("./driver-tags");
const { DriverTagsStore } = await import("../driver-tags-store");
const { mkdtempSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

const mainSender = { id: "m" } as unknown as WebContents;
const overlaySender = { id: "o" } as unknown as WebContents;
const otherSender = { id: "x" } as unknown as WebContents;

function setup(files: Partial<Record<string, string>> = {}) {
  const store = new DriverTagsStore(join(mkdtempSync(join(tmpdir(), "dt-ipc-")), "t.json"));
  const written: Record<string, string> = {};
  const picks = { open: "in.json" as string | null, save: "out.json" as string | null };
  const handlers = driverTagsHandlers(
    {
      isSettingsSender: (s) => s === mainSender,
      isOverlaySender: (s) => s === overlaySender,
      deny: (channel) => {
        throw new Error(`denied ${channel}`);
      },
    },
    {
      store,
      files: {
        pickOpen: async () => picks.open,
        pickSave: async () => picks.save,
        readText: async (path) => {
          const text = files[path];
          if (text === undefined) throw new Error("missing");
          return text;
        },
        writeText: async (path, text) => {
          written[path] = text;
        },
      },
      sessionDrivers: async () => [],
    },
  );
  return { handlers, store, written, picks };
}

describe("driver tags handlers", () => {
  it("lets overlays and the main window read the map, and only the main window edit", () => {
    const { handlers } = setup();
    expect(handlers[IPC.driverTagsMapGet]!(overlaySender)).toEqual({
      tags: expect.any(Object),
      ids: {},
      names: {},
    });
    expect(handlers[IPC.driverTagsMapGet]!(mainSender)).toBeTruthy();
    expect(() => handlers[IPC.driverTagsMapGet]!(otherSender)).toThrow("denied");
    expect(handlers[IPC.driverTagsGet]!(mainSender)).toEqual(DEFAULT_DRIVER_TAGS);
    expect(() => handlers[IPC.driverTagsGet]!(overlaySender)).toThrow("denied");
    expect(() =>
      handlers[IPC.driverTagsSetDriver]!(overlaySender, { sim: "lmu", key: "a" }),
    ).toThrow("denied");
  });

  it("exports the file and imports it back", async () => {
    const { handlers, written, store } = setup();
    handlers[IPC.driverTagsSetDriver]!(mainSender, {
      sim: "iracing",
      key: "42",
      name: "Ada",
      tagId: "rival",
      note: "",
    });
    expect(await handlers[IPC.driverTagsExport]!(mainSender)).toBe(true);
    const text = written["out.json"] ?? "";
    expect(JSON.parse(text)).toEqual(store.load());

    const other = setup({ "in.json": text });
    const result = (await other.handlers[IPC.driverTagsImport]!(mainSender)) as {
      drivers: number;
    };
    expect(result.drivers).toBe(1);
    expect(other.store.load()).toEqual(store.load());
  });

  it("returns null when a dialog is cancelled and refuses files that are not ours", async () => {
    const { handlers, picks } = setup({ "bad.json": "{nope", "other.json": '{"a":1}' });
    picks.open = null;
    picks.save = null;
    expect(await handlers[IPC.driverTagsImport]!(mainSender)).toBeNull();
    expect(await handlers[IPC.driverTagsExport]!(mainSender)).toBe(false);
    picks.open = "bad.json";
    await expect(handlers[IPC.driverTagsImport]!(mainSender)).rejects.toThrow("could not be read");
    picks.open = "other.json";
    await expect(handlers[IPC.driverTagsImport]!(mainSender)).rejects.toThrow("not a driver tags");
  });
});
