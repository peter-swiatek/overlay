import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_HOTKEYS } from "../shared/hotkeys-types";
import { HotkeysStore, sanitizeHotkeys } from "./hotkeys-store";

function tmpFile(): string {
  return join(mkdtempSync(join(tmpdir(), "hotkeys-")), "hotkeys.json");
}

const BUTTON = { deviceId: "Wheel (Vendor: 0eb7 Product: 0006)", deviceName: "Wheel", button: 3 };

describe("sanitizeHotkeys", () => {
  it("gives the defaults for a missing, corrupt or unversioned file", () => {
    expect(sanitizeHotkeys(undefined)).toEqual(DEFAULT_HOTKEYS);
    expect(sanitizeHotkeys("x")).toEqual(DEFAULT_HOTKEYS);
    expect(sanitizeHotkeys({ enabled: false, bindings: {} })).toEqual(DEFAULT_HOTKEYS);
    expect(sanitizeHotkeys({ version: 2, enabled: false })).toEqual(DEFAULT_HOTKEYS);
  });

  it("has the approved defaults: enabled, four keys, nothing else bound", () => {
    expect(DEFAULT_HOTKEYS.enabled).toBe(true);
    expect(DEFAULT_HOTKEYS.bindings).toEqual({
      "toggle-visible": { key: "Control+Shift+F9" },
      "toggle-edit": { key: "Control+Shift+F10" },
      "layout-next": { key: "Control+Shift+PageDown" },
      "layout-prev": { key: "Control+Shift+PageUp" },
    });
    expect(DEFAULT_HOTKEYS.overlayToggles).toEqual([]);
  });

  it("drops bad entries and keeps good ones", () => {
    const config = sanitizeHotkeys({
      version: 1,
      enabled: "yes",
      overlayToggles: ["relative", "relative", "leaderboard:2", "Bad Id", 7, "x:99"],
      bindings: {
        "toggle-visible": { key: "Shift+Control+F9", button: BUTTON },
        "toggle-edit": { key: "Control+Hyper+F10" },
        "mute-sounds": { button: { ...BUTTON, button: -1 } },
        "open-window": { button: { ...BUTTON, button: 2.5 }, key: "Alt+O" },
        "layout-auto": {},
        "no-such-action": { key: "Alt+X" },
        "toggle-overlay:relative": { key: "Control+Shift+R" },
        "toggle-overlay:fuel": { key: "Control+Shift+U" },
        "leaderboard-class": { button: { deviceId: "", deviceName: "x", button: 1 } },
      },
    });
    expect(config.enabled).toBe(true);
    expect(config.overlayToggles).toEqual(["relative", "leaderboard:2"]);
    expect(config.bindings).toEqual({
      "toggle-visible": { key: "Control+Shift+F9", button: BUTTON },
      "open-window": { key: "Alt+O" },
      "toggle-overlay:relative": { key: "Control+Shift+R" },
    });
  });

  it("keeps a default the user cleared cleared", () => {
    const config = sanitizeHotkeys({
      version: 1,
      enabled: false,
      bindings: {},
      overlayToggles: [],
    });
    expect(config.bindings).toEqual({});
    expect(config.enabled).toBe(false);
  });
});

describe("HotkeysStore", () => {
  it("saves bindings and reads them back", () => {
    const file = tmpFile();
    const store = new HotkeysStore(file);
    store.setBinding("mute-sounds", { key: "Control+Shift+M", button: BUTTON });
    store.setBinding("toggle-edit", { key: null });
    store.setEnabled(false);
    const again = new HotkeysStore(file).load();
    expect(again.enabled).toBe(false);
    expect(again.bindings["mute-sounds"]).toEqual({ key: "Control+Shift+M", button: BUTTON });
    expect(again.bindings["toggle-edit"]).toBeUndefined();
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1);
  });

  it("ignores invalid changes and unknown actions", () => {
    const store = new HotkeysStore(tmpFile());
    const before = store.load();
    expect(store.setBinding("nope", { key: "Alt+X" })).toBe(before);
    expect(store.setBinding("mute-sounds", { key: "Alt+Hyper" })).toBe(before);
    expect(store.setBinding("mute-sounds", { button: { deviceId: "x" } })).toBe(before);
    expect(store.setBinding("toggle-overlay:relative", { key: "Alt+R" })).toBe(before);
    expect(store.setEnabled("off")).toBe(before);
  });

  it("removes an action whose key and button are both cleared", () => {
    const store = new HotkeysStore(tmpFile());
    store.setBinding("open-window", { button: BUTTON });
    store.setBinding("open-window", { button: null });
    expect("open-window" in store.load().bindings).toBe(false);
  });

  it("adds and removes overlay rows, dropping a removed row's bindings", () => {
    const store = new HotkeysStore(tmpFile());
    const listener = vi.fn();
    store.onChange(listener);
    store.addOverlayToggle("relative");
    store.addOverlayToggle("relative");
    store.addOverlayToggle("not valid");
    expect(store.load().overlayToggles).toEqual(["relative"]);
    store.setBinding("toggle-overlay:relative", { key: "Control+Shift+R" });
    expect(store.load().bindings["toggle-overlay:relative"]).toEqual({ key: "Control+Shift+R" });
    store.removeOverlayToggle("relative");
    expect(store.load().overlayToggles).toEqual([]);
    expect(store.load().bindings["toggle-overlay:relative"]).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("loads a hand-edited file through the same validation", () => {
    const file = tmpFile();
    writeFileSync(
      file,
      JSON.stringify({ version: 1, enabled: true, bindings: { "toggle-edit": { key: 5 } } }),
    );
    expect(new HotkeysStore(file).load().bindings).toEqual({});
  });
});
