/*
 * Streaming (OBS browser sources): a read-only HTTP server in main serves the overlay page to
 * any browser, OBS's Browser Source included. Main pushes the page what an overlay window gets
 * over IPC (settings, theme, logos, telemetry frames) as server-sent events.
 */

import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import type { DriverTagMap } from "@overlay/overlays/driver-tags";
import type { ActiveTheme } from "@overlay/theme/types";
import type { EngineerMessage } from "@overlay/overlays/engineer";
import type { AppSettings } from "./app-settings-types";

export const DEFAULT_STREAMING_PORT = 7300;
export const MIN_STREAMING_PORT = 1024;
export const MAX_STREAMING_PORT = 65535;

export const DEFAULT_SCENE_ID = "stream";
export const DEFAULT_SCENE_NAME = "Stream scene";
export const DEFAULT_SCENE_SIZE = { width: 1920, height: 1080 } as const;
export const MIN_SCENE_WIDTH = 320;
export const MIN_SCENE_HEIGHT = 180;
export const MAX_SCENE_WIDTH = 7680;
export const MAX_SCENE_HEIGHT = 4320;
/** The smallest overlay box in a scene (scene px). */
export const MIN_PLACEMENT_SIZE = 40;
export const MAX_SCENES = 20;
export const MAX_SCENE_ITEMS = 64;
export const MAX_SCENE_NAME = 40;

/** Overlays the Streaming page does not offer: OBS has its own chat and browser sources. */
export const NOT_STREAMED_OVERLAYS: readonly string[] = ["twitch-chat", "webview"];

/** One overlay placed in a scene, in scene pixels. */
export interface ScenePlacement {
  instanceId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StreamScene {
  /** Lowercase letters, digits and dashes; part of the URL (`/scene/<id>`). */
  id: string;
  name: string;
  width: number;
  height: number;
  /** Show the active in-sim layout's overlays instead of `items`. */
  followLayout: boolean;
  items: ScenePlacement[];
}

/** `streaming.json` in userData. */
export interface StreamingConfig {
  version: 1;
  /** Run the server. Off by default. */
  enabled: boolean;
  port: number;
  /** Bind 0.0.0.0 (other PCs on the network) instead of 127.0.0.1. */
  allowLan: boolean;
  scenes: StreamScene[];
  /**
   * The Engineer page may send the driver short messages (POST /engineer/message). On by default;
   * absent in files saved before it.
   */
  engineerMessages: boolean;
}

export const DEFAULT_STREAMING_CONFIG: StreamingConfig = {
  version: 1,
  enabled: false,
  port: DEFAULT_STREAMING_PORT,
  allowLan: false,
  scenes: [
    {
      id: DEFAULT_SCENE_ID,
      name: DEFAULT_SCENE_NAME,
      width: DEFAULT_SCENE_SIZE.width,
      height: DEFAULT_SCENE_SIZE.height,
      followLayout: false,
      items: [],
    },
  ],
  engineerMessages: true,
};

export type StreamingServerStatus =
  | { state: "off" }
  | { state: "starting"; port: number }
  | { state: "running"; port: number }
  | { state: "error"; port: number; code: "port-in-use" | "no-access" | "other"; message: string };

/** An overlay instance the page lists: its title and current on-screen size (DIPs). */
export interface StreamingOverlay {
  instanceId: string;
  title: string;
  width: number;
  height: number;
}

/** What the Streaming page shows. */
export interface StreamingView {
  config: StreamingConfig;
  status: StreamingServerStatus;
  /** This PC's IPv4 addresses on the network (shown while "Allow other PCs" is on). */
  lanAddresses: string[];
  overlays: StreamingOverlay[];
  /** What each scene draws now, by scene id (a following scene shows the in-sim layout). */
  previews: Record<string, ResolvedPlacement[]>;
  /** The Engineer message overlay is switched on (it shows the messages on the driver's screen). */
  engineerOverlayOn: boolean;
}

/** A scene with "follow my in-sim layout" resolved: the overlays to draw, where, and how big. */
export interface ResolvedPlacement extends ScenePlacement {
  /**
   * The overlay is laid out at w/scale x h/scale and drawn scaled by `scale`, so a mapped
   * in-sim window looks the same as on screen. 1 for placements made in the scene editor.
   */
  scale: number;
}

export interface ResolvedScene {
  id: string;
  width: number;
  height: number;
  items: ResolvedPlacement[];
}

/** The first event on a browser page's stream: everything its overlays read at start. */
export interface StreamSnapshot {
  app: AppSettings;
  theme: ActiveTheme;
  logos: Record<string, string>;
  /** The driver tag lookup (absent: no tags). */
  driverTags?: DriverTagMap;
  overlays: Record<string, OverlayInstanceSettings>;
  leaderboardClassStep: number;
  /** For a scene page; null on a single overlay page. */
  scene: ResolvedScene | null;
  /** The engineer's message showing now (absent in older apps: none). */
  engineerMessage?: EngineerMessage | null;
}

/**
 * Server-sent events, by `event:` name. Each `data:` line holds the JSON of the payload.
 * - snapshot: StreamSnapshot
 * - frame: a TelemetryFrame
 * - app: AppSettings; theme: ActiveTheme; logos: Record<string, string>
 * - driver-tags: DriverTagMap
 * - overlay: { id, settings }; removed: { id }
 * - class-step: { step }
 * - scene: { scene: ResolvedScene, overlays: Record<string, OverlayInstanceSettings> }
 * - engineer-message: { message: EngineerMessage | null }
 * - engineer: an EngineerSnapshot (Engineer pages only; not an overlay page event)
 */
export type StreamEventName =
  | "snapshot"
  | "frame"
  | "app"
  | "theme"
  | "logos"
  | "overlay"
  | "removed"
  | "class-step"
  | "scene"
  | "driver-tags"
  | "engineer-message"
  | "engineer";

export const STREAM_EVENT_NAMES: readonly StreamEventName[] = [
  "snapshot",
  "frame",
  "app",
  "theme",
  "logos",
  "overlay",
  "removed",
  "class-step",
  "scene",
  "driver-tags",
  "engineer-message",
];

/** The SSE endpoint and the track outline endpoint. */
export const EVENTS_PATH = "/events";
export const OUTLINE_PATH = "/track-outline";

/** The Engineer page, its snapshot stream and its one write endpoint (see main/engineer-gate.ts). */
export const ENGINEER_PATH = "/engineer";
export const ENGINEER_EVENTS_PATH = "/engineer/events";
export const ENGINEER_MESSAGE_PATH = "/engineer/message";

const INSTANCE_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}(?::\d{1,2})?$/;
const SCENE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Shape check only; the manifest list decides whether the overlay exists. */
export function isInstanceIdShape(value: unknown): value is string {
  return typeof value === "string" && INSTANCE_ID_RE.test(value);
}

