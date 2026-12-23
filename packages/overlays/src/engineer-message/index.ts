import type { OverlayModule } from "../module";
import { EngineerMessageOverlay } from "./EngineerMessageOverlay";
import { ENGINEER_MESSAGE_OVERLAY_ID, engineerMessageManifest } from "./manifest";

export { ENGINEER_MESSAGE_OVERLAY_ID, engineerMessageManifest };

export const engineerMessageModule: OverlayModule = {
  manifest: engineerMessageManifest,
  Component: EngineerMessageOverlay,
};
