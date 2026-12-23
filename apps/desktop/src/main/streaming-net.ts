import type { NetworkInterfaceInfo } from "node:os";
import type { Bounds } from "../shared/types";
import type { ResolvedPlacement, StreamScene } from "../shared/streaming-types";

export const LOOPBACK_HOST = "127.0.0.1";
export const ANY_HOST = "0.0.0.0";

/** The address the server listens on: loopback only, or every interface for other PCs. */
export function bindHost(allowLan: boolean): string {
  return allowLan ? ANY_HOST : LOOPBACK_HOST;
}

/** This PC's IPv4 addresses other PCs can reach: non-internal, sorted, no duplicates. */
export function lanAddresses(
  interfaces: NodeJS.Dict<readonly Pick<NetworkInterfaceInfo, "family" | "internal" | "address">[]>,
): string[] {
  const found = new Set<string>();
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      // Node 18.0-18.3 reported the family as a number.
      const v4 = info.family === "IPv4" || (info.family as unknown) === 4;
      if (v4 && !info.internal && !info.address.startsWith("169.254.")) found.add(info.address);
    }
  }
  return [...found].sort();
}

/** Host names a request may carry: loopback names, plus the LAN addresses when they may connect. */
export function allowedHostNames(allowLan: boolean, lan: readonly string[]): string[] {
  const names = ["localhost", "127.0.0.1", "[::1]"];
  return allowLan ? [...names, ...lan] : names;
}

/**
 * The Host header check that stops DNS rebinding: a page on another site that resolves its own
 * name to this PC still sends its own name as Host. Only our names, on our port, pass.
 */
export function isAllowedHost(
  host: string | undefined,
  port: number,
  allowed: readonly string[],
): boolean {
  if (host === undefined) return false;
  const match = /^(\[[0-9a-f:.]+\]|[^:[\]]+)(?::(\d{1,5}))?$/i.exec(host.trim());
  if (!match) return false;
  const name = (match[1] ?? "").toLowerCase();
  const portText = match[2];
  if (portText !== undefined && Number(portText) !== port) return false;
  return allowed.includes(name);
}

/**
 * "Follow my in-sim layout": the enabled overlays' window bounds, mapped from the primary
 * display onto the scene. Windows wholly off the primary display are left out; the rest are
 * clipped to the scene. Each keeps its window size before scaling (see ResolvedPlacement.scale).
 */
export function followLayoutPlacements(
  windows: readonly { instanceId: string; bounds: Bounds }[],
  display: Bounds,
  scene: Pick<StreamScene, "width" | "height">,
): ResolvedPlacement[] {
  if (display.width <= 0 || display.height <= 0) return [];
  const sx = scene.width / display.width;
  const sy = scene.height / display.height;
  // One scale for the content, so it is never stretched; the box still follows both axes.
  const scale = Math.min(sx, sy);
  const items: ResolvedPlacement[] = [];
  for (const { instanceId, bounds } of windows) {
    const right = bounds.x + bounds.width;
    const bottom = bounds.y + bounds.height;
    if (
      right <= display.x ||
      bottom <= display.y ||
      bounds.x >= display.x + display.width ||
      bounds.y >= display.y + display.height
    ) {
      continue;
    }
    const x = Math.round((bounds.x - display.x) * sx);
    const y = Math.round((bounds.y - display.y) * sy);
    items.push({
      instanceId,
      x,
      y,
      w: Math.max(1, Math.round(bounds.width * scale)),
      h: Math.max(1, Math.round(bounds.height * scale)),
      scale,
    });
  }
  return items;
}
