import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STREAMING_CONFIG,
  type StreamingConfig,
  type StreamingView,
} from "../../../shared/streaming-types";
import { StreamingForm, type StreamingFormProps } from "./StreamingForm";

const noop = () => undefined;

const overlays = [
  { instanceId: "leaderboard", title: "Leaderboard", width: 420, height: 560 },
  { instanceId: "relative", title: "Relative", width: 520, height: 240 },
  { instanceId: "inputs", title: "Inputs", width: 400, height: 110 },
];

function view(
  patch: Partial<StreamingView> = {},
  config: Partial<StreamingConfig> = {},
): StreamingView {
  return {
    config: { ...structuredClone(DEFAULT_STREAMING_CONFIG), ...config },
    status: { state: "running", port: 7300 },
    lanAddresses: ["192.168.1.20"],
    overlays,
    previews: {
      stream: [
        { instanceId: "leaderboard", x: 40, y: 40, w: 420, h: 560, scale: 1 },
        { instanceId: "inputs", x: 1480, y: 940, w: 400, h: 110, scale: 1 },
      ],
    },
    engineerOverlayOn: true,
    ...patch,
  };
}

function render(v: StreamingView, extra: Partial<StreamingFormProps> = {}): string {
  return renderToStaticMarkup(
    <StreamingForm
      view={v}
      onEnabled={noop}
      onPort={noop}
      onAllowLan={noop}
      onAddScene={noop}
      onRenameScene={noop}
      onRemoveScene={noop}
      onSceneSize={noop}
      onSceneFollow={noop}
      onSceneItems={noop}
      onEngineerMessages={noop}
      onEngineerOverlay={noop}
      {...extra}
    />,
  );
}

describe("StreamingForm", () => {
  it("has an Engineer section: the link, the network hint and the message switches", () => {
    const local = render(view({}, { enabled: true, allowLan: false }));
    expect(local).toContain("Engineer screen");
    expect(local).toContain('value="http://localhost:7300/engineer"');
    expect(local).toContain("Turn on &quot;Allow other PCs on my network&quot;");
    expect(local).toContain("Allow other PCs</button>");
    expect(local).toContain("Messages from the engineer");
    expect(local).toContain("Show messages on my screen");
    const lan = render(view({}, { enabled: true, allowLan: true }));
    expect(lan).toContain('value="http://192.168.1.20:7300/engineer"');
    expect(lan).not.toContain("Allow other PCs</button>");
    const off = render(view({}, { enabled: false, engineerMessages: false }));
    expect(off).toContain("Turn on browser sources above to open the Engineer screen.");
    expect(off).not.toContain("Show messages on my screen");
  });

  it("shows the server controls, the scene and the single overlay links", () => {
    const html = render(view({}, { enabled: true }));
    for (const text of [
      "Browser sources on",
      "Running at http://localhost:7300",
      "Allow other PCs on my network",
      "Whole scene",
      "Stream scene",
      "1920 × 1080",
      'value="http://localhost:7300/scene/stream"',
      "Arrange scene",
      "+ New scene",
      "Follow my in-sim layout instead",
      "Single overlays",
      'value="http://localhost:7300/overlay/leaderboard"',
      "420 × 560",
      "Showing the 2 on your stream scene.",
      "Show all 3",
      "Twitch Chat and the Webview aren&#x27;t offered here, since OBS has its own.",
    ]) {
      expect(html).toContain(text);
    }
    // Only the scene's overlays until "Show all".
    expect(html).not.toContain("/overlay/relative");
    expect(render(view(), { initialShowAll: true })).toContain("/overlay/relative");
    // One scene: nothing to delete, and no network links while LAN is off.
    expect(html).not.toContain(">Delete<");
    expect(html).not.toContain("192.168.1.20");
  });

  it("shows the network links while other PCs are allowed", () => {
    const html = render(view({}, { allowLan: true }));
    expect(html).toContain('value="http://192.168.1.20:7300"');
    expect(render(view({ lanAddresses: [] }, { allowLan: true }))).toContain(
      "No network address found",
    );
  });

  it("shows a port in use", () => {
    const html = render(
      view({ status: { state: "error", port: 7300, code: "port-in-use", message: "" } }),
    );
    expect(html).toContain("Port 7300 is in use by another app. Pick another port.");
    expect(html).toContain('data-tone="error"');
  });

  it("opens the scene editor with every placed overlay", () => {
    const config = structuredClone(DEFAULT_STREAMING_CONFIG);
    config.scenes[0]!.items = [{ instanceId: "relative", x: 0, y: 0, w: 520, h: 240 }];
    const html = render(view({}, { scenes: config.scenes }), { initialEditing: "stream" });
    expect(html).toContain('aria-label="Arrange Stream scene"');
    expect(html).toContain("Relative, 520 × 240 at 0, 0");
    expect(html).toContain("+ Add overlay…");
    expect(html).toContain(">Save<");
    expect(html).toContain(">Cancel<");
  });

  it("lets a following scene show the layout but not be arranged", () => {
    const config = structuredClone(DEFAULT_STREAMING_CONFIG);
    config.scenes[0]!.followLayout = true;
    config.scenes.push({ ...config.scenes[0]!, id: "scene-2", name: "Cam", followLayout: false });
    const html = render(view({}, { scenes: config.scenes }));
    expect(html).toContain("Shows the overlays of the layout you&#x27;re driving with");
    expect(html).toMatch(/data-variant="primary" disabled="">Arrange scene/);
    expect(html).toContain(">Delete<");
    expect(html.match(/\+ New scene/g)).toHaveLength(1);
  });
});
