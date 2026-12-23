import { describe, expect, it } from "vitest";
import {
  MQTT_GROUPS,
  MQTT_GROUP_IDS,
  brokerLabel,
  checkTopicPrefix,
  parseBrokerUrl,
  rateLabel,
} from "./mqtt-types";

describe("parseBrokerUrl", () => {
  it("fills in the default port for each scheme", () => {
    const cases: [string, string][] = [
      ["mqtt://192.168.1.20", "mqtt://192.168.1.20:1883"],
      ["mqtts://broker.local", "mqtts://broker.local:8883"],
      ["ws://broker.local/mqtt", "ws://broker.local:80/mqtt"],
      ["wss://broker.example.com:8084/mqtt", "wss://broker.example.com:8084/mqtt"],
      ["MQTT://Broker.Local:1884", "mqtt://broker.local:1884"],
      ["192.168.1.20", "mqtt://192.168.1.20:1883"],
      ["broker:1999", "mqtt://broker:1999"],
      ["mqtt://[::1]", "mqtt://[::1]:1883"],
    ];
    for (const [text, url] of cases) {
      const parsed = parseBrokerUrl(text);
      expect(parsed.ok && parsed.broker.url, text).toBe(url);
    }
    const p = parseBrokerUrl("mqtt://192.168.1.20");
    expect(p.ok && brokerLabel(p.broker)).toBe("192.168.1.20:1883");
  });

  it("refuses other schemes, credentials in the URL and bad ports", () => {
    for (const text of [
      "",
      "http://broker",
      "mqtt://user:pw@broker",
      "mqtt://broker:70000",
      "mqtt://",
      "not a url at all",
    ]) {
      expect(parseBrokerUrl(text).ok, text).toBe(false);
    }
  });
});

describe("checkTopicPrefix", () => {
  it("accepts one or more levels", () => {
    expect(checkTopicPrefix("overlay")).toEqual({ ok: true, prefix: "overlay" });
    expect(checkTopicPrefix(" home/sim ")).toEqual({ ok: true, prefix: "home/sim" });
  });

  it("refuses wildcards, slashes at either end, empty levels and $", () => {
    for (const text of ["", "a/+", "#", "a/#/b", "/overlay", "overlay/", "a//b", "$SYS", "a\nb"]) {
      expect(checkTopicPrefix(text).ok, JSON.stringify(text)).toBe(false);
    }
  });
});

describe("groups", () => {
  it("lists every group once, in table order, with rates for the rate groups", () => {
    expect(MQTT_GROUPS.map((g) => g.id)).toEqual([...MQTT_GROUP_IDS]);
    for (const g of MQTT_GROUPS) {
      if (g.mode === "rate") expect(g.rates).toContain(g.defaults.rateHz);
      else expect(g.timing).toBeTruthy();
    }
    expect(MQTT_GROUPS.find((g) => g.id === "car")?.rates).toEqual([1, 2, 5, 10, 20]);
  });

  it("labels rates", () => {
    expect(rateLabel(10)).toBe("10 per second");
    expect(rateLabel(0.2)).toBe("1 every 5 s");
  });
});
