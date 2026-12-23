import { LOGOS_DIR, LogoOverrides, registerLogoIpc, showsMakeColumn } from "./logo-overrides";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  BrowserWindow,
  screen,
  MessageChannelMain,
  app,
  globalShortcut,
  ipcMain,
  safeStorage,
  utilityProcess,
  type WebContents,
} from "electron";
import pkg from "electron-updater";
import { parseInstanceId } from "@overlay/overlays/instances";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import { TWITCH_CHAT_OVERLAY_ID, twitchChatOptions } from "@overlay/overlays/twitch-chat";
import { WEBVIEW_OVERLAY_ID } from "@overlay/overlays/webview";
import { ENGINEER_MESSAGE_OVERLAY_ID, type EngineerMessage } from "@overlay/overlays/engineer";
import { displayPrefsOf } from "../shared/app-settings-types";
import { BUILD_INFO } from "../shared/build-info";
import { IPC } from "../shared/types";
import { AppSettingsStore } from "./app-settings";
import { CaptureManager } from "./capture-manager";
import { CaptureSettingsStore } from "./capture-settings";
import { registerAppSettingsIpc } from "./ipc/app-settings";
import { createAppStateNotifier, registerAppStateIpc } from "./ipc/app-state";
import type { TelemetryEvent } from "../shared/telemetry-types";
import type { IpcContext } from "./ipc/context";
import { registerDeveloperIpc } from "./ipc/developer";
import { registerDisplayIpc } from "./ipc/display";
import { electronDriverTagsFileDeps, registerDriverTagsIpc } from "./ipc/driver-tags";
import { registerHotkeysIpc } from "./ipc/hotkeys";
import { registerLayoutIpc } from "./ipc/layouts";
import { registerMqttIpc } from "./ipc/mqtt";
import { registerStreamingIpc } from "./ipc/streaming";
import { registerUpdateIpc, updateViewOf } from "./ipc/updates";
import { overlaySizes, registerOverlayIpc } from "./ipc/overlays";
import { registerTelemetryIpc, sourceViewOf } from "./ipc/telemetry";
import { registerThemeIpc } from "./ipc/theme";
import { DriverTagsStore } from "./driver-tags-store";
import { SessionDrivers } from "./driver-tags-session";
import { GamepadWindow } from "./gamepad-window";
import { HotkeysService, runHotkeyAction } from "./hotkeys";
import { HotkeysStore } from "./hotkeys-store";
import { LayoutStore } from "./layout-store";
import { LayoutSwitcher } from "./layout-switcher";
import { LayoutsStore } from "./layouts-store";
import {
  TRAY_NOTICE,
  clampMainWindowState,
  decideClose,
  launchPlan,
  loadMainWindowState,
  revealMainWindow,
  saveMainWindowState,
  shouldMinimiseOnConnect,
} from "./main-window";
import { OverlayManager } from "./overlays";
import { OverlaySettingsStore } from "./overlay-settings-store";
import { loadPage, preloadPath, rendererDir } from "./pages";
import {
  SettingsStore,
  buildCommandLineSwitches,
  isSafeMode,
  resolveDisplaySettings,
} from "./settings";
import { recorderForkArgs } from "../recorder/args";
import { TelemetryManager } from "./telemetry-manager";
import { TelemetrySettingsStore } from "./telemetry-settings";
import { ThemeStore } from "./theme-store";
import { createMqttClient, newClientId } from "./mqtt-connection";
import { MqttService } from "./mqtt-service";
import { MqttStore } from "./mqtt-store";
import { EngineerFeed } from "./engineer-feed";
import { EngineerMessageGate, newEngineerToken } from "./engineer-gate";
import { EngineerMessageQueue } from "./engineer-queue";
import { StreamingService } from "./streaming";
import { lanAddresses } from "./streaming-net";
import { StreamingServer } from "./streaming-server";
import { StreamingStore } from "./streaming-store";
import { TelemetryTap, type TapPort } from "./streaming-tap";
import { AppTray } from "./tray";
import { UpdateSettingsStore } from "./update-settings";
import { ChannelConnection, chatServerUrl, openWebSocket } from "./twitch-chat/connection";
import { TwitchChatHub, type ChatWatcher } from "./twitch-chat/hub";
import { WebPageHost, isWebPageContents } from "./web-page/host";
import { Updater } from "./updater";
import { buildMainWindowOptions } from "./window-options";
import { ZOrderKeeper, hwndOf } from "./zorder";

