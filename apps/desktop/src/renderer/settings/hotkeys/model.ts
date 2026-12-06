import {
  isAcceleratorKey,
  parseAccelerator,
  toggledOverlayOf,
  type ButtonBinding,
  type FixedHotkeyAction,
  type HotkeyBinding,
} from "../../../shared/hotkeys-types";

/** The parts of a KeyboardEvent the capture reads. */
export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** What a key press during capture means. */
export type CaptureResult =
  | { kind: "key"; accelerator: string }
  /** Esc: stop capturing, keep the binding. */
  | { kind: "cancel" }
  /** Backspace or Delete alone: remove the binding. */
  | { kind: "clear" }
  /** A modifier alone (or a key we do not bind): keep waiting. */
  | { kind: "pending" }
  /** A typing key needs Ctrl, Alt or Win, or it would stop that key working everywhere. */
  | { kind: "needs-modifier" };

const CODE_KEYS: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  NumpadDecimal: "numdec",
};

/**
 * The accelerator key for a physical key (`KeyboardEvent.code`), so a binding does not depend
 * on the keyboard layout; null for keys we do not bind (modifiers, media keys and so on).
 */
export function acceleratorKeyOf(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] as string;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1] as string;
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return `num${numpad[1] as string}`;
  if (isAcceleratorKey(code) && /^F\d+$/.test(code)) return code;
  return CODE_KEYS[code] ?? null;
}

/** Keys that may be bound alone: they do not type anything. */
function standsAlone(key: string): boolean {
  return (
    /^F\d+$/.test(key) ||
    /^num/.test(key) ||
    ["Insert", "Home", "End", "PageUp", "PageDown"].includes(key)
  );
}

/** Turns a key press during capture into an Electron accelerator ("Control+Shift+F9"). */
export function acceleratorFromEvent(e: KeyLike): CaptureResult {
  const anyModifier = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
  if (e.key === "Escape" && !anyModifier) return { kind: "cancel" };
  if ((e.key === "Backspace" || e.key === "Delete") && !anyModifier) return { kind: "clear" };
  const key = acceleratorKeyOf(e.code);
  if (key === null) return { kind: "pending" };
  if (!standsAlone(key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
    return { kind: "needs-modifier" };
  }
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Control");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  parts.push(key);
  return { kind: "key", accelerator: parts.join("+") };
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

/** "Podium DD · Button 14" (buttons are numbered from 1, as wheel makers print them). */
export function formatButton(button: ButtonBinding): string {
  return `${button.deviceName} · Button ${button.button + 1}`;
}

/** For each action, the first other action sharing its key and the first sharing its button. */
export interface Conflict {
  key?: string;
  button?: string;
}

/** Actions that share a key or a button with another action, in `order`. */
export function findConflicts(
  bindings: Readonly<Record<string, HotkeyBinding>>,
  order: readonly string[],
): Record<string, Conflict> {
  const result: Record<string, Conflict> = {};
  const ids = order.filter((id) => bindings[id] !== undefined);
  for (const id of ids) {
    const mine = bindings[id];
    if (!mine) continue;
    const conflict: Conflict = {};
    for (const other of ids) {
      if (other === id) continue;
      const theirs = bindings[other];
      if (!theirs) continue;
      if (conflict.key === undefined && mine.key !== undefined && mine.key === theirs.key) {
        conflict.key = other;
      }
      const a = mine.button;
      const b = theirs.button;
      if (
        conflict.button === undefined &&
        a &&
        b &&
        a.deviceId === b.deviceId &&
        a.button === b.button
      ) {
        conflict.button = other;
      }
    }
    if (conflict.key !== undefined || conflict.button !== undefined) result[id] = conflict;
  }
  return result;
}

export interface ActionInfo {
  label: string;
  help?: string;
}

export const ACTION_INFO: Record<FixedHotkeyAction, ActionInfo> = {
  "toggle-visible": { label: "Show / hide all overlays" },
  "toggle-edit": { label: "Lock / unlock (move and resize)" },
  "layout-next": { label: "Next layout", help: "Pauses auto-switch until the session changes" },
  "layout-prev": { label: "Previous layout" },
  "layout-auto": { label: "Back to automatic layout" },
  "leaderboard-class": {
    label: "Cycle Leaderboard class",
    help: "Its own settings, all classes, then each class in turn",
  },
  "mute-sounds": { label: "Mute / unmute sounds" },
  "open-window": { label: "Open this window" },
};

export const OVERLAY_GROUP: readonly FixedHotkeyAction[] = [
  "toggle-visible",
  "toggle-edit",
  "layout-next",
  "layout-prev",
  "layout-auto",
];
export const OTHER_GROUP: readonly FixedHotkeyAction[] = [
  "leaderboard-class",
  "mute-sounds",
  "open-window",
];

/** The name an action goes by on the page (an overlay row uses the overlay's title). */
export function actionLabel(
  actionId: string,
  overlayTitles: Readonly<Record<string, string>>,
): string {
  const overlay = toggledOverlayOf(actionId);
  if (overlay !== null) return overlayTitles[overlay] ?? overlay;
  return (ACTION_INFO as Record<string, ActionInfo | undefined>)[actionId]?.label ?? actionId;
}
