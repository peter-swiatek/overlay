import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import { defaultInstanceSettings } from "@overlay/overlays/settings";
import type { ActiveTheme } from "@overlay/theme/types";
import { DEFAULT_APP_SETTINGS, type AppSettings } from "../shared/app-settings-types";
import type { StreamingView } from "../shared/streaming-types";
import type { Layout } from "./layout";
import { ENGINEER_TAP_HZ, EngineerFeed } from "./engineer-feed";
import { StreamingService, overlaySizeOf, streamableInstances, type ServerLike } from "./streaming";
import { ListenError } from "./streaming-server";
import { StreamingStore } from "./streaming-store";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function manifest(id: string) {
  const m = OVERLAY_MANIFESTS.find((x) => x.id === id);
  if (!m) throw new Error(id);
  return m;
}

class FakeServer implements ServerLike {
  address: { port: number; host: string } | undefined;
  starts: { port: number; host: string }[] = [];
  failWith: ListenError | undefined;
  async start(port: number, host: string): Promise<void> {
    this.starts.push({ port, host });
    if (this.failWith) throw this.failWith;
    this.address = { port, host };
  }
  async stop(): Promise<void> {
    this.address = undefined;
  }
}

class FakeRes {
  written: string[] = [];
  writableLength = 0;
  write(chunk: string): boolean {
    this.written.push(chunk);
    return true;
  }
  on(): this {
    return this;
  }
  end(): void {}
  destroy(): void {}
  events(name: string): unknown[] {
    return this.written
      .filter((w) => w.startsWith(`event: ${name}\n`))
      .map((w) => JSON.parse(w.split("\ndata: ")[1] ?? "null") as unknown);
  }
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "streaming-svc-"));
  dirs.push(dir);
  const store = new StreamingStore(join(dir, "streaming.json"));
  const settings: Record<string, OverlayInstanceSettings> = {};
  for (const id of ["relative", "inputs", "twitch-chat", "leaderboard"]) {
    settings[id] = { ...defaultInstanceSettings(manifest(id)), enabled: id !== "leaderboard" };
  }
  settings["relative:2"] = { ...defaultInstanceSettings(manifest("relative")), name: "Behind" };
  const layout: Layout = {
    relative: { x: 1280, y: 720, width: 400, height: 300, scalePct: 100 },
    inputs: { x: 0, y: 0, width: 400, height: 100, scalePct: 100 },
  };
  let app: AppSettings = DEFAULT_APP_SETTINGS;
  const theme = { theme: { id: "dark" }, typography: {} } as unknown as ActiveTheme;
  const timers: (() => void)[] = [];
  const views: StreamingView[] = [];
  const tap = { open: vi.fn(), close: vi.fn(), requestOutline: vi.fn(async () => null) };
  const server = new FakeServer();
  let engineerMessage: { id: number; text: string } | null = null;
  const engineer = new EngineerFeed({
    now: () => 0,
    options: () => ({
      livePositions: true,
      safetyMarginLaps: 1,
      messages: { enabled: true, overlayOn: true },
    }),
  });
  const service = new StreamingService(server, {
    engineer,
    engineerMessage: () => engineerMessage,
    store,
    manifests: OVERLAY_MANIFESTS,
    overlaySettings: { getAll: () => settings, get: (id) => settings[id] },
    appSettings: () => app,
    theme: () => theme,
    logos: () => ({ bmw: "data:image/png;base64,AA" }),
    leaderboardClassStep: () => 2,
    layout: () => layout,
    primaryDisplay: () => ({ x: 0, y: 0, width: 2560, height: 1440 }),
    lanAddresses: () => ["192.168.1.20"],
    hostNames: () => ["RIG"],
    tap,
    onViewChange: (v) => views.push(v),
    setTimer: (fn) => {
      timers.push(fn);
      return () => undefined;
    },
    setRepeating: () => () => undefined,
  });
  const flush = (): void => {
    for (const fn of timers.splice(0)) fn();
  };
  return {
    store,
    settings,
    layout,
    service,
    server,
    tap,
    views,
    flush,
    engineer,
    setEngineerMessage: (m: { id: number; text: string } | null) => {
      engineerMessage = m;
    },
    setApp: (next: AppSettings) => {
      app = next;
    },
  };
}

const open = (service: StreamingService, target: Parameters<StreamingService["openStream"]>[0]) => {
  const res = new FakeRes();
  expect(service.openStream(target, res as unknown as ServerResponse)).toBe(true);
  return res;
};

