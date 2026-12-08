import { BrowserWindow, screen, type WebContents } from "electron";
import { loadPage, preloadPath } from "./pages";
import { buildGamepadWindowOptions } from "./window-options";

/**
 * The button window: a 1x1 transparent, click-through page in the bottom-right corner of the
 * primary display that polls the Gamepad API and reports button presses to main. It runs only
 * while something needs it (the Hotkeys page is open, or a button binding is live).
 *
 * NOTE: background gamepad input (the sim focused, this app not) must be verified on Windows
 * with a real wheel and button box; Chromium's gamepad backends differ by platform.
 */
export class GamepadWindow {
  private win: BrowserWindow | undefined;

  setWanted(wanted: boolean): void {
    if (wanted) this.open();
    else this.close();
  }

  isSender(sender: WebContents): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.webContents === sender;
  }

  close(): void {
    const win = this.win;
    this.win = undefined;
    if (win && !win.isDestroyed()) win.close();
  }

  private open(): void {
    if (this.win && !this.win.isDestroyed()) return;
    const area = screen.getPrimaryDisplay().workArea;
    const win = new BrowserWindow(
      buildGamepadWindowOptions(
        { x: area.x + area.width - 1, y: area.y + area.height - 1 },
        preloadPath,
      ),
    );
    this.win = win;
    win.setIgnoreMouseEvents(true);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.showInactive();
    });
    win.on("closed", () => {
      if (this.win === win) this.win = undefined;
    });
    void loadPage(win, "gamepad");
  }
}
