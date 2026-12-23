/*
 * MQTT publishing: main connects to the user's MQTT broker and publishes live race data as plain
 * text, one value per topic, under a topic prefix (`<prefix>/car/speed` and so on). It is
 * publish-only: nothing on the broker can control the app. The topic list is in
 * `main/mqtt-topics.ts` and docs/mqtt.md.
 */

export const DEFAULT_TOPIC_PREFIX = "overlay";
export const MAX_TOPIC_PREFIX = 64;
export const MAX_BROKER_URL = 256;
export const MAX_USERNAME = 128;
export const MAX_PASSWORD = 256;

/** The groups of the "What to publish" table, in table order. */
export const MQTT_GROUP_IDS = [
  "session",
  "flags",
  "car",
  "race",
  "fuel",
  "spotter",
  "standings",
] as const;
export type MqttGroupId = (typeof MQTT_GROUP_IDS)[number];

export interface MqttGroupSettings {
  enabled: boolean;
  /** Messages per second, for the groups that publish at a rate (My car, Full standings). */
  rateHz?: number;
}

/** `mqtt.json` in userData, minus the password (kept apart, encrypted where possible). */
export interface MqttConfig {
  version: 1;
  /** Publish. Off by default. */
  enabled: boolean;
  /** `mqtt://host:port` and friends; "" until the user enters one. */
  url: string;
  username: string;
  topicPrefix: string;
  /** Announce the values to Home Assistant (MQTT discovery). */
  discovery: boolean;
  groups: Record<MqttGroupId, MqttGroupSettings>;
}

export interface MqttGroupInfo {
  id: MqttGroupId;
  label: string;
  help: string;
  /** Shown in the topic column, after the prefix. */
  topicHint: string;
  /** "change" groups publish when a value changes; "rate" groups at most `rateHz` times a second. */
  mode: "change" | "rate";
  /** Rates offered (rate groups). */
  rates?: readonly number[];
  /** At most one batch this often, ms (change groups whose values move all the time). */
  minIntervalMs?: number;
  /** The words in the timing column for change groups. */
  timing?: string;
  defaults: MqttGroupSettings;
}

export const MQTT_GROUPS: readonly MqttGroupInfo[] = [
  {
    id: "session",
    label: "Session",
    help: "Sim, track, session type, time left",
    topicHint: "session/…",
    mode: "change",
    timing: "on change",
    defaults: { enabled: true },
  },
  {
    id: "flags",
    label: "Flags",
    help: "Green, yellow, blue, white, checkered, black, red",
    topicHint: "flag",
    mode: "change",
    timing: "on change",
    defaults: { enabled: true },
  },
  {
    id: "car",
    label: "My car",
    help: "Speed, gear, rpm, shift light, pit limiter",
    topicHint: "car/…",
    mode: "rate",
    rates: [1, 2, 5, 10, 20],
    defaults: { enabled: true, rateHz: 10 },
  },
  {
    id: "race",
    label: "Position and laps",
    help: "Position, class position, lap, last and best lap",
    topicHint: "race/…",
    mode: "change",
    timing: "on change",
    defaults: { enabled: true },
  },
  {
    id: "fuel",
    label: "Fuel",
    help: "In tank, laps left, to finish",
    topicHint: "fuel/…",
    mode: "change",
    minIntervalMs: 1000,
    timing: "on change, 1/s at most",
    defaults: { enabled: true },
  },
  {
    id: "spotter",
    label: "Spotter",
    help: "Car left / right / both / clear",
    topicHint: "spotter",
    mode: "change",
    timing: "on change",
    defaults: { enabled: false },
  },
  {
    id: "standings",
    label: "Full standings",
    help: "Every car, as one JSON message",
    topicHint: "standings",
    mode: "rate",
    rates: [0.2, 0.5, 1, 2],
    defaults: { enabled: false, rateHz: 1 },
  },
];

export function groupInfo(id: MqttGroupId): MqttGroupInfo {
  return MQTT_GROUPS.find((g) => g.id === id) as MqttGroupInfo;
}

export function isGroupId(value: unknown): value is MqttGroupId {
  return typeof value === "string" && (MQTT_GROUP_IDS as readonly string[]).includes(value);
}

/** "10 per second", "1 every 5 s". */
export function rateLabel(rateHz: number): string {
  if (rateHz >= 1) return `${rateHz} per second`;
  return `1 every ${Math.round(1 / rateHz)} s`;
}

function defaultGroups(): Record<MqttGroupId, MqttGroupSettings> {
  const out = {} as Record<MqttGroupId, MqttGroupSettings>;
  for (const g of MQTT_GROUPS) out[g.id] = { ...g.defaults };
  return out;
}