describe("streamableInstances", () => {
  it("lists every instance in manifest order, without Twitch Chat, the Webview or dev overlays", () => {
    const { settings } = setup();
    const list = streamableInstances(OVERLAY_MANIFESTS, settings, false);
    const ids = list.map((o) => o.instanceId);
    expect([...ids].sort()).toEqual(["inputs", "leaderboard", "relative", "relative:2"]);
    expect(ids.indexOf("relative:2")).toBe(ids.indexOf("relative") + 1);
    expect(list.find((o) => o.instanceId === "relative:2")?.title).toBe("Behind");
    expect(list.some((o) => o.instanceId === "twitch-chat")).toBe(false);
  });

  it("sizes an overlay by its window, else its default size at its scale", () => {
    const m = manifest("inputs");
    expect(overlaySizeOf(m, undefined, { width: 410.4, height: 99.6 })).toEqual({
      width: 410,
      height: 100,
    });
    const scaled = { ...defaultInstanceSettings(m) };
    scaled.common = { ...scaled.common, scalePct: 200 };
    expect(overlaySizeOf(m, scaled, undefined)).toEqual({
      width: m.defaultSize.width * 2,
      height: m.defaultSize.height * 2,
    });
  });
});

describe("StreamingService", () => {
  it("stays off by default and starts, restarts and stops with the settings", async () => {
    const { service, server, store, views } = setup();
    service.start();
    await service.reconcile();
    expect(server.starts).toEqual([]);
    expect(service.view().status).toEqual({ state: "off" });
    store.setEnabled(true);
    await service.reconcile();
    expect(server.starts).toEqual([{ port: 7300, host: "127.0.0.1" }]);
    expect(service.view().status).toEqual({ state: "running", port: 7300 });
    store.setAllowLan(true);
    await service.reconcile();
    expect(server.starts.at(-1)).toEqual({ port: 7300, host: "0.0.0.0" });
    store.setPort(8000);
    await service.reconcile();
    expect(server.starts.at(-1)).toEqual({ port: 8000, host: "0.0.0.0" });
    store.setEnabled(false);
    await service.reconcile();
    expect(server.address).toBeUndefined();
    expect(views.at(-1)?.status).toEqual({ state: "off" });
  });

  it("shows a port in use", async () => {
    const { service, server, store } = setup();
    server.failWith = new ListenError("port-in-use", "Port 7300 is in use");
    store.setEnabled(true);
    await service.reconcile();
    expect(service.view().status).toEqual({
      state: "error",
      port: 7300,
      code: "port-in-use",
      message: "Port 7300 is in use",
    });
  });

  it("allows the LAN names only while other PCs may connect", () => {
    const { service, store } = setup();
    expect(service.allowedHosts()).not.toContain("192.168.1.20");
    store.setAllowLan(true);
    expect(service.allowedHosts()).toEqual(expect.arrayContaining(["192.168.1.20", "rig"]));
  });

  it("serves known overlays and scenes only", () => {
    const { service } = setup();
    expect(service.exists({ kind: "overlay", id: "relative:2" })).toBe(true);
    expect(service.exists({ kind: "overlay", id: "relative:3" })).toBe(false);
    expect(service.exists({ kind: "overlay", id: "twitch-chat" })).toBe(false);
    expect(service.exists({ kind: "scene", id: "stream" })).toBe(true);
    expect(service.exists({ kind: "scene", id: "scene-2" })).toBe(false);
  });

  it("sends a page its snapshot, then the changes that concern it", () => {
    const { service, tap, settings } = setup();
    const res = open(service, { kind: "overlay", id: "relative" });
    expect(tap.open).toHaveBeenCalledWith(60);
    const [snapshot] = res.events("snapshot") as {
      overlays: Record<string, unknown>;
      leaderboardClassStep: number;
      scene: unknown;
    }[];
    expect(Object.keys(snapshot?.overlays ?? {})).toEqual(["relative"]);
    expect(snapshot?.leaderboardClassStep).toBe(2);
    expect(snapshot?.scene).toBeNull();
    service.onOverlaySettings("inputs", settings["inputs"]!);
    service.onOverlaySettings("relative", settings["relative"]!);
    service.onLeaderboardClassStep(3);
    service.onFrame({ seq: 1 } as never);
    expect(res.events("overlay")).toEqual([{ id: "relative", settings: settings["relative"] }]);
    expect(res.events("class-step")).toEqual([{ step: 3 }]);
    expect(res.events("frame")).toEqual([{ seq: 1 }]);
  });

  it("resolves an arranged scene and pushes it again when it changes", () => {
    const { service, store, flush } = setup();
    store.setSceneItems("stream", [
      { instanceId: "inputs", x: 10, y: 20, w: 400, h: 100 },
      { instanceId: "fuel", x: 0, y: 0, w: 100, h: 100 },
    ]);
    const res = open(service, { kind: "scene", id: "stream" });
    const [snapshot] = res.events("snapshot") as {
      scene: { items: unknown[] };
      overlays: object;
    }[];
    // "fuel" has no settings here, so the scene leaves it out.
    expect(snapshot?.scene.items).toEqual([
      { instanceId: "inputs", x: 10, y: 20, w: 400, h: 100, scale: 1 },
    ]);
    expect(Object.keys(snapshot?.overlays ?? {})).toEqual(["inputs"]);
    store.setSceneItems("stream", [{ instanceId: "relative", x: 0, y: 0, w: 400, h: 300 }]);
    service.refreshScenes();
    flush();
    const [pushed] = res.events("scene") as {
      scene: { items: { instanceId: string }[] };
      overlays: object;
    }[];
    expect(pushed?.scene.items.map((i) => i.instanceId)).toEqual(["relative"]);
    expect(Object.keys(pushed?.overlays ?? {})).toEqual(["relative"]);
    flush();
    service.onLayoutChanged();
    flush();
    expect(res.events("scene")).toHaveLength(1);
  });

  it("follows the in-sim layout: enabled overlays at their mapped positions, live", () => {
    const { service, store, settings, layout, flush } = setup();
    store.setSceneFollow("stream", true);
    expect(service.resolveScene("stream")?.items).toEqual([
      { instanceId: "relative", x: 960, y: 540, w: 300, h: 225, scale: 0.75 },
      { instanceId: "inputs", x: 0, y: 0, w: 300, h: 75, scale: 0.75 },
    ]);
    const res = open(service, { kind: "scene", id: "stream" });
    settings["inputs"] = { ...settings["inputs"]!, enabled: false };
    layout["relative"] = { x: 0, y: 0, width: 400, height: 300, scalePct: 100 };
    service.onLayoutChanged();
    flush();
    const [pushed] = res.events("scene") as { scene: { items: unknown[] } }[];
    expect(pushed?.scene.items).toEqual([
      { instanceId: "relative", x: 0, y: 0, w: 300, h: 225, scale: 0.75 },
    ]);
  });

  it("lists previews and overlays for the page", () => {
    const { service } = setup();
    const view = service.view();
    expect(view.lanAddresses).toEqual(["192.168.1.20"]);
    expect(view.previews).toEqual({ stream: [] });
    expect(view.overlays.find((o) => o.instanceId === "relative")).toMatchObject({
      title: "Relative",
      width: 400,
      height: 300,
    });
  });

  it("stops telemetry when the last page leaves, and on dispose", async () => {
    const { service, tap, setApp } = setup();
    const res = open(service, { kind: "overlay", id: "relative" });
    setApp({
      ...DEFAULT_APP_SETTINGS,
      performance: { ...DEFAULT_APP_SETTINGS.performance, telemetryRateHz: 30 },
    });
    service.onAppSettings({ ...DEFAULT_APP_SETTINGS });
    expect(tap.open).toHaveBeenLastCalledWith(30);
    expect(res.events("app")).toHaveLength(1);
    await service.dispose();
    expect(tap.close).toHaveBeenCalled();
    expect(service.hub.size).toBe(0);
  });

  it("runs telemetry for Engineer pages at a low rate, and at the performance rate with overlays", () => {
    const { service, tap, engineer } = setup();
    const page = new FakeRes();
    expect(engineer.open(page as unknown as ServerResponse)).toBe(true);
    expect(tap.open).toHaveBeenLastCalledWith(ENGINEER_TAP_HZ);
    expect(page.events("engineer")).toHaveLength(1);
    const overlay = open(service, { kind: "overlay", id: "relative" });
    expect(tap.open).toHaveBeenLastCalledWith(DEFAULT_APP_SETTINGS.performance.telemetryRateHz);
    service.hub.closeAll();
    expect(tap.open).toHaveBeenLastCalledWith(ENGINEER_TAP_HZ);
    expect(overlay.events("snapshot")).toHaveLength(1);
    engineer.hub.closeAll();
    expect(tap.close).toHaveBeenCalled();
  });

  it("passes the engineer's message to overlay pages, and says whether its overlay is on", () => {
    const { service, settings, setEngineerMessage } = setup();
    expect(service.view().engineerOverlayOn).toBe(false);
    settings["engineer-message"] = defaultInstanceSettings(manifest("engineer-message"));
    setEngineerMessage({ id: 3, text: "Push" });
    const page = open(service, { kind: "overlay", id: "engineer-message" });
    expect(page.events("snapshot")[0]).toMatchObject({ engineerMessage: { id: 3, text: "Push" } });
    service.onEngineerMessage(null);
    expect(page.events("engineer-message")).toEqual([{ message: null }]);
    expect(service.view().engineerOverlayOn).toBe(true);
    settings["engineer-message"] = { ...settings["engineer-message"]!, enabled: false };
    expect(service.view().engineerOverlayOn).toBe(false);
  });

  it("sends Engineer pages a fresh snapshot when a setting they show changes", async () => {
    const { service, store, engineer } = setup();
    service.start();
    const page = new FakeRes();
    engineer.open(page as unknown as ServerResponse);
    store.setEngineerMessages(false);
    expect(page.events("engineer")).toHaveLength(2);
    await service.dispose();
    expect(engineer.size).toBe(0);
  });
});
