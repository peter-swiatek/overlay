/*
 * A message from the race engineer to the driver: typed on the Engineer page, shown by the
 * Engineer message overlay for ENGINEER_MESSAGE_SHOW_MS, one after another.
 */

export const ENGINEER_MESSAGE_MAX_CHARS = 120;
export const ENGINEER_MESSAGE_SHOW_MS = 8000;

export interface EngineerMessage {
  /** Increasing per app run; a new id is a new message even when the text repeats. */
  id: number;
  text: string;
}

/** The quick phrases on the Engineer page. */
export const ENGINEER_QUICK_PHRASES: readonly string[] = [
  "Box this lap",
  "Push",
  "Save fuel",
  "Car behind faster",
];

/**
 * The text as it will be shown: whitespace runs (line breaks too) become one space, trimmed.
 * Null when it is not a string, empty, or longer than ENGINEER_MESSAGE_MAX_CHARS characters
 * (a long text is refused, never cut).
 */
export function cleanMessageText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Control characters never reach the screen.
  const visible = [...raw].map((ch) => (/\p{Cc}/u.test(ch) ? " " : ch)).join("");
  const text = visible.replace(/\s+/g, " ").trim();
  if (text.length === 0 || [...text].length > ENGINEER_MESSAGE_MAX_CHARS) return null;
  return text;
}
