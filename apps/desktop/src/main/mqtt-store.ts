import {
  DEFAULT_MQTT_CONFIG,
  MAX_PASSWORD,
  MAX_USERNAME,
  MQTT_GROUPS,
  checkTopicPrefix,
  isGroupId,
  parseBrokerUrl,
  type MqttConfig,
  type MqttGroupId,
  type MqttGroupSettings,
  type MqttPasswordState,
} from "../shared/mqtt-types";
import { readJsonFile, writeJsonFileAtomic } from "./json-file";

/** The part of Electron's `safeStorage` the store uses. */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

/**
 * The password as it sits in the file: encrypted with the OS keychain (base64), or as text only
 * when this PC has no keychain to encrypt with.
 */
export type StoredSecret =
  { scheme: "safeStorage"; data: string } | { scheme: "plain"; data: string };

interface MqttFile extends MqttConfig {
  password?: StoredSecret;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeGroup(id: MqttGroupId, raw: unknown): MqttGroupSettings {
  const info = MQTT_GROUPS.find((g) => g.id === id);
  const defaults = { ...(info?.defaults ?? { enabled: false }) };
  if (!isRecord(raw)) return defaults;
  const out: MqttGroupSettings = {
    enabled: typeof raw["enabled"] === "boolean" ? raw["enabled"] : defaults.enabled,
  };
  if (info?.mode === "rate") {
    const rate = raw["rateHz"];
    out.rateHz =
      typeof rate === "number" && info.rates?.includes(rate) === true ? rate : defaults.rateHz;
  }
  return out;
}

function sanitizeSecret(raw: unknown): StoredSecret | undefined {
  if (!isRecord(raw) || typeof raw["data"] !== "string" || raw["data"] === "") return undefined;
  if (raw["scheme"] === "safeStorage" || raw["scheme"] === "plain") {
    return { scheme: raw["scheme"], data: raw["data"] };
  }
  return undefined;
}

/** Reads a stored file: missing or unreadable means the defaults; each bad value its default. */
export function sanitizeMqtt(raw: unknown): { config: MqttConfig; password?: StoredSecret } {
  const defaults = structuredClone(DEFAULT_MQTT_CONFIG);
  if (!isRecord(raw) || raw["version"] !== 1) return { config: defaults };
  const url = typeof raw["url"] === "string" && parseBrokerUrl(raw["url"]).ok ? raw["url"] : "";
  const prefix =
    typeof raw["topicPrefix"] === "string" ? checkTopicPrefix(raw["topicPrefix"]) : undefined;
  const groupsRaw = isRecord(raw["groups"]) ? raw["groups"] : {};
  const groups = {} as Record<MqttGroupId, MqttGroupSettings>;
  for (const g of MQTT_GROUPS) groups[g.id] = sanitizeGroup(g.id, groupsRaw[g.id]);
  const config: MqttConfig = {
    version: 1,
    enabled: typeof raw["enabled"] === "boolean" ? raw["enabled"] : defaults.enabled,
    url: url.trim(),
    username: typeof raw["username"] === "string" ? raw["username"].slice(0, MAX_USERNAME) : "",
    topicPrefix: prefix?.ok === true ? prefix.prefix : defaults.topicPrefix,
    discovery: typeof raw["discovery"] === "boolean" ? raw["discovery"] : defaults.discovery,
    groups,
  };
  const password = sanitizeSecret(raw["password"]);
  return password ? { config, password } : { config };
}

/**
 * `mqtt.json` in userData: the switch, broker, user, topic prefix, discovery and the groups. The
 * password is encrypted with `safeStorage` whenever the OS offers it, and is never handed to the
 * page: the page only learns whether one is set.
 */
export class MqttStore {
  private current: MqttConfig = structuredClone(DEFAULT_MQTT_CONFIG);
  private secret: StoredSecret | undefined;
  private loaded = false;
  private readonly listeners = new Set<(config: MqttConfig) => void>();

  constructor(
    private readonly file: string,
    private readonly box: SecretBox,
  ) {}

