import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_STREAMING_CONFIG, type StreamingView } from "../../shared/streaming-types";
import { IPC } from "../../shared/types";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

const { streamingHandlers } = await import("./streaming");

const mainSender = { id: "m" } as unknown as WebContents;
const overlaySender = { id: "o" } as unknown as WebContents;

function setup() {
  const view: StreamingView = {
    config: DEFAULT_STREAMING_CONFIG,
    status: { state: "off" },
    lanAddresses: [],
    overlays: [],
    previews: {},
    engineerOverlayOn: true,
  };
  const store = {
    setEnabled: vi.fn(),
    setPort: vi.fn(),
    setAllowLan: vi.fn(),
    setEngineerMessages: vi.fn(),
    addScene: vi.fn(),
    renameScene: vi.fn(),
    removeScene: vi.fn(),
    setSceneSize: vi.fn(),
    setSceneFollow: vi.fn(),
    setSceneItems: vi.fn(),
  };
  const handlers = streamingHandlers(
    {
      isSettingsSender: (s) => s === mainSender,
      deny: (channel) => {
        throw new Error(`denied ${channel}`);
      },
    },
    store,
    () => view,
  );
  return { handlers, store, view };
}

describe("streaming handlers", () => {
  it("lets the main window change the settings and returns the view", () => {
    const { handlers, store, view } = setup();
    expect(handlers[IPC.streamingGet]!(mainSender)).toBe(view);
    handlers[IPC.streamingSetEnabled]!(mainSender, true);
    handlers[IPC.streamingSetPort]!(mainSender, 8080);
    handlers[IPC.streamingSetAllowLan]!(mainSender, true);
    handlers[IPC.streamingSetEngineerMessages]!(mainSender, false);
    handlers[IPC.streamingAddScene]!(mainSender);
    handlers[IPC.streamingRenameScene]!(mainSender, "stream", "Main");
    handlers[IPC.streamingRemoveScene]!(mainSender, "scene-2");
    handlers[IPC.streamingSetSceneSize]!(mainSender, "stream", 1280, 720);
    handlers[IPC.streamingSetSceneFollow]!(mainSender, "stream", true);
    handlers[IPC.streamingSetSceneItems]!(mainSender, "stream", []);
    expect(store.setEnabled).toHaveBeenCalledWith(true);
    expect(store.setPort).toHaveBeenCalledWith(8080);
    expect(store.setAllowLan).toHaveBeenCalledWith(true);
    expect(store.setEngineerMessages).toHaveBeenCalledWith(false);
    expect(store.addScene).toHaveBeenCalled();
    expect(store.renameScene).toHaveBeenCalledWith("stream", "Main");
    expect(store.removeScene).toHaveBeenCalledWith("scene-2");
    expect(store.setSceneSize).toHaveBeenCalledWith("stream", 1280, 720);
    expect(store.setSceneFollow).toHaveBeenCalledWith("stream", true);
    expect(store.setSceneItems).toHaveBeenCalledWith("stream", []);
  });

  it("refuses every other sender", () => {
    const { handlers, store } = setup();
    for (const [channel, handler] of Object.entries(handlers)) {
      expect(() => handler(overlaySender, true)).toThrow(`denied ${channel}`);
    }
    expect(store.setEnabled).not.toHaveBeenCalled();
  });
});
