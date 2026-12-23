import { ipcMain, type WebContents } from "electron";
import type { MqttTestResult, MqttView } from "../../shared/mqtt-types";
import { IPC } from "../../shared/types";
import type { MqttStore } from "../mqtt-store";
import type { IpcContext } from "./context";

type Senders = Pick<IpcContext, "isSettingsSender" | "deny">;
type Store = Pick<
  MqttStore,
  | "setEnabled"
  | "setUrl"
  | "setUsername"
  | "setPassword"
  | "setTopicPrefix"
  | "setDiscovery"
  | "setGroup"
>;

/**
 * The pure handlers, keyed by channel; `registerMqttIpc` binds them to Electron. Every change
 * returns the new view, which never holds the password (only whether one is set).
 */
export function mqttHandlers(
  ctx: Senders,
  store: Store,
  view: () => MqttView,
): Record<string, (sender: WebContents, ...args: unknown[]) => MqttView> {
  const handler =
    (channel: string, change: (...args: unknown[]) => unknown) =>
    (sender: WebContents, ...args: unknown[]): MqttView => {
      if (!ctx.isSettingsSender(sender)) ctx.deny(channel);
      change(...args);
      return view();
    };
  return {
    [IPC.mqttGet]: handler(IPC.mqttGet, () => undefined),
    [IPC.mqttSetEnabled]: handler(IPC.mqttSetEnabled, (on) => store.setEnabled(on)),
    [IPC.mqttSetUrl]: handler(IPC.mqttSetUrl, (url) => store.setUrl(url)),
    [IPC.mqttSetUsername]: handler(IPC.mqttSetUsername, (name) => store.setUsername(name)),
    [IPC.mqttSetPassword]: handler(IPC.mqttSetPassword, (pw) => store.setPassword(pw)),
    [IPC.mqttSetTopicPrefix]: handler(IPC.mqttSetTopicPrefix, (p) => store.setTopicPrefix(p)),
    [IPC.mqttSetDiscovery]: handler(IPC.mqttSetDiscovery, (on) => store.setDiscovery(on)),
    [IPC.mqttSetGroup]: handler(IPC.mqttSetGroup, (id, patch) => store.setGroup(id, patch)),
  };
}

/** The Test button's handler: main window only. */
export function mqttTestHandler(
  ctx: Senders,
  test: (url: unknown) => Promise<MqttTestResult>,
): (sender: WebContents, url: unknown) => Promise<MqttTestResult> {
  return (sender, url) => {
    if (!ctx.isSettingsSender(sender)) ctx.deny(IPC.mqttTest);
    return test(url);
  };
}

export function registerMqttIpc(
  ctx: IpcContext,
  store: MqttStore,
  view: () => MqttView,
  test: (url: unknown) => Promise<MqttTestResult>,
): void {
  for (const [channel, handle] of Object.entries(mqttHandlers(ctx, store, view))) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handle(event.sender, ...args));
  }
  const testHandle = mqttTestHandler(ctx, test);
  ipcMain.handle(IPC.mqttTest, (event, url: unknown) => testHandle(event.sender, url));
}
