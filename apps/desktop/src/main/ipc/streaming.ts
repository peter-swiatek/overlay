import { ipcMain, type WebContents } from "electron";
import type { StreamingView } from "../../shared/streaming-types";
import { IPC } from "../../shared/types";
import type { StreamingStore } from "../streaming-store";
import type { IpcContext } from "./context";

type Senders = Pick<IpcContext, "isSettingsSender" | "deny">;
type Store = Pick<
  StreamingStore,
  | "setEnabled"
  | "setPort"
  | "setAllowLan"
  | "setEngineerMessages"
  | "addScene"
  | "renameScene"
  | "removeScene"
  | "setSceneSize"
  | "setSceneFollow"
  | "setSceneItems"
>;

/** The pure handlers, keyed by channel; `registerStreamingIpc` binds them to Electron. */
export function streamingHandlers(
  ctx: Senders,
  store: Store,
  view: () => StreamingView,
): Record<string, (sender: WebContents, ...args: unknown[]) => StreamingView> {
  const handler =
    (channel: string, change: (...args: unknown[]) => unknown) =>
    (sender: WebContents, ...args: unknown[]): StreamingView => {
      if (!ctx.isSettingsSender(sender)) ctx.deny(channel);
      change(...args);
      return view();
    };
  return {
    [IPC.streamingGet]: handler(IPC.streamingGet, () => undefined),
    [IPC.streamingSetEnabled]: handler(IPC.streamingSetEnabled, (on) => store.setEnabled(on)),
    [IPC.streamingSetPort]: handler(IPC.streamingSetPort, (port) => store.setPort(port)),
    [IPC.streamingSetAllowLan]: handler(IPC.streamingSetAllowLan, (on) => store.setAllowLan(on)),
    [IPC.streamingSetEngineerMessages]: handler(IPC.streamingSetEngineerMessages, (on) =>
      store.setEngineerMessages(on),
    ),
    [IPC.streamingAddScene]: handler(IPC.streamingAddScene, () => store.addScene()),
    [IPC.streamingRenameScene]: handler(IPC.streamingRenameScene, (id, name) =>
      store.renameScene(id, name),
    ),
    [IPC.streamingRemoveScene]: handler(IPC.streamingRemoveScene, (id) => store.removeScene(id)),
    [IPC.streamingSetSceneSize]: handler(IPC.streamingSetSceneSize, (id, w, h) =>
      store.setSceneSize(id, w, h),
    ),
    [IPC.streamingSetSceneFollow]: handler(IPC.streamingSetSceneFollow, (id, on) =>
      store.setSceneFollow(id, on),
    ),
    [IPC.streamingSetSceneItems]: handler(IPC.streamingSetSceneItems, (id, items) =>
      store.setSceneItems(id, items),
    ),
  };
}

export function registerStreamingIpc(
  ctx: IpcContext,
  store: StreamingStore,
  view: () => StreamingView,
): void {
  for (const [channel, handle] of Object.entries(streamingHandlers(ctx, store, view))) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handle(event.sender, ...args));
  }
}
