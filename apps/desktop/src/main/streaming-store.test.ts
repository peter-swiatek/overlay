import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STREAMING_CONFIG, MAX_SCENES } from "../shared/streaming-types";
import {
  StreamingStore,
  isStreamableInstance,
  nextSceneId,
  sanitizePlacement,
  sanitizeStreaming,
} from "./streaming-store";

const dirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "streaming-"));
  dirs.push(dir);
  return join(dir, "streaming.json");
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const scene = { width: 1920, height: 1080 };

describe("sanitizeStreaming", () => {
  it("falls back to the defaults (server off) for missing or foreign files", () => {
    expect(sanitizeStreaming(undefined)).toEqual(DEFAULT_STREAMING_CONFIG);
    expect(sanitizeStreaming({ version: 2, enabled: true })).toEqual(DEFAULT_STREAMING_CONFIG);
    expect(DEFAULT_STREAMING_CONFIG.enabled).toBe(false);
    expect(DEFAULT_STREAMING_CONFIG.port).toBe(7300);
    expect(DEFAULT_STREAMING_CONFIG.allowLan).toBe(false);
    expect(DEFAULT_STREAMING_CONFIG.scenes.map((s) => s.name)).toEqual(["Stream scene"]);
  });

  it("keeps good values and replaces bad ones", () => {
    const config = sanitizeStreaming({
      version: 1,
      enabled: true,
      port: 80,
      allowLan: "yes",
      scenes: [
        { id: "stream", name: "  Main  ", width: 1280, height: 720, followLayout: true, items: [] },
        { id: "stream", name: "Duplicate" },
        { id: "Bad Id!", name: "x" },
        { id: "scene-2", name: "", width: 99999, height: "x" },
      ],
    });
    expect(config.enabled).toBe(true);
    expect(config.port).toBe(7300);
    expect(config.allowLan).toBe(false);
    expect(config.scenes).toEqual([
      { id: "stream", name: "Main", width: 1280, height: 720, followLayout: true, items: [] },
      { id: "scene-2", name: "scene-2", width: 1920, height: 1080, followLayout: false, items: [] },
    ]);
  });

  it("drops bad, excluded and duplicate placements and keeps the rest inside the scene", () => {
    const config = sanitizeStreaming({
      version: 1,
      scenes: [
        {
          id: "stream",
          name: "S",
          width: 1920,
          height: 1080,
          items: [
            { instanceId: "relative", x: 1900, y: -20, w: 500, h: 10 },
            { instanceId: "relative", x: 0, y: 0, w: 100, h: 100 },
            { instanceId: "twitch-chat", x: 0, y: 0, w: 100, h: 100 },
            { instanceId: "webview:2", x: 0, y: 0, w: 100, h: 100 },
            { instanceId: "inputs:2", x: "1", y: 0, w: 100, h: 100 },
            { instanceId: "inputs:2", x: 10.4, y: 20.6, w: 300, h: 90 },
          ],
        },
      ],
    });
    expect(config.scenes[0]?.items).toEqual([
      { instanceId: "relative", x: 1420, y: 0, w: 500, h: 40 },
      { instanceId: "inputs:2", x: 10, y: 21, w: 300, h: 90 },
    ]);
  });

  it("always keeps one scene and at most MAX_SCENES", () => {
    expect(sanitizeStreaming({ version: 1, scenes: [] }).scenes).toHaveLength(1);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, name: `S${i}` }));
    expect(sanitizeStreaming({ version: 1, scenes: many }).scenes).toHaveLength(MAX_SCENES);
  });
});

describe("placements", () => {
  it("accepts real overlay instances only, never Twitch Chat or the Webview", () => {
    expect(isStreamableInstance("relative")).toBe(true);
    expect(isStreamableInstance("relative:3")).toBe(true);
    expect(isStreamableInstance("relative:1")).toBe(false);
    expect(isStreamableInstance("twitch-chat")).toBe(false);
    expect(isStreamableInstance("webview")).toBe(false);
    expect(isStreamableInstance("../etc")).toBe(false);
  });

  it("shrinks a box larger than the scene to fit", () => {
    expect(
      sanitizePlacement({ instanceId: "leaderboard", x: 5, y: 5, w: 4000, h: 3000 }, scene),
    ).toEqual({ instanceId: "leaderboard", x: 0, y: 0, w: 1920, h: 1080 });
  });

  it("numbers new scenes after the taken ids", () => {
    expect(nextSceneId([{ id: "stream" }])).toBe("scene-2");
    expect(nextSceneId([{ id: "stream" }, { id: "scene-2" }])).toBe("scene-3");
  });
});

describe("StreamingStore", () => {
  it("saves changes and tells listeners, once per real change", () => {
    const file = tempFile();
    const store = new StreamingStore(file);
    const listener = vi.fn();
    store.onChange(listener);
    store.setEnabled(true);
    store.setEnabled(true);
    store.setPort(8080);
    store.setPort(80);
    store.setAllowLan(true);
    expect(listener).toHaveBeenCalledTimes(3);
    const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    expect(saved).toMatchObject({ version: 1, enabled: true, port: 8080, allowLan: true });
    expect(new StreamingStore(file).load()).toEqual(store.load());
  });

  it("adds, renames, resizes and deletes scenes, keeping the last one", () => {
    const store = new StreamingStore(tempFile());
    const id = store.addScene();
    expect(id).toBe("scene-2");
    store.renameScene(id, "  Race  cam ");
    store.renameScene(id, "   ");
    store.setSceneItems("stream", [{ instanceId: "relative", x: 1500, y: 900, w: 400, h: 150 }]);
    store.setSceneSize("stream", 1280, 720);
    store.setSceneFollow(id, true);
    const config = store.load();
    expect(config.scenes.map((s) => s.name)).toEqual(["Stream scene", "Race cam"]);
    expect(config.scenes[0]).toMatchObject({ width: 1280, height: 720 });
    expect(config.scenes[0]?.items).toEqual([
      { instanceId: "relative", x: 880, y: 570, w: 400, h: 150 },
    ]);
    expect(config.scenes[1]?.followLayout).toBe(true);
    store.removeScene("stream");
    expect(store.removeScene(id).scenes.map((s) => s.id)).toEqual([id]);
  });

  it("forgets a removed overlay instance in every scene", () => {
    const store = new StreamingStore(tempFile());
    store.setSceneItems("stream", [
      { instanceId: "relative:2", x: 0, y: 0, w: 100, h: 100 },
      { instanceId: "inputs", x: 0, y: 0, w: 100, h: 100 },
    ]);
    store.forgetInstance("relative:2");
    expect(store.load().scenes[0]?.items.map((i) => i.instanceId)).toEqual(["inputs"]);
  });

  it("reads a damaged file as the defaults", () => {
    const file = tempFile();
    writeFileSync(file, "{not json", "utf8");
    expect(new StreamingStore(file).load()).toEqual(DEFAULT_STREAMING_CONFIG);
  });
});
