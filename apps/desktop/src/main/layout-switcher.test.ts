import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import { EMPTY_SIM_CONTEXT, type SimContext } from "../shared/layout-types";
import type { Layout } from "./layout";
import { LayoutSwitcher } from "./layout-switcher";
import { LayoutsStore } from "./layouts-store";
import { OverlaySettingsStore } from "./overlay-settings-store";

const at = (x: number): Layout => ({
  relative: { x, y: 0, width: 400, height: 300, scalePct: 100 },
});
const ctx = (c: Partial<SimContext> = {}): SimContext => ({
  sim: "iracing",
  carClass: null,
  trackName: null,
  carName: "Dallara P217",
  carType: "sports",
  sessionType: "race",
  testData: false,
  ...c,
});

let dir: string;
let settings: OverlaySettingsStore;
let store: LayoutsStore;
let calls: string[];
let current: Layout;
let switcher: LayoutSwitcher;
let editMode = false;
const onState = vi.fn();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "overlay-switch-"));
  settings = new OverlaySettingsStore(join(dir, "s.json"), OVERLAY_MANIFESTS);
  settings.update("relative", { enabled: true });
  settings.update("inputs", { enabled: false });
  settings.update("fuel", { enabled: false });
  store = new LayoutsStore({
    file: join(dir, "layouts.json"),
    manifests: OVERLAY_MANIFESTS,
    loadLegacyBounds: () => at(10),
    currentSettings: () => settings.getAll(),
  });
  calls = [];
  editMode = false;
  current = store.active().bounds;
  onState.mockReset();
  switcher = new LayoutSwitcher({
    store,
    settings,
    manifests: OVERLAY_MANIFESTS,
    overlays: {
      flushSave: () => {
        calls.push("flush");
        // The manager saves its (live) bounds into the layout that is still active.
        store.saveActiveBounds(current);
      },
      replaceLayout: (bounds) => {
        calls.push("replace");
        current = structuredClone(bounds);
      },
      get isEditMode() {
        return editMode;
      },
      setEditMode: (on) => {
        calls.push(on ? "unlock" : "lock");
        editMode = on;
        switcher.onEditModeChanged(on);
      },
    },
    onStateChange: onState,
  });
  switcher.start();
});
afterEach(() => {
  settings.flush();
  rmSync(dir, { recursive: true, force: true });
});

/** A second layout with Inputs on and Relative off, placed at x = 900. */
function makeRaceLayout(): string {
  const id = store.duplicate("default") ?? "";
  const layout = store.get(id);
  if (!layout) throw new Error("no layout");
  layout.enabled = { ...layout.enabled, relative: false, inputs: true };
  layout.bounds = at(900);
  store.setMatch(id, { sessions: ["race"] });
  return id;
}

