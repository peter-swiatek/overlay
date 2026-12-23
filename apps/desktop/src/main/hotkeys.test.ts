import { describe, expect, it, vi } from "vitest";
import { DEFAULT_HOTKEYS, type HotkeysConfig } from "../shared/hotkeys-types";
import { HotkeysService, runHotkeyAction, sanitizeDevices, type HotkeyActionDeps } from "./hotkeys";

function fakeDeps(withSwitcher = true) {
  const overlays = {
    toggleVisible: vi.fn(),
    toggleEditMode: vi.fn(),
    toggleHiddenByHotkey: vi.fn(),
  };
  const switcher = { step: vi.fn(), resumeAutomatic: vi.fn() };
  const deps: HotkeyActionDeps = {
    overlays,
    switcher: () => (withSwitcher ? switcher : undefined),
    cycleLeaderboardClass: vi.fn(),
    toggleSoundsMuted: vi.fn(),
    showMainWindow: vi.fn(),
  };
  return { deps, overlays, switcher };
}

describe("runHotkeyAction", () => {
  it("runs each action on what it drives", () => {
    const { deps, overlays, switcher } = fakeDeps();
    expect(runHotkeyAction("toggle-visible", deps)).toBe(true);
    expect(overlays.toggleVisible).toHaveBeenCalledOnce();
    runHotkeyAction("toggle-edit", deps);
    expect(overlays.toggleEditMode).toHaveBeenCalledOnce();
    runHotkeyAction("layout-next", deps);
    runHotkeyAction("layout-prev", deps);
    expect(switcher.step.mock.calls).toEqual([[1], [-1]]);
    runHotkeyAction("layout-auto", deps);
    expect(switcher.resumeAutomatic).toHaveBeenCalledOnce();
    runHotkeyAction("leaderboard-class", deps);
    expect(deps.cycleLeaderboardClass).toHaveBeenCalledOnce();
    runHotkeyAction("mute-sounds", deps);
    expect(deps.toggleSoundsMuted).toHaveBeenCalledOnce();
    runHotkeyAction("open-window", deps);
    expect(deps.showMainWindow).toHaveBeenCalledOnce();
    runHotkeyAction("toggle-overlay:relative:2", deps);
    expect(overlays.toggleHiddenByHotkey).toHaveBeenCalledWith("relative:2");
  });

  it("does nothing for layout actions before the switcher exists, or unknown ids", () => {
    const { deps } = fakeDeps(false);
    expect(runHotkeyAction("layout-next", deps)).toBe(false);
    expect(runHotkeyAction("layout-auto", deps)).toBe(false);
    expect(runHotkeyAction("nope", deps)).toBe(false);
    expect(runHotkeyAction("toggle-overlay:", deps)).toBe(false);
  });
});

