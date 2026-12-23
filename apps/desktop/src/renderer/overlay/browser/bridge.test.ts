import { describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../../../shared/app-settings-types";
import type { StreamSnapshot } from "../../../shared/streaming-types";
import { BrowserBridge } from "./bridge";
import { eventsUrl, outlineReplyFor } from "./install";
import { placementStyle, sceneFit } from "./SceneApp";

const settings = { enabled: true, common: { scalePct: 100 }, options: {} };
const snapshot = (patch: Partial<StreamSnapshot> = {}): string =>
  JSON.stringify({
    app: DEFAULT_APP_SETTINGS,
    theme: { theme: { id: "dark" }, typography: {} },
    logos: {},
    overlays: { relative: settings },
    leaderboardClassStep: 1,
    scene: null,
    ...patch,
  });

function setup() {
  const startTelemetry = vi.fn();
  const bridge = new BrowserBridge({ startTelemetry });
  return { bridge, api: bridge.api(), startTelemetry };
}

describe("BrowserBridge", () => {
  it("answers reads once the snapshot arrives", async () => {
    const { bridge, api } = setup();
    const pending = api.overlays.get("relative");
    bridge.handle("frame", '{"seq":1}');
    bridge.handle("snapshot", snapshot());
    expect(await pending).toEqual(settings);
    expect(await api.overlays.get("fuel")).toBeNull();
    expect(await api.appSettings.get()).toEqual(DEFAULT_APP_SETTINGS);
    expect(await api.leaderboardClass.get()).toBe(1);
    expect(await api.logos.get()).toEqual({});
    expect((await api.theme.getActive()).theme.id).toBe("dark");
  });

  it("is never in edit mode, and turns writes and reports into nothing", async () => {
    const { api } = setup();
    expect(await api.getEditMode()).toBe(false);
    expect(() => api.resizeBy(10, 10)).not.toThrow();
    expect(() => api.reportContentFitSize({ width: 1, height: 1 })).not.toThrow();
    expect(() => api.reportTableMetrics({ chPx: 8, cellPadPx: 6 })).not.toThrow();
    expect(() => api.hotkeys.setPageState(true, null)).not.toThrow();
    await expect(api.overlays.update("relative", { enabled: false })).rejects.toThrow(
      "Not available in a browser source",
    );
    await expect(api.appSettings.update({})).rejects.toThrow();
    expect(api.onTwitchChat(() => undefined)).toBeTypeOf("function");
  });

  it("passes each change to the listeners", () => {
    const { bridge, api } = setup();
    bridge.handle("snapshot", snapshot());
    const onApp = vi.fn();
    const onOverlay = vi.fn();
    const onRemoved = vi.fn();
    const onStep = vi.fn();
    const onTheme = vi.fn();
    const onLogos = vi.fn();
    api.appSettings.onChanged(onApp);
    api.overlays.onChanged(onOverlay);
    api.overlays.onRemoved(onRemoved);
    api.leaderboardClass.onChanged(onStep);
    api.theme.onChanged(onTheme);
    const off = api.logos.onChanged(onLogos);
    bridge.handle("app", JSON.stringify(DEFAULT_APP_SETTINGS));
    bridge.handle(
      "overlay",
      JSON.stringify({ id: "relative", settings: { ...settings, enabled: false } }),
    );
    bridge.handle("removed", JSON.stringify({ id: "relative" }));
    bridge.handle("class-step", JSON.stringify({ step: 4 }));
    bridge.handle("theme", JSON.stringify({ theme: { id: "light" }, typography: {} }));
    off();
    bridge.handle("logos", JSON.stringify({ bmw: "data:" }));
    expect(onApp).toHaveBeenCalledWith(DEFAULT_APP_SETTINGS);
    expect(onOverlay).toHaveBeenCalledWith("relative", { ...settings, enabled: false });
    expect(onRemoved).toHaveBeenCalledWith("relative");
    expect(onStep).toHaveBeenCalledWith(4);
    expect(onTheme).toHaveBeenCalledTimes(1);
    expect(onLogos).not.toHaveBeenCalled();
  });

  it("follows the driver tags: empty without them, then each update", async () => {
    const { bridge, api } = setup();
    bridge.handle("snapshot", snapshot());
    expect(await api.driverTags.getMap()).toEqual({ tags: {}, ids: {}, names: {} });
    const onTags = vi.fn();
    api.driverTags.onMapChanged(onTags);
    const map = {
      tags: { rival: { name: "Rival", colour: "#9333ea" } },
      ids: { "42": "rival" },
      names: {},
    };
    bridge.handle("driver-tags", JSON.stringify(map));
    bridge.handle("driver-tags", JSON.stringify({ tags: 1 }));
    expect(onTags).toHaveBeenCalledTimes(1);
    expect(await api.driverTags.getMap()).toEqual(map);
    await expect(api.driverTags.get()).rejects.toThrow();
  });

  it("follows the engineer's message", async () => {
    const { bridge, api } = setup();
    bridge.handle("snapshot", snapshot({ engineerMessage: { id: 2, text: "Push" } }));
    expect(await api.engineerMessage.get()).toEqual({ id: 2, text: "Push" });
    const seen = vi.fn();
    api.engineerMessage.onChanged(seen);
    bridge.handle("engineer-message", JSON.stringify({ message: { id: 3, text: "Box" } }));
    bridge.handle("engineer-message", JSON.stringify({ message: null }));
    bridge.handle("engineer-message", JSON.stringify({ message: { id: "x" } }));
    expect(seen.mock.calls).toEqual([[{ id: 3, text: "Box" }], [null], [null]]);
    expect(await api.engineerMessage.get()).toBeNull();
  });

  it("drops malformed events", () => {
    const { bridge, api } = setup();
    bridge.handle("snapshot", "{nope");
    bridge.handle("snapshot", JSON.stringify({ app: 1 }));
    bridge.handle("snapshot", snapshot());
    const onStep = vi.fn();
    api.leaderboardClass.onChanged(onStep);
    bridge.handle("class-step", JSON.stringify({ step: "x" }));
    bridge.handle("overlay", JSON.stringify({ id: 3 }));
    bridge.handle("unknown", "{}");
    expect(onStep).not.toHaveBeenCalled();
  });

  it("starts telemetry once and hands it every frame", () => {
    const { bridge, api, startTelemetry } = setup();
    bridge.handle("snapshot", snapshot());
    const frames = vi.fn();
    bridge.onFrame(frames);
    api.subscribeTelemetry(30);
    api.subscribeTelemetry(60);
    expect(startTelemetry).toHaveBeenCalledTimes(1);
    bridge.handle("frame", '{"seq":5,"status":"live"}');
    bridge.handle("frame", '{"status":"live"}');
    expect(frames).toHaveBeenCalledTimes(1);
    expect(frames).toHaveBeenCalledWith({ seq: 5, status: "live" });
  });

  it("follows the scene, and replays a fresh snapshot after a reconnect as changes", () => {
    const { bridge, api } = setup();
    const scene = { id: "stream", width: 1920, height: 1080, items: [] };
    const onScene = vi.fn();
    bridge.onScene(onScene);
    bridge.handle("snapshot", snapshot({ scene }));
    expect(bridge.scene).toEqual(scene);
    expect(onScene).toHaveBeenCalledWith(scene);
    const onOverlay = vi.fn();
    api.overlays.onChanged(onOverlay);
    const next = {
      ...scene,
      items: [{ instanceId: "inputs", x: 0, y: 0, w: 10, h: 10, scale: 1 }],
    };
    bridge.handle("scene", JSON.stringify({ scene: next, overlays: { inputs: settings } }));
    expect(onScene).toHaveBeenLastCalledWith(next);
    expect(onOverlay).toHaveBeenCalledWith("inputs", settings);
    bridge.handle("snapshot", snapshot({ scene, leaderboardClassStep: 2 }));
    expect(onScene).toHaveBeenLastCalledWith(scene);
  });
});

describe("browser page helpers", () => {
  it("builds the stream URL and the outline reply", () => {
    expect(eventsUrl({ kind: "overlay", id: "relative:2" })).toBe("/events?overlay=relative%3A2");
    expect(eventsUrl({ kind: "scene", id: "stream" })).toBe("/events?scene=stream");
    expect(outlineReplyFor(3, null)).toEqual({
      type: "trackOutline",
      requestId: 3,
      outline: null,
      corners: null,
    });
    expect(outlineReplyFor("a", { outline: { points: [] }, corners: [] })).toMatchObject({
      requestId: "a",
      outline: { points: [] },
      corners: [],
    });
  });

  it("fits a scene to the viewport and lays out scaled overlays at their own size", () => {
    expect(sceneFit({ width: 1920, height: 1080 }, 1920, 1080)).toBe(1);
    expect(sceneFit({ width: 1920, height: 1080 }, 960, 1080)).toBe(0.5);
    expect(
      placementStyle({ instanceId: "r", x: 10, y: 20, w: 300, h: 150, scale: 0.75 }),
    ).toMatchObject({
      left: 10,
      top: 20,
      width: 400,
      height: 200,
      transform: "scale(0.75)",
    });
    expect(
      placementStyle({ instanceId: "r", x: 0, y: 0, w: 300, h: 150, scale: 1 }).transform,
    ).toBeUndefined();
  });
});
