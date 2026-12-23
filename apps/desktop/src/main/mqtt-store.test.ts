import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MQTT_CONFIG } from "../shared/mqtt-types";
import { MqttStore, sanitizeMqtt, type SecretBox } from "./mqtt-store";

const dirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "mqtt-"));
  dirs.push(dir);
  return join(dir, "mqtt.json");
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A stand-in for Electron's safeStorage: "encrypts" by reversing and tagging the text. */
function fakeBox(available = true): SecretBox & { encryptString: ReturnType<typeof vi.fn> } {
  return {
    isEncryptionAvailable: () => available,
    encryptString: vi.fn((text: string) => Buffer.from(`enc:${[...text].reverse().join("")}`)),
    decryptString: (data: Buffer) => {
      const text = data.toString();
      if (!text.startsWith("enc:")) throw new Error("bad data");
      return [...text.slice(4)].reverse().join("");
    },
  };
}

function readFile(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
}

describe("sanitizeMqtt", () => {
  it("falls back to the defaults (publishing off) for missing or foreign files", () => {
    expect(sanitizeMqtt(undefined).config).toEqual(DEFAULT_MQTT_CONFIG);
    expect(sanitizeMqtt({ version: 2, enabled: true }).config).toEqual(DEFAULT_MQTT_CONFIG);
    expect(DEFAULT_MQTT_CONFIG.enabled).toBe(false);
    expect(DEFAULT_MQTT_CONFIG.topicPrefix).toBe("overlay");
    expect(DEFAULT_MQTT_CONFIG.groups.car).toEqual({ enabled: true, rateHz: 10 });
    expect(DEFAULT_MQTT_CONFIG.groups.spotter.enabled).toBe(false);
    expect(DEFAULT_MQTT_CONFIG.groups.standings).toEqual({ enabled: false, rateHz: 1 });
  });

  it("drops each bad value back to its default", () => {
    const { config, password } = sanitizeMqtt({
      version: 1,
      enabled: "yes",
      url: "http://example.test",
      username: 5,
      topicPrefix: "bad/#",
      discovery: true,
      groups: { car: { enabled: false, rateHz: 7 }, fuel: { enabled: "no" }, flags: 3 },
      password: { scheme: "rot13", data: "x" },
    });
    expect(config).toEqual({
      ...DEFAULT_MQTT_CONFIG,
      discovery: true,
      groups: { ...DEFAULT_MQTT_CONFIG.groups, car: { enabled: false, rateHz: 10 } },
    });
    expect(password).toBeUndefined();
  });

  it("keeps good values", () => {
    const { config, password } = sanitizeMqtt({
      version: 1,
      enabled: true,
      url: "mqtts://broker.local",
      username: "me",
      topicPrefix: "home/sim",
      discovery: false,
      groups: { standings: { enabled: true, rateHz: 0.5 } },
      password: { scheme: "safeStorage", data: "abc=" },
    });
    expect(config).toMatchObject({
      enabled: true,
      url: "mqtts://broker.local",
      username: "me",
      topicPrefix: "home/sim",
    });
    expect(config.groups.standings).toEqual({ enabled: true, rateHz: 0.5 });
    expect(password).toEqual({ scheme: "safeStorage", data: "abc=" });
  });
});

describe("MqttStore", () => {
  it("saves changes and tells listeners", () => {
    const file = tempFile();
    const store = new MqttStore(file, fakeBox());
    const seen = vi.fn();
    store.onChange(seen);
    store.setEnabled(true);
    store.setUrl(" mqtt://192.168.1.20 ");
    store.setUsername("overlay");
    store.setTopicPrefix("rig");
    store.setDiscovery(true);
    store.setGroup("car", { rateHz: 20 });
    store.setGroup("spotter", { enabled: true });
    expect(seen).toHaveBeenCalledTimes(7);
    const again = new MqttStore(file, fakeBox()).load();
    expect(again).toMatchObject({
      enabled: true,
      url: "mqtt://192.168.1.20",
      username: "overlay",
      topicPrefix: "rig",
      discovery: true,
    });
    expect(again.groups.car).toEqual({ enabled: true, rateHz: 20 });
    expect(again.groups.spotter.enabled).toBe(true);
  });

  it("ignores bad input", () => {
    const file = tempFile();
    const store = new MqttStore(file, fakeBox());
    const seen = vi.fn();
    store.onChange(seen);
    store.setEnabled("on");
    store.setUrl("ftp://x");
    store.setUrl("mqtt://user:pw@host");
    store.setTopicPrefix("/overlay");
    store.setTopicPrefix("a/+/b");
    store.setGroup("car", { rateHz: 3 });
    store.setGroup("nope", { enabled: true });
    store.setGroup("fuel", { rateHz: 5 });
    store.setGroup("fuel", "on");
    expect(seen).not.toHaveBeenCalled();
    expect(store.load()).toEqual(DEFAULT_MQTT_CONFIG);
  });

  it("encrypts the password and never writes it as text", () => {
    const file = tempFile();
    const box = fakeBox();
    const store = new MqttStore(file, box);
    expect(store.passwordState()).toBe("none");
    store.setPassword("s3cret");
    expect(store.passwordState()).toBe("encrypted");
    expect(store.password()).toBe("s3cret");
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("s3cret");
    expect(readFile(file)["password"]).toEqual({
      scheme: "safeStorage",
      data: Buffer.from("enc:terc3s").toString("base64"),
    });
    // The settings themselves never carry it.
    expect(JSON.stringify(store.load())).not.toContain("s3cret");
    const again = new MqttStore(file, fakeBox());
    expect(again.password()).toBe("s3cret");
    again.setPassword("");
    expect(again.passwordState()).toBe("none");
    expect(readFile(file)).not.toHaveProperty("password");
  });

  it("keeps the password as text only when the OS cannot encrypt, and encrypts it later", () => {
    const file = tempFile();
    const store = new MqttStore(file, fakeBox(false));
    store.setPassword("pw");
    expect(store.passwordState()).toBe("plain");
    expect(readFile(file)["password"]).toEqual({ scheme: "plain", data: "pw" });
    const upgraded = new MqttStore(file, fakeBox(true));
    expect(upgraded.passwordState()).toBe("encrypted");
    expect(upgraded.password()).toBe("pw");
    expect(readFileSync(file, "utf8")).not.toContain('"pw"');
  });

  it("keeps nothing rather than text when encryption is available but fails", () => {
    const file = tempFile();
    const box = fakeBox();
    box.encryptString.mockImplementation(() => {
      throw new Error("keychain locked");
    });
    const store = new MqttStore(file, box);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    store.setPassword("pw");
    expect(store.passwordState()).toBe("none");
    expect(readFileSync(file, "utf8")).not.toContain("pw");
  });

  it("gives an empty password when it cannot be decrypted", () => {
    const file = tempFile();
    writeFileSync(
      file,
      JSON.stringify({ ...DEFAULT_MQTT_CONFIG, password: { scheme: "safeStorage", data: "AAAA" } }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const store = new MqttStore(file, fakeBox());
    expect(store.passwordState()).toBe("encrypted");
    expect(store.password()).toBe("");
  });
});
