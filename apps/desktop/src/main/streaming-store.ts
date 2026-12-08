import { parseInstanceId } from "@overlay/overlays/instances";
import {
  DEFAULT_SCENE_SIZE,
  DEFAULT_STREAMING_CONFIG,
  MAX_SCENE_HEIGHT,
  MAX_SCENE_ITEMS,
  MAX_SCENE_NAME,
  MAX_SCENE_WIDTH,
  MAX_SCENES,
  MIN_PLACEMENT_SIZE,
  MIN_SCENE_HEIGHT,
  MIN_SCENE_WIDTH,
  isInstanceIdShape,
  isSceneIdShape,
  isStreamedOverlay,
  isValidPort,
  type ScenePlacement,
  type StreamScene,
  type StreamingConfig,
} from "../shared/streaming-types";
import { readJsonFile, writeJsonFileAtomic } from "./json-file";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** An overlay instance that may be placed in a scene (not Twitch Chat or the Webview). */
export function isStreamableInstance(value: unknown): value is string {
  if (!isInstanceIdShape(value)) return false;
  const ref = parseInstanceId(value);
  return ref !== null && isStreamedOverlay(ref.overlayId);
}

export function sanitizeSceneName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const name = raw.replace(/\s+/g, " ").trim().slice(0, MAX_SCENE_NAME);
  return name === "" ? undefined : name;
}

/** A scene size, rounded and kept within the limits; undefined when not a number pair. */
export function sanitizeSceneSize(
  width: unknown,
  height: unknown,
): { width: number; height: number } | undefined {
  const w = finite(width);
  const h = finite(height);
  if (w === undefined || h === undefined) return undefined;
  return {
    width: clamp(Math.round(w), MIN_SCENE_WIDTH, MAX_SCENE_WIDTH),
    height: clamp(Math.round(h), MIN_SCENE_HEIGHT, MAX_SCENE_HEIGHT),
  };
}

/** A placement kept inside the scene and no smaller than MIN_PLACEMENT_SIZE; undefined when malformed. */
export function sanitizePlacement(
  raw: unknown,
  scene: { width: number; height: number },
): ScenePlacement | undefined {
  if (!isRecord(raw) || !isStreamableInstance(raw["instanceId"])) return undefined;
  const x = finite(raw["x"]);
  const y = finite(raw["y"]);
  const w = finite(raw["w"]);
  const h = finite(raw["h"]);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  const width = clamp(Math.round(w), MIN_PLACEMENT_SIZE, scene.width);
  const height = clamp(Math.round(h), MIN_PLACEMENT_SIZE, scene.height);
  return {
    instanceId: raw["instanceId"],
    x: clamp(Math.round(x), 0, scene.width - width),
    y: clamp(Math.round(y), 0, scene.height - height),
    w: width,
    h: height,
  };
}

/** Placements: bad ones dropped, one per instance (the first wins), at most MAX_SCENE_ITEMS. */
export function sanitizePlacements(
  raw: unknown,
  scene: { width: number; height: number },
): ScenePlacement[] {
  if (!Array.isArray(raw)) return [];
  const items: ScenePlacement[] = [];
  for (const entry of raw as unknown[]) {
    const item = sanitizePlacement(entry, scene);
    if (!item || items.some((i) => i.instanceId === item.instanceId)) continue;
    items.push(item);
    if (items.length >= MAX_SCENE_ITEMS) break;
  }
  return items;
}

function sanitizeScene(raw: unknown): StreamScene | undefined {
  if (!isRecord(raw) || !isSceneIdShape(raw["id"])) return undefined;
  const name = sanitizeSceneName(raw["name"]);
  const size = sanitizeSceneSize(raw["width"], raw["height"]) ?? { ...DEFAULT_SCENE_SIZE };
  return {
    id: raw["id"],
    name: name ?? raw["id"],
    ...size,
    followLayout: raw["followLayout"] === true,
    items: sanitizePlacements(raw["items"], size),
  };
}

/**
 * Reads a stored file: missing or unreadable means the defaults (server off); otherwise each bad
 * value falls back to its default and each bad scene or placement is dropped. There is always at
 * least one scene.
 */
export function sanitizeStreaming(raw: unknown): StreamingConfig {
  const defaults = structuredClone(DEFAULT_STREAMING_CONFIG);
  if (!isRecord(raw) || raw["version"] !== 1) return defaults;
  const scenes: StreamScene[] = [];
  if (Array.isArray(raw["scenes"])) {
    for (const entry of raw["scenes"] as unknown[]) {
      const scene = sanitizeScene(entry);
      if (!scene || scenes.some((s) => s.id === scene.id)) continue;
      scenes.push(scene);
      if (scenes.length >= MAX_SCENES) break;
    }
  }
  return {
    version: 1,
    enabled: typeof raw["enabled"] === "boolean" ? raw["enabled"] : defaults.enabled,
    port: isValidPort(raw["port"]) ? raw["port"] : defaults.port,
    allowLan: typeof raw["allowLan"] === "boolean" ? raw["allowLan"] : defaults.allowLan,
    scenes: scenes.length > 0 ? scenes : defaults.scenes,
    engineerMessages:
      typeof raw["engineerMessages"] === "boolean"
        ? raw["engineerMessages"]
        : defaults.engineerMessages,
  };
}

