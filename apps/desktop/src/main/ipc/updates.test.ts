import { describe, expect, it, vi } from "vitest";
import { IPC } from "../../shared/types";
import { createUpdateIpcHandlers, type UpdaterView } from "./updates";

function setup(enabled = true) {
  const updater: UpdaterView = {
    enabled,
    getState: () => ({ kind: "idle" }),
    allowPrerelease: false,
    checkNow: vi.fn(),
    setAllowPrerelease: vi.fn(),
    restartToUpdate: vi.fn(() => Promise.resolve()),
  };
  const main = {} as Electron.WebContents;
  const other = {} as Electron.WebContents;
  const ctx = {
    isSettingsSender: (s: Electron.WebContents) => s === main,
    deny: (channel: string): never => {
      throw new Error(`denied ${channel}`);
    },
  };
  return { updater, main, other, handlers: createUpdateIpcHandlers(ctx, updater) };
}

describe("update IPC", () => {
  it("returns the view and checks on request from the main window", () => {
    const { updater, main, handlers } = setup();
    expect(handlers[IPC.updatesCheck]!({ sender: main })).toEqual({
      enabled: true,
      state: { kind: "idle" },
      allowPrerelease: false,
    });
    expect(updater.checkNow).toHaveBeenCalledOnce();
  });

  it("does not check in builds without updates", () => {
    const { updater, main, handlers } = setup(false);
    handlers[IPC.updatesCheck]!({ sender: main });
    expect(updater.checkNow).not.toHaveBeenCalled();
  });

  it("sets test builds only for a boolean", () => {
    const { updater, main, handlers } = setup();
    handlers[IPC.updatesSetPrerelease]!({ sender: main }, "yes");
    handlers[IPC.updatesSetPrerelease]!({ sender: main }, true);
    expect(updater.setAllowPrerelease).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("rejects every channel from other windows", () => {
    const { other, handlers } = setup();
    for (const handler of Object.values(handlers)) {
      expect(() => handler({ sender: other })).toThrow(/denied/);
    }
  });
});
