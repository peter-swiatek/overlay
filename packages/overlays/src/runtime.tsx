import type { RowTones } from "./shared/make-logos";
import type { DriverTagMap } from "./shared/driver-tags";
import { createContext, useContext } from "react";
import type { Corner, TelemetryFrame, TrackOutline } from "@overlay/sim-core/types";
import { DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from "@overlay/ui/types";
import type { PageRect } from "./contract";
import type { ChatState } from "./twitch-chat/state";
import type { EngineerMessage } from "./engineer/message";

/** Gets the newest frame (null before the first) and whether the stream went stale. */
export type TelemetrySelector<T> = (frame: TelemetryFrame | null, stale: boolean) => T;

/** The shape of the track being driven and our corner list for it (empty when we have none). */
export interface TrackMapData {
  outline: TrackOutline;
  corners: readonly Corner[];
}

/**
 * Fetches the outline of `trackKey` while `ready` (from `derived.track`); null until it arrives,
 * when there is none, or when the key changes. Frames do not carry the outline: it is large.
 */
export type UseTrackOutline = (trackKey: string | null, ready: boolean) => TrackMapData | null;

/** What the host gives every overlay component. The desktop host and tests provide one. */
export interface OverlayRuntime {
  /** Re-renders at most `rateHz` times a second, only when the selected value changed. */
  useTelemetry<T>(selector: TelemetrySelector<T>, rateHz: number): T;
  prefs: DisplayPrefs;
  /** Settings > Performance: distance-based live positions instead of official S/F positions. */
  livePositions: boolean;
  reduceVisualEffects: boolean;
  /** Settings > Appearance: one SR/IR column with the iRating pill in the licence colour. */
  combinedLicencePill: boolean;
  /**
   * The user's own manufacturer logos (<userData>/logos/<make>.svg|png) as data URLs, by make id;
   * they replace the bundled logos. Absent or empty: bundled logos only.
   */
  makeLogos?: Readonly<Record<string, string>>;
  /** Whether the theme's rows (and the own row) are dark or light, for logo variants. Default dark. */
  rowTones?: RowTones;
  /**
   * The user's driver tags (Driver tags page), pushed by main. Absent or empty: no tags shown.
   */
  driverTags?: DriverTagMap;
  /** Edit mode (overlays unlocked). */
  editing: boolean;
  /**
   * Absent in hosts that cannot fetch outlines (the settings preview): the Track Map then draws
   * its built-in sample track.
   */
  useTrackOutline?: UseTrackOutline;
  /**
   * Overlay windows only (absent in the settings preview): where the Webview overlay's page goes,
   * in CSS px of the window, or null to hide it. The host places the page there; the overlay never
   * loads it itself.
   */
  reportPageRect?: (rect: PageRect | null) => void;
  /**
   * Overlay windows only (absent in the settings preview): the Twitch chat of this window's
   * instance. The host owns the connection and picks the channel from the stored settings; the
   * overlay only reads what arrives.
   */
  useTwitchChat?: () => ChatState;
  /**
   * Overlay windows only: the step of the "Cycle Leaderboard class" hotkey (0 or absent: the
   * Leaderboard's own options). The Leaderboard resolves it against the session's classes.
   */
  leaderboardClassStep?: number;
  /**
   * Overlay windows and browser sources (absent in the settings preview): the race engineer's
   * message showing now, or null. The host keeps the queue; the Engineer message overlay draws it.
   */
  useEngineerMessage?: () => EngineerMessage | null;
}

export const OverlayRuntimeContext = createContext<OverlayRuntime | null>(null);

/** The runtime the host provides; throws when rendered outside a provider. */
export function useOverlayRuntime(): OverlayRuntime {
  const runtime = useContext(OverlayRuntimeContext);
  if (runtime === null)
    throw new Error("useOverlayRuntime needs an OverlayRuntimeContext provider");
  return runtime;
}

/**
 * Test helper: a runtime whose useTelemetry returns selector(frame, false) and whose
 * useTrackOutline returns `track` when `ready` (null by default).
 */
export function staticRuntime(
  frame: TelemetryFrame | null,
  overrides: Partial<OverlayRuntime> = {},
  track: TrackMapData | null = null,
): OverlayRuntime {
  return {
    useTelemetry: (selector) => selector(frame, false),
    useTrackOutline: (_key, ready) => (ready ? track : null),
    prefs: DEFAULT_DISPLAY_PREFS,
    livePositions: true,
    reduceVisualEffects: false,
    combinedLicencePill: false,
    editing: false,
    ...overrides,
  };
}
