import { ipcMain } from "electron";
import { IPC, type UpdateView } from "../../shared/types";
import type { Updater } from "../updater";
import type { IpcContext } from "./context";

type Sender = Electron.WebContents;
type Handler = (event: { sender: Sender }, ...args: unknown[]) => UpdateView | Promise<void>;
type Senders = Pick<IpcContext, "isSettingsSender" | "deny">;
export type UpdaterView = Pick<
  Updater,
  "enabled" | "getState" | "allowPrerelease" | "checkNow" | "setAllowPrerelease" | "restartToUpdate"
>;

export function updateViewOf(updater: UpdaterView): UpdateView {
  return {
    enabled: updater.enabled,
    state: updater.getState(),
    allowPrerelease: updater.allowPrerelease,
  };
}

/** The `updates:*` handlers as plain functions (main window only), so tests need no Electron. */
export function createUpdateIpcHandlers(
  ctx: Senders,
  updater: UpdaterView,
): Record<string, Handler> {
  const guard = (channel: string, sender: Sender): void => {
    if (!ctx.isSettingsSender(sender)) ctx.deny(channel);
  };
  return {
    [IPC.updatesGet]: (event) => {
      guard(IPC.updatesGet, event.sender);
      return updateViewOf(updater);
    },
    [IPC.updatesCheck]: (event) => {
      guard(IPC.updatesCheck, event.sender);
      if (updater.enabled) updater.checkNow();
      return updateViewOf(updater);
    },
    [IPC.updatesSetPrerelease]: (event, on) => {
      guard(IPC.updatesSetPrerelease, event.sender);
      if (typeof on === "boolean") updater.setAllowPrerelease(on);
      return updateViewOf(updater);
    },
    [IPC.updatesRestart]: (event) => {
      guard(IPC.updatesRestart, event.sender);
      return updater.restartToUpdate();
    },
  };
}

export function registerUpdateIpc(ctx: IpcContext, updater: UpdaterView): void {
  for (const [channel, handler] of Object.entries(createUpdateIpcHandlers(ctx, updater))) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handler(event, ...args));
  }
}