/** The Leaderboard's manifest id: its windows follow the "Cycle Leaderboard class" hotkey. */
const LEADERBOARD_ID = "leaderboard";
/** How long a new (sim, car, session type) must hold before the layout switch acts on it. */
const CONTEXT_SETTLE_MS = 1000;

console.info(
  `[overlay] version ${BUILD_INFO.displayVersion} (${BUILD_INFO.channel}, built ${BUILD_INFO.buildDate})`,
);

// Display fallbacks must be applied before app is ready, so read them synchronously now.
const userData = app.getPath("userData");
const settingsStore = new SettingsStore(join(userData, "settings.json"));
const safeMode = isSafeMode(process.argv);
const stored = settingsStore.load();
const effective = resolveDisplaySettings(stored, safeMode);

if (effective.disableHardwareAcceleration) app.disableHardwareAcceleration();
for (const { name, value } of buildCommandLineSwitches(effective)) {
  if (value === undefined) app.commandLine.appendSwitch(name);
  else app.commandLine.appendSwitch(name, value);
}

let mainWindow: BrowserWindow | undefined;
let lastTelemetryStatus: TelemetryEvent["status"] | null = null;
let appSettings: AppSettingsStore | undefined;
/** True once the app is quitting, so closing the main window really closes it. */
let quitting = false;
let overlays: OverlayManager | undefined;
let layoutSwitcher: LayoutSwitcher | undefined;
let tray: AppTray | undefined;
let capture: CaptureManager | undefined;
let telemetry: TelemetryManager | undefined;
let updater: Updater | undefined;
let overlaySettings: OverlaySettingsStore | undefined;
let shuttingDown = false;
/** Set once the overlay manager exists; refreshes the tray and tells the windows. */
let notifyAppState: () => void = () => {};
let lastRecording = false;
let lastCaptureError: string | null = null;
let zorder: ZOrderKeeper | undefined;
let webPages: WebPageHost | undefined;
let twitchChat: TwitchChatHub | undefined;
let hotkeys: HotkeysService | undefined;
let hotkeysStore: HotkeysStore | undefined;
const gamepadWindow = new GamepadWindow();
/** How far the "Cycle Leaderboard class" hotkey has stepped (runtime only; see classFilterAt). */
let leaderboardClassStep = 0;
let streaming: StreamingService | undefined;
/** Stands in for a window in the telemetry manager: the browser sources' own subscription. */
const STREAM_TAP_KEY = {};
let mqtt: MqttService | undefined;
/** The MQTT publisher's own telemetry subscription, like STREAM_TAP_KEY. */
const MQTT_TAP_KEY = {};
/** The race engineer's messages to the driver (Engineer page), shown by the Engineer message overlay. */
const engineerQueue = new EngineerMessageQueue({
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  onChange: (message) => {
    broadcast(IPC.engineerMessageChanged, message);
    streaming?.onEngineerMessage(message);
  },
});
/** Changes every run: the served Engineer page carries it, and only it may send messages. */
const engineerToken = newEngineerToken();
/** The Driver tags page's subscription (the drivers of the current session). */
const TAGS_TAP_KEY = {};
/** Rate of that subscription: the driver list barely changes. */
const TAGS_TAP_HZ = 1;

/** Advances the Leaderboard class cycle and tells every Leaderboard window. */
function cycleLeaderboardClass(): void {
  leaderboardClassStep += 1;
  for (const { id, win } of overlays?.openWindows() ?? []) {
    if (parseInstanceId(id)?.overlayId !== LEADERBOARD_ID || win.isDestroyed()) continue;
    win.webContents.send(IPC.leaderboardClassChanged, leaderboardClassStep);
  }
  streaming?.onLeaderboardClassStep(leaderboardClassStep);
}

/** The open Twitch Chat overlay windows and the channel each one's stored settings name. */
function twitchChatWatchers(): ChatWatcher[] {
  const watchers: ChatWatcher[] = [];
  for (const { id, win } of overlays?.openWindows() ?? []) {
    if (parseInstanceId(id)?.overlayId !== TWITCH_CHAT_OVERLAY_ID) continue;
    const settings = overlaySettings?.get(id);
    watchers.push({
      id,
      channel: settings ? twitchChatOptions(settings).channel : null,
      send: (event) => {
        if (!win.isDestroyed()) win.webContents.send(IPC.twitchChatEvent, event);
      },
    });
  }
  return watchers;
}

