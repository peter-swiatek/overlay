import type { ComponentType } from "react";
import { AppearancePage } from "./AppearancePage";
import { DeveloperPage } from "./DeveloperPage";
import { DisplayPage } from "./DisplayPage";
import { DriverTagsPage } from "./DriverTagsPage";
import { GeneralPage } from "./GeneralPage";
import { HotkeysPage } from "./HotkeysPage";
import { LayoutsPage } from "./LayoutsPage";
import { MqttPage } from "./MqttPage";
import { OverlaysPage } from "./OverlaysPage";
import { PerformancePage } from "./PerformancePage";
import { StreamingPage } from "./StreamingPage";

export type SettingsPageId =
  | "overlays"
  | "layouts"
  | "appearance"
  | "streaming"
  | "driver-tags"
  | "general"
  | "hotkeys"
  | "mqtt"
  | "performance"
  | "display"
  | "developer";

export interface SettingsPage {
  id: SettingsPageId;
  label: string;
  /** The heading above the page, when it differs from the rail label. */
  title?: string;
  Component: ComponentType;
  devOnly?: boolean;
  /** Rail group: "main" pages sit at the top, "settings" pages under the Settings heading. */
  group: "main" | "settings";
}

export const SETTINGS_PAGES: readonly SettingsPage[] = [
  { id: "overlays", label: "Overlays", Component: OverlaysPage, group: "main" },
  { id: "layouts", label: "Layouts", Component: LayoutsPage, group: "main" },
  { id: "appearance", label: "Appearance", Component: AppearancePage, group: "main" },
  {
    id: "streaming",
    label: "Streaming",
    title: "Streaming (OBS)",
    Component: StreamingPage,
    group: "main",
  },
  { id: "driver-tags", label: "Driver tags", Component: DriverTagsPage, group: "main" },
  { id: "general", label: "General", Component: GeneralPage, group: "settings" },
  { id: "hotkeys", label: "Hotkeys", Component: HotkeysPage, group: "settings" },
  { id: "mqtt", label: "MQTT", Component: MqttPage, group: "settings" },
  { id: "performance", label: "Performance", Component: PerformancePage, group: "settings" },
  { id: "display", label: "Display", Component: DisplayPage, group: "settings" },
  {
    id: "developer",
    label: "Developer",
    Component: DeveloperPage,
    devOnly: true,
    group: "settings",
  },
];