export function isSceneIdShape(value: unknown): value is string {
  return typeof value === "string" && SCENE_ID_RE.test(value);
}

export function isValidPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_STREAMING_PORT &&
    value <= MAX_STREAMING_PORT
  );
}

export function isStreamedOverlay(overlayId: string): boolean {
  return !NOT_STREAMED_OVERLAYS.includes(overlayId);
}

export function overlayPath(instanceId: string): string {
  return `/overlay/${instanceId}`;
}

export function scenePath(sceneId: string): string {
  return `/scene/${sceneId}`;
}

/** `http://<host>:<port><path>`; an IPv6 host gets brackets. */
export function serverUrl(host: string, port: number, path = ""): string {
  const h = host.includes(":") ? `[${host}]` : host;
  return `http://${h}:${port}${path}`;
}

/** What a browser page shows, from its path: one overlay, a scene, or neither. */
export type BrowserRoute =
  { kind: "overlay"; id: string } | { kind: "scene"; id: string } | { kind: "none" };

export function routeOf(pathname: string): BrowserRoute {
  const overlay = /^\/overlay\/([^/]+)\/?$/.exec(pathname);
  if (overlay) {
    const id = safeDecode(overlay[1] ?? "");
    if (isInstanceIdShape(id)) return { kind: "overlay", id };
  }
  const scene = /^\/scene\/([^/]+)\/?$/.exec(pathname);
  if (scene) {
    const id = safeDecode(scene[1] ?? "");
    if (isSceneIdShape(id)) return { kind: "scene", id };
  }
  return { kind: "none" };
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
}