/** Connects to the channels the open Twitch Chat windows show, and only those. */
function syncTwitchChat(): void {
  twitchChat?.sync(twitchChatWatchers());
}

const MAIN_WINDOW_FILE = join(userData, "main-window.json");

function saveMainWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isMinimized()) return;
  const maximized = win.isMaximized();
  const { x, y, width, height } = win.getNormalBounds();
  saveMainWindowState(MAIN_WINDOW_FILE, { x, y, width, height, maximized });
}

/** Creates the main window if needed, then restores, shows and focuses it. */
function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  const state = clampMainWindowState(
    loadMainWindowState(MAIN_WINDOW_FILE),
    areas,
    screen.getPrimaryDisplay().workArea,
  );
  const win = new BrowserWindow(buildMainWindowOptions(preloadPath, state));
  mainWindow = win;
  win.once("ready-to-show", () => revealMainWindow(win, state.maximized));
  let saveTimer: NodeJS.Timeout | undefined;
  const scheduleSave = (): void => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveMainWindowBounds(win), 500);
  };
  win.on("resize", scheduleSave);
  win.on("move", scheduleSave);
  win.on("close", (event) => {
    clearTimeout(saveTimer);
    saveMainWindowBounds(win);
    const settings = appSettings?.load();
    const decision = decideClose({
      closeAction: settings?.general.closeAction ?? "tray",
      quitting: quitting || shuttingDown,
      trayNoticeShown: settings?.ui.trayNoticeShown ?? true,
    });
    if (decision.hide) {
      event.preventDefault();
      win.hide();
      if (decision.showNotice) {
        tray?.showNotice(TRAY_NOTICE.title, TRAY_NOTICE.content);
        appSettings?.update({ ui: { trayNoticeShown: true } });
      }
    } else if (decision.quit) {
      app.quit();
    }
  });
  // Windows log-off or shutdown: let the window close instead of hiding it to the tray.
  win.on("session-end", () => {
    quitting = true;
  });
  win.on("closed", () => {
    clearTimeout(saveTimer);
    mainWindow = undefined;
    hotkeys?.setPageState(false, null);
  });
  // A reload drops the Hotkeys page: never leave hotkeys paused for a capture that is gone.
  win.webContents.on("did-start-loading", () => hotkeys?.setPageState(false, null));
  void loadPage(win, "settings");
}

function fromMain(sender: WebContents): boolean {
  return !!mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents === sender;
}

/** Sends to the main window only (when it exists). */
function sendToMain(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

function fromOverlay(sender: WebContents): boolean {
  return overlays?.isOverlaySender(sender) ?? false;
}

function deny(channel: string): never {
  throw new Error(`Rejected IPC from unexpected sender: ${channel}`);
}

/** Sends to every open overlay window and the main window. */
function broadcast(channel: string, ...args: unknown[]): void {
  const targets = [...(overlays?.getWindows() ?? [])];
  if (mainWindow) targets.push(mainWindow);
  for (const win of targets) {
    if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  }
}

function registerIpc(): void {
  ipcMain.on(IPC.telemetrySubscribe, (event, rateHz: unknown) => {
    // Silently ignores senders that are not overlay windows.
    telemetry?.handleSubscribe(event.sender, rateHz);
  });
  ipcMain.handle(IPC.leaderboardClassGet, (event) => {
    if (!fromOverlay(event.sender)) deny(IPC.leaderboardClassGet);
    return leaderboardClassStep;
  });
  ipcMain.handle(IPC.engineerMessageGet, (event): EngineerMessage | null => {
    if (!fromOverlay(event.sender)) deny(IPC.engineerMessageGet);
    return engineerQueue.current;
  });
  ipcMain.handle(IPC.getEditMode, (event) => {
    if (!fromOverlay(event.sender)) deny(IPC.getEditMode);
    return overlays?.isEditMode ?? false;
  });
  ipcMain.on(IPC.contentMinSize, (event, size: unknown) => {
    if (!fromOverlay(event.sender)) return;
    overlays?.setContentMinFromSender(event.sender, size);
  });
  ipcMain.on(IPC.contentFitSize, (event, size: unknown) => {
    if (!fromOverlay(event.sender)) return;
    overlays?.setContentFitFromSender(event.sender, size);
  });
  ipcMain.on(IPC.tableMetrics, (event, payload: unknown) => {
    if (!fromOverlay(event.sender)) return;
    overlays?.setTableMetricsFromSender(event.sender, payload);
  });
  ipcMain.on(IPC.webPageRect, (event, rect: unknown) => {
    // Only a Webview overlay window places a page, and only its own.
    const id = overlays?.idOfSender(event.sender);
    if (id === undefined || parseInstanceId(id)?.overlayId !== WEBVIEW_OVERLAY_ID) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) webPages?.setRect(id, win, rect);
  });
  ipcMain.on(IPC.twitchChatHello, (event) => {
    // Only a Twitch Chat overlay window gets chat, and only its own instance's.
    const id = overlays?.idOfSender(event.sender);
    if (id === undefined || parseInstanceId(id)?.overlayId !== TWITCH_CHAT_OVERLAY_ID) return;
    syncTwitchChat();
    twitchChat?.hello(id);
  });
  ipcMain.on(IPC.resizeBy, (event, dx: unknown, dy: unknown) => {
    if (!fromOverlay(event.sender)) return;
    if (typeof dx === "number" && typeof dy === "number") {
      overlays?.resizeFromSender(event.sender, dx, dy);
    }
  });
}