function setup(config: HotkeysConfig = structuredClone(DEFAULT_HOTKEYS), taken: string[] = []) {
  let current = config;
  const listeners: ((c: HotkeysConfig) => void)[] = [];
  const store = {
    load: () => current,
    onChange: (l: (c: HotkeysConfig) => void) => {
      listeners.push(l);
      return () => undefined;
    },
  };
  const live = new Map<string, () => void>();
  const registrar = {
    register: vi.fn((accelerator: string, callback: () => void) => {
      if (taken.includes(accelerator) || live.has(accelerator)) return false;
      live.set(accelerator, callback);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => {
      live.delete(accelerator);
    }),
  };
  const run = vi.fn();
  const onChange = vi.fn();
  const onButtonCaptured = vi.fn();
  const onGamepadDemand = vi.fn();
  const service = new HotkeysService({
    store,
    registrar,
    run,
    onChange,
    onButtonCaptured,
    onGamepadDemand,
    log: () => undefined,
  });
  const change = (next: HotkeysConfig): void => {
    current = next;
    for (const l of listeners) l(next);
  };
  const press = (accelerator: string): void => live.get(accelerator)?.();
  return {
    service,
    registrar,
    live,
    run,
    onChange,
    onButtonCaptured,
    onGamepadDemand,
    change,
    press,
  };
}

const WHEEL = "FANATEC Wheel (Vendor: 0eb7 Product: 0006)";

describe("HotkeysService", () => {
  it("registers every bound key and runs its action", () => {
    const t = setup();
    t.service.start();
    expect([...t.live.keys()].sort()).toEqual([
      "Control+Shift+F10",
      "Control+Shift+F9",
      "Control+Shift+PageDown",
      "Control+Shift+PageUp",
    ]);
    t.press("Control+Shift+F10");
    expect(t.run).toHaveBeenCalledWith("toggle-edit");
  });

  it("runs every action that shares a key", () => {
    const config = structuredClone(DEFAULT_HOTKEYS);
    config.bindings["mute-sounds"] = { key: "Control+Shift+F9" };
    const t = setup(config);
    t.service.start();
    t.press("Control+Shift+F9");
    expect(t.run.mock.calls).toEqual([["toggle-visible"], ["mute-sounds"]]);
  });

  it("reports keys another app holds", () => {
    const t = setup(undefined, ["Control+Shift+F9"]);
    t.service.start();
    expect(t.service.view().failedKeys).toEqual(["toggle-visible"]);
  });

  it("re-registers when bindings change and unregisters everything when turned off", () => {
    const t = setup();
    t.service.start();
    const next = structuredClone(DEFAULT_HOTKEYS);
    next.bindings["open-window"] = { key: "Alt+F1" };
    t.change(next);
    expect(t.live.has("Alt+F1")).toBe(true);
    expect(t.onChange).toHaveBeenCalled();
    t.change({ ...next, enabled: false });
    expect(t.live.size).toBe(0);
  });

  it("pauses keys and buttons while the page captures", () => {
    const config = structuredClone(DEFAULT_HOTKEYS);
    config.bindings["mute-sounds"] = { button: { deviceId: WHEEL, deviceName: "W", button: 2 } };
    const t = setup(config);
    t.service.start();
    t.service.setPageState(true, "key");
    expect(t.live.size).toBe(0);
    t.service.handleButton(WHEEL, 2);
    expect(t.run).not.toHaveBeenCalled();
    t.service.setPageState(true, null);
    expect(t.live.size).toBe(4);
    t.service.handleButton(WHEEL, 2);
    expect(t.run).toHaveBeenCalledWith("mute-sounds");
  });

  it("hands the next button press to the page while capturing a button", () => {
    const t = setup();
    t.service.start();
    t.service.setPageState(true, "button");
    t.service.handleButton(WHEEL, 13);
    expect(t.onButtonCaptured).toHaveBeenCalledWith({
      deviceId: WHEEL,
      deviceName: "FANATEC Wheel",
      button: 13,
    });
    expect(t.run).not.toHaveBeenCalled();
    t.service.setPageState(false, "button");
    expect(t.service.capturing).toBeNull();
  });

  it("ignores buttons while hotkeys are off and malformed reports", () => {
    const config = structuredClone(DEFAULT_HOTKEYS);
    config.enabled = false;
    config.bindings["mute-sounds"] = { button: { deviceId: WHEEL, deviceName: "W", button: 2 } };
    const t = setup(config);
    t.service.start();
    t.service.handleButton(WHEEL, 2);
    t.service.handleButton(WHEEL, -1);
    t.service.handleButton(42, 2);
    expect(t.run).not.toHaveBeenCalled();
  });

  it("wants the button window while the page is open or a button binding is live", () => {
    const t = setup();
    t.service.start();
    expect(t.onGamepadDemand).not.toHaveBeenCalled();
    t.service.setPageState(true, null);
    expect(t.onGamepadDemand).toHaveBeenLastCalledWith(true);
    t.service.setPageState(false, null);
    expect(t.onGamepadDemand).toHaveBeenLastCalledWith(false);
    const next = structuredClone(DEFAULT_HOTKEYS);
    next.bindings["open-window"] = { button: { deviceId: WHEEL, deviceName: "W", button: 0 } };
    t.change(next);
    expect(t.onGamepadDemand).toHaveBeenLastCalledWith(true);
  });

  it("follows the connected devices", () => {
    const t = setup();
    t.service.start();
    t.service.setDevices([WHEEL, WHEEL, "Button Box", 5]);
    expect(t.service.view().devices).toEqual([
      { id: WHEEL, name: "FANATEC Wheel" },
      { id: "Button Box", name: "Button Box" },
    ]);
    expect(t.onChange).toHaveBeenCalledOnce();
    t.service.setDevices([WHEEL, "Button Box"]);
    expect(t.onChange).toHaveBeenCalledOnce();
    expect(sanitizeDevices("x")).toBeNull();
  });

  it("unregisters its keys on dispose", () => {
    const t = setup();
    t.service.start();
    t.service.dispose();
    expect(t.live.size).toBe(0);
  });
});
