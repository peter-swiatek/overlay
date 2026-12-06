import { ipcMain, type WebContents } from "electron";
import type { HotkeyCapture, HotkeysView } from "../../shared/hotkeys-types";
import { IPC } from "../../shared/types";
import type { HotkeysService } from "../hotkeys";
import type { HotkeysStore } from "../hotkeys-store";
import type { IpcContext } from "./context";

type Senders = Pick<IpcContext, "isSettingsSender" | "deny">;
type Store = Pick<
  HotkeysStore,
  "setEnabled" | "setBinding" | "addOverlayToggle" | "removeOverlayToggle"
>;

/** The pure handlers, keyed by channel; `registerHotkeysIpc` binds them to Electron. */
export function hotkeysHandlers(
  ctx: Senders,
  store: Store,
  service: Pick<HotkeysService, "view">,
): Record<string, (sender: WebContents, ...args: unknown[]) => HotkeysView> {
  const guard = (channel: string, sender: WebContents): void => {
    if (!ctx.isSettingsSender(sender)) ctx.deny(channel);
  };
  return {
    [IPC.hotkeysGet]: (sender) => {
      guard(IPC.hotkeysGet, sender);
      return service.view();
    },
    [IPC.hotkeysSetEnabled]: (sender, on) => {
      guard(IPC.hotkeysSetEnabled, sender);
      store.setEnabled(on);
      return service.view();
    },
    [IPC.hotkeysSetBinding]: (sender, actionId, patch) => {
      guard(IPC.hotkeysSetBinding, sender);
      store.setBinding(actionId, patch);
      return service.view();
    },
    [IPC.hotkeysAddOverlay]: (sender, instanceId) => {
      guard(IPC.hotkeysAddOverlay, sender);
      store.addOverlayToggle(instanceId);
      return service.view();
    },
    [IPC.hotkeysRemoveOverlay]: (sender, instanceId) => {
      guard(IPC.hotkeysRemoveOverlay, sender);
      store.removeOverlayToggle(instanceId);
      return service.view();
    },
  };
}

export function parseCapture(value: unknown): HotkeyCapture {
  return value === "key" || value === "button" ? value : null;
}

export interface HotkeysIpcDeps {
  store: HotkeysStore;
  service: HotkeysService;
  /** True for the button window's contents. */
  isGamepadSender(sender: WebContents): boolean;
}

export function registerHotkeysIpc(ctx: IpcContext, deps: HotkeysIpcDeps): void {
  const { store, service, isGamepadSender } = deps;
  for (const [channel, handler] of Object.entries(hotkeysHandlers(ctx, store, service))) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handler(event.sender, ...args));
  }
  ipcMain.on(IPC.hotkeysPageState, (event, open: unknown, capture: unknown) => {
    if (!ctx.isSettingsSender(event.sender)) return;
    service.setPageState(open === true, parseCapture(capture));
  });
  ipcMain.on(IPC.gamepadButton, (event, deviceId: unknown, button: unknown) => {
    if (!isGamepadSender(event.sender)) return;
    service.handleButton(deviceId, button);
  });
  ipcMain.on(IPC.gamepadDevices, (event, ids: unknown) => {
    if (!isGamepadSender(event.sender)) return;
    service.setDevices(ids);
  });
}
