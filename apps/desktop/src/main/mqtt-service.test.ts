import { EventEmitter } from "node:events";
import { fixtureFrame } from "@overlay/overlays/fixtures";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MQTT_CONFIG, type MqttConfig, type MqttView } from "../shared/mqtt-types";
import type { ClientLike, ConnectOptions } from "./mqtt-connection";
import { MessageCounter, MqttService, tapRateFor } from "./mqtt-service";

class FakeClient extends EventEmitter implements ClientLike {
  connected = false;
  stream = { writableLength: 0 };
  readonly published: { topic: string; payload: string; retain: boolean }[] = [];

  constructor(readonly options: ConnectOptions) {
    super();
  }

  publish(
    topic: string,
    payload: string,
    opts: { qos: 0; retain: boolean },
    callback?: () => void,
  ): this {
    this.published.push({ topic, payload, retain: opts.retain });
    callback?.();
    return this;
  }

  end(_force?: boolean, callback?: () => void): this {
    this.connected = false;
    callback?.();
    return this;
  }

  accept(): void {
    this.connected = true;
    this.emit("connect");
  }
}

function setup(patch: Partial<MqttConfig> = {}) {
  let config: MqttConfig = { ...structuredClone(DEFAULT_MQTT_CONFIG), ...patch };
  const listeners: ((config: MqttConfig) => void)[] = [];
  const store = {
    load: () => config,
    onChange: (fn: (config: MqttConfig) => void) => {
      listeners.push(fn);
      return () => undefined;
    },
    password: () => "pw",
    passwordState: () => "encrypted" as const,
  };
  const change = (next: Partial<MqttConfig>): void => {
    config = { ...config, ...next };
    for (const fn of listeners) fn(config);
  };
  const clients: FakeClient[] = [];
  const tap = { open: vi.fn(), close: vi.fn() };
  const views: MqttView[] = [];
  let now = 0;
  const service = new MqttService({
    store,
    tap,
    createClient: (o) => {
      const c = new FakeClient(o);
      clients.push(c);
      return c;
    },
    clientId: () => "overlay-1",
    onViewChange: (v) => views.push(v),
    now: () => now,
    setTimer: () => () => undefined,
    setRepeating: () => () => undefined,
  });
  service.start();
  return {
    service,
    clients,
    tap,
    views,
    change,
    advance: (ms: number) => {
      now += ms;
    },
    published: () => clients.at(-1)?.published ?? [],
  };
}

const ON = { enabled: true, url: "mqtt://192.168.1.20" };

function frame() {
  return fixtureFrame({
    cars: [{ carIdx: 0, position: 3 }],
    playerCarIdx: 0,
    session: { type: "race", trackName: "Spa" },
    flags: { green: true },
    player: { speedMps: 50, gear: 4 },
  });
}

