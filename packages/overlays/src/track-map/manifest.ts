import type { OverlayManifest } from "../contract";
import { DRIVER_TAGS_MAP_FIELD } from "../shared/driver-tags";

export const trackMapManifest: OverlayManifest = {
  id: "track-map",
  title: "Track Map",
  description: "The track outline with every car on it, sector lines and corner labels.",
  sims: ["iracing", "lmu"],
  defaultSize: { width: 360, height: 300 },
  minSize: { width: 160, height: 120 },
  defaultPosition: { x: 60, y: 560 },
  table: false,
  fields: [],
  settings: [
    {
      key: "corner-labels",
      label: "Corner labels",
      kind: "toggle",
      default: true,
      help: "Only on tracks with a corner list.",
      section: "Labels",
    },
    {
      key: "car-numbers",
      label: "Car numbers",
      kind: "toggle",
      default: true,
      section: "Labels",
    },
    {
      key: "mark-lapped",
      label: "Mark lapped cars",
      kind: "toggle",
      default: true,
      help: "Races only: a red ring on a car that has lapped you or is lapping you, a blue ring and a dimmed dot on a car you have lapped.",
      section: "Cars",
    },
    DRIVER_TAGS_MAP_FIELD,
  ],
  rateHz: 15,
  defaultEnabled: false,
};
