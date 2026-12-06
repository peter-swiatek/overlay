import {
  isFixedHotkeyAction,
  shortDeviceName,
  toggledOverlayOf,
  type ButtonBinding,
  type GamepadDevice,
  type HotkeyCapture,
  type HotkeysConfig,
  type HotkeysView,
} from "../shared/hotkeys-types";
import type { HotkeysStore } from "./hotkeys-store";

/** What the hotkey actions drive. Each is a call the app already has; the switcher may not exist yet. */
export interface HotkeyActionDeps {
  overlays: {
    toggleVisible(): void;
    toggleEditMode(): void;
    toggleHiddenByHotkey(instanceId: string): void;
  };
  /** The layout switcher once it has started; undefined before. */
  switcher(): { step(direction: 1 | -1): unknown; resumeAutomatic(): unknown } | undefined;
  cycleLeaderboardClass(): void;
  toggleSoundsMuted(): void;
  showMainWindow(): void;
}

/** Runs one action; false for an unknown id (or a layout action before the switcher exists). */
export function runHotkeyAction(actionId: string, deps: HotkeyActionDeps): boolean {
  const overlay = toggledOverlayOf(actionId);
  if (overlay !== null) {
    deps.overlays.toggleHiddenByHotkey(overlay);
    return true;
  }
  if (!isFixedHotkeyAction(actionId)) return false;
  switch (actionId) {
    case "toggle-visible":
      deps.overlays.toggleVisible();
      return true;
    case "toggle-edit":
      deps.overlays.toggleEditMode();
      return true;
    case "layout-next":
    case "layout-prev":
    case "layout-auto": {
      const switcher = deps.switcher();
      if (!switcher) return false;
      if (actionId === "layout-auto") switcher.resumeAutomatic();
      else switcher.step(actionId === "layout-next" ? 1 : -1);
      return true;
    }
    case "leaderboard-class":
      deps.cycleLeaderboardClass();
      return true;
    case "mute-sounds":
      deps.toggleSoundsMuted();
      return true;
    case "open-window":
      deps.showMainWindow();
      return true;
  }
}

/** Electron's globalShortcut, narrowed so tests can fake it. */
export interface ShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/** Action ids grouped by their key (two actions may share one; both run). */
export function actionsByKey(config: HotkeysConfig): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const [actionId, binding] of Object.entries(config.bindings)) {
    if (binding.key === undefined) continue;
    const list = byKey.get(binding.key);
    if (list) list.push(actionId);
    else byKey.set(binding.key, [actionId]);
  }
  return byKey;
}

/** The actions bound to this device's button. */
export function actionsForButton(
  config: HotkeysConfig,
  deviceId: string,
  button: number,
): string[] {
  const found: string[] = [];
  for (const [actionId, binding] of Object.entries(config.bindings)) {
    const b = binding.button;
    if (b && b.deviceId === deviceId && b.button === button) found.push(actionId);
  }
  return found;
}

export function sanitizeDevices(raw: unknown): GamepadDevice[] | null {
  if (!Array.isArray(raw)) return null;
  const devices: GamepadDevice[] = [];
  for (const item of raw.slice(0, 16) as unknown[]) {
    if (typeof item !== "string" || item.length === 0 || item.length > 256) continue;
    if (devices.some((d) => d.id === item)) continue;
    devices.push({ id: item, name: shortDeviceName(item) });
  }
  return devices;
}

export interface HotkeysServiceDeps {
  store: Pick<HotkeysStore, "load" | "onChange">;
  registrar: ShortcutRegistrar;
  run(actionId: string): void;
  /** Whatever the Hotkeys page shows changed. */
  onChange?: (view: HotkeysView) => void;
  /** A button press while the page captures a button: it becomes the binding. */
  onButtonCaptured?: (button: ButtonBinding) => void;
  /** Whether the button window should run (the page is open, or a button binding is live). */
  onGamepadDemand?: (wanted: boolean) => void;
  log?: (message: string) => void;
}

