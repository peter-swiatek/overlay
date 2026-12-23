import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MQTT_CONFIG, type MqttView } from "../../shared/mqtt-types";
import { IPC } from "../../shared/types";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

const { mqttHandlers, mqttTestHandler } = await import("./mqtt");

const mainSender = { id: "m" } as unknown as WebContents;
const overlaySender = { id: "o" } as unknown as WebContents;

const ctx = {
  isSettingsSender: (s: WebContents) => s === mainSender,
  deny: (channel: string): never => {
    throw new Error(`denied ${channel}`);
  },
};

function setup() {
  const view: MqttView = {
    config: DEFAULT_MQTT_CONFIG,
    password: "encrypted",
    status: { state: "off" },
  };
  const store = {
    setEnabled: vi.fn(),
    setUrl: vi.fn(),
    setUsername: vi.fn(),
    setPassword: vi.fn(),
    setTopicPrefix: vi.fn(),
    setDiscovery: vi.fn(),
    setGroup: vi.fn(),
  };
  return { handlers: mqttHandlers(ctx, store, () => view), store, view };
}

describe("mqtt handlers", () => {
  it("lets the main window change the settings and returns the view", () => {
    const { handlers, store, view } = setup();
    expect(handlers[IPC.mqttGet]!(mainSender)).toBe(view);
    handlers[IPC.mqttSetEnabled]!(mainSender, true);
    handlers[IPC.mqttSetUrl]!(mainSender, "mqtt://broker");
    handlers[IPC.mqttSetUsername]!(mainSender, "me");
    expect(handlers[IPC.mqttSetPassword]!(mainSender, "pw")).toBe(view);
    handlers[IPC.mqttSetTopicPrefix]!(mainSender, "rig");
    handlers[IPC.mqttSetDiscovery]!(mainSender, true);
    handlers[IPC.mqttSetGroup]!(mainSender, "car", { rateHz: 5 });
    expect(store.setEnabled).toHaveBeenCalledWith(true);
    expect(store.setUrl).toHaveBeenCalledWith("mqtt://broker");
    expect(store.setUsername).toHaveBeenCalledWith("me");
    expect(store.setPassword).toHaveBeenCalledWith("pw");
    expect(store.setTopicPrefix).toHaveBeenCalledWith("rig");
    expect(store.setDiscovery).toHaveBeenCalledWith(true);
    expect(store.setGroup).toHaveBeenCalledWith("car", { rateHz: 5 });
  });

  it("refuses every other sender", async () => {
    const { handlers, store } = setup();
    for (const [channel, handler] of Object.entries(handlers)) {
      expect(() => handler(overlaySender, true)).toThrow(`denied ${channel}`);
    }
    expect(store.setPassword).not.toHaveBeenCalled();
    const test = vi.fn(async () => ({ ok: true, message: "ok" }));
    const handle = mqttTestHandler(ctx, test);
    expect(() => handle(overlaySender, "mqtt://x")).toThrow(`denied ${IPC.mqttTest}`);
    await expect(handle(mainSender, "mqtt://x")).resolves.toEqual({ ok: true, message: "ok" });
    expect(test).toHaveBeenCalledWith("mqtt://x");
  });
});
