import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EngineerMessage } from "../engineer/message";
import { OverlayRuntimeContext, staticRuntime, type OverlayRuntime } from "../runtime";
import { defaultInstanceSettings } from "../settings";
import { EngineerMessageOverlay } from "./EngineerMessageOverlay";
import { engineerMessageManifest } from "./manifest";

function render(overrides: Partial<OverlayRuntime>): string {
  return renderToStaticMarkup(
    <OverlayRuntimeContext.Provider value={staticRuntime(null, overrides)}>
      <EngineerMessageOverlay settings={defaultInstanceSettings(engineerMessageManifest)} />
    </OverlayRuntimeContext.Provider>,
  );
}

const message =
  (text: string): (() => EngineerMessage | null) =>
  () => ({ id: 7, text });

describe("Engineer message overlay", () => {
  it("shows the engineer's message", () => {
    const html = render({ useEngineerMessage: message("Box this lap, 4 tyres") });
    expect(html).toContain("Engineer");
    expect(html).toContain("Box this lap, 4 tyres");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("data-sample");
  });

  it("draws nothing while there is no message, so the window stays invisible", () => {
    expect(render({ useEngineerMessage: () => null })).toBe("");
  });

  it("shows a sample while editing and in the settings preview", () => {
    expect(render({ useEngineerMessage: () => null, editing: true })).toContain(
      'data-sample="true"',
    );
    expect(render({})).toContain("Box this lap");
  });

  it("is placed top centre, needs no telemetry and is on by default", () => {
    expect(engineerMessageManifest.defaultCentred).toBe(true);
    expect(engineerMessageManifest.needsTelemetry).toBe(false);
    expect(engineerMessageManifest.defaultEnabled).toBe(true);
    expect(engineerMessageManifest.defaultPosition.y).toBeLessThan(100);
  });
});
