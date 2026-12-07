import { EMPTY_DRIVER_TAG_MAP, type DriverTagMap } from "@overlay/overlays/driver-tags";
import type { ServerResponse } from "node:http";
import type { OverlayInstanceSettings, OverlayManifest } from "@overlay/overlays/contract";
import type { EngineerMessage } from "@overlay/overlays/engineer";
import { instanceTitle, instancesOf, manifestForInstance } from "@overlay/overlays/instances";
import { ENGINEER_MESSAGE_OVERLAY_ID } from "@overlay/overlays/engineer";
import type { TelemetryFrame } from "@overlay/sim-core/types";
import type { ActiveTheme } from "@overlay/theme/types";
import type { AppSettings } from "../shared/app-settings-types";
import {
  isStreamedOverlay,
  type ResolvedScene,
  type StreamSnapshot,
  type StreamingOverlay,
  type StreamingServerStatus,
  type StreamingView,
  type StreamScene,
} from "../shared/streaming-types";
import type { Bounds } from "../shared/types";
import type { Layout } from "./layout";
import { ENGINEER_TAP_HZ, type EngineerFeed } from "./engineer-feed";
import { StreamHub, type StreamFilter } from "./streaming-hub";
import { allowedHostNames, bindHost, followLayoutPlacements } from "./streaming-net";
import { ListenError, type StreamTarget } from "./streaming-server";
import type { StreamingStore } from "./streaming-store";
import type { TelemetryTap } from "./streaming-tap";

/** How often idle streams get a keep-alive comment. */
export const PING_MS = 15_000;
/** Layout and settings changes that come in a burst (a layout switch) are pushed once. */
export const SCENE_REFRESH_MS = 100;

/** The parts of `StreamingServer` the service drives. */
export interface ServerLike {
  start(port: number, host: string): Promise<void>;
  stop(): Promise<void>;
  readonly address: { port: number; host: string } | undefined;
}

export interface StreamingServiceDeps {
  store: Pick<StreamingStore, "load" | "onChange">;
  manifests: readonly OverlayManifest[];
  overlaySettings: {
    getAll(): Record<string, OverlayInstanceSettings>;
    get(id: string): OverlayInstanceSettings | undefined;
  };
  appSettings(): AppSettings;
  theme(): ActiveTheme;
  logos(): Record<string, string>;
  /** The driver tag lookup; absent: no tags on the pages. */
  driverTags?(): DriverTagMap;
  leaderboardClassStep(): number;
  /** The active layout's window bounds (DIPs). */
  layout(): Layout;
  /** The primary display's bounds (DIPs), for "follow my in-sim layout". */
  primaryDisplay(): Bounds;
  /** This PC's LAN IPv4 addresses (see `lanAddresses`). */
  lanAddresses(): string[];
  /** Extra names other PCs may use for this one (its host name), allowed while LAN is on. */
  hostNames(): string[];
  tap: Pick<TelemetryTap, "open" | "close" | "requestOutline">;
  onViewChange(view: StreamingView): void;
  /** The Engineer pages' snapshot streams; absent: no Engineer page. */
  engineer?: EngineerFeed;
  /** The engineer's message showing now, for new overlay pages. */
  engineerMessage?(): EngineerMessage | null;
  setTimer(fn: () => void, ms: number): () => void;
  setRepeating(fn: () => void, ms: number): () => void;
}

/** The overlays a scene or page may show: every instance with settings, minus the ones OBS has. */
export function streamableInstances(
  manifests: readonly OverlayManifest[],
  all: Record<string, OverlayInstanceSettings>,
  developer: boolean,
): { instanceId: string; manifest: OverlayManifest; title: string }[] {
  const out: { instanceId: string; manifest: OverlayManifest; title: string }[] = [];
  const ids = Object.keys(all);
  for (const m of manifests) {
    if (!isStreamedOverlay(m.id) || (m.dev === true && !developer)) continue;
    for (const id of instancesOf(m.id, ids)) {
      out.push({ instanceId: id, manifest: m, title: instanceTitle(m, id, all[id]?.name) });
    }
  }
  return out;
}

