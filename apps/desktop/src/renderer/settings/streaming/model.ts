import {
  MAX_SCENE_ITEMS,
  MAX_STREAMING_PORT,
  MIN_PLACEMENT_SIZE,
  MIN_STREAMING_PORT,
  overlayPath,
  serverUrl,
  type ScenePlacement,
  type StreamingOverlay,
  type StreamingServerStatus,
  type StreamingView,
} from "../../../shared/streaming-types";

/** The host the page's links use: OBS normally runs on this PC. */
export const LOCAL_HOST = "localhost";

export type StatusTone = "ok" | "idle" | "error";

/** The status line next to the port. */
export function statusLine(status: StreamingServerStatus): { text: string; tone: StatusTone } {
  switch (status.state) {
    case "off":
      return { text: "Off", tone: "idle" };
    case "starting":
      return { text: "Starting…", tone: "idle" };
    case "running":
      return { text: `Running at ${serverUrl(LOCAL_HOST, status.port)}`, tone: "ok" };
    case "error":
      return {
        text:
          status.code === "port-in-use"
            ? `Port ${status.port} is in use by another app. Pick another port.`
            : `Couldn't start: ${status.message}`,
        tone: "error",
      };
  }
}

/** The port the links use: the running one, else the configured one. */
export function linkPort(view: Pick<StreamingView, "config" | "status">): number {
  return view.status.state === "running" ? view.status.port : view.config.port;
}

export type PortDraft = { ok: true; port: number } | { ok: false; error: string };

export function parsePortDraft(text: string): PortDraft {
  const trimmed = text.trim();
  const port = /^\d{1,5}$/.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isInteger(port) || port < MIN_STREAMING_PORT || port > MAX_STREAMING_PORT) {
    return { ok: false, error: `Use a port from ${MIN_STREAMING_PORT} to ${MAX_STREAMING_PORT}` };
  }
  return { ok: true, port };
}

/** A whole number from a size field, or null. */
export function parseSizeDraft(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,5}$/.test(trimmed) ? Number(trimmed) : null;
}

/** The single overlay rows: the first scene's overlays unless all are asked for (or it has none). */
export function singleOverlayRows(
  overlays: readonly StreamingOverlay[],
  sceneIds: readonly string[],
  showAll: boolean,
): { rows: StreamingOverlay[]; filtered: boolean } {
  if (showAll || sceneIds.length === 0) return { rows: [...overlays], filtered: false };
  const rows = overlays.filter((o) => sceneIds.includes(o.instanceId));
  return rows.length === 0 ? { rows: [...overlays], filtered: false } : { rows, filtered: true };
}

export function overlayUrl(port: number, instanceId: string, host = LOCAL_HOST): string {
  return serverUrl(host, port, overlayPath(instanceId));
}

// --- scene editor ------------------------------------------------------------------------------

export interface SceneSize {
  width: number;
  height: number;
}

/** Canvas scale that fits the scene into `maxWidth` x `maxHeight` CSS px. */
export function canvasScale(scene: SceneSize, maxWidth: number, maxHeight: number): number {
  return Math.min(maxWidth / scene.width, maxHeight / scene.height);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Moves a box by (dx, dy) scene px, kept inside the scene. */
export function moveItem(
  item: ScenePlacement,
  dx: number,
  dy: number,
  scene: SceneSize,
): ScenePlacement {
  return {
    ...item,
    x: Math.round(clamp(item.x + dx, 0, scene.width - item.w)),
    y: Math.round(clamp(item.y + dy, 0, scene.height - item.h)),
  };
}

/** Which edges a resize handle moves. */
export type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_HANDLES: readonly ResizeHandle[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/**
 * Resizes a box by dragging `handle` (dx, dy) scene px: the opposite edges stay put, the box
 * stays inside the scene and never gets smaller than MIN_PLACEMENT_SIZE.
 */
export function resizeItem(
  item: ScenePlacement,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  scene: SceneSize,
): ScenePlacement {
  let left = item.x;
  let top = item.y;
  let right = item.x + item.w;
  let bottom = item.y + item.h;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN_PLACEMENT_SIZE);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN_PLACEMENT_SIZE, scene.width);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN_PLACEMENT_SIZE);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN_PLACEMENT_SIZE, scene.height);
  return {
    ...item,
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(right - left),
    h: Math.round(bottom - top),
  };
}

/** How far each newly added box sits from the previous one, so they do not stack exactly. */
export const ADD_OFFSET = 32;

/**
 * Adds an overlay at its own size (shrunk to fit the scene), down and right of the last box
 * added. Returns the items unchanged when it is already placed or the scene is full.
 */
export function addItem(
  items: readonly ScenePlacement[],
  overlay: Pick<StreamingOverlay, "instanceId" | "width" | "height">,
  scene: SceneSize,
): ScenePlacement[] {
  if (items.some((i) => i.instanceId === overlay.instanceId) || items.length >= MAX_SCENE_ITEMS) {
    return [...items];
  }
  const fit = Math.min(1, scene.width / overlay.width, scene.height / overlay.height);
  const w = Math.max(MIN_PLACEMENT_SIZE, Math.round(overlay.width * fit));
  const h = Math.max(MIN_PLACEMENT_SIZE, Math.round(overlay.height * fit));
  const step = (items.length % 10) * ADD_OFFSET + ADD_OFFSET;
  const placed = moveItem({ instanceId: overlay.instanceId, x: 0, y: 0, w, h }, step, step, scene);
  return [...items, placed];
}

export function removeItem(items: readonly ScenePlacement[], instanceId: string): ScenePlacement[] {
  return items.filter((i) => i.instanceId !== instanceId);
}

/** Replaces one box. */
export function replaceItem(
  items: readonly ScenePlacement[],
  next: ScenePlacement,
): ScenePlacement[] {
  return items.map((i) => (i.instanceId === next.instanceId ? next : i));
}
