import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import { EMPTY_DRIVER_TAG_MAP, type DriverTagMap } from "@overlay/overlays/driver-tags";
import type { EngineerMessage } from "@overlay/overlays/engineer";
import type { TelemetryFrame } from "@overlay/sim-core/types";
import type { ActiveTheme } from "@overlay/theme/types";
import type { AppSettings } from "../../../shared/app-settings-types";
import type {
  ResolvedScene,
  StreamEventName,
  StreamSnapshot,
} from "../../../shared/streaming-types";
import type { OverlayApi } from "../../../shared/types";

/*
 * The overlay page's `window.overlayApi` in a normal browser (OBS's Browser Source): no Electron
 * and no preload. It reads what main pushes over the page's event stream; every call that would
 * change something, report to main or open a window does nothing.
 */

type Listener<A extends unknown[]> = (...args: A) => void;

class Emitter<A extends unknown[]> {
  private readonly listeners = new Set<Listener<A>>();

  on(listener: Listener<A>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(...args: A): void {
    for (const listener of [...this.listeners]) listener(...args);
  }
}

export interface BridgeEnv {
  /** Called once, on the first telemetry subscription: start handing frames to the page. */
  startTelemetry(): void;
}

function unavailable(): Promise<never> {
  return Promise.reject(new Error("Not available in a browser source"));
}

const noop = (): void => undefined;
const noSubscription = (): (() => void) => noop;

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDriverTagMap(value: unknown): value is DriverTagMap {
  return (
    isRecord(value) && isRecord(value["tags"]) && isRecord(value["ids"]) && isRecord(value["names"])
  );
}

function isEngineerMessage(value: unknown): value is EngineerMessage {
  return isRecord(value) && typeof value["id"] === "number" && typeof value["text"] === "string";
}

/** Holds what the stream has said so far and answers the overlay page's reads from it. */
export class BrowserBridge {
  private snapshot: StreamSnapshot | null = null;
  private readonly ready: Promise<StreamSnapshot>;
  private resolveReady: (s: StreamSnapshot) => void = noop;
  private telemetryStarted = false;
  private readonly appChanged = new Emitter<[AppSettings]>();
  private readonly themeChanged = new Emitter<[ActiveTheme]>();
  private readonly logosChanged = new Emitter<[Record<string, string>]>();
  private readonly driverTagsChanged = new Emitter<[DriverTagMap]>();
  private readonly overlayChanged = new Emitter<[string, OverlayInstanceSettings]>();
  private readonly overlayRemoved = new Emitter<[string]>();
  private readonly classStepChanged = new Emitter<[number]>();
  private readonly sceneChanged = new Emitter<[ResolvedScene | null]>();
  private readonly frames = new Emitter<[TelemetryFrame]>();
  private readonly engineerMessageChanged = new Emitter<[EngineerMessage | null]>();

  constructor(private readonly env: BridgeEnv) {
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
  }

  /** The scene a scene page draws (null before the snapshot, and on an overlay page). */
  get scene(): ResolvedScene | null {
    return this.snapshot?.scene ?? null;
  }

  onScene(listener: (scene: ResolvedScene | null) => void): () => void {
    return this.sceneChanged.on(listener);
  }

  onFrame(listener: (frame: TelemetryFrame) => void): () => void {
    return this.frames.on(listener);
  }