describe("LayoutSwitcher", () => {
  it("flushes the old bounds, then moves windows and turns overlays on and off", () => {
    const id = makeRaceLayout();
    current = at(55);
    expect(switcher.activate(id)).toBe(true);
    expect(calls).toEqual(["flush", "replace"]);
    expect(store.get("default")?.bounds).toEqual(at(55));
    expect(current).toEqual(at(900));
    expect(settings.get("relative")?.enabled).toBe(false);
    expect(settings.get("inputs")?.enabled).toBe(true);
    // The layout switched to keeps its own states.
    expect(store.get(id)?.enabled["inputs"]).toBe(true);
    expect(store.get("default")?.enabled["inputs"]).toBe(false);
    expect(switcher.state().activeId).toBe(id);
  });

  it("does nothing for the active or an unknown layout", () => {
    expect(switcher.activate("default")).toBe(true);
    expect(switcher.activate("nope")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("saves turning an overlay on or off into the active layout only", () => {
    const id = makeRaceLayout();
    switcher.activate(id);
    settings.update("fuel", { enabled: true });
    expect(store.get(id)?.enabled["fuel"]).toBe(true);
    expect(store.get("default")?.enabled["fuel"]).toBe(false);
  });

  it("forgets a removed instance in every layout", () => {
    const added = settings.addInstance("data-frames") ?? "";
    expect(added).not.toBe("");
    expect(store.active().enabled[added]).toBe(true);
    settings.removeInstance(added);
    expect(added in store.active().enabled).toBe(false);
  });

  it("switches automatically to the best match when the context changes", () => {
    const id = makeRaceLayout();
    switcher.setContext(ctx());
    expect(switcher.state().activeId).toBe(id);
    expect(switcher.state().context).toEqual(ctx());
    // The iRacing starter group beats the fallback.
    switcher.setContext(ctx({ sessionType: "practice" }));
    expect(switcher.state().activeId).toBe("layout-1");
    switcher.setContext(ctx({ sim: "lmu", carType: null, sessionType: "practice" }));
    expect(switcher.state().activeId).toBe("layout-2");
    switcher.setContext(ctx({ sim: null, sessionType: "practice", testData: true }));
    expect(switcher.state().activeId).toBe("default");
  });

  it("keeps a layout picked by hand until the context changes", () => {
    const id = makeRaceLayout();
    switcher.setContext(ctx());
    switcher.activate("default");
    switcher.setContext(ctx());
    expect(switcher.state().activeId).toBe("default");
    // Leaving the sim and coming back to the same session changes nothing either.
    switcher.setContext(EMPTY_SIM_CONTEXT);
    switcher.setContext(ctx());
    expect(switcher.state().activeId).toBe("default");
    switcher.setContext(ctx({ sessionType: "qualifying" }));
    switcher.setContext(ctx());
    expect(switcher.state().activeId).toBe(id);
  });

  it("does not switch while automatic switching is off, and applies the match when it is turned on", () => {
    const id = makeRaceLayout();
    switcher.setAutoSwitch(false);
    switcher.setContext(ctx());
    expect(switcher.state().activeId).toBe("default");
    switcher.setAutoSwitch(true);
    expect(switcher.state().activeId).toBe(id);
  });

  it("deletes the active layout by switching to Default first", () => {
    const id = makeRaceLayout();
    switcher.activate(id);
    expect(switcher.remove(id)).toBe(true);
    expect(switcher.state().activeId).toBe("default");
    expect(settings.get("relative")?.enabled).toBe(true);
    expect(switcher.remove("default")).toBe(false);
  });

  it("makes a new layout from the active one; it takes over when it fits the session best", () => {
    const plain = switcher.create() ?? "";
    expect(store.get(plain)?.enabled).toEqual(store.get("default")?.enabled);
    expect(switcher.state().activeId).toBe("default");
    switcher.setContext(ctx());
    const sports =
      switcher.create({ game: "iracing", carTypes: ["sports"], sessions: ["race"] }, "Sports") ??
      "";
    expect(store.get(sports)?.name).toBe("Sports");
    expect(store.get(sports)?.match.carTypes).toEqual(["sports"]);
    expect(switcher.state().activeId).toBe(sports);
  });

  describe("editing one layout's positions", () => {
    it("shows the layout unlocked, saves only into it and pauses automatic switching", () => {
      const race = makeRaceLayout();
      switcher.setContext(ctx({ sessionType: "practice" }));
      const before = switcher.state().activeId;
      expect(before).toBe("layout-1");
      expect(switcher.beginEdit(race)).toBe(true);
      expect(switcher.state()).toMatchObject({ activeId: race, editingId: race });
      expect(editMode).toBe(true);
      expect(current).toEqual(at(900));
      // A context change while editing does not switch away.
      switcher.setContext(ctx({ sessionType: "qualifying" }));
      expect(switcher.state().activeId).toBe(race);
      // The drag lands in the edited layout only.
      current = at(333);
      const layoutOneBefore = structuredClone(store.get("layout-1")?.bounds);
      expect(switcher.endEdit(true)).toBe(true);
      expect(store.get(race)?.bounds).toEqual(at(333));
      expect(store.get("layout-1")?.bounds).toEqual(layoutOneBefore);
      expect(editMode).toBe(false);
      // The layout for the session comes back.
      expect(switcher.state()).toMatchObject({ activeId: "layout-1", editingId: null });
    });

    it("cancel puts the layout back as it was", () => {
      const race = makeRaceLayout();
      switcher.beginEdit(race);
      current = at(444);
      settings.update("fuel", { enabled: true });
      switcher.endEdit(false);
      expect(store.get(race)?.bounds).toEqual(at(900));
      expect(store.get(race)?.enabled["fuel"]).toBe(false);
      expect(switcher.state().activeId).toBe("default");
    });

    it("locking the overlays some other way ends the edit, keeping it", () => {
      const race = makeRaceLayout();
      switcher.beginEdit(race);
      current = at(555);
      editMode = false;
      switcher.onEditModeChanged(false);
      expect(switcher.state().editingId).toBeNull();
      expect(store.get(race)?.bounds).toEqual(at(555));
    });

    it("returns to the layout that was on screen when automatic switching is off", () => {
      const race = makeRaceLayout();
      switcher.setAutoSwitch(false);
      switcher.activate("layout-2");
      switcher.beginEdit(race);
      switcher.endEdit(true);
      expect(switcher.state().activeId).toBe("layout-2");
    });
  });

  it("turns an overlay on or off in the active group at once, and only in the data otherwise", () => {
    settings.update("weather", { enabled: false });
    expect(switcher.setEnabled("layout-1", "weather", true)).toBe(true);
    expect(store.get("layout-1")?.enabled["weather"]).toBe(true);
    expect(settings.get("weather")?.enabled).toBe(false);
    expect(switcher.setEnabled("default", "weather", true)).toBe(true);
    expect(settings.get("weather")?.enabled).toBe(true);
    expect(store.get("default")?.enabled["weather"]).toBe(true);
    expect(switcher.setEnabled("nope", "weather", true)).toBe(false);
  });

  it("opens only what the group's game offers", () => {
    settings.update("compact-hud", { enabled: true });
    switcher.setEnabled("layout-2", "compact-hud", true);
    switcher.activate("layout-2");
    expect(settings.get("compact-hud")?.enabled).toBe(false);
    // Changing the active group's game closes and opens windows to fit.
    switcher.setMatch("layout-2", { game: null });
    expect(settings.get("compact-hud")?.enabled).toBe(true);
  });

  it("reports state changes", () => {
    switcher.setContext(ctx());
    expect(onState).toHaveBeenCalled();
    const last = onState.mock.calls.at(-1)?.[0] as ReturnType<LayoutSwitcher["state"]>;
    expect(last.context).toEqual(ctx());
    expect(last.layouts.at(-1)?.isDefault).toBe(true);
  });

  describe("own settings per layout", () => {
    const opacity = () => settings.get("relative")?.common.opacityPct;

    it("keeps an overlay's settings per layout and swaps them on switching", () => {
      const race = makeRaceLayout();
      settings.update("relative", { common: { opacityPct: 80 } });
      // The race layout gets its own copy (of 80) while it is not on screen.
      expect(switcher.setOwnSettings(race, "relative", true)).toBe(true);
      expect(switcher.state().layouts.find((l) => l.id === race)?.ownSettings).toEqual([
        "relative",
      ]);
      switcher.activate(race);
      expect(opacity()).toBe(80);
      settings.update("relative", { common: { opacityPct: 40 } });
      expect(store.ownOf(race, "relative")?.common.opacityPct).toBe(40);
      // Back to a layout without its own: the shared 80 returns.
      switcher.activate("default");
      expect(opacity()).toBe(80);
      settings.update("relative", { common: { opacityPct: 90 } });
      expect(store.ownOf(race, "relative")?.common.opacityPct).toBe(40);
      switcher.activate(race);
      expect(opacity()).toBe(40);
      switcher.activate("default");
      expect(opacity()).toBe(90);
    });

    it("own settings in the active layout start as the shared ones; turning them off restores those", () => {
      settings.update("relative", { common: { opacityPct: 70 } });
      switcher.setOwnSettings("default", "relative", true);
      settings.update("relative", { common: { opacityPct: 30 } });
      expect(store.sharedOf("relative")?.common.opacityPct).toBe(70);
      // Another layout made own now copies the shared 70, not the active layout's 30.
      switcher.setOwnSettings("layout-1", "relative", true);
      expect(store.ownOf("layout-1", "relative")?.common.opacityPct).toBe(70);
      switcher.setOwnSettings("default", "relative", false);
      expect(opacity()).toBe(70);
      expect(store.sharedOf("relative")).toBeUndefined();
    });

    it("switching between two layouts with their own settings keeps the shared ones aside", () => {
      settings.update("relative", { common: { opacityPct: 60 } });
      switcher.setOwnSettings("layout-1", "relative", true);
      switcher.setOwnSettings("layout-2", "relative", true);
      switcher.activate("layout-1");
      settings.update("relative", { common: { opacityPct: 25 } });
      switcher.activate("layout-2");
      expect(opacity()).toBe(60);
      settings.update("relative", { common: { opacityPct: 35 } });
      switcher.activate("layout-1");
      expect(opacity()).toBe(25);
      switcher.activate("default");
      expect(opacity()).toBe(60);
      expect(store.ownOf("layout-2", "relative")?.common.opacityPct).toBe(35);
    });
  });

  describe("hotkey actions", () => {
    it("steps through layouts in page order, wrapping, and back to automatic", () => {
      // Page order: layout-1 (iRacing), layout-2 (LMU), then the fallback last.
      expect(switcher.state().activeId).toBe("default");
      expect(switcher.step(1)).toBe("layout-1");
      expect(switcher.step(1)).toBe("layout-2");
      expect(switcher.step(-1)).toBe("layout-1");
      expect(switcher.step(-1)).toBe("default");
      switcher.setAutoSwitch(false);
      switcher.setContext(ctx({ sim: "lmu" }));
      expect(switcher.state().activeId).toBe("default");
      expect(switcher.resumeAutomatic()).toBe("layout-2");
      expect(switcher.state().autoSwitch).toBe(true);
    });

    it("a step while editing ends the edit first", () => {
      switcher.beginEdit("layout-2");
      switcher.step(1);
      expect(switcher.state().editingId).toBeNull();
      expect(editMode).toBe(false);
    });
  });

  describe("editing settings from the Layouts page and copying them", () => {
    const opacity = () => settings.get("relative")?.common.opacityPct;

    it("edits a layout's own copy where it is kept, and the shared settings on screen", () => {
      switcher.setOwnSettings("layout-1", "relative", true);
      // layout-1 is not on screen: only its copy changes.
      switcher.updateSettings("layout-1", "relative", { common: { opacityPct: 55 } });
      expect(store.ownOf("layout-1", "relative")?.common.opacityPct).toBe(55);
      expect(opacity()).toBe(100);
      // The shared settings are on screen (the fallback has no own copy).
      switcher.updateSettings("shared", "relative", { common: { opacityPct: 75 } });
      expect(opacity()).toBe(75);
      // A layout without its own copy cannot be edited as one.
      expect(switcher.updateSettings("layout-2", "relative", { common: { opacityPct: 5 } })).toBe(
        false,
      );
    });

    it("edits the shared settings kept aside while the active layout has its own", () => {
      switcher.setOwnSettings("default", "relative", true);
      switcher.updateSettings("shared", "relative", { common: { opacityPct: 45 } });
      expect(store.sharedOf("relative")?.common.opacityPct).toBe(45);
      expect(opacity()).toBe(100);
      switcher.updateSettings("default", "relative", { common: { opacityPct: 65 } });
      expect(opacity()).toBe(65);
      expect(store.ownOf("default", "relative")?.common.opacityPct).toBe(65);
      expect(switcher.state().shared["relative"]?.common.opacityPct).toBe(45);
    });

    it("copies the on-screen settings to layouts as their own, turning the overlay on", () => {
      settings.update("relative", { common: { opacityPct: 35 } });
      switcher.copySettings("relative", ["layout-2", "default"], false);
      expect(store.ownOf("layout-2", "relative")?.common.opacityPct).toBe(35);
      expect(store.get("layout-2")?.enabled["relative"]).toBe(true);
      // The layout on screen already shows them: it gets no copy.
      expect(store.ownOf("default", "relative")).toBeUndefined();
    });
  });
});

describe("switching while the overlays are unlocked", () => {
  it("waits for the lock, so moves are not split over two layouts", () => {
    const race = makeRaceLayout();
    editMode = true;
    switcher.onEditModeChanged(true);
    switcher.setContext(ctx());
    expect(store.activeId).toBe("default");
    editMode = false;
    switcher.onEditModeChanged(false);
    expect(store.activeId).toBe(race);
  });
});
