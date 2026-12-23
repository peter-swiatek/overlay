import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_HOTKEYS, type HotkeysView } from "../../shared/hotkeys-types";
import { IPC } from "../../shared/types";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

const { hotkeysHandlers, parseCapture } = await import("./hotkeys");

const mainSender = { id: "m" } as unknown as WebContents;
const overlaySender = { id: "o" } as unknown as WebContents;

function setup() {
  const view: HotkeysView = { config: DEFAULT_HOTKEYS, devices: [], failedKeys: [] };
  const store = {
    setEnabled: vi.fn(),
    setBinding: vi.fn(),
    addOverlayToggle: vi.fn(),
    removeOverlayToggle: vi.fn(),
  };
  const handlers = hotkeysHandlers(
    {
      isSettingsSender: (s) => s === mainSender,
      deny: (channel) => {
        throw new Error(`denied ${channel}`);
      },
    },
    store,
    { view: () => view },
  );
  return { handlers, store, view };
}

describe("hotkeys handlers", () => {
  it("lets only the main window read and change hotkeys", () => {
    const { handlers, store, view } = setup();
    expect(handlers[IPC.hotkeysGet]!(mainSender)).toBe(view);
    handlers[IPC.hotkeysSetBinding]!(mainSender, "mute-sounds", { key: "Alt+M" });
    expect(store.setBinding).toHaveBeenCalledWith("mute-sounds", { key: "Alt+M" });
    handlers[IPC.hotkeysSetEnabled]!(mainSender, false);
    expect(store.setEnabled).toHaveBeenCalledWith(false);
    handlers[IPC.hotkeysAddOverlay]!(mainSender, "relative");
    handlers[IPC.hotkeysRemoveOverlay]!(mainSender, "relative");
    expect(store.addOverlayToggle).toHaveBeenCalledWith("relative");
    expect(store.removeOverlayToggle).toHaveBeenCalledWith("relative");
    for (const channel of Object.keys(handlers)) {
      expect(() => handlers[channel]!(overlaySender)).toThrow("denied");
    }
  });

  it("reads the capture mode strictly", () => {
    expect(parseCapture("key")).toBe("key");
    expect(parseCapture("button")).toBe("button");
    expect(parseCapture("other")).toBeNull();
  });
});