  /** One server-sent event: its name and its `data` text. Malformed events are dropped. */
  handle(event: StreamEventName | string, text: string): void {
    const data = parse(text);
    if (data === undefined) return;
    if (event === "snapshot") {
      this.applySnapshot(data);
      return;
    }
    const s = this.snapshot;
    // Everything else updates a snapshot; before the first one there is nothing to update.
    if (s === null) return;
    switch (event) {
      case "frame":
        if (isRecord(data) && typeof data["seq"] === "number") {
          this.frames.emit(data as unknown as TelemetryFrame);
        }
        return;
      case "app":
        if (isRecord(data)) {
          s.app = data as unknown as AppSettings;
          this.appChanged.emit(s.app);
        }
        return;
      case "theme":
        if (isRecord(data)) {
          s.theme = data as unknown as ActiveTheme;
          this.themeChanged.emit(s.theme);
        }
        return;
      case "logos":
        if (isRecord(data)) {
          s.logos = data as Record<string, string>;
          this.logosChanged.emit(s.logos);
        }
        return;
      case "driver-tags":
        if (isDriverTagMap(data)) {
          s.driverTags = data;
          this.driverTagsChanged.emit(data);
        }
        return;
      case "overlay":
        if (isRecord(data) && typeof data["id"] === "string" && isRecord(data["settings"])) {
          const settings = data["settings"] as unknown as OverlayInstanceSettings;
          s.overlays[data["id"]] = settings;
          this.overlayChanged.emit(data["id"], settings);
        }
        return;
      case "removed":
        if (isRecord(data) && typeof data["id"] === "string") {
          delete s.overlays[data["id"]];
          this.overlayRemoved.emit(data["id"]);
        }
        return;
      case "class-step":
        if (isRecord(data) && typeof data["step"] === "number") {
          s.leaderboardClassStep = data["step"];
          this.classStepChanged.emit(data["step"]);
        }
        return;
      case "engineer-message":
        if (isRecord(data)) {
          const message = isEngineerMessage(data["message"]) ? data["message"] : null;
          s.engineerMessage = message;
          this.engineerMessageChanged.emit(message);
        }
        return;
      case "scene":
        if (isRecord(data) && isRecord(data["scene"])) {
          this.mergeOverlays(data["overlays"]);
          s.scene = data["scene"] as unknown as ResolvedScene;
          this.sceneChanged.emit(s.scene);
        }
        return;
      default:
        return;
    }
  }

  /** The first snapshot settles the reads; a later one (after a reconnect) is sent as changes. */
  private applySnapshot(data: unknown): void {
    if (!isRecord(data) || !isRecord(data["app"]) || !isRecord(data["theme"])) return;
    const next = data as unknown as StreamSnapshot;
    if (!isRecord(next.overlays)) next.overlays = {};
    if (!isRecord(next.logos)) next.logos = {};
    if (!isDriverTagMap(next.driverTags)) next.driverTags = EMPTY_DRIVER_TAG_MAP;
    if (typeof next.leaderboardClassStep !== "number") next.leaderboardClassStep = 0;
    if (!isEngineerMessage(next.engineerMessage)) next.engineerMessage = null;
    const previous = this.snapshot;
    this.snapshot = next;
    if (previous === null) {
      this.resolveReady(next);
      // The scene page has nothing to read it from but this event.
      this.sceneChanged.emit(next.scene ?? null);
      return;
    }
    this.appChanged.emit(next.app);
    this.themeChanged.emit(next.theme);
    this.logosChanged.emit(next.logos);
    this.driverTagsChanged.emit(next.driverTags ?? EMPTY_DRIVER_TAG_MAP);
    for (const [id, settings] of Object.entries(next.overlays)) {
      this.overlayChanged.emit(id, settings);
    }
    this.classStepChanged.emit(next.leaderboardClassStep);
    this.engineerMessageChanged.emit(next.engineerMessage ?? null);
    this.sceneChanged.emit(next.scene ?? null);
  }

  private mergeOverlays(raw: unknown): void {
    const s = this.snapshot;
    if (s === null || !isRecord(raw)) return;
    for (const [id, settings] of Object.entries(raw)) {
      if (!isRecord(settings)) continue;
      const typed = settings as unknown as OverlayInstanceSettings;
      s.overlays[id] = typed;
      this.overlayChanged.emit(id, typed);
    }
  }

  private read<T>(pick: (s: StreamSnapshot) => T): Promise<T> {
    const s = this.snapshot;
    return s !== null ? Promise.resolve(pick(s)) : this.ready.then(pick);
  }