/** An overlay's size on screen now, else its default size at its scale. */
export function overlaySizeOf(
  manifest: OverlayManifest,
  settings: OverlayInstanceSettings | undefined,
  stored: { width: number; height: number } | undefined,
): { width: number; height: number } {
  if (stored) return { width: Math.round(stored.width), height: Math.round(stored.height) };
  const pct = settings?.common.scalePct ?? 100;
  return {
    width: Math.round((manifest.defaultSize.width * pct) / 100),
    height: Math.round((manifest.defaultSize.height * pct) / 100),
  };
}

/**
 * Runs the browser-source server as the settings say, and feeds every connected page what an
 * overlay window gets over IPC. Telemetry runs only while at least one page is connected.
 */
export class StreamingService {
  readonly hub = new StreamHub();
  private status: StreamingServerStatus = { state: "off" };
  /** Bumped on every reconcile, so a slow start that was overtaken does not win. */
  private generation = 0;
  private applied: { port: number; host: string } | undefined;
  private scenes = new Map<string, string>();
  private cancelSceneRefresh: (() => void) | undefined;
  private cancelPing: (() => void) | undefined;
  private disposed = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly server: ServerLike,
    private readonly deps: StreamingServiceDeps,
  ) {
    // Telemetry runs while any page, overlay or Engineer, is connected.
    this.hub.onDemand(() => this.syncTap());
    this.deps.engineer?.hub.onDemand(() => this.syncTap());
  }

  /** Starts following the settings; call once. */
  start(): void {
    this.deps.store.onChange(() => {
      void this.reconcile();
      this.refreshScenes();
      this.pushView();
      this.deps.engineer?.refresh();
    });
    this.cancelPing = this.deps.setRepeating(() => {
      this.hub.pingAll();
      this.deps.engineer?.hub.pingAll();
    }, PING_MS);
    void this.reconcile();
  }

  view(): StreamingView {
    const config = this.deps.store.load();
    return {
      config,
      status: this.status,
      lanAddresses: this.deps.lanAddresses(),
      overlays: this.overlays(),
      previews: Object.fromEntries(
        config.scenes.map((s) => [s.id, this.resolveScene(s.id)?.items ?? []]),
      ),
      engineerOverlayOn: this.engineerOverlayOn(),
    };
  }

  /** Stops the server and closes every page (app quit). */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.generation += 1;
    this.cancelPing?.();
    this.cancelSceneRefresh?.();
    this.hub.closeAll();
    this.deps.engineer?.hub.closeAll();
    this.deps.tap.close();
    await this.chain;
    await this.server.stop();
  }

  /** Starts, restarts or stops the server to match the settings (one change at a time). */
  reconcile(): Promise<void> {
    this.chain = this.chain.then(() => this.applyConfig());
    return this.chain;
  }

  private async applyConfig(): Promise<void> {
    if (this.disposed) return;
    const config = this.deps.store.load();
    const want = config.enabled
      ? { port: config.port, host: bindHost(config.allowLan) }
      : undefined;
    const same =
      want !== undefined &&
      this.applied !== undefined &&
      want.port === this.applied.port &&
      want.host === this.applied.host;
    if (same && this.status.state !== "error") return;
    if (want === undefined && this.applied === undefined && this.status.state === "off") return;
    const generation = ++this.generation;
    this.hub.closeAll();
    this.deps.engineer?.hub.closeAll();
    this.applied = want;
    if (want === undefined) {
      await this.server.stop();
      if (generation === this.generation) this.setStatus({ state: "off" });
      return;
    }
    this.setStatus({ state: "starting", port: want.port });
    try {
      await this.server.start(want.port, want.host);
      if (generation !== this.generation) return;
      this.setStatus({ state: "running", port: this.server.address?.port ?? want.port });
    } catch (err) {
      if (generation !== this.generation) return;
      const e = err instanceof ListenError ? err : new ListenError("other", String(err));
      this.setStatus({ state: "error", port: want.port, code: e.code, message: e.message });
    }
  }

  /** Host names the server answers to now. */
  allowedHosts(): string[] {
    const { allowLan } = this.deps.store.load();
    const names = allowedHostNames(allowLan, this.deps.lanAddresses());
    return allowLan ? [...names, ...this.deps.hostNames().map((n) => n.toLowerCase())] : names;
  }

  exists(target: StreamTarget): boolean {
    if (target.kind === "scene") return this.sceneOf(target.id) !== undefined;
    const manifest = manifestForInstance(target.id, this.deps.manifests);
    return (
      manifest !== undefined &&
      isStreamedOverlay(manifest.id) &&
      this.deps.overlaySettings.get(target.id) !== undefined
    );
  }

  /** A new page: registers it and sends its snapshot. False when the page cap is reached. */
  openStream(target: StreamTarget, res: ServerResponse): boolean {
    const scene = target.kind === "scene" ? this.resolveScene(target.id) : null;
    const ids = scene ? scene.items.map((i) => i.instanceId) : [target.id];
    const filter: StreamFilter = {
      instanceIds: new Set(ids),
      sceneId: target.kind === "scene" ? target.id : null,
    };
    const client = this.hub.add(res, filter);
    if (!client) return false;
    if (scene) this.scenes.set(scene.id, JSON.stringify(scene));
    const snapshot: StreamSnapshot = {
      app: this.deps.appSettings(),
      theme: this.deps.theme(),
      logos: this.deps.logos(),
      driverTags: this.deps.driverTags?.() ?? EMPTY_DRIVER_TAG_MAP,
      overlays: this.settingsFor(ids),
      leaderboardClassStep: this.deps.leaderboardClassStep(),
      scene,
      engineerMessage: this.deps.engineerMessage?.() ?? null,
    };
    client.send("snapshot", JSON.stringify(snapshot));
    return true;
  }

  trackOutline(trackKey: string): Promise<unknown> {
    return this.deps.tap.requestOutline(trackKey);
  }

  // --- feeds -------------------------------------------------------------------------------

  onFrame(frame: TelemetryFrame): void {
    if (this.hub.size > 0) this.hub.frame(JSON.stringify(frame));
    this.deps.engineer?.onFrame(frame);
  }

  /** The engineer's message showing now changed: Engineer message overlays on pages show it. */
  onEngineerMessage(message: EngineerMessage | null): void {
    this.hub.toAll("engineer-message", JSON.stringify({ message }));
  }

  onAppSettings(settings: AppSettings): void {
    this.hub.toAll("app", JSON.stringify(settings));
    this.syncTap();
    this.deps.engineer?.refresh();
    // The developer switch shows or hides overlays on the page.
    this.pushView();
  }

  onTheme(theme: ActiveTheme): void {
    this.hub.toAll("theme", JSON.stringify(theme));
  }

  onLogos(logos: Record<string, string>): void {
    this.hub.toAll("logos", JSON.stringify(logos));
  }

  onDriverTags(map: DriverTagMap): void {
    this.hub.toAll("driver-tags", JSON.stringify(map));
  }

  onLeaderboardClassStep(step: number): void {
    this.hub.toAll("class-step", JSON.stringify({ step }));
  }

  onOverlaySettings(id: string, settings: OverlayInstanceSettings): void {
    this.hub.toInstance(id, "overlay", JSON.stringify({ id, settings }));
    // The Engineer page says whether the driver's message overlay is on.
    this.deps.engineer?.refresh();
    // Turning an overlay on or off changes the scenes that follow the in-sim layout.
    this.refreshScenes();
    this.pushView();
  }

  onOverlayRemoved(id: string): void {
    this.hub.toInstance(id, "removed", JSON.stringify({ id }));
    this.refreshScenes();
    this.pushView();
  }

  /** The active layout changed or its windows moved: scenes that follow it update. */
  onLayoutChanged(): void {
    this.refreshScenes();
    this.pushView();
  }

  /** Re-resolves every scene soon and pushes the ones that changed to their pages. */
  refreshScenes(): void {
    if (this.cancelSceneRefresh) return;
    this.cancelSceneRefresh = this.deps.setTimer(() => {
      this.cancelSceneRefresh = undefined;
      this.pushScenes();
    }, SCENE_REFRESH_MS);
  }

  /** What a scene page draws now; undefined for an unknown scene. */
  resolveScene(sceneId: string): ResolvedScene | null {
    const scene = this.sceneOf(sceneId);
    if (!scene) return null;
    const known = new Set(this.overlays().map((o) => o.instanceId));
    if (scene.followLayout) {
      const all = this.deps.overlaySettings.getAll();
      const layout = this.deps.layout();
      const windows: { instanceId: string; bounds: Bounds }[] = [];
      for (const id of known) {
        const bounds = layout[id];
        if (all[id]?.enabled === true && bounds) windows.push({ instanceId: id, bounds });
      }
      return {
        id: scene.id,
        width: scene.width,
        height: scene.height,
        items: followLayoutPlacements(windows, this.deps.primaryDisplay(), scene),
      };
    }
    return {
      id: scene.id,
      width: scene.width,
      height: scene.height,
      items: scene.items.filter((i) => known.has(i.instanceId)).map((i) => ({ ...i, scale: 1 })),
    };
  }

  private pushScenes(): void {
    for (const [sceneId, sent] of [...this.scenes]) {
      const pages = this.hub.scenePages(sceneId);
      if (pages.length === 0) {
        this.scenes.delete(sceneId);
        continue;
      }
      const scene = this.resolveScene(sceneId);
      if (scene === null) {
        for (const page of pages) page.close();
        this.scenes.delete(sceneId);
        continue;
      }
      const json = JSON.stringify(scene);
      if (json === sent) continue;
      this.scenes.set(sceneId, json);
      const ids = scene.items.map((i) => i.instanceId);
      const payload = JSON.stringify({ scene, overlays: this.settingsFor(ids) });
      for (const page of pages) {
        page.filter = { instanceIds: new Set(ids), sceneId };
        page.send("scene", payload);
      }
    }
  }

  private sceneOf(id: string): StreamScene | undefined {
    return this.deps.store.load().scenes.find((s) => s.id === id);
  }

  private settingsFor(ids: readonly string[]): Record<string, OverlayInstanceSettings> {
    const out: Record<string, OverlayInstanceSettings> = {};
    for (const id of ids) {
      const s = this.deps.overlaySettings.get(id);
      if (s) out[id] = s;
    }
    return out;
  }

  private overlays(): StreamingOverlay[] {
    const all = this.deps.overlaySettings.getAll();
    const layout = this.deps.layout();
    const developer = this.deps.appSettings().developer.enabled;
    return streamableInstances(this.deps.manifests, all, developer).map(
      ({ instanceId, manifest, title }) => ({
        instanceId,
        title,
        ...overlaySizeOf(manifest, all[instanceId], layout[instanceId]),
      }),
    );
  }

  /**
   * Opens, re-rates or closes main's telemetry subscription for the pages: the performance rate
   * while an overlay page is connected, a low rate for Engineer pages only, none without pages.
   */
  private syncTap(): void {
    const engineer = this.deps.engineer?.size ?? 0;
    if (this.hub.size > 0) this.deps.tap.open(this.deps.appSettings().performance.telemetryRateHz);
    else if (engineer > 0) this.deps.tap.open(ENGINEER_TAP_HZ);
    else {
      this.deps.tap.close();
      this.deps.engineer?.forgetFrame();
    }
  }

  private engineerOverlayOn(): boolean {
    return this.deps.overlaySettings.get(ENGINEER_MESSAGE_OVERLAY_ID)?.enabled === true;
  }

  private setStatus(status: StreamingServerStatus): void {
    this.status = status;
    this.pushView();
  }

  private pushView(): void {
    if (!this.disposed) this.deps.onViewChange(this.view());
  }
}