// Renderers only ever show our own pages: no new windows, no navigation away. The Webview
// overlay's embedded pages may follow http(s) links; their own guards check every navigation.
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    if (!isWebPageContents(contents)) event.preventDefault();
  });
  // A reloaded or crashed page has lost its ports; it asks again when it is back.
  contents.on("did-start-loading", () => telemetry?.forgetWindow(contents));
  contents.on("render-process-gone", () => telemetry?.forgetWindow(contents));
  contents.on("destroyed", () => telemetry?.forgetWindow(contents));
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (app.isReady()) showMainWindow();
  });

  void app.whenReady().then(() => {
    overlaySettings = new OverlaySettingsStore(
      join(userData, "overlay-settings.json"),
      OVERLAY_MANIFESTS,
    );
    // Read-only, anonymous Twitch chat: the connections live here, never in a page.
    const chatUrl = chatServerUrl(process.env["OVERLAY_TWITCH_IRC_URL"], app.isPackaged);
    twitchChat = new TwitchChatHub(
      (channel, onEvent) =>
        new ChannelConnection(
          channel,
          {
            url: chatUrl,
            openSocket: openWebSocket,
            now: () => Date.now(),
            random: () => Math.random(),
            setTimer: (fn, ms) => {
              const timer = setTimeout(fn, ms);
              return () => clearTimeout(timer);
            },
          },
          onEvent,
        ),
    );
    const appSettingsStore = new AppSettingsStore(join(userData, "app-settings.json"));
    appSettings = appSettingsStore;
    const themes = new ThemeStore(join(userData, "themes.json"));
    const ctx: IpcContext = {
      userData,
      isSettingsSender: fromMain,
      isOverlaySender: fromOverlay,
      broadcast,
      deny,
    };
    registerIpc();
    registerOverlayIpc(ctx, overlaySettings, () => overlays?.getLayout() ?? {});
    registerAppStateIpc(ctx, {
      source: () => overlays,
      quit: () => app.quit(),
    });
    registerThemeIpc(ctx, themes);
    registerAppSettingsIpc(ctx, appSettingsStore);
    const logos = new LogoOverrides(join(userData, LOGOS_DIR));
    logos.reload();
    logos.watch();
    registerLogoIpc(ctx, logos);
    app.on("will-quit", () => logos.close());
    // Re-read the folder whenever an overlay's Make column is switched on.
    const makeShown = new Map<string, boolean>();
    for (const [id, s] of Object.entries(overlaySettings.getAll()))
      makeShown.set(id, showsMakeColumn(s));
    overlaySettings.onChange((id, s) => {
      const shown = showsMakeColumn(s);
      if (shown && makeShown.get(id) !== true) logos.reload();
      makeShown.set(id, shown);
    });
    registerDisplayIpc(ctx, {
      settingsStore,
      effective,
      safeMode,
      isPackaged: app.isPackaged,
      relaunch: (args) => app.relaunch({ args }),
      quit: () => app.quit(),
    });
    registerDeveloperIpc(ctx, {
      getCapture: () => capture,
      getAppMetrics: () => app.getAppMetrics(),
      allOverlayIds: OVERLAY_MANIFESTS.map((m) => m.id),
      setOverlayOverride: (override) => overlays?.setEnabledOverride(override),
      getSourceLabel: () => telemetry?.getSettings().source ?? "unknown",
    });
    let developerWas = appSettingsStore.load().developer.enabled;
    let combinedWas = appSettingsStore.load().appearance.combinedLicencePill;
    appSettingsStore.onChange((next) => {
      tray?.refresh();
      if (next.developer.enabled !== developerWas) {
        developerWas = next.developer.enabled;
        overlays?.refreshDeveloperMode();
      }
      if (next.appearance.combinedLicencePill !== combinedWas) {
        combinedWas = next.appearance.combinedLicencePill;
        overlays?.refreshTableFit();
      }
    });

    // layouts.json holds every saved layout; layout.json keeps the active one's bounds so an
    // older version still finds them (and the first run with layouts migrates from it).
    const legacyLayout = new LayoutStore(join(userData, "layout.json"));
    const instanceSettings = overlaySettings;
    const layouts = new LayoutsStore({
      file: join(userData, "layouts.json"),
      manifests: OVERLAY_MANIFESTS,
      loadLegacyBounds: () => legacyLayout.load(OVERLAY_MANIFESTS),
      saveLegacyBounds: (bounds) => legacyLayout.save(bounds),
      currentSettings: () => instanceSettings.getAll(),
    });
    const manager = new OverlayManager({
      layoutStore: {
        load: () => structuredClone(layouts.active().bounds),
        save: (bounds) => layouts.saveActiveBounds(bounds),
      },
      overlaySettings,
      manifests: OVERLAY_MANIFESTS,
      opacityWorkaround: effective.opacityWorkaround,
      onStateChange: () => {
        notifyAppState();
        webPages?.setEditMode(overlays?.isEditMode ?? false);
        layoutSwitcher?.onEditModeChanged(overlays?.isEditMode ?? false);
        syncTwitchChat();
      },
      onLayoutSaved: () => {
        if (overlays) sendToMain(IPC.overlaysSizesChanged, overlaySizes(overlays.getLayout()));
        streaming?.onLayoutChanged();
      },
      isDeveloperEnabled: () => appSettingsStore.load().developer.enabled,
      isCombinedLicencePill: () => appSettingsStore.load().appearance.combinedLicencePill,
    });
    overlays = manager;
    const pages = new WebPageHost({
      settingsOf: (id) => overlaySettings?.get(id),
      isEditMode: () => manager.isEditMode,
    });
    webPages = pages;
    overlaySettings.onChange((id, s) => pages.onSettings(id, s));
    overlaySettings.onRemove((id) => pages.remove(id));
    overlaySettings.onChange((id) => {
      if (parseInstanceId(id)?.overlayId === TWITCH_CHAT_OVERLAY_ID) syncTwitchChat();
    });
    notifyAppState = createAppStateNotifier(
      manager,
      (channel, state) => broadcast(channel, state),
      () => tray?.refresh(),
    );
    manager.start();
    const switcher = new LayoutSwitcher({
      store: layouts,
      overlays: manager,
      settings: instanceSettings,
      manifests: OVERLAY_MANIFESTS,
      onStateChange: (state) => {
        sendToMain(IPC.layoutsChanged, state);
        streaming?.onLayoutChanged();
      },
    });
    switcher.start();
    layoutSwitcher = switcher;
    registerLayoutIpc(ctx, switcher);
    let contextTimer: NodeJS.Timeout | undefined;

    capture = new CaptureManager(
      new CaptureSettingsStore(join(userData, "capture-settings.json")),
      (status) => {
        // The menu only depends on these two; skip the rebuild on routine updates.
        if (status.recording !== lastRecording || status.error !== lastCaptureError) {
          lastRecording = status.recording;
          lastCaptureError = status.error;
          tray?.refresh();
        }
        sendToMain(IPC.captureStatusChanged, status);
      },
    );

    // Windows only: keep overlays above sims that re-assert their own z-order when activated.
    const keeper = new ZOrderKeeper({
      getOverlays: () => manager.getWindows(),
      getOwnHandles: () => BrowserWindow.getAllWindows().map((w) => hwndOf(w)),
      loadNative:
        process.platform === "win32"
          ? async (onForeground) => (await import("./zorder-win32")).loadWin32ZOrder(onForeground)
          : undefined,
    });
    zorder = keeper;
    manager.onShouldRaise = () => keeper.requestRaise();
    void keeper.start();

    // Driver tags: driver-tags.json, its page, and the tag lookup pushed to every overlay.
    const driverTags = new DriverTagsStore(join(userData, "driver-tags.json"));
    const tagsTap = new TelemetryTap({
      subscribe: (rateHz) => telemetry?.subscribe(TAGS_TAP_KEY, rateHz),
      unsubscribe: () => telemetry?.forgetWindow(TAGS_TAP_KEY),
      onFrame: (frame) => sessionDrivers.onFrame(frame),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    });
    const sessionDrivers = new SessionDrivers({
      open: () => tagsTap.open(TAGS_TAP_HZ),
      close: () => tagsTap.close(),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    });
    registerDriverTagsIpc(ctx, {
      store: driverTags,
      files: electronDriverTagsFileDeps,
      sessionDrivers: () => sessionDrivers.list(),
    });
    driverTags.onChange((config) => {
      broadcast(IPC.driverTagsMapChanged, driverTags.map());
      sendToMain(IPC.driverTagsChanged, config);
      streaming?.onDriverTags(driverTags.map());
    });
    app.on("will-quit", () => sessionDrivers.close());

    // OBS browser sources: a read-only HTTP server, off until the Streaming page turns it on.
    const tap = new TelemetryTap({
      subscribe: (rateHz) => telemetry?.subscribe(STREAM_TAP_KEY, rateHz),
      unsubscribe: () => telemetry?.forgetWindow(STREAM_TAP_KEY),
      onFrame: (frame) => streaming?.onFrame(frame),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    });
    const streamingStore = new StreamingStore(join(userData, "streaming.json"));
    // The Engineer page: a compact snapshot stream and the one write, a message to the driver.
    const engineerFeed = new EngineerFeed({
      now: () => Date.now(),
      options: () => {
        const app = appSettingsStore.load();
        const margin = instanceSettings.get("fuel")?.options["safety-margin"];
        return {
          prefs: displayPrefsOf(app),
          livePositions: app.performance.livePositions,
          safetyMarginLaps: typeof margin === "number" ? margin : 1,
          messages: {
            enabled: streamingStore.load().engineerMessages,
            overlayOn: instanceSettings.get(ENGINEER_MESSAGE_OVERLAY_ID)?.enabled === true,
          },
        };
      },
    });
    const engineerGate = new EngineerMessageGate({
      token: engineerToken,
      now: () => Date.now(),
      enabled: () => streamingStore.load().engineerMessages,
      deliver: (text) => engineerQueue.push(text) !== null,
    });
    const streamingServer = new StreamingServer({
      engineer: {
        token: () => engineerToken,
        openStream: (res) => engineerFeed.open(res),
        message: (req) => engineerGate.handle(req),
      },
      rendererDir,
      allowedHosts: () => streaming?.allowedHosts() ?? [],
      exists: (target) => streaming?.exists(target) ?? false,
      openStream: (target, res) => streaming?.openStream(target, res) ?? false,
      trackOutline: (key) => streaming?.trackOutline(key) ?? Promise.resolve(null),
    });
    const streamingService = new StreamingService(streamingServer, {
      store: streamingStore,
      manifests: OVERLAY_MANIFESTS,
      overlaySettings: instanceSettings,
      appSettings: () => appSettingsStore.load(),
      theme: () => themes.getApplied(),
      logos: () => logos.get(),
      driverTags: () => driverTags.map(),
      leaderboardClassStep: () => leaderboardClassStep,
      layout: () => manager.getLayout(),
      primaryDisplay: () => screen.getPrimaryDisplay().bounds,
      lanAddresses: () => lanAddresses(networkInterfaces()),
      hostNames: () => {
        const name = hostname();
        return name ? [name, `${name}.local`] : [];
      },
      tap,
      engineer: engineerFeed,
      engineerMessage: () => engineerQueue.current,
      onViewChange: (view) => sendToMain(IPC.streamingChanged, view),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      setRepeating: (fn, ms) => {
        const timer = setInterval(fn, ms);
        return () => clearInterval(timer);
      },
    });
    streaming = streamingService;
    registerStreamingIpc(ctx, streamingStore, () => streamingService.view());
    appSettingsStore.onChange((next) => streamingService.onAppSettings(next));
    themes.onChange((active) => streamingService.onTheme(active));
    logos.onChange((next) => streamingService.onLogos(next));
    instanceSettings.onChange((id, s) => streamingService.onOverlaySettings(id, s));
    instanceSettings.onRemove((id) => {
      streamingStore.forgetInstance(id);
      streamingService.onOverlayRemoved(id);
    });
    streamingService.start();

    // MQTT: publishes live race data to the user's broker, off until the MQTT page turns it on.
    const mqttTap = new TelemetryTap({
      subscribe: (rateHz) => telemetry?.subscribe(MQTT_TAP_KEY, rateHz),
      unsubscribe: () => telemetry?.forgetWindow(MQTT_TAP_KEY),
      onFrame: (frame) => mqtt?.onFrame(frame),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    });
    const mqttStore = new MqttStore(join(userData, "mqtt.json"), safeStorage);
    const mqttService = new MqttService({
      store: mqttStore,
      tap: mqttTap,
      createClient: createMqttClient,
      clientId: newClientId,
      onViewChange: (view) => sendToMain(IPC.mqttChanged, view),
      now: () => Date.now(),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      setRepeating: (fn, ms) => {
        const timer = setInterval(fn, ms);
        return () => clearInterval(timer);
      },
    });
    mqtt = mqttService;
    registerMqttIpc(
      ctx,
      mqttStore,
      () => mqttService.view(),
      (url) => mqttService.test(url),
    );
    mqttService.start();

    const telemetryStore = new TelemetrySettingsStore(join(userData, "telemetry-settings.json"));
    telemetry = new TelemetryManager(telemetryStore, {
      fork: () =>
        utilityProcess.fork(
          join(import.meta.dirname, "telemetry.js"),
          recorderForkArgs({
            userData,
            retentionDays: telemetryStore.load().retentionDays,
            // Debug aid: a replay normally never records, so recordings do not record themselves.
            recordSynthetic: process.env["OVERLAY_RECORD_REPLAY"] === "1",
          }),
          { serviceName: "overlay-telemetry" },
        ),
      createChannel: () => new MessageChannelMain(),
      postPortToRenderer: (sender, port) => {
        if (sender === STREAM_TAP_KEY) {
          tap.attach(port as TapPort);
          return;
        }
        if (sender === MQTT_TAP_KEY) {
          mqttTap.attach(port as TapPort);
          return;
        }
        if (sender === TAGS_TAP_KEY) {
          tagsTap.attach(port as TapPort);
          return;
        }
        const contents = sender as WebContents;
        if (!contents.isDestroyed()) {
          contents.postMessage(IPC.telemetryPort, null, [port as Electron.MessagePortMain]);
        }
      },
      isOverlaySender: (sender) => fromOverlay(sender as WebContents),
      nowMs: () => Date.now(),
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      onSettingsChange: (settings) => {
        tray?.refresh();
        // Carries the replay path: main window only.
        sendToMain(IPC.telemetrySourceChanged, sourceViewOf(settings));
      },
      onContextChange: (context) => {
        // Sims fill in the car and session one after another while loading: let it settle.
        clearTimeout(contextTimer);
        contextTimer = setTimeout(() => switcher.setContext(context), CONTEXT_SETTLE_MS);
      },
      onStatusChange: (status) => {
        broadcast(IPC.telemetryStatusChanged, status);
        overlays?.setActiveSim(
          status.source === "iracing" || status.source === "lmu" ? status.source : null,
        );
        if (
          shouldMinimiseOnConnect({
            previous: lastTelemetryStatus,
            next: status.status,
            enabled: appSettings?.load().general.minimiseOnConnect === true,
          }) &&
          mainWindow &&
          !mainWindow.isDestroyed() &&
          mainWindow.isVisible()
        ) {
          mainWindow.minimize();
        }
        lastTelemetryStatus = status.status;
      },
    });
    registerTelemetryIpc(ctx, telemetry);
    // The Fuel overlay's "Keep fuel data" option reaches the telemetry process through the manager.
    const keepFuelData = (s: { options: Record<string, unknown> } | undefined): boolean =>
      s?.options["keep-fuel-data"] === true;
    telemetry.setFuelOptions({ keepFuelData: keepFuelData(overlaySettings.get("fuel")) });
    // So does the Setup Compare overlay's "Pin baseline": turning it on pins the loaded setup.
    const pinBaseline = (s: { options: Record<string, unknown> } | undefined): boolean =>
      s?.options["pin-baseline"] === true;
    telemetry.setSetupCompareOptions({
      pinBaseline: pinBaseline(overlaySettings.get("setup-compare")),
    });
    overlaySettings.onChange((id, s) => {
      if (id === "fuel") telemetry?.setFuelOptions({ keepFuelData: keepFuelData(s) });
      if (id === "setup-compare")
        telemetry?.setSetupCompareOptions({ pinBaseline: pinBaseline(s) });
    });
    telemetry.start();

    updater = new Updater({
      getAutoUpdater: () => pkg.autoUpdater,
      prepareToQuit: async () => {
        shuttingDown = true;
        quitting = true;
        // The installer stops our processes shortly after it starts: finish the recordings first.
        await Promise.allSettled([telemetry?.shutdown(), capture?.shutdown()]);
        overlays?.flushSave();
        overlaySettings?.flush();
      },
      settings: new UpdateSettingsStore(join(userData, "updates.json")),
      channel: BUILD_INFO.channel,
      isPackaged: app.isPackaged,
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      setRepeating: (fn, ms) => {
        const timer = setInterval(fn, ms);
        return () => clearInterval(timer);
      },
      onChange: () => {
        tray?.refresh();
        if (updater) sendToMain(IPC.updatesChanged, updateViewOf(updater));
      },
    });
    registerUpdateIpc(ctx, updater);

    tray = new AppTray(
      manager,
      capture,
      telemetry,
      updater,
      {
        showMainWindow,
        quit: () => app.quit(),
      },
      appSettingsStore,
      () => hotkeysStore?.load().bindings["toggle-edit"]?.key,
    );
    updater.start();

    // Keyboard shortcuts and wheel / button-box buttons, shared by every layout.
    const keyStore = new HotkeysStore(join(userData, "hotkeys.json"));
    hotkeysStore = keyStore;
    // The tray's Locked item shows the lock / unlock key.
    keyStore.onChange(() => tray?.refresh());
    tray.refresh();
    const hotkeyService = new HotkeysService({
      store: keyStore,
      registrar: globalShortcut,
      run: (actionId) =>
        runHotkeyAction(actionId, {
          overlays: manager,
          switcher: () => layoutSwitcher,
          cycleLeaderboardClass,
          toggleSoundsMuted: () =>
            appSettingsStore.update({
              general: { soundsMuted: !appSettingsStore.load().general.soundsMuted },
            }),
          showMainWindow,
        }),
      onChange: (view) => sendToMain(IPC.hotkeysChanged, view),
      onButtonCaptured: (button) => sendToMain(IPC.hotkeysButtonCaptured, button),
      onGamepadDemand: (wanted) => gamepadWindow.setWanted(wanted),
      log: (message) => console.warn(`[hotkeys] ${message}`),
    });
    hotkeys = hotkeyService;
    registerHotkeysIpc(ctx, {
      store: keyStore,
      service: hotkeyService,
      isGamepadSender: (sender) => gamepadWindow.isSender(sender),
    });
    overlaySettings.onRemove((id) => keyStore.removeOverlayToggle(id));
    hotkeyService.start();

    // A start by hand shows the window; a login start (--hidden) stays in the tray.
    if (launchPlan(process.argv, appSettingsStore.load()).showWindow) showMainWindow();
  });

  // Tray app: closing the main window hides it (see its close handler); it must not quit.
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => {
    quitting = true;
    if (shuttingDown) return;
    // Both child processes finish their files (the telemetry recorder's last rows and footer, the
    // capture file's gzip trailer and summary) before the app exits.
    const waits: Promise<void>[] = [];
    if (telemetry?.isRunning) waits.push(telemetry.shutdown());
    else void telemetry?.shutdown();
    if (capture?.isRecording) waits.push(capture.shutdown());
    // MQTT publishes "offline" (retained) and disconnects cleanly before the app exits.
    if (mqtt?.isActive) waits.push(mqtt.dispose());
    if (waits.length === 0) return;
    shuttingDown = true;
    event.preventDefault();
    void Promise.allSettled(waits).finally(() => app.quit());
  });
  app.on("will-quit", () => {
    updater?.stop();
    hotkeys?.dispose();
    globalShortcut.unregisterAll();
    gamepadWindow.close();
    void streaming?.dispose();
    engineerQueue.clear();
    void mqtt?.dispose();
    zorder?.dispose();
    twitchChat?.stopAll();
    overlays?.flushSave();
    overlaySettings?.flush();
  });
}
