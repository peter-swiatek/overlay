/** The actions a hotkey can run, apart from the per-overlay "show / hide one overlay" ones. */
export const FIXED_HOTKEY_ACTIONS = [
  "toggle-visible",
  "toggle-edit",
  "layout-next",
  "layout-prev",
  "layout-auto",
  "leaderboard-class",
  "mute-sounds",
  "open-window",
] as const;

export type FixedHotkeyAction = (typeof FIXED_HOTKEY_ACTIONS)[number];

/** Prefix of the action that shows or hides one overlay instance: `toggle-overlay:<instanceId>`. */
export const TOGGLE_OVERLAY_PREFIX = "toggle-overlay:";

export function toggleOverlayAction(instanceId: string): string {
  return `${TOGGLE_OVERLAY_PREFIX}${instanceId}`;
}

/** The instance id of a `toggle-overlay:` action, else null. */
export function toggledOverlayOf(actionId: string): string | null {
  if (!actionId.startsWith(TOGGLE_OVERLAY_PREFIX)) return null;
  const id = actionId.slice(TOGGLE_OVERLAY_PREFIX.length);
  return id === "" ? null : id;
}

export function isFixedHotkeyAction(actionId: string): actionId is FixedHotkeyAction {
  return (FIXED_HOTKEY_ACTIONS as readonly string[]).includes(actionId);
}

/** A wheel or button-box button, keyed by the device's Gamepad API id so it survives reordering. */
export interface ButtonBinding {
  /** `Gamepad.id` of the device. */
  deviceId: string;
  /** A short name for showing the binding (kept so it reads well while the device is unplugged). */
  deviceName: string;
  /** Index into `Gamepad.buttons`. */
  button: number;
}

export interface HotkeyBinding {
  /** An Electron accelerator ("Control+Shift+F9"). */
  key?: string;
  button?: ButtonBinding;
}

export interface HotkeysConfig {
  version: 1;
  enabled: boolean;
  /** Keyed by action id; an action with neither a key nor a button has no entry. */
  bindings: Record<string, HotkeyBinding>;
  /** Overlay instance ids that have a "show / hide one overlay" row, in the order added. */
  overlayToggles: string[];
}

export const DEFAULT_HOTKEYS: HotkeysConfig = {
  version: 1,
  enabled: true,
  bindings: {
    "toggle-visible": { key: "Control+Shift+F9" },
    "toggle-edit": { key: "Control+Shift+F10" },
    "layout-next": { key: "Control+Shift+PageDown" },
    "layout-prev": { key: "Control+Shift+PageUp" },
  },
  overlayToggles: [],
};

/** A wheel or button box the button window can see right now. */
export interface GamepadDevice {
  id: string;
  name: string;
}

/** What the Hotkeys page shows. */
export interface HotkeysView {
  config: HotkeysConfig;
  /** Connected wheels and button boxes (they appear after their first button press). */
  devices: GamepadDevice[];
  /** Action ids whose key could not be registered (another app may hold it). */
  failedKeys: string[];
}

/** What the Hotkeys page is doing: global shortcuts and buttons pause while it captures. */
export type HotkeyCapture = "key" | "button" | null;

/** A binding change from the page: null clears that half, undefined leaves it as it is. */
export interface HotkeyBindingPatch {
  key?: string | null;
  button?: ButtonBinding | null;
}

// Electron accelerators -------------------------------------------------------------------------

export const ACCELERATOR_MODIFIERS = ["Control", "Alt", "Shift", "Super"] as const;
export type AcceleratorModifier = (typeof ACCELERATOR_MODIFIERS)[number];

const NAMED_KEYS = [
  "Space",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Enter",
  "Up",
  "Down",
  "Left",
  "Right",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Escape",
  "numdec",
  "numadd",
  "numsub",
  "nummult",
  "numdiv",
];
const PUNCTUATION = ["-", "=", "[", "]", "\\", ";", "'", ",", ".", "/", "`"];

/** True for an accelerator key name this app produces (A-Z, 0-9, F1-F24, num0-num9 and more). */
export function isAcceleratorKey(key: string): boolean {
  return (
    /^[A-Z0-9]$/.test(key) ||
    /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ||
    /^num[0-9]$/.test(key) ||
    NAMED_KEYS.includes(key) ||
    PUNCTUATION.includes(key)
  );
}

export interface ParsedAccelerator {
  modifiers: AcceleratorModifier[];
  key: string;
}

/**
 * Splits "Control+Shift+F9" into its modifiers (in canonical order) and key; null for anything
 * that is not modifiers followed by one known key.
 */
export function parseAccelerator(text: string): ParsedAccelerator | null {
  if (text.length === 0 || text.length > 64) return null;
  const parts = text.split("+");
  const key = parts.pop();
  if (key === undefined || !isAcceleratorKey(key)) return null;
  const mods = new Set<AcceleratorModifier>();
  for (const part of parts) {
    const mod = ACCELERATOR_MODIFIERS.find((m) => m === part);
    if (mod === undefined || mods.has(mod)) return null;
    mods.add(mod);
  }
  return { modifiers: ACCELERATOR_MODIFIERS.filter((m) => mods.has(m)), key };
}

/** The canonical spelling (modifiers in a fixed order), so equal combinations compare equal. */
export function normalizeAccelerator(text: string): string | null {
  const parsed = parseAccelerator(text);
  return parsed === null ? null : [...parsed.modifiers, parsed.key].join("+");
}

const MODIFIER_LABELS: Record<string, string> = {
  Control: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
  Super: "Win",
};

const KEY_LABELS: Record<string, string> = {
  PageUp: "PgUp",
  PageDown: "PgDn",
  Delete: "Del",
  Insert: "Ins",
  Escape: "Esc",
  numadd: "Num +",
  numsub: "Num -",
  nummult: "Num *",
  numdiv: "Num /",
  numdec: "Num .",
};

/** "Control+Shift+F9" as "Ctrl + Shift + F9". */
export function formatAccelerator(accelerator: string): string {
  const parsed = parseAccelerator(accelerator);
  if (parsed === null) return accelerator;
  const key = /^num[0-9]$/.test(parsed.key)
    ? `Num ${parsed.key.slice(3)}`
    : (KEY_LABELS[parsed.key] ?? parsed.key);
  return [...parsed.modifiers.map((m) => MODIFIER_LABELS[m] ?? m), key].join(" + ");
}

/**
 * A short device name from a `Gamepad.id`: Chromium appends "(Vendor: 0eb7 Product: 0006)" or
 * "(STANDARD GAMEPAD ...)", and some platforms prefix "0eb7-0006-". Those parts are dropped.
 */
export function shortDeviceName(id: string): string {
  let name = id
    .replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, "")
    .replace(/\s*\((?:[^()]*Vendor:[^()]*|[^()]*STANDARD GAMEPAD[^()]*)\)\s*$/i, "")
    .trim();
  if (name === "") name = "Controller";
  return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}