/**
 * Turns the stored bindings into live hotkeys: global shortcuts for keys (they work while the
 * sim has focus) and button presses reported by the button window. Re-registers on every change.
 */
export class HotkeysService {
  /** Accelerators registered now. */
  private registered: string[] = [];
  private failedKeys: string[] = [];
  private devices: GamepadDevice[] = [];
  private capture: HotkeyCapture = null;
  private pageOpen = false;
  private gamepadWanted = false;

  constructor(private readonly deps: HotkeysServiceDeps) {}

  start(): void {
    this.deps.store.onChange(() => {
      this.apply();
      this.emit();
    });
    this.apply();
    this.updateGamepadDemand();
  }

  view(): HotkeysView {
    return {
      config: this.deps.store.load(),
      devices: [...this.devices],
      failedKeys: [...this.failedKeys],
    };
  }

  get capturing(): HotkeyCapture {
    return this.capture;
  }

  /**
   * The Hotkeys page is open (or not) and capturing a key, a button or nothing. Global shortcuts
   * and button actions pause while it captures, so pressing a bound combination does not run it.
   */
  setPageState(open: boolean, capture: HotkeyCapture): void {
    const nextCapture = open ? capture : null;
    const changed = nextCapture !== this.capture;
    this.pageOpen = open;
    this.capture = nextCapture;
    if (changed) this.apply();
    this.updateGamepadDemand();
  }

  /** The button window's list of connected devices (Gamepad.id strings). */
  setDevices(raw: unknown): void {
    const devices = sanitizeDevices(raw);
    if (devices === null) return;
    if (JSON.stringify(devices) === JSON.stringify(this.devices)) return;
    this.devices = devices;
    this.emit();
  }

  /** A button went down on a device (reported once per press by the button window). */
  handleButton(deviceId: unknown, button: unknown): void {
    if (typeof deviceId !== "string" || deviceId.length === 0 || deviceId.length > 256) return;
    if (typeof button !== "number" || !Number.isInteger(button) || button < 0 || button > 127) {
      return;
    }
    if (this.capture === "button") {
      this.deps.onButtonCaptured?.({ deviceId, deviceName: shortDeviceName(deviceId), button });
      return;
    }
    const config = this.deps.store.load();
    if (this.capture !== null || !config.enabled) return;
    for (const actionId of actionsForButton(config, deviceId, button)) this.deps.run(actionId);
  }

  /** Unregisters every key this service registered (app quit). */
  dispose(): void {
    for (const accelerator of this.registered) this.deps.registrar.unregister(accelerator);
    this.registered = [];
  }

  private apply(): void {
    this.dispose();
    const config = this.deps.store.load();
    const failed: string[] = [];
    if (config.enabled && this.capture === null) {
      for (const [accelerator, actions] of actionsByKey(config)) {
        let ok = false;
        try {
          ok = this.deps.registrar.register(accelerator, () => {
            for (const actionId of actions) this.deps.run(actionId);
          });
        } catch (error) {
          this.deps.log?.(`Could not register ${accelerator}: ${String(error)}`);
        }
        if (ok) this.registered.push(accelerator);
        else {
          this.deps.log?.(`Could not register ${accelerator} (another app may be using it)`);
          failed.push(...actions);
        }
      }
    }
    // While capturing nothing is registered on purpose: keep the last result for the page.
    if (this.capture !== null) return;
    const changed = JSON.stringify(failed) !== JSON.stringify(this.failedKeys);
    this.failedKeys = failed;
    if (changed) this.emit();
    this.updateGamepadDemand();
  }

  private updateGamepadDemand(): void {
    const config = this.deps.store.load();
    const hasButtons = Object.values(config.bindings).some((b) => b.button !== undefined);
    const wanted = this.pageOpen || (config.enabled && hasButtons);
    if (wanted === this.gamepadWanted) return;
    this.gamepadWanted = wanted;
    this.deps.onGamepadDemand?.(wanted);
  }

  private emit(): void {
    this.deps.onChange?.(this.view());
  }
}
