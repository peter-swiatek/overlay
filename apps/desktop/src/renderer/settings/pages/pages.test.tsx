import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, type AppSettings } from "../../../shared/app-settings-types";
import { DEFAULT_HOTKEYS, type HotkeysView } from "../../../shared/hotkeys-types";
import { HotkeysForm, type HotkeysFormProps } from "../hotkeys/HotkeysForm";
import { GeneralForm, startWithWindowsAvailable } from "./GeneralPage";
import { PerformanceForm } from "./PerformancePage";

const noop = () => undefined;

function withGeneral(patch: Partial<AppSettings["general"]>): AppSettings {
  return { ...DEFAULT_APP_SETTINGS, general: { ...DEFAULT_APP_SETTINGS.general, ...patch } };
}

describe("startWithWindowsAvailable", () => {
  it("needs a non-local build on Windows", () => {
    expect(startWithWindowsAvailable(true, "Win32")).toBe(true);
    expect(startWithWindowsAvailable(false, "Win32")).toBe(false);
    expect(startWithWindowsAvailable(true, "Linux x86_64")).toBe(false);
  });
});

describe("GeneralForm", () => {
  const render = (settings: AppSettings, canAutostart = true) =>
    renderToStaticMarkup(
      <GeneralForm settings={settings} update={noop} canAutostart={canAutostart} />,
    );

  it("shows the labels and help text", () => {
    const html = render(DEFAULT_APP_SETTINGS);
    for (const text of [
      "Metric",
      "Imperial",
      "24 h",
      "12 h",
      "Keep car speed in mph",
      "Hide overlays when no sim is running",
      "UI scale",
      "150 %",
      "Scales this settings window only.",
      "Start hidden when Windows starts",
      "When I close the window",
      "Keep running in the tray",
      "Shows the Developer page, test data sources (Replay file, Mock) and developer overlays.",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("disables the mph toggle with imperial units", () => {
    expect(render(withGeneral({ units: "imperial" }))).toContain(
      'aria-label="Keep car speed in mph" disabled=""',
    );
    expect(render(withGeneral({ units: "metric" }))).not.toContain(
      'aria-label="Keep car speed in mph" disabled=""',
    );
  });

  it("disables Start with Windows when unavailable", () => {
    expect(render(DEFAULT_APP_SETTINGS, false)).toContain(
      "Only available in the installed Windows app.",
    );
  });

  it("has no Data source row (the game choice lives in the top bar)", () => {
    const html = render(DEFAULT_APP_SETTINGS);
    expect(html).not.toContain("Data source");
    expect(html).not.toContain("<select");
  });

  it("marks the current close action", () => {
    expect(render(withGeneral({ closeAction: "quit" }))).toMatch(/aria-pressed="true"[^>]*>Quit</);
    expect(render(DEFAULT_APP_SETTINGS)).toMatch(
      /aria-pressed="true"[^>]*>Keep running in the tray</,
    );
  });

  it("disables start hidden when Start with Windows is off", () => {
    expect(render(withGeneral({ startWithWindows: false }))).toContain(
      'aria-label="Start hidden when Windows starts" disabled=""',
    );
  });
});

describe("PerformanceForm", () => {
  it("renders the rate, live positions and effects settings", () => {
    const html = renderToStaticMarkup(
      <PerformanceForm
        settings={{
          ...DEFAULT_APP_SETTINGS,
          performance: { telemetryRateHz: 30, livePositions: false, reduceVisualEffects: true },
        }}
        set={noop}
      />,
    );
    expect(html).toContain('aria-pressed="true">30 Hz');
    expect(html).toContain('aria-pressed="false">60 Hz');
    expect(html).toContain("30 Hz roughly halves overlay CPU");
    expect(html).toContain("Live position tracking");
    expect(html).toContain("No fades or animations.");
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });
});

describe("HotkeysForm", () => {
  const box = { deviceId: "Box (Vendor: 1 Product: 2)", deviceName: "Button box", button: 2 };
  const view = (patch: Partial<HotkeysView> = {}): HotkeysView => ({
    config: structuredClone(DEFAULT_HOTKEYS),
    devices: [],
    failedKeys: [],
    ...patch,
  });
  const render = (props: Partial<HotkeysFormProps> = {}) =>
    renderToStaticMarkup(
      <HotkeysForm
        view={view()}
        overlays={[
          { id: "relative", title: "Relative" },
          { id: "leaderboard", title: "Leaderboard" },
        ]}
        capture={null}
        onEnabled={noop}
        onCapture={noop}
        onCancel={noop}
        onClear={noop}
        onAddOverlay={noop}
        onRemoveOverlay={noop}
        {...props}
      />,
    );

  it("lists the actions in their three groups with the default keys", () => {
    const html = render();
    for (const text of [
      "Bind keyboard keys or wheel and button-box buttons to actions.",
      "Hotkeys enabled",
      ">Overlays<",
      ">Show / hide one overlay<",
      ">Other<",
      "Show / hide all overlays",
      "Lock / unlock (move and resize)",
      "Next layout",
      "Pauses auto-switch until the session changes",
      "Previous layout",
      "Back to automatic layout",
      "Cycle Leaderboard class",
      "Mute / unmute sounds",
      "Open this window",
      "Ctrl + Shift + F9",
      "Ctrl + Shift + F10",
      "Ctrl + Shift + PgDn",
      "Ctrl + Shift + PgUp",
      "+ Add overlay",
      "Hotkeys are shared by every layout.",
      "No wheel or button box detected yet.",
    ]) {
      expect(html).toContain(text);
    }
    expect(html.match(/\+ Wheel button/g)).toHaveLength(8);
    expect(html).toContain(
      'role="switch" class="ctl-toggle" aria-label="Hotkeys enabled" checked=""',
    );
  });

  it("names the detected devices", () => {
    const html = render({
      view: view({
        devices: [
          { id: "a", name: "Podium DD" },
          { id: "b", name: "Button box" },
        ],
      }),
    });
    expect(html).toContain(
      "Wheel and button boxes: <span><b>Podium DD</b></span><span>, <b>Button box</b></span> detected",
    );
  });

  it("shows overlay rows with a remove button, buttons and conflicts", () => {
    const config = structuredClone(DEFAULT_HOTKEYS);
    config.overlayToggles = ["relative", "leaderboard"];
    config.bindings["toggle-overlay:relative"] = { button: box };
    config.bindings["toggle-overlay:leaderboard"] = { key: "Control+Shift+L" };
    config.bindings["mute-sounds"] = { key: "Control+Shift+L" };
    const html = render({ view: view({ config }) });
    expect(html).toContain("Button box · Button 3");
    expect(html).toContain('aria-label="Remove Relative"');
    expect(html).toContain('aria-label="Remove Leaderboard"');
    expect(html).toContain(
      "⚠ Also used by &quot;Mute sounds&quot;".replace("Mute sounds", "Mute / unmute sounds"),
    );
    expect(html).toContain("⚠ Also used by &quot;Leaderboard&quot;");
    expect(html).toContain('aria-label="Clear key for Mute / unmute sounds"');
  });

  it("shows the capture state with a Cancel button", () => {
    const html = render({ capture: { actionId: "layout-next", kind: "button" } });
    expect(html).toContain("Press a wheel button…");
    expect(html).toMatch(/Cancel<\/button>/);
    const keys = render({
      capture: { actionId: "open-window", kind: "key" },
      captureHint: "Add Ctrl, Alt or Win to this key",
    });
    expect(keys).toContain("Press keys…");
    expect(keys).toContain("Add Ctrl, Alt or Win to this key");
  });

  it("warns when a key could not be registered", () => {
    const html = render({ view: view({ failedKeys: ["toggle-visible"] }) });
    expect(html).toContain("Couldn&#x27;t register, another app may be using it");
  });
});
