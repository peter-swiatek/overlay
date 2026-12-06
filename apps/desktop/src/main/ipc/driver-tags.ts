import { readFile, stat, writeFile } from "node:fs/promises";
import { BrowserWindow, dialog, ipcMain, type FileFilter, type WebContents } from "electron";
import type { SessionDriver } from "../../shared/driver-tags-types";
import { IPC } from "../../shared/types";
import type { DriverTagsStore } from "../driver-tags-store";
import type { IpcContext } from "./context";

/** The largest file the import reads (a few thousand drivers is well under this). */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export const DRIVER_TAGS_FILE_FILTER: FileFilter = { name: "Driver tags", extensions: ["json"] };
export const DRIVER_TAGS_FILE_NAME = "driver-tags.json";

/** The dialogs and files the import and export use; injected so tests need no Electron. */
export interface DriverTagsFileDeps {
  pickOpen(sender: WebContents): Promise<string | null>;
  pickSave(sender: WebContents): Promise<string | null>;
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
}

export const electronDriverTagsFileDeps: DriverTagsFileDeps = {
  // Modal to the asking window so the dialog cannot hide behind it.
  pickOpen: async (sender) => {
    const options = {
      title: "Import driver tags",
      filters: [DRIVER_TAGS_FILE_FILTER],
      properties: ["openFile" as const],
    };
    const parent = BrowserWindow.fromWebContents(sender);
    const r = await (parent
      ? dialog.showOpenDialog(parent, options)
      : dialog.showOpenDialog(options));
    return r.canceled ? null : (r.filePaths[0] ?? null);
  },
  pickSave: async (sender) => {
    const options = {
      title: "Export driver tags",
      defaultPath: DRIVER_TAGS_FILE_NAME,
      filters: [DRIVER_TAGS_FILE_FILTER],
    };
    const parent = BrowserWindow.fromWebContents(sender);
    const r = await (parent
      ? dialog.showSaveDialog(parent, options)
      : dialog.showSaveDialog(options));
    return r.canceled ? null : (r.filePath ?? null);
  },
  readText: async (path) => {
    if ((await stat(path)).size > MAX_IMPORT_BYTES) throw new Error("File too large");
    return readFile(path, "utf8");
  },
  writeText: (path, text) => writeFile(path, text, "utf8"),
};

type Store = Pick<
  DriverTagsStore,
  "load" | "map" | "saveTag" | "removeTag" | "setDriver" | "removeDriver" | "importData"
>;

export interface DriverTagsIpcDeps {
  store: Store;
  files: DriverTagsFileDeps;
  sessionDrivers(): Promise<SessionDriver[]>;
}

type Handler = (sender: WebContents, ...args: unknown[]) => unknown;

/** The pure handlers, keyed by channel; `registerDriverTagsIpc` binds them to Electron. */
export function driverTagsHandlers(
  ctx: Pick<IpcContext, "isSettingsSender" | "isOverlaySender" | "deny">,
  deps: DriverTagsIpcDeps,
): Record<string, Handler> {
  const { store, files } = deps;
  const page = (channel: string, sender: WebContents): void => {
    if (!ctx.isSettingsSender(sender)) ctx.deny(channel);
  };
  return {
    // Overlay windows and the main window (its previews) read the lookup.
    [IPC.driverTagsMapGet]: (sender) => {
      if (!ctx.isOverlaySender(sender) && !ctx.isSettingsSender(sender)) {
        ctx.deny(IPC.driverTagsMapGet);
      }
      return store.map();
    },
    [IPC.driverTagsGet]: (sender) => {
      page(IPC.driverTagsGet, sender);
      return store.load();
    },
    [IPC.driverTagsSaveTag]: (sender, tag) => {
      page(IPC.driverTagsSaveTag, sender);
      return store.saveTag(tag);
    },
    [IPC.driverTagsRemoveTag]: (sender, id) => {
      page(IPC.driverTagsRemoveTag, sender);
      return store.removeTag(id);
    },
    [IPC.driverTagsSetDriver]: (sender, driver) => {
      page(IPC.driverTagsSetDriver, sender);
      return store.setDriver(driver);
    },
    [IPC.driverTagsRemoveDriver]: (sender, sim, key) => {
      page(IPC.driverTagsRemoveDriver, sender);
      return store.removeDriver(sim, key);
    },
    [IPC.driverTagsSession]: (sender) => {
      page(IPC.driverTagsSession, sender);
      return deps.sessionDrivers();
    },
    [IPC.driverTagsExport]: async (sender) => {
      page(IPC.driverTagsExport, sender);
      const path = await files.pickSave(sender);
      if (path === null) return false;
      await files.writeText(path, `${JSON.stringify(store.load(), null, 2)}\n`);
      return true;
    },
    // Resolves null when cancelled; throws (the page shows it) for a file that is not ours.
    [IPC.driverTagsImport]: async (sender) => {
      page(IPC.driverTagsImport, sender);
      const path = await files.pickOpen(sender);
      if (path === null) return null;
      let data: unknown;
      try {
        data = JSON.parse(await files.readText(path)) as unknown;
      } catch {
        throw new Error("That file could not be read as driver tags.");
      }
      const result = store.importData(data);
      if (result === null) throw new Error("That file is not a driver tags export.");
      return result;
    },
  };
}

export function registerDriverTagsIpc(ctx: IpcContext, deps: DriverTagsIpcDeps): void {
  for (const [channel, handler] of Object.entries(driverTagsHandlers(ctx, deps))) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handler(event.sender, ...args));
  }
}
