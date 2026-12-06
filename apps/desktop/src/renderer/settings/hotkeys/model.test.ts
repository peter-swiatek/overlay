import { describe, expect, it } from "vitest";
import {
  normalizeAccelerator,
  parseAccelerator,
  shortDeviceName,
} from "../../../shared/hotkeys-types";
import {
  acceleratorFromEvent,
  actionLabel,
  findConflicts,
  formatAccelerator,
  formatButton,
  type KeyLike,
} from "./model";

function ev(code: string, mods: Partial<KeyLike> = {}, key = code): KeyLike {
  return { key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods };
}

describe("acceleratorFromEvent", () => {
  it("builds Electron accelerators with the modifiers in order", () => {
    expect(acceleratorFromEvent(ev("F9", { ctrlKey: true, shiftKey: true }))).toEqual({
      kind: "key",
      accelerator: "Control+Shift+F9",
    });
    expect(acceleratorFromEvent(ev("KeyL", { altKey: true, metaKey: true }, "l"))).toEqual({
      kind: "key",
      accelerator: "Alt+Super+L",
    });
    expect(acceleratorFromEvent(ev("PageDown", { ctrlKey: true, shiftKey: true }))).toEqual({
      kind: "key",
      accelerator: "Control+Shift+PageDown",
    });
    expect(acceleratorFromEvent(ev("Digit3", { ctrlKey: true }, "3"))).toEqual({
      kind: "key",
      accelerator: "Control+3",
    });
    expect(acceleratorFromEvent(ev("Numpad7"))).toEqual({ kind: "key", accelerator: "num7" });
    expect(acceleratorFromEvent(ev("NumpadAdd", { altKey: true }))).toEqual({
      kind: "key",
      accelerator: "Alt+numadd",
    });
    expect(acceleratorFromEvent(ev("ArrowUp", { ctrlKey: true }))).toEqual({
      kind: "key",
      accelerator: "Control+Up",
    });
  });

  it("lets keys that type nothing stand alone", () => {
    expect(acceleratorFromEvent(ev("F13"))).toEqual({ kind: "key", accelerator: "F13" });
    expect(acceleratorFromEvent(ev("Insert"))).toEqual({ kind: "key", accelerator: "Insert" });
  });

  it("asks for Ctrl, Alt or Win on typing keys", () => {
    expect(acceleratorFromEvent(ev("KeyA", {}, "a"))).toEqual({ kind: "needs-modifier" });
    expect(acceleratorFromEvent(ev("KeyA", { shiftKey: true }, "A"))).toEqual({
      kind: "needs-modifier",
    });
    expect(acceleratorFromEvent(ev("Space", {}, " "))).toEqual({ kind: "needs-modifier" });
  });

  it("cancels on Esc, clears on Backspace or Delete, waits on modifiers", () => {
    expect(acceleratorFromEvent(ev("Escape", {}, "Escape"))).toEqual({ kind: "cancel" });
    expect(acceleratorFromEvent(ev("Backspace"))).toEqual({ kind: "clear" });
    expect(acceleratorFromEvent(ev("Delete"))).toEqual({ kind: "clear" });
    expect(acceleratorFromEvent(ev("Delete", { ctrlKey: true }))).toEqual({
      kind: "key",
      accelerator: "Control+Delete",
    });
    expect(acceleratorFromEvent(ev("ShiftLeft", { shiftKey: true }, "Shift"))).toEqual({
      kind: "pending",
    });
    expect(acceleratorFromEvent(ev("MediaPlayPause", {}, "MediaPlayPause"))).toEqual({
      kind: "pending",
    });
  });
});

describe("accelerator text", () => {
  it("shows bindings the way people write them", () => {
    expect(formatAccelerator("Control+Shift+F9")).toBe("Ctrl + Shift + F9");
    expect(formatAccelerator("Control+Shift+PageDown")).toBe("Ctrl + Shift + PgDn");
    expect(formatAccelerator("Control+Shift+PageUp")).toBe("Ctrl + Shift + PgUp");
    expect(formatAccelerator("Super+Alt+num4")).toBe("Alt + Win + Num 4");
    expect(formatAccelerator("Alt+numadd")).toBe("Alt + Num +");
  });

  it("parses and normalises accelerators", () => {
    expect(parseAccelerator("Shift+Control+F9")).toEqual({
      modifiers: ["Control", "Shift"],
      key: "F9",
    });
    expect(normalizeAccelerator("Shift+Control+F9")).toBe("Control+Shift+F9");
    expect(parseAccelerator("Control+Control+F9")).toBeNull();
    expect(parseAccelerator("Control+Shift")).toBeNull();
    expect(parseAccelerator("Hyper+F9")).toBeNull();
    expect(parseAccelerator("F25")).toBeNull();
    expect(parseAccelerator("")).toBeNull();
  });

  it("shows buttons with a short device name, numbered from 1", () => {
    expect(formatButton({ deviceId: "x", deviceName: "Podium DD", button: 13 })).toBe(
      "Podium DD · Button 14",
    );
    expect(shortDeviceName("FANATEC Podium Wheel Base DD1 (Vendor: 0eb7 Product: 0006)")).toBe(
      "FANATEC Podium Wheel Base DD1",
    );
    expect(shortDeviceName("Xbox 360 Controller (XInput STANDARD GAMEPAD)")).toBe(
      "Xbox 360 Controller",
    );
    expect(shortDeviceName("0eb7-0006-Button Box")).toBe("Button Box");
    expect(shortDeviceName("(Vendor: 1 Product: 2)")).toBe("Controller");
    expect(shortDeviceName("x".repeat(60))).toHaveLength(40);
  });
});

describe("findConflicts", () => {
  const button = { deviceId: "box", deviceName: "Box", button: 2 };
  it("names the first other action sharing a key or a button", () => {
    const conflicts = findConflicts(
      {
        "toggle-visible": { key: "Control+Shift+F9" },
        "toggle-overlay:leaderboard": { key: "Control+Shift+L", button },
        "mute-sounds": { key: "Control+Shift+L" },
        "open-window": { button: { ...button, deviceId: "wheel" } },
        "layout-auto": { button },
      },
      ["toggle-visible", "layout-auto", "toggle-overlay:leaderboard", "mute-sounds", "open-window"],
    );
    expect(conflicts).toEqual({
      "layout-auto": { button: "toggle-overlay:leaderboard" },
      "toggle-overlay:leaderboard": { key: "mute-sounds", button: "layout-auto" },
      "mute-sounds": { key: "toggle-overlay:leaderboard" },
    });
  });

  it("labels actions, overlay rows by their overlay's title", () => {
    expect(actionLabel("mute-sounds", {})).toBe("Mute / unmute sounds");
    expect(actionLabel("toggle-overlay:fuel", { fuel: "Fuel Calculator" })).toBe("Fuel Calculator");
  });
});
