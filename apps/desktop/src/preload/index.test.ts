import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC, type OverlayApi } from "../shared/types";

const exposed = vi.hoisted(() => ({ api: undefined as unknown }));
const ipc = vi.hoisted(() => ({
  invoke: vi.fn(async () => undefined),
  send: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (_name: string, api: unknown) => {
      exposed.api = api;
    },
  },
  ipcRenderer: ipc,
}));

async function loadApi(): Promise<OverlayApi> {
  vi.resetModules();
  await import("./index");
  return exposed.api as OverlayApi;
}

describe("preload API", () => {
  beforeEach(() => {
    ipc.invoke.mockClear();
    ipc.on.mockClear();
  });

  it("exposes the main-window additions", async () => {
    const api = await loadApi();
    expect(typeof api.quit).toBe("function");
    for (const name of ["get", "set", "onChanged"] as const) {
      expect(typeof api.appState[name]).toBe("function");
    }
    expect(typeof api.overlays.getSizes).toBe("function");
    expect(typeof api.overlays.onSizesChanged).toBe("function");
  });

  it("wires each call to its channel", async () => {
    const api = await loadApi();
    await api.appState.get();
    await api.appState.set({ overlaysLocked: false });
    await api.overlays.getSizes();
    await api.quit();
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.appStateGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.appStateSet, { overlaysLocked: false });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.overlaysGetSizes);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.appQuit);
    api.appState.onChanged(() => undefined);
    api.overlays.onSizesChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.appStateChanged);
    expect(channels).toContain(IPC.overlaysSizesChanged);
  });

  it("sends the table font report on its channel", async () => {
    const api = await loadApi();
    api.reportTableMetrics({ chPx: 8.6, cellPadPx: 7 });
    expect(ipc.send).toHaveBeenCalledWith(IPC.tableMetrics, { chPx: 8.6, cellPadPx: 7 });
    expect(IPC.tableMetrics).toBe("overlays:table-metrics");
    api.reportWebPageRect({ x: 0, y: 20, width: 400, height: 240 });
    expect(ipc.send).toHaveBeenCalledWith(IPC.webPageRect, {
      x: 0,
      y: 20,
      width: 400,
      height: 240,
    });
    api.reportWebPageRect(null);
    expect(ipc.send).toHaveBeenCalledWith(IPC.webPageRect, null);
    const off = api.onTwitchChat(() => {});
    expect(ipc.on).toHaveBeenCalledWith(IPC.twitchChatEvent, expect.any(Function));
    expect(ipc.send).toHaveBeenCalledWith(IPC.twitchChatHello);
    off();
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC.twitchChatEvent, expect.any(Function));
  });

  it("wires the layouts calls to their channels", async () => {
    const api = await loadApi();
    await api.layouts.get();
    await api.layouts.activate("layout-1");
    await api.layouts.create();
    await api.layouts.duplicate("layout-1");
    await api.layouts.rename("layout-1", "Race");
    await api.layouts.remove("layout-1");
    await api.layouts.setMatch("layout-1", { game: "lmu" });
    await api.layouts.setEnabled("layout-1", "relative", false);
    await api.layouts.setAutoSwitch(false);
    await api.layouts.create({ game: "lmu" });
    await api.layouts.editBegin("layout-1");
    await api.layouts.editEnd(true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsCreate, { game: "lmu" }, undefined);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsEditBegin, "layout-1");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsEditEnd, true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsActivate, "layout-1");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsCreate, undefined, undefined);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsDuplicate, "layout-1");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsRename, "layout-1", "Race");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsRemove, "layout-1");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsSetMatch, "layout-1", { game: "lmu" });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsSetEnabled, "layout-1", "relative", false);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.layoutsSetAutoSwitch, false);
    api.layouts.onChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.layoutsChanged);
  });

  it("uses the agreed channel names", () => {
    expect(IPC.appStateGet).toBe("app-state:get");
    expect(IPC.appStateSet).toBe("app-state:set");
    expect(IPC.appStateChanged).toBe("app-state:changed");
    expect(IPC.overlaysGetSizes).toBe("overlays:get-sizes");
    expect(IPC.overlaysSizesChanged).toBe("overlays:sizes-changed");
    expect(IPC.appQuit).toBe("app:quit");
  });

  it("wires the hotkeys, button window and leaderboard class calls", async () => {
    const api = await loadApi();
    await api.hotkeys.get();
    await api.hotkeys.setBinding("mute-sounds", { key: "Control+M" });
    await api.hotkeys.addOverlay("relative");
    api.hotkeys.setPageState(true, "key");
    api.gamepad.reportButton("wheel", 3);
    api.gamepad.reportDevices(["wheel"]);
    await api.leaderboardClass.get();
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.hotkeysGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.hotkeysSetBinding, "mute-sounds", {
      key: "Control+M",
    });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.hotkeysAddOverlay, "relative");
    expect(ipc.send).toHaveBeenCalledWith(IPC.hotkeysPageState, true, "key");
    expect(ipc.send).toHaveBeenCalledWith(IPC.gamepadButton, "wheel", 3);
    expect(ipc.send).toHaveBeenCalledWith(IPC.gamepadDevices, ["wheel"]);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.leaderboardClassGet);
    api.hotkeys.onButtonCaptured(() => undefined);
    api.leaderboardClass.onChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.hotkeysButtonCaptured);
    expect(channels).toContain(IPC.leaderboardClassChanged);
  });

  it("wires the streaming calls to their channels", async () => {
    const api = await loadApi();
    await api.streaming.get();
    await api.streaming.setEnabled(true);
    await api.streaming.setPort(8080);
    await api.streaming.setAllowLan(true);
    await api.streaming.addScene();
    await api.streaming.renameScene("stream", "Main");
    await api.streaming.removeScene("scene-2");
    await api.streaming.setSceneSize("stream", 1280, 720);
    await api.streaming.setSceneFollow("stream", true);
    await api.streaming.setSceneItems("stream", []);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetEnabled, true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetPort, 8080);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetAllowLan, true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingAddScene);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingRenameScene, "stream", "Main");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingRemoveScene, "scene-2");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetSceneSize, "stream", 1280, 720);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetSceneFollow, "stream", true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.streamingSetSceneItems, "stream", []);
    api.streaming.onChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.streamingChanged);
  });

  it("wires the MQTT calls to their channels", async () => {
    const api = await loadApi();
    await api.mqtt.get();
    await api.mqtt.setEnabled(true);
    await api.mqtt.setUrl("mqtt://broker");
    await api.mqtt.setUsername("me");
    await api.mqtt.setPassword("pw");
    await api.mqtt.setTopicPrefix("rig");
    await api.mqtt.setDiscovery(true);
    await api.mqtt.setGroup("car", { rateHz: 20 });
    await api.mqtt.test("mqtt://broker");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetEnabled, true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetUrl, "mqtt://broker");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetUsername, "me");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetPassword, "pw");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetTopicPrefix, "rig");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetDiscovery, true);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttSetGroup, "car", { rateHz: 20 });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.mqttTest, "mqtt://broker");
    api.mqtt.onChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.mqttChanged);
  });

  it("wires the driver tags calls to their channels", async () => {
    const api = await loadApi();
    const driver = { sim: "lmu", key: "ada", name: "Ada", tagId: "rival", note: "" } as const;
    await api.driverTags.getMap();
    await api.driverTags.get();
    await api.driverTags.saveTag({ name: "Pit crew", colour: "#16a34a" });
    await api.driverTags.removeTag("rival");
    await api.driverTags.setDriver(driver);
    await api.driverTags.removeDriver("lmu", "ada");
    await api.driverTags.importFile();
    await api.driverTags.exportFile();
    await api.driverTags.sessionDrivers();
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsMapGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsGet);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsSaveTag, {
      name: "Pit crew",
      colour: "#16a34a",
    });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsRemoveTag, "rival");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsSetDriver, driver);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsRemoveDriver, "lmu", "ada");
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsImport);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsExport);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC.driverTagsSession);
    api.driverTags.onMapChanged(() => undefined);
    api.driverTags.onChanged(() => undefined);
    const channels = ipc.on.mock.calls.map((call) => (call as unknown[])[0]);
    expect(channels).toContain(IPC.driverTagsMapChanged);
    expect(channels).toContain(IPC.driverTagsChanged);
  });
});