/** The first free `scene-<n>` id. */
export function nextSceneId(scenes: readonly { id: string }[]): string {
  for (let n = 2; ; n++) {
    const id = `scene-${n}`;
    if (!scenes.some((s) => s.id === id)) return id;
  }
}

/** `streaming.json` in userData: the server switch, port, network choice and the scenes. */
export class StreamingStore {
  private current: StreamingConfig = structuredClone(DEFAULT_STREAMING_CONFIG);
  private loaded = false;
  private readonly listeners = new Set<(config: StreamingConfig) => void>();

  constructor(private readonly file: string) {}

  load(): StreamingConfig {
    if (!this.loaded) {
      this.current = sanitizeStreaming(readJsonFile(this.file));
      this.loaded = true;
    }
    return this.current;
  }

  setEnabled(on: unknown): StreamingConfig {
    if (typeof on !== "boolean") return this.load();
    return this.commit({ ...this.load(), enabled: on });
  }

  setPort(port: unknown): StreamingConfig {
    if (!isValidPort(port)) return this.load();
    return this.commit({ ...this.load(), port });
  }

  setAllowLan(on: unknown): StreamingConfig {
    if (typeof on !== "boolean") return this.load();
    return this.commit({ ...this.load(), allowLan: on });
  }

  /** The Engineer page's messages to the driver. */
  setEngineerMessages(on: unknown): StreamingConfig {
    if (typeof on !== "boolean") return this.load();
    return this.commit({ ...this.load(), engineerMessages: on });
  }

  /** Adds an empty 1920x1080 scene; returns its id (undefined at MAX_SCENES). */
  addScene(name?: unknown): string | undefined {
    const config = this.load();
    if (config.scenes.length >= MAX_SCENES) return undefined;
    const id = nextSceneId(config.scenes);
    const scene: StreamScene = {
      id,
      name: sanitizeSceneName(name) ?? `Scene ${config.scenes.length + 1}`,
      ...DEFAULT_SCENE_SIZE,
      followLayout: false,
      items: [],
    };
    this.commit({ ...config, scenes: [...config.scenes, scene] });
    return id;
  }

  renameScene(id: unknown, name: unknown): StreamingConfig {
    const clean = sanitizeSceneName(name);
    if (clean === undefined) return this.load();
    return this.updateScene(id, (s) => ({ ...s, name: clean }));
  }

  /** Deletes a scene; the last one stays. */
  removeScene(id: unknown): StreamingConfig {
    const config = this.load();
    if (config.scenes.length <= 1 || !config.scenes.some((s) => s.id === id)) return config;
    return this.commit({ ...config, scenes: config.scenes.filter((s) => s.id !== id) });
  }

  /** Resizes a scene; placements are kept inside it. */
  setSceneSize(id: unknown, width: unknown, height: unknown): StreamingConfig {
    const size = sanitizeSceneSize(width, height);
    if (!size) return this.load();
    return this.updateScene(id, (s) => ({
      ...s,
      ...size,
      items: sanitizePlacements(s.items, size),
    }));
  }

  setSceneFollow(id: unknown, on: unknown): StreamingConfig {
    if (typeof on !== "boolean") return this.load();
    return this.updateScene(id, (s) => ({ ...s, followLayout: on }));
  }

  /** Replaces a scene's placements (the scene editor's Save). */
  setSceneItems(id: unknown, items: unknown): StreamingConfig {
    if (!Array.isArray(items)) return this.load();
    return this.updateScene(id, (s) => ({ ...s, items: sanitizePlacements(items, s) }));
  }

  /** An overlay instance was removed: it leaves every scene. */
  forgetInstance(instanceId: string): StreamingConfig {
    const config = this.load();
    if (!config.scenes.some((s) => s.items.some((i) => i.instanceId === instanceId))) return config;
    return this.commit({
      ...config,
      scenes: config.scenes.map((s) => ({
        ...s,
        items: s.items.filter((i) => i.instanceId !== instanceId),
      })),
    });
  }

  onChange(listener: (config: StreamingConfig) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateScene(id: unknown, change: (scene: StreamScene) => StreamScene): StreamingConfig {
    const config = this.load();
    const at = config.scenes.findIndex((s) => s.id === id);
    const scene = config.scenes[at];
    if (scene === undefined) return config;
    const scenes = [...config.scenes];
    scenes[at] = change(scene);
    return this.commit({ ...config, scenes });
  }

  private commit(next: StreamingConfig): StreamingConfig {
    const before = this.load();
    if (JSON.stringify(next) === JSON.stringify(before)) return before;
    this.current = next;
    try {
      writeJsonFileAtomic(this.file, next);
    } catch (err) {
      console.error("Could not save the streaming settings", err);
    }
    for (const listener of this.listeners) listener(next);
    return next;
  }
}