export const DEFAULT_MQTT_CONFIG: MqttConfig = {
  version: 1,
  enabled: false,
  url: "",
  username: "",
  topicPrefix: DEFAULT_TOPIC_PREFIX,
  discovery: false,
  groups: defaultGroups(),
};

// --- broker URL ---------------------------------------------------------------------------

export type BrokerProtocol = "mqtt" | "mqtts" | "ws" | "wss";

export const DEFAULT_BROKER_PORTS: Readonly<Record<BrokerProtocol, number>> = {
  mqtt: 1883,
  mqtts: 8883,
  ws: 80,
  wss: 443,
};

export interface BrokerAddress {
  protocol: BrokerProtocol;
  host: string;
  port: number;
  /** WebSocket path ("" for mqtt/mqtts). */
  path: string;
  /** The URL with the port spelled out, as the client is given it. */
  url: string;
}

export type BrokerParse = { ok: true; broker: BrokerAddress } | { ok: false; error: string };

/**
 * Reads a broker URL. A bare host ("192.168.1.20" or "broker:1884") means mqtt://. The port
 * defaults to 1883 (mqtt), 8883 (mqtts), 80 (ws) or 443 (wss). User names and passwords belong in
 * their own fields, not in the URL.
 */
export function parseBrokerUrl(raw: string): BrokerParse {
  const text = raw.trim();
  if (text === "")
    return { ok: false, error: "Enter the broker's address, e.g. mqtt://192.168.1.20" };
  if (text.length > MAX_BROKER_URL) return { ok: false, error: "That address is too long" };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `mqtt://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: "That isn't a valid address" };
  }
  const protocol = url.protocol.replace(/:$/, "").toLowerCase();
  if (protocol !== "mqtt" && protocol !== "mqtts" && protocol !== "ws" && protocol !== "wss") {
    return { ok: false, error: "Use mqtt://, mqtts://, ws:// or wss://" };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, error: "Put the user and password in their own fields" };
  }
  const host = url.hostname.toLowerCase();
  if (host === "") return { ok: false, error: "The address needs a host name" };
  const port = url.port === "" ? DEFAULT_BROKER_PORTS[protocol] : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: "The port must be 1 to 65535" };
  }
  const isWs = protocol === "ws" || protocol === "wss";
  const path = isWs ? `${url.pathname === "/" ? "" : url.pathname}${url.search}` : "";
  const shownHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return {
    ok: true,
    broker: { protocol, host, port, path, url: `${protocol}://${shownHost}:${port}${path}` },
  };
}

/** "192.168.1.20:1883" for the status line. */
export function brokerLabel(broker: Pick<BrokerAddress, "host" | "port">): string {
  const host =
    broker.host.includes(":") && !broker.host.startsWith("[") ? `[${broker.host}]` : broker.host;
  return `${host}:${broker.port}`;
}

// --- topic prefix -------------------------------------------------------------------------

export type PrefixCheck = { ok: true; prefix: string } | { ok: false; error: string };

/**
 * A topic prefix: one or more levels such as "overlay" or "home/sim", without the wildcards `+`
 * and `#`, without a leading or trailing slash, empty levels or a leading `$` (reserved by
 * brokers).
 */
export function checkTopicPrefix(raw: string): PrefixCheck {
  const prefix = raw.trim();
  if (prefix === "") return { ok: false, error: "Enter a topic prefix, e.g. overlay" };
  if (prefix.length > MAX_TOPIC_PREFIX) return { ok: false, error: "The prefix is too long" };
  if (/[+#]/.test(prefix)) return { ok: false, error: "The prefix can't contain + or #" };
  if (prefix.startsWith("/") || prefix.endsWith("/")) {
    return { ok: false, error: "The prefix can't start or end with /" };
  }
  if (prefix.includes("//")) return { ok: false, error: "The prefix can't have empty levels (//)" };
  if (prefix.startsWith("$")) return { ok: false, error: "The prefix can't start with $" };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(prefix)) {
    return { ok: false, error: "The prefix can't contain control characters" };
  }
  return { ok: true, prefix };
}

// --- what the page sees -------------------------------------------------------------------

/** How the password is kept: not set, encrypted with the OS keychain, or (no keychain) as text. */
export type MqttPasswordState = "none" | "encrypted" | "plain";

export type MqttStatus =
  | { state: "off" }
  /** Publishing is on but the settings are incomplete (no broker yet, say). */
  | { state: "idle"; message: string }
  | { state: "connecting"; host: string; port: number }
  | { state: "connected"; host: string; port: number; messagesPerMin: number }
  /** The last attempt failed; it is retried after `retryInS` seconds. */
  | { state: "error"; host: string; port: number; message: string; retryInS: number | null };

export interface MqttView {
  config: MqttConfig;
  password: MqttPasswordState;
  status: MqttStatus;
}

export type MqttTestResult = { ok: true; message: string } | { ok: false; message: string };
