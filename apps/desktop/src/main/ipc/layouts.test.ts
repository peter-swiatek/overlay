import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { IPC } from "../../shared/types";
import type { LayoutSwitcher } from "../layout-switcher";
import { createLayoutIpcHandlers } from "./layouts";

type Kind = "settings" | "overlay";
const from = (kind: Kind) => ({ sender: { kind } as unknown as Electron.WebContents });
const ctx = {
  isSettingsSender: (s: Electron.WebContents) =>
    (s as unknown as { kind: Kind }).kind === "settings",
  deny: (channel: string): never => {
    throw new Error(`Rejected IPC from unexpected sender: ${channel}`);
  },
};

function fakeSwitcher() {
  const state = { layouts: [], activeId: "default", autoSwitch: true, context: {} };
  return {
    state: vi.fn(() => state),
    activate: vi.fn(),
    create: vi.fn(),
    duplicate: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    setMatch: vi.fn(),
    setAutoSwitch: vi.fn(),
    setEnabled: vi.fn(),
    beginEdit: vi.fn(),
    setOwnSettings: vi.fn(),
    updateSettings: vi.fn(),
    copySettings: vi.fn(),
    endEdit: vi.fn(),
    editingId: null,
  };
}

describe("layout IPC", () => {
  it("serves the main window only", () => {
    const handlers = createLayoutIpcHandlers(ctx, fakeSwitcher() as unknown as LayoutSwitcher);
    for (const channel of Object.keys(handlers)) {
      expect(() => handlers[channel]?.(from("overlay"))).toThrow(/Rejected IPC/);
    }
    expect(Object.keys(handlers)).toHaveLength(14);
  });

  it("passes valid arguments on and answers with the new state", () => {
    const sw = fakeSwitcher();
    const handlers = createLayoutIpcHandlers(ctx, sw as unknown as LayoutSwitcher);
    expect(handlers[IPC.layoutsActivate]?.(from("settings"), "layout-1")).toEqual(sw.state());
    handlers[IPC.layoutsRename]?.(from("settings"), "layout-1", "Race");
    handlers[IPC.layoutsSetMatch]?.(from("settings"), "layout-1", { game: "lmu" });
    handlers[IPC.layoutsSetAutoSwitch]?.(from("settings"), false);
    handlers[IPC.layoutsCreate]?.(from("settings"));
    handlers[IPC.layoutsSetEnabled]?.(from("settings"), "layout-1", "relative", true);
    handlers[IPC.layoutsSetEnabled]?.(from("settings"), "layout-1", "relative", "on");
    expect(sw.setEnabled).toHaveBeenCalledTimes(1);
    expect(sw.setEnabled).toHaveBeenCalledWith("layout-1", "relative", true);
    expect(sw.activate).toHaveBeenCalledWith("layout-1");
    expect(sw.rename).toHaveBeenCalledWith("layout-1", "Race");
    expect(sw.setMatch).toHaveBeenCalledWith("layout-1", { game: "lmu" });
    expect(sw.setAutoSwitch).toHaveBeenCalledWith(false);
    expect(sw.create).toHaveBeenCalled();
    handlers[IPC.layoutsEditBegin]?.(from("settings"), "layout-1");
    handlers[IPC.layoutsEditEnd]?.(from("settings"), false);
    handlers[IPC.layoutsEditEnd]?.(from("settings"), "no");
    expect(sw.beginEdit).toHaveBeenCalledWith("layout-1");
    expect(sw.endEdit).toHaveBeenCalledTimes(1);
    expect(sw.endEdit).toHaveBeenCalledWith(false);
    handlers[IPC.layoutsSetOwnSettings]?.(from("settings"), "layout-1", "leaderboard", true);
    handlers[IPC.layoutsSetOwnSettings]?.(from("settings"), "layout-1", "leaderboard", 1);
    expect(sw.setOwnSettings).toHaveBeenCalledTimes(1);
    expect(sw.setOwnSettings).toHaveBeenCalledWith("layout-1", "leaderboard", true);
    handlers[IPC.layoutsUpdateSettings]?.(from("settings"), "shared", "relative", { options: {} });
    handlers[IPC.layoutsUpdateSettings]?.(from("settings"), "shared", "relative", "x");
    expect(sw.updateSettings).toHaveBeenCalledTimes(1);
    handlers[IPC.layoutsCopySettings]?.(from("settings"), "relative", ["layout-1"], false);
    handlers[IPC.layoutsCopySettings]?.(from("settings"), "relative", [3], false);
    expect(sw.copySettings).toHaveBeenCalledTimes(1);
    expect(sw.copySettings).toHaveBeenCalledWith("relative", ["layout-1"], false);
  });

  it("ignores malformed arguments", () => {
    const sw = fakeSwitcher();
    const handlers = createLayoutIpcHandlers(ctx, sw as unknown as LayoutSwitcher);
    handlers[IPC.layoutsActivate]?.(from("settings"), 7);
    handlers[IPC.layoutsRemove]?.(from("settings"), null);
    handlers[IPC.layoutsSetAutoSwitch]?.(from("settings"), "yes");
    expect(sw.activate).not.toHaveBeenCalled();
    expect(sw.remove).not.toHaveBeenCalled();
    expect(sw.setAutoSwitch).not.toHaveBeenCalled();
  });
});