  /** The `window.overlayApi` the overlay page uses. */
  api(): OverlayApi {
    return {
      getAppInfo: unavailable,
      setDisplaySettings: unavailable,
      getMetrics: unavailable,
      startPerfCheck: unavailable,
      cancelPerfCheck: unavailable,
      onPerfProgress: noSubscription,
      // A browser source is never in edit mode: nothing to drag there.
      getEditMode: () => Promise.resolve(false),
      onEditModeChanged: noSubscription,
      resizeBy: noop,
      reportContentMinSize: noop,
      reportContentFitSize: noop,
      reportTableMetrics: noop,
      reportWebPageRect: noop,
      onTwitchChat: noSubscription,
      logos: {
        get: () => this.read((s) => s.logos),
        onChanged: (cb) => this.logosChanged.on(cb),
      },
      getCaptureStatus: unavailable,
      onCaptureStatus: noSubscription,
      getCaptureSettings: unavailable,
      setCaptureSettings: unavailable,
      subscribeTelemetry: () => {
        if (this.telemetryStarted) return;
        this.telemetryStarted = true;
        this.env.startTelemetry();
      },
      overlays: {
        getAll: () => this.read((s) => ({ ...s.overlays })),
        get: (id) => this.read((s) => s.overlays[id] ?? null),
        update: unavailable,
        reset: unavailable,
        onChanged: (cb) => this.overlayChanged.on(cb),
        addInstance: unavailable,
        removeInstance: unavailable,
        onRemoved: (cb) => this.overlayRemoved.on(cb),
        getSizes: unavailable,
        onSizesChanged: noSubscription,
      },
      appState: { get: unavailable, set: unavailable, onChanged: noSubscription },
      theme: {
        getState: unavailable,
        getActive: () => this.read((s) => s.theme),
        setActive: unavailable,
        setTypography: unavailable,
        save: unavailable,
        remove: unavailable,
        importCode: unavailable,
        exportCode: unavailable,
        importFile: unavailable,
        exportFile: unavailable,
        onChanged: (cb) => this.themeChanged.on(cb),
      },
      appSettings: {
        get: () => this.read((s) => s.app),
        update: unavailable,
        onChanged: (cb) => this.appChanged.on(cb),
      },
      telemetry: {
        getSource: unavailable,
        setSource: unavailable,
        pickReplayFile: unavailable,
        getStatus: () => Promise.resolve(null),
        onStatus: noSubscription,
        onSourceChanged: noSubscription,
      },
      layouts: {
        get: unavailable,
        activate: unavailable,
        create: unavailable,
        editBegin: unavailable,
        editEnd: unavailable,
        setOwnSettings: unavailable,
        duplicate: unavailable,
        rename: unavailable,
        remove: unavailable,
        setMatch: unavailable,
        setAutoSwitch: unavailable,
        setEnabled: unavailable,
        updateSettings: unavailable,
        copySettings: unavailable,
        onChanged: noSubscription,
      },
      updates: {
        get: unavailable,
        check: unavailable,
        restartToUpdate: unavailable,
        setAllowPrerelease: unavailable,
        onChanged: noSubscription,
      },
      hotkeys: {
        get: unavailable,
        setEnabled: unavailable,
        setBinding: unavailable,
        addOverlay: unavailable,
        removeOverlay: unavailable,
        setPageState: noop,
        onChanged: noSubscription,
        onButtonCaptured: noSubscription,
      },
      gamepad: { reportButton: noop, reportDevices: noop },
      engineerMessage: {
        get: () => this.read((s) => s.engineerMessage ?? null),
        onChanged: (cb) => this.engineerMessageChanged.on(cb),
      },
      leaderboardClass: {
        get: () => this.read((s) => s.leaderboardClassStep),
        onChanged: (cb) => this.classStepChanged.on(cb),
      },
      streaming: {
        get: unavailable,
        setEnabled: unavailable,
        setPort: unavailable,
        setAllowLan: unavailable,
        setEngineerMessages: unavailable,
        addScene: unavailable,
        renameScene: unavailable,
        removeScene: unavailable,
        setSceneSize: unavailable,
        setSceneFollow: unavailable,
        setSceneItems: unavailable,
        onChanged: noSubscription,
      },
      mqtt: {
        get: unavailable,
        setEnabled: unavailable,
        setUrl: unavailable,
        setUsername: unavailable,
        setPassword: unavailable,
        setTopicPrefix: unavailable,
        setDiscovery: unavailable,
        setGroup: unavailable,
        test: unavailable,
        onChanged: noSubscription,
      },
      driverTags: {
        getMap: () => this.read((s) => s.driverTags ?? EMPTY_DRIVER_TAG_MAP),
        onMapChanged: (cb) => this.driverTagsChanged.on(cb),
        get: unavailable,
        saveTag: unavailable,
        removeTag: unavailable,
        setDriver: unavailable,
        removeDriver: unavailable,
        importFile: unavailable,
        exportFile: unavailable,
        sessionDrivers: unavailable,
        onChanged: noSubscription,
      },
      restartApp: unavailable,
      quit: unavailable,
    };
  }
}
