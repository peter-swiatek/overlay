import { contextBridge, ipcRenderer } from "electron";
import { IPC, type OverlayApi } from "../shared/types";

// The sandboxed preload has no DOM typings here; this is the page's own window (isolated world).
const page = globalThis as unknown as {
  postMessage(message: unknown, targetOrigin: string, transfer: unknown[]): void;
};

// Hands the telemetry port to the page without exposing ipcRenderer or the port itself.
ipcRenderer.on(IPC.telemetryPort, (event) => {
  page.postMessage({ type: "telemetry-port" }, "*", [...event.ports]);
});

/** Subscribes to a main-to-renderer channel; returns the unsubscribe function. */
function subscribe<A extends unknown[]>(
  channel: string,
  callback: (...args: A) => void,
): () => void {
  const listener = (_event: unknown, ...args: unknown[]): void => callback(...(args as A));
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: OverlayApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.getAppInfo),
  setDisplaySettings: (patch) => ipcRenderer.invoke(IPC.setDisplaySettings, patch),
  getMetrics: () => ipcRenderer.invoke(IPC.getMetrics),
  startPerfCheck: () => ipcRenderer.invoke(IPC.perfStart),
  cancelPerfCheck: () => ipcRenderer.invoke(IPC.perfCancel),
  onPerfProgress: (callback) => subscribe(IPC.perfProgress, callback),
  getEditMode: () => ipcRenderer.invoke(IPC.getEditMode),
  onEditModeChanged: (callback) => {
    const listener = (_event: unknown, editing: boolean): void => callback(editing);
    ipcRenderer.on(IPC.editModeChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.editModeChanged, listener);
    };
  },
  resizeBy: (dx, dy) => ipcRenderer.send(IPC.resizeBy, dx, dy),
  reportContentMinSize: (size) => ipcRenderer.send(IPC.contentMinSize, size),
  reportContentFitSize: (size) => ipcRenderer.send(IPC.contentFitSize, size),
  reportTableMetrics: (metrics) => ipcRenderer.send(IPC.tableMetrics, metrics),
  reportWebPageRect: (rect) => ipcRenderer.send(IPC.webPageRect, rect),
  onTwitchChat: (callback) => {
    const off = subscribe(IPC.twitchChatEvent, callback);
    ipcRenderer.send(IPC.twitchChatHello);
    return off;
  },
  logos: {
    get: () => ipcRenderer.invoke(IPC.logosGet),
    onChanged: (callback) => subscribe(IPC.logosChanged, callback),
  },
  getCaptureStatus: () => ipcRenderer.invoke(IPC.getCaptureStatus),
  onCaptureStatus: (callback) => {
    const listener = (_event: unknown, status: Parameters<typeof callback>[0]): void =>
      callback(status);
    ipcRenderer.on(IPC.captureStatusChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.captureStatusChanged, listener);
    };
  },
  getCaptureSettings: () => ipcRenderer.invoke(IPC.getCaptureSettings),
  setCaptureSettings: (patch) => ipcRenderer.invoke(IPC.setCaptureSettings, patch),
  subscribeTelemetry: (rateHz) => ipcRenderer.send(IPC.telemetrySubscribe, rateHz),
  overlays: {
    getAll: () => ipcRenderer.invoke(IPC.overlaysGetAll),
    get: (id) => ipcRenderer.invoke(IPC.overlaysGet, id),
    update: (id, patch) => ipcRenderer.invoke(IPC.overlaysUpdate, id, patch),
    reset: (id) => ipcRenderer.invoke(IPC.overlaysReset, id),
    onChanged: (callback) => subscribe(IPC.overlaysChanged, callback),
    addInstance: (sourceId) => ipcRenderer.invoke(IPC.overlaysAddInstance, sourceId),
    removeInstance: (id) => ipcRenderer.invoke(IPC.overlaysRemoveInstance, id),
    onRemoved: (callback) => subscribe(IPC.overlaysRemoved, callback),
    getSizes: () => ipcRenderer.invoke(IPC.overlaysGetSizes),
    onSizesChanged: (callback) => subscribe(IPC.overlaysSizesChanged, callback),
  },
  appState: {
    get: () => ipcRenderer.invoke(IPC.appStateGet),
    set: (patch) => ipcRenderer.invoke(IPC.appStateSet, patch),
    onChanged: (callback) => subscribe(IPC.appStateChanged, callback),
  },
  theme: {
    getState: () => ipcRenderer.invoke(IPC.themeGetState),
    getActive: () => ipcRenderer.invoke(IPC.themeGetActive),
    setActive: (id) => ipcRenderer.invoke(IPC.themeSetActive, id),
    setTypography: (patch) => ipcRenderer.invoke(IPC.themeSetTypography, patch),
    save: (theme) => ipcRenderer.invoke(IPC.themeSave, theme),
    remove: (id) => ipcRenderer.invoke(IPC.themeRemove, id),
    importCode: (code) => ipcRenderer.invoke(IPC.themeImportCode, code),
    exportCode: (id) => ipcRenderer.invoke(IPC.themeExportCode, id),
    importFile: () => ipcRenderer.invoke(IPC.themeImportFile),
    exportFile: (id) => ipcRenderer.invoke(IPC.themeExportFile, id),
    onChanged: (callback) => subscribe(IPC.themeChanged, callback),
  },
  appSettings: {
    get: () => ipcRenderer.invoke(IPC.appSettingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.appSettingsUpdate, patch),
    onChanged: (callback) => subscribe(IPC.appSettingsChanged, callback),
  },
  telemetry: {
    getSource: () => ipcRenderer.invoke(IPC.telemetryGetSource),
    setSource: (source) => ipcRenderer.invoke(IPC.telemetrySetSource, source),
    pickReplayFile: () => ipcRenderer.invoke(IPC.telemetryPickReplay),
    getStatus: () => ipcRenderer.invoke(IPC.telemetryGetStatus),
    onStatus: (callback) => subscribe(IPC.telemetryStatusChanged, callback),
    onSourceChanged: (callback) => subscribe(IPC.telemetrySourceChanged, callback),
  },
  updates: {
    get: () => ipcRenderer.invoke(IPC.updatesGet),
    check: () => ipcRenderer.invoke(IPC.updatesCheck),
    restartToUpdate: () => ipcRenderer.invoke(IPC.updatesRestart),
    setAllowPrerelease: (on) => ipcRenderer.invoke(IPC.updatesSetPrerelease, on),
    onChanged: (callback) => subscribe(IPC.updatesChanged, callback),
  },
  layouts: {
    get: () => ipcRenderer.invoke(IPC.layoutsGet),
    activate: (id) => ipcRenderer.invoke(IPC.layoutsActivate, id),
    create: (match, name) => ipcRenderer.invoke(IPC.layoutsCreate, match, name),
    editBegin: (id) => ipcRenderer.invoke(IPC.layoutsEditBegin, id),
    editEnd: (keep) => ipcRenderer.invoke(IPC.layoutsEditEnd, keep),
    updateSettings: (target, instanceId, patch) =>
      ipcRenderer.invoke(IPC.layoutsUpdateSettings, target, instanceId, patch),
    copySettings: (instanceId, layoutIds, shared) =>
      ipcRenderer.invoke(IPC.layoutsCopySettings, instanceId, layoutIds, shared),
    setOwnSettings: (id, instanceId, on) =>
      ipcRenderer.invoke(IPC.layoutsSetOwnSettings, id, instanceId, on),
    duplicate: (id) => ipcRenderer.invoke(IPC.layoutsDuplicate, id),
    rename: (id, name) => ipcRenderer.invoke(IPC.layoutsRename, id, name),
    remove: (id) => ipcRenderer.invoke(IPC.layoutsRemove, id),
    setMatch: (id, patch) => ipcRenderer.invoke(IPC.layoutsSetMatch, id, patch),
    setAutoSwitch: (on) => ipcRenderer.invoke(IPC.layoutsSetAutoSwitch, on),
    setEnabled: (id, instanceId, on) =>
      ipcRenderer.invoke(IPC.layoutsSetEnabled, id, instanceId, on),
    onChanged: (callback) => subscribe(IPC.layoutsChanged, callback),
  },
  hotkeys: {
    get: () => ipcRenderer.invoke(IPC.hotkeysGet),
    setEnabled: (on) => ipcRenderer.invoke(IPC.hotkeysSetEnabled, on),
    setBinding: (actionId, patch) => ipcRenderer.invoke(IPC.hotkeysSetBinding, actionId, patch),
    addOverlay: (instanceId) => ipcRenderer.invoke(IPC.hotkeysAddOverlay, instanceId),
    removeOverlay: (instanceId) => ipcRenderer.invoke(IPC.hotkeysRemoveOverlay, instanceId),
    setPageState: (open, capture) => ipcRenderer.send(IPC.hotkeysPageState, open, capture),
    onChanged: (callback) => subscribe(IPC.hotkeysChanged, callback),
    onButtonCaptured: (callback) => subscribe(IPC.hotkeysButtonCaptured, callback),
  },
  gamepad: {
    reportButton: (deviceId, button) => ipcRenderer.send(IPC.gamepadButton, deviceId, button),
    reportDevices: (deviceIds) => ipcRenderer.send(IPC.gamepadDevices, deviceIds),
  },
  engineerMessage: {
    get: () => ipcRenderer.invoke(IPC.engineerMessageGet),
    onChanged: (callback) => subscribe(IPC.engineerMessageChanged, callback),
  },
  leaderboardClass: {
    get: () => ipcRenderer.invoke(IPC.leaderboardClassGet),
    onChanged: (callback) => subscribe(IPC.leaderboardClassChanged, callback),
  },
  streaming: {
    get: () => ipcRenderer.invoke(IPC.streamingGet),
    setEnabled: (on) => ipcRenderer.invoke(IPC.streamingSetEnabled, on),
    setPort: (port) => ipcRenderer.invoke(IPC.streamingSetPort, port),
    setAllowLan: (on) => ipcRenderer.invoke(IPC.streamingSetAllowLan, on),
    setEngineerMessages: (on) => ipcRenderer.invoke(IPC.streamingSetEngineerMessages, on),
    addScene: () => ipcRenderer.invoke(IPC.streamingAddScene),
    renameScene: (id, name) => ipcRenderer.invoke(IPC.streamingRenameScene, id, name),
    removeScene: (id) => ipcRenderer.invoke(IPC.streamingRemoveScene, id),
    setSceneSize: (id, width, height) =>
      ipcRenderer.invoke(IPC.streamingSetSceneSize, id, width, height),
    setSceneFollow: (id, on) => ipcRenderer.invoke(IPC.streamingSetSceneFollow, id, on),
    setSceneItems: (id, items) => ipcRenderer.invoke(IPC.streamingSetSceneItems, id, items),
    onChanged: (callback) => subscribe(IPC.streamingChanged, callback),
  },
  mqtt: {
    get: () => ipcRenderer.invoke(IPC.mqttGet),
    setEnabled: (on) => ipcRenderer.invoke(IPC.mqttSetEnabled, on),
    setUrl: (url) => ipcRenderer.invoke(IPC.mqttSetUrl, url),
    setUsername: (name) => ipcRenderer.invoke(IPC.mqttSetUsername, name),
    setPassword: (password) => ipcRenderer.invoke(IPC.mqttSetPassword, password),
    setTopicPrefix: (prefix) => ipcRenderer.invoke(IPC.mqttSetTopicPrefix, prefix),
    setDiscovery: (on) => ipcRenderer.invoke(IPC.mqttSetDiscovery, on),
    setGroup: (id, patch) => ipcRenderer.invoke(IPC.mqttSetGroup, id, patch),
    test: (url) => ipcRenderer.invoke(IPC.mqttTest, url),
    onChanged: (callback) => subscribe(IPC.mqttChanged, callback),
  },
  driverTags: {
    getMap: () => ipcRenderer.invoke(IPC.driverTagsMapGet),
    onMapChanged: (callback) => subscribe(IPC.driverTagsMapChanged, callback),
    get: () => ipcRenderer.invoke(IPC.driverTagsGet),
    saveTag: (tag) => ipcRenderer.invoke(IPC.driverTagsSaveTag, tag),
    removeTag: (id) => ipcRenderer.invoke(IPC.driverTagsRemoveTag, id),
    setDriver: (driver) => ipcRenderer.invoke(IPC.driverTagsSetDriver, driver),
    removeDriver: (sim, key) => ipcRenderer.invoke(IPC.driverTagsRemoveDriver, sim, key),
    importFile: () => ipcRenderer.invoke(IPC.driverTagsImport),
    exportFile: () => ipcRenderer.invoke(IPC.driverTagsExport),
    sessionDrivers: () => ipcRenderer.invoke(IPC.driverTagsSession),
    onChanged: (callback) => subscribe(IPC.driverTagsChanged, callback),
  },
  restartApp: () => ipcRenderer.invoke(IPC.appRestart),
  quit: () => ipcRenderer.invoke(IPC.appQuit),
};

contextBridge.exposeInMainWorld("overlayApi", api);