describe("MqttService", () => {
  it("stays off, without a connection or telemetry, until switched on", () => {
    const s = setup();
    expect(s.clients).toHaveLength(0);
    expect(s.service.view().status).toEqual({ state: "off" });
    s.change({ enabled: true });
    expect(s.service.view().status).toMatchObject({ state: "idle" });
    expect(s.clients).toHaveLength(0);
    expect(s.tap.open).not.toHaveBeenCalled();
  });

  it("connects with the last will, says online and taps telemetry only once connected", () => {
    const s = setup(ON);
    expect(s.clients).toHaveLength(1);
    expect(s.clients[0]!.options).toMatchObject({
      url: "mqtt://192.168.1.20:1883",
      password: "pw",
      will: { topic: "overlay/status", payload: "offline", retain: true },
    });
    expect(s.service.view().status).toEqual({
      state: "connecting",
      host: "192.168.1.20",
      port: 1883,
    });
    expect(s.tap.open).not.toHaveBeenCalled();
    s.clients[0]!.accept();
    expect(s.published()[0]).toEqual({ topic: "overlay/status", payload: "online", retain: true });
    expect(s.tap.open).toHaveBeenCalledWith(10);
    expect(s.service.view().status).toMatchObject({ state: "connected", messagesPerMin: 1 });
  });

  it("publishes each value on its own topic, on change only, and nothing from a dead sim", () => {
    const s = setup(ON);
    s.clients[0]!.accept();
    s.service.onFrame(frame());
    const topics = s.published().map((p) => p.topic);
    expect(topics).toEqual(
      expect.arrayContaining([
        "overlay/session/track",
        "overlay/flag",
        "overlay/car/speed",
        "overlay/race/position",
      ]),
    );
    expect(s.published().find((p) => p.topic === "overlay/session/track")).toEqual({
      topic: "overlay/session/track",
      payload: "Spa",
      retain: true,
    });
    expect(s.published().find((p) => p.topic === "overlay/car/speed")?.payload).toBe("180");
    // Spotter and standings are off by default.
    expect(topics.some((t) => t.includes("spotter") || t.includes("standings"))).toBe(false);
    const count = s.published().length;
    s.advance(200);
    s.service.onFrame(frame());
    expect(s.published().length).toBe(count);
    s.advance(200);
    s.service.onFrame({ ...frame(), status: "waiting" });
    expect(s.published().length).toBe(count);
  });

  it("drops messages while the socket is backed up and sends them later", () => {
    const s = setup(ON);
    s.clients[0]!.accept();
    s.clients[0]!.stream.writableLength = 10_000_000;
    s.service.onFrame(frame());
    expect(s.published()).toHaveLength(1);
    s.clients[0]!.stream.writableLength = 0;
    s.advance(1000);
    s.service.onFrame(frame());
    expect(s.published().some((p) => p.topic === "overlay/flag")).toBe(true);
  });

  it("follows group switches and rates with the telemetry rate", () => {
    expect(tapRateFor(DEFAULT_MQTT_CONFIG)).toBe(10);
    const s = setup(ON);
    s.clients[0]!.accept();
    s.change({
      groups: {
        ...DEFAULT_MQTT_CONFIG.groups,
        car: { enabled: true, rateHz: 20 },
        spotter: { enabled: true },
      },
    });
    expect(s.tap.open).toHaveBeenLastCalledWith(20);
    const none = Object.fromEntries(
      Object.keys(DEFAULT_MQTT_CONFIG.groups).map((k) => [k, { enabled: false }]),
    ) as MqttConfig["groups"];
    s.change({ groups: none });
    expect(s.tap.close).toHaveBeenCalled();
    expect(tapRateFor({ ...DEFAULT_MQTT_CONFIG, groups: none })).toBeNull();
  });

  it("announces Home Assistant entities and removes them when discovery is switched off", () => {
    const s = setup({ ...ON, discovery: true });
    s.clients[0]!.accept();
    const configs = s.published().filter((p) => p.topic.startsWith("homeassistant/"));
    expect(configs.length).toBeGreaterThan(10);
    expect(configs.every((p) => p.retain && p.payload.startsWith("{"))).toBe(true);
    expect(configs.some((p) => p.topic.includes("spotter"))).toBe(false);
    s.change({
      groups: { ...DEFAULT_MQTT_CONFIG.groups, spotter: { enabled: true } },
    });
    expect(s.published().at(-1)).toMatchObject({
      topic: "homeassistant/sensor/overlay/spotter/config",
      retain: true,
    });
    const before = s.published().length;
    s.change({ discovery: false });
    const removed = s.published().slice(before);
    expect(removed.length).toBeGreaterThan(10);
    expect(removed.every((p) => p.payload === "" && p.retain)).toBe(true);
    expect(s.clients).toHaveLength(1);
  });

  it("reconnects on a new broker or prefix and stops with offline when switched off", () => {
    const s = setup(ON);
    s.clients[0]!.accept();
    s.change({ topicPrefix: "rig" });
    expect(s.clients[0]!.published.at(-1)).toEqual({
      topic: "overlay/status",
      payload: "offline",
      retain: true,
    });
    expect(s.clients).toHaveLength(2);
    expect(s.clients[1]!.options.will.topic).toBe("rig/status");
    s.clients[1]!.accept();
    s.change({ enabled: false });
    expect(s.clients[1]!.published.at(-1)).toEqual({
      topic: "rig/status",
      payload: "offline",
      retain: true,
    });
    expect(s.tap.close).toHaveBeenCalled();
    expect(s.service.view().status).toEqual({ state: "off" });
    expect(s.service.isActive).toBe(false);
  });

  it("publishes offline on dispose (app quit)", async () => {
    const s = setup(ON);
    s.clients[0]!.accept();
    await s.service.dispose();
    expect(s.published().at(-1)).toEqual({
      topic: "overlay/status",
      payload: "offline",
      retain: true,
    });
  });

  it("never puts the password in the view", () => {
    const s = setup(ON);
    expect(JSON.stringify(s.service.view())).not.toContain('pw"');
    expect(s.service.view().password).toBe("encrypted");
  });

  it("checks the Test URL before trying it", async () => {
    const s = setup();
    expect(await s.service.test("ftp://x")).toMatchObject({ ok: false });
  });
});

describe("MessageCounter", () => {
  it("counts the messages of the last minute", () => {
    const c = new MessageCounter();
    c.add(0, 10);
    c.add(30_000, 5);
    expect(c.perMinute(30_000)).toBe(15);
    expect(c.perMinute(60_500)).toBe(5);
    expect(c.perMinute(200_000)).toBe(0);
  });
});