  load(): MqttConfig {
    if (!this.loaded) {
      const read = sanitizeMqtt(readJsonFile(this.file));
      this.current = read.config;
      this.secret = read.password;
      this.loaded = true;
      // A password kept as text from a time without a keychain is encrypted once one is there.
      if (this.secret?.scheme === "plain" && this.canEncrypt()) {
        const sealed = this.seal(this.secret.data);
        if (sealed?.scheme === "safeStorage") {
          this.secret = sealed;
          this.save();
        }
      }
    }
    return this.current;
  }

  passwordState(): MqttPasswordState {
    this.load();
    if (this.secret === undefined) return "none";
    return this.secret.scheme === "safeStorage" ? "encrypted" : "plain";
  }

  /** The password for connecting (main only); "" when none is set or it cannot be decrypted. */
  password(): string {
    this.load();
    const secret = this.secret;
    if (secret === undefined) return "";
    if (secret.scheme === "plain") return secret.data;
    try {
      return this.box.decryptString(Buffer.from(secret.data, "base64"));
    } catch (err) {
      console.error("Could not decrypt the MQTT password", err);
      return "";
    }
  }

  setEnabled(on: unknown): MqttConfig {
    if (typeof on !== "boolean") return this.load();
    return this.commit({ ...this.load(), enabled: on });
  }

  /** Keeps the URL as typed (trimmed) when it parses; a bad one is ignored. */
  setUrl(url: unknown): MqttConfig {
    if (typeof url !== "string" || !parseBrokerUrl(url).ok) return this.load();
    return this.commit({ ...this.load(), url: url.trim() });
  }

  setUsername(name: unknown): MqttConfig {
    if (typeof name !== "string" || name.length > MAX_USERNAME) return this.load();
    return this.commit({ ...this.load(), username: name.trim() });
  }

  /** Sets the password; "" clears it. */
  setPassword(password: unknown): MqttConfig {
    const config = this.load();
    if (typeof password !== "string" || password.length > MAX_PASSWORD) return config;
    this.secret = password === "" ? undefined : this.seal(password);
    this.save();
    this.notify(config);
    return config;
  }

  setTopicPrefix(prefix: unknown): MqttConfig {
    if (typeof prefix !== "string") return this.load();
    const check = checkTopicPrefix(prefix);
    if (!check.ok) return this.load();
    return this.commit({ ...this.load(), topicPrefix: check.prefix });
  }

  setDiscovery(on: unknown): MqttConfig {
    if (typeof on !== "boolean") return this.load();
    return this.commit({ ...this.load(), discovery: on });
  }

  /** Turns a group on or off and/or sets its rate (one of the rates the group offers). */
  setGroup(id: unknown, patch: unknown): MqttConfig {
    const config = this.load();
    if (!isGroupId(id) || !isRecord(patch)) return config;
    const merged = { ...config.groups[id], ...patch };
    const next = sanitizeGroup(id, merged);
    if (
      (patch["enabled"] !== undefined && next.enabled !== patch["enabled"]) ||
      (patch["rateHz"] !== undefined && next.rateHz !== patch["rateHz"])
    ) {
      return config;
    }
    return this.commit({ ...config, groups: { ...config.groups, [id]: next } });
  }

  onChange(listener: (config: MqttConfig) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private canEncrypt(): boolean {
    try {
      return this.box.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  /**
   * Encrypts when the OS can; text only when it has no keychain at all. When encryption is
   * available but fails, nothing is kept (undefined) rather than falling back to text.
   */
  private seal(password: string): StoredSecret | undefined {
    if (!this.canEncrypt()) return { scheme: "plain", data: password };
    try {
      return { scheme: "safeStorage", data: this.box.encryptString(password).toString("base64") };
    } catch (err) {
      console.error("Could not encrypt the MQTT password", err);
      return undefined;
    }
  }

  private commit(next: MqttConfig): MqttConfig {
    const before = this.load();
    if (JSON.stringify(next) === JSON.stringify(before)) return before;
    this.current = next;
    this.save();
    this.notify(next);
    return next;
  }

  private save(): void {
    const file: MqttFile = this.secret ? { ...this.current, password: this.secret } : this.current;
    try {
      writeJsonFileAtomic(this.file, file);
    } catch (err) {
      console.error("Could not save the MQTT settings", err);
    }
  }

  private notify(config: MqttConfig): void {
    for (const listener of this.listeners) listener(config);
  }
}
