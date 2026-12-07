import type { OverlayManifest } from "../contract";

export const ENGINEER_MESSAGE_OVERLAY_ID = "engineer-message";

export const engineerMessageManifest: OverlayManifest = {
  id: ENGINEER_MESSAGE_OVERLAY_ID,
  title: "Engineer message",
  description:
    "Messages your race engineer sends from the Engineer screen (Streaming page), each shown for 8 seconds, one after another. Invisible while there is no message.",
  sims: ["iracing", "lmu"],
  defaultSize: { width: 560, height: 64 },
  minSize: { width: 200, height: 40 },
  // Top centre: x is worked out from the screen width (defaultCentred).
  defaultPosition: { x: 680, y: 48 },
  defaultCentred: true,
  table: false,
  fields: [],
  settings: [],
  // No telemetry: the messages come from the Engineer screen.
  rateHz: 1,
  defaultEnabled: true,
  needsTelemetry: false,
};
