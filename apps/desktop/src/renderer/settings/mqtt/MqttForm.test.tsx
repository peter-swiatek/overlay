import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MQTT_CONFIG,
  type MqttConfig,
  type MqttTestResult,
  type MqttView,
} from "../../../shared/mqtt-types";
import { MqttForm, type MqttFormProps } from "./MqttForm";
import { passwordNote, statusLine } from "./model";

const noop = () => undefined;

function view(patch: Partial<MqttView> = {}, config: Partial<MqttConfig> = {}): MqttView {
  return {
    config: { ...structuredClone(DEFAULT_MQTT_CONFIG), ...config },
    password: "encrypted",
    status: { state: "connected", host: "192.168.1.20", port: 1883, messagesPerMin: 412 },
    ...patch,
  };
}

function render(v: MqttView, extra: Partial<MqttFormProps> = {}): string {
  return renderToStaticMarkup(
    <MqttForm
      view={v}
      onEnabled={noop}
      onUrl={noop}
      onUsername={noop}
      onPassword={noop}
      onTopicPrefix={noop}
      onDiscovery={noop}
      onGroup={noop}
      onTest={() => Promise.resolve<MqttTestResult>({ ok: true, message: "ok" })}
      {...extra}
    />,
  );
}

describe("MqttForm", () => {
  it("shows the connection settings, the groups and the note", () => {
    const html = render(
      view({}, { enabled: true, url: "mqtt://192.168.1.20:1883", username: "overlay" }),
    );
    for (const text of [
      "Publishing on",
      "Connected to 192.168.1.20:1883 · 412 messages/min",
      'value="mqtt://192.168.1.20:1883"',
      "Test",
      'value="overlay"',
      "set, stored encrypted",
      "e.g. overlay/car/speed",
      "Announce sensors automatically (discovery)",
      "What to publish",
      "Session",
      "Flags",
      "My car",
      "Position and laps",
      "Fuel",
      "Spotter",
      "Full standings",
      "overlay/car/…",
      "overlay/standings",
      "10 per second",
      "1 per second",
      "on change",
      "on change, 1/s at most",
      "A retained &quot;online/offline&quot; status is kept on overlay/status.",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("never shows the password itself, only that one is set", () => {
    const html = render(view());
    expect(html).toContain('type="password"');
    expect(html).toMatch(/type="password" aria-label="Password" [^>]*value=""/);
    expect(html).toContain("Clear");
    const none = render(view({ password: "none" }));
    expect(none).toContain("no password set");
    expect(none).not.toContain("Clear");
  });

  it("follows the prefix in the topic column and the switches", () => {
    const groups = {
      ...DEFAULT_MQTT_CONFIG.groups,
      spotter: { enabled: true },
      car: { enabled: false, rateHz: 20 },
    };
    const html = render(view({}, { topicPrefix: "rig", groups, discovery: true }));
    expect(html).toContain("rig/spotter");
    expect(html).toContain("e.g. rig/car/speed");
    expect(html).toMatch(/aria-label="Spotter" checked=""/);
    expect(html).not.toMatch(/aria-label="My car" checked=""/);
    expect(html).toMatch(/<option value="20" selected="">20 per second<\/option>/);
    expect(html).toMatch(/aria-label="Home Assistant discovery" checked=""/);
  });

  it("shows a test result", () => {
    const html = render(view(), { initialTest: { ok: false, message: "Broker not found." } });
    expect(html).toContain('data-tone="error"');
    expect(html).toContain("Broker not found.");
  });
});

describe("MQTT page model", () => {
  it("words the status", () => {
    expect(statusLine({ state: "off" })).toEqual({ text: "Off", tone: "idle" });
    expect(statusLine({ state: "connecting", host: "h", port: 1883 })).toEqual({
      text: "Connecting to h:1883…",
      tone: "busy",
    });
    expect(
      statusLine({ state: "error", host: "h", port: 1, message: "Refused.", retryInS: 4 }),
    ).toEqual({ text: "h:1: Refused. Retrying in 4 s.", tone: "error" });
    expect(statusLine({ state: "idle", message: "Enter it." }).tone).toBe("idle");
  });

  it("words the password state", () => {
    expect(passwordNote("plain")).toBe("set (this PC can't encrypt it)");
  });
});
