import { parseInstanceId } from "@overlay/overlays/instances";
import {
  DEFAULT_HOTKEYS,
  isFixedHotkeyAction,
  normalizeAccelerator,
  toggledOverlayOf,
  toggleOverlayAction,
  type ButtonBinding,
  type HotkeyBinding,
  type HotkeyBindingPatch,
  type HotkeysConfig,
} from "../shared/hotkeys-types";
import { readJsonFile, writeJsonFileAtomic } from "./json-file";

const MAX_TOGGLES = 64;
const MAX_ID_LENGTH = 256;
const MAX_NAME_LENGTH = 128;
const MAX_BUTTON = 127;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shortString(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

/** An overlay instance id as the overlay settings store keys it ("relative", "relative:2"). */
function isInstanceId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && parseInstanceId(value) !== null;
}

export function sanitizeButton(raw: unknown): ButtonBinding | undefined {
  if (!isRecord(raw)) return undefined;
  const deviceId = shortString(raw["deviceId"], MAX_ID_LENGTH);
  const deviceName = shortString(raw["deviceName"], MAX_NAME_LENGTH);
  const button = raw["button"];
  if (deviceId === undefined || deviceName === undefined) return undefined;
  if (typeof button !== "number" || !Number.isInteger(button) || button < 0) return undefined;
  if (button > MAX_BUTTON) return undefined;
  return { deviceId, deviceName, button };
}

export function sanitizeKey(raw: unknown): string | undefined {
  return typeof raw === "string" ? (normalizeAccelerator(raw) ?? undefined) : undefined;
}

function sanitizeBinding(raw: unknown): HotkeyBinding | undefined {
  if (!isRecord(raw)) return undefined;
  const key = sanitizeKey(raw["key"]);
  const button = sanitizeButton(raw["button"]);
  const binding: HotkeyBinding = {};
  if (key !== undefined) binding.key = key;
  if (button !== undefined) binding.button = button;
  return key === undefined && button === undefined ? undefined : binding;
}

/** True for a fixed action, or a per-overlay action whose overlay has a row. */
function knownAction(actionId: string, toggles: readonly string[]): boolean {
  if (isFixedHotkeyAction(actionId)) return true;
  const overlay = toggledOverlayOf(actionId);
  return overlay !== null && toggles.includes(overlay);
}

/**
 * Reads a stored file: missing or unreadable means the defaults; otherwise every bad entry is
 * dropped (unknown actions, malformed keys or buttons, duplicate or invalid overlay rows). Bindings
 * are taken as stored, so a default the user cleared stays cleared.
 */
export function sanitizeHotkeys(raw: unknown): HotkeysConfig {
  if (!isRecord(raw) || raw["version"] !== 1) return structuredClone(DEFAULT_HOTKEYS);
  const toggles: string[] = [];
  if (Array.isArray(raw["overlayToggles"])) {
    for (const id of raw["overlayToggles"] as unknown[]) {
      if (isInstanceId(id) && !toggles.includes(id) && toggles.length < MAX_TOGGLES) {
        toggles.push(id);
      }
    }
  }
  const bindings: Record<string, HotkeyBinding> = {};
  const rawBindings = raw["bindings"];
  if (isRecord(rawBindings)) {
    for (const actionId of Object.keys(rawBindings)) {
      if (!knownAction(actionId, toggles)) continue;
      const binding = sanitizeBinding(rawBindings[actionId]);
      if (binding) bindings[actionId] = binding;
    }
  }
  return {
    version: 1,
    enabled: typeof raw["enabled"] === "boolean" ? raw["enabled"] : DEFAULT_HOTKEYS.enabled,
    bindings,
    overlayToggles: toggles,
  };
}

/** The hotkeys file (`hotkeys.json` in userData): bindings shared by every layout. */
export class HotkeysStore {
  private current: HotkeysConfig = structuredClone(DEFAULT_HOTKEYS);
  private loaded = false;
  private readonly listeners = new Set<(config: HotkeysConfig) => void>();

  constructor(private readonly file: string) {}

  load(): HotkeysConfig {
    if (!this.loaded) {
      this.current = sanitizeHotkeys(readJsonFile(this.file));
      this.loaded = true;
    }
    return this.current;
  }

  setEnabled(enabled: unknown): HotkeysConfig {
    if (typeof enabled !== "boolean") return this.load();
    return this.commit({ ...this.load(), enabled });
  }

  /** Changes one action's key and/or button; invalid values and unknown actions are ignored. */
  setBinding(actionId: unknown, patch: unknown): HotkeysConfig {
    const config = this.load();
    if (typeof actionId !== "string" || !knownAction(actionId, config.overlayToggles)) {
      return config;
    }
    if (!isRecord(patch)) return config;
    const p = patch as HotkeyBindingPatch;
    const next: HotkeyBinding = { ...config.bindings[actionId] };
    if (p.key === null) delete next.key;
    else if (p.key !== undefined) {
      const key = sanitizeKey(p.key);
      if (key === undefined) return config;
      next.key = key;
    }
    if (p.button === null) delete next.button;
    else if (p.button !== undefined) {
      const button = sanitizeButton(p.button);
      if (button === undefined) return config;
      next.button = button;
    }
    const bindings = { ...config.bindings };
    if (next.key === undefined && next.button === undefined) delete bindings[actionId];
    else bindings[actionId] = next;
    return this.commit({ ...config, bindings });
  }

  addOverlayToggle(instanceId: unknown): HotkeysConfig {
    const config = this.load();
    if (!isInstanceId(instanceId) || config.overlayToggles.includes(instanceId)) return config;
    if (config.overlayToggles.length >= MAX_TOGGLES) return config;
    return this.commit({ ...config, overlayToggles: [...config.overlayToggles, instanceId] });
  }

  /** Drops the row and its bindings (also used when the overlay instance itself is removed). */
  removeOverlayToggle(instanceId: unknown): HotkeysConfig {
    const config = this.load();
    if (typeof instanceId !== "string" || !config.overlayToggles.includes(instanceId)) {
      return config;
    }
    const bindings = { ...config.bindings };
    delete bindings[toggleOverlayAction(instanceId)];
    return this.commit({
      ...config,
      bindings,
      overlayToggles: config.overlayToggles.filter((id) => id !== instanceId),
    });
  }

  private commit(next: HotkeysConfig): HotkeysConfig {
    const before = this.load();
    if (JSON.stringify(next) === JSON.stringify(before)) return before;
    this.current = next;
    try {
      writeJsonFileAtomic(this.file, next);
    } catch (err) {
      console.error("Could not save hotkeys", err);
    }
    for (const listener of this.listeners) listener(next);
    return next;
  }

  onChange(listener: (config: HotkeysConfig) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
