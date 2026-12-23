import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import type { Bounds } from "../shared/types";

const DISPLAY = { x: 0, y: 0, width: 1920, height: 1080 };
/** The taskbar takes the bottom 48 px. */
const WORK_AREA = { ...DISPLAY, height: 1032 };

const windows: FakeWindow[] = [];

class FakeWindow extends EventEmitter {
  bounds: Bounds;
  webContents = { send: vi.fn() };
  constructor(options: Bounds) {
    super();
    this.bounds = pick(options);
    windows.push(this);
  }
  getBounds(): Bounds {
    return { ...this.bounds };
  }
  setBounds(b: Bounds): void {
    this.bounds = pick(b);
  }
  isDestroyed(): boolean {
    return false;
  }
  close(): void {}
  setMinimumSize(): void {}
  setAlwaysOnTop(): void {}
  setVisibleOnAllWorkspaces(): void {}
  setIgnoreMouseEvents(): void {}
}

function pick({ x, y, width, height }: Bounds): Bounds {
  return { x, y, width, height };
}

vi.mock("electron", () => {
  const display = { bounds: DISPLAY, workArea: WORK_AREA };
  return {
    BrowserWindow: FakeWindow,
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayMatching: () => display,
    },
  };
});
vi.mock("./pages", () => ({ loadPage: async () => {}, preloadPath: "" }));

const { OverlayManager } = await import("./overlays");
const { OverlaySettingsStore } = await import("./overlay-settings-store");
type Layout = import("./layout").Layout;

let dir: string;
let saved: Layout;

/** Starts the app's overlay manager with one overlay on; `saved` is what it leaves on disk. */
function startWith(id: string) {
  windows.length = 0;
  const settings = new OverlaySettingsStore(join(dir, "s.json"), OVERLAY_MANIFESTS);
  for (const other of Object.keys(settings.getAll())) {
    settings.update(other, { enabled: other === id });
  }
  const manager = new OverlayManager({
    layoutStore: {
      load: () => structuredClone(saved),
      save: (layout) => {
        saved = JSON.parse(JSON.stringify(layout)) as Layout;
      },
    },
    overlaySettings: settings,
    manifests: OVERLAY_MANIFESTS,
    opacityWorkaround: false,
    onStateChange: () => {},
  });
  manager.start();
  const win = windows[0];
  if (!win) throw new Error("no window");
  const drag = (x: number, y: number): void => {
    win.bounds = { ...win.bounds, x, y };
    win.emit("moved");
  };
  const sender = win.webContents as unknown as Electron.WebContents;
  return { manager, win, drag, sender, settings };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "overlay-manager-"));
  saved = {};
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("saved overlay positions", () => {
  it.each([
    ["incident-bar", 300, 250],
    ["flat-track-map", 500, 1040],
    ["relative", 300, 780],
    ["relative", 1700, 400],
  ])("%s dragged to %i, %i is there after a restart", (id, x, y) => {
    const first = startWith(id);
    first.drag(x, y);
    first.manager.flushSave();
    first.settings.flush();
    const { win, settings } = startWith(id);
    expect(win.bounds).toMatchObject({ x, y });
    settings.flush();
  });

  it("returns to the dragged position after the content grew and shrank", () => {
    const { manager, win, drag, sender, settings } = startWith("relative");
    drag(300, 780);
    manager.setContentFitFromSender(sender, { width: 400, height: 500 });
    expect(win.bounds.y).toBe(580);
    manager.setContentFitFromSender(sender, { width: 400, height: 300 });
    expect(win.bounds).toMatchObject({ x: 300, y: 780, height: 300 });
    settings.flush();
  });

  it("returns to the dragged position after another layout was shown", () => {
    const { manager, win, drag, settings } = startWith("relative");
    drag(300, 900);
    const here = manager.getLayout();
    manager.replaceLayout({
      relative: { x: 10, y: 10, width: 424, height: 300, scalePct: 100 },
    });
    expect(win.bounds).toMatchObject({ x: 10, y: 10 });
    manager.replaceLayout(here);
    expect(win.bounds).toMatchObject({ x: 300, y: 900 });
    settings.flush();
  });

  it("fits the content again when another layout was saved with a taller window", () => {
    const { manager, win, drag, sender, settings } = startWith("leaderboard");
    drag(300, 200);
    manager.setContentFitFromSender(sender, { width: 571, height: 260 });
    const saved = manager.getLayout()["leaderboard"];
    // The rows are the same, so the window's content reports nothing after the switch.
    manager.replaceLayout({ leaderboard: { ...saved!, x: 700, y: 100, height: 370 } });
    expect(win.bounds).toMatchObject({ x: 700, y: 100, height: 260 });
    expect(manager.getLayout()["leaderboard"]).toMatchObject({ x: 700, y: 100, height: 260 });
    settings.flush();
  });

  it("keeps the height the user chose while Show all is on", () => {
    const { manager, win, sender, settings } = startWith("leaderboard");
    manager.setContentFitFromSender(sender, { width: 571, height: 260 });
    settings.update("leaderboard", { options: { "show-all": true } });
    const saved = manager.getLayout()["leaderboard"];
    manager.replaceLayout({ leaderboard: { ...saved!, height: 700 } });
    expect(win.bounds.height).toBe(700);
    settings.flush();
  });
});
