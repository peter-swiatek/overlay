import { randomBytes } from "node:crypto";
import { connect as mqttConnect, type IClientOptions } from "mqtt";

/** The part of the `mqtt` package's client the connection uses (tests pass a fake). */
export interface ClientLike {
  on(event: "connect", listener: () => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  publish(
    topic: string,
    payload: string,
    opts: { qos: 0; retain: boolean },
    callback?: (err?: Error) => void,
  ): unknown;
  end(force?: boolean, callback?: () => void): unknown;
  removeAllListeners(): unknown;
  readonly connected: boolean;
  /** The socket; its `writableLength` says how much is still waiting to be sent. */
  readonly stream?: { writableLength?: number } | undefined;
}

export interface ConnectOptions {
  /** The broker URL with the port spelled out (see `parseBrokerUrl`). */
  url: string;
  username: string;
  password: string;
  clientId: string;
  /** Sent by the broker when the connection drops without a DISCONNECT. */
  will: { topic: string; payload: string; retain: boolean };
  keepaliveS: number;
  connectTimeoutMs: number;
}

export type ClientFactory = (options: ConnectOptions) => ClientLike;

/** A client from the `mqtt` package: MQTT 3.1.1, QoS 0 only, no reconnects of its own. */
export const createMqttClient: ClientFactory = (o) => {
  const options: IClientOptions = {
    protocolVersion: 4,
    clientId: o.clientId,
    clean: true,
    keepalive: o.keepaliveS,
    connectTimeout: o.connectTimeoutMs,
    // Reconnects are ours (with backoff); nothing is queued while offline.
    reconnectPeriod: 0,
    queueQoSZero: false,
    resubscribe: false,
    will: {
      topic: o.will.topic,
      payload: Buffer.from(o.will.payload),
      qos: 0,
      retain: o.will.retain,
    },
  };
  if (o.username !== "") options.username = o.username;
  if (o.password !== "") options.password = o.password;
  return mqttConnect(o.url, options) as unknown as ClientLike;
};

/** A client id unique to this run: "overlay-" and 8 hex digits. */
export function newClientId(): string {
  return `overlay-${randomBytes(4).toString("hex")}`;
}

/** Bytes waiting on the socket beyond which messages are dropped instead of queued. */
export const MAX_BACKLOG_BYTES = 256 * 1024;
export const KEEPALIVE_S = 30;
export const CONNECT_TIMEOUT_MS = 8000;
/** Reconnect delays: 1 s, 2 s, 4 s ... up to 60 s. */
export const BACKOFF_MIN_MS = 1000;
export const BACKOFF_MAX_MS = 60_000;
/** How long a clean stop waits for "offline" and DISCONNECT to go out. */
export const STOP_TIMEOUT_MS = 1500;

/** The delay before reconnect attempt `attempt` (1-based). */
export function backoffMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.min(16, n - 1));
}

/** A short reason for the page from a client error. */
export function describeError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : typeof e?.code === "number" ? e.code : null;
  const message = typeof e?.message === "string" ? e.message : String(err);
  if (code === "ECONNREFUSED") return "The broker refused the connection. Is it running?";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Broker not found. Check the address.";
  if (code === "ETIMEDOUT" || code === "EHOSTUNREACH" || code === "ENETUNREACH") {
    return "The broker can't be reached.";
  }
  if (code === "ECONNRESET") return "The broker closed the connection.";
  if (code === 4 || code === 5 || /not authori[sz]ed|bad user ?name or password/i.test(message)) {
    return "Not authorised: check the user and password.";
  }
  if (/certificate|self[- ]signed|tls|ssl/i.test(message)) {
    return `Secure connection failed: ${message}`;
  }
  return message === "" ? "Connection failed" : message;
}

export type ConnectionState =
  | { state: "connecting"; attempt: number }
  | { state: "connected" }
  | { state: "waiting"; message: string; retryInMs: number };

export interface ConnectionDeps {
  createClient: ClientFactory;
  setTimer(fn: () => void, ms: number): () => void;
  onState(state: ConnectionState): void;
  /** Runs on every (re)connect, before anything else is published. */
  onConnected(): void;
}

/**
 * One broker connection: connects, publishes "online" (retained) on the status topic, keeps a
 * retained "offline" last will, reconnects with backoff, drops messages while the socket is
 * backed up, and on `stop` publishes "offline" before a clean DISCONNECT.
 */
export class MqttConnection {
  private client: ClientLike | undefined;
  private attempt = 0;
  private cancelRetry: (() => void) | undefined;
  private stopped = false;
  private lastError: string | null = null;

  constructor(
    private readonly options: ConnectOptions,
    private readonly deps: ConnectionDeps,
  ) {}

  get isConnected(): boolean {
    return this.client?.connected === true;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  /**
   * Sends one QoS 0 message. False (and nothing sent) when not connected or when the socket
   * already holds more than MAX_BACKLOG_BYTES: telemetry never waits on the network.
   */
  publish(topic: string, payload: string, retain = false): boolean {
    const client = this.client;
    if (!client || !client.connected) return false;
    if ((client.stream?.writableLength ?? 0) > MAX_BACKLOG_BYTES) return false;
    client.publish(topic, payload, { qos: 0, retain });
    return true;
  }

  /** Publishes "offline" (retained), disconnects cleanly and stops reconnecting. */
  stop(): Promise<void> {
    this.stopped = true;
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    const client = this.client;
    this.client = undefined;
    if (!client) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        cancel();
        client.removeAllListeners();
        // Errors after the stop (a reset socket) must not go unhandled.
        client.on("error", () => undefined);
        resolve();
      };
      const cancel = this.deps.setTimer(() => {
        client.end(true);
        finish();
      }, STOP_TIMEOUT_MS);
      if (client.connected) {
        client.publish(
          this.options.will.topic,
          this.options.will.payload,
          { qos: 0, retain: this.options.will.retain },
          () => client.end(false, finish),
        );
      } else {
        client.end(true, finish);
      }
    });
  }

  private open(): void {
    if (this.stopped) return;
    this.attempt += 1;
    this.deps.onState({ state: "connecting", attempt: this.attempt });
    let client: ClientLike;
    try {
      client = this.deps.createClient(this.options);
    } catch (err) {
      this.retry(describeError(err));
      return;
    }
    this.client = client;
    this.lastError = null;
    client.on("connect", () => {
      if (client !== this.client) return;
      this.attempt = 0;
      this.deps.onState({ state: "connected" });
      this.deps.onConnected();
    });
    client.on("error", (err) => {
      if (client !== this.client) return;
      this.lastError = describeError(err);
    });
    client.on("close", () => {
      if (client !== this.client) return;
      this.client = undefined;
      client.removeAllListeners();
      client.on("error", () => undefined);
      client.end(true);
      this.retry(this.lastError ?? "Lost the connection to the broker.");
    });
  }

  private retry(message: string): void {
    if (this.stopped) return;
    const delay = backoffMs(Math.max(1, this.attempt));
    this.deps.onState({ state: "waiting", message, retryInMs: delay });
    this.cancelRetry = this.deps.setTimer(() => {
      this.cancelRetry = undefined;
      this.open();
    }, delay);
  }
}

/** One connection attempt for the page's Test button; never publishes anything. */
export function testConnection(
  options: ConnectOptions,
  createClient: ClientFactory,
  setTimer: (fn: () => void, ms: number) => () => void,
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    let client: ClientLike;
    try {
      client = createClient(options);
    } catch (err) {
      resolve({ ok: false, message: describeError(err) });
      return;
    }
    let lastError: string | null = null;
    let settled = false;
    const settle = (result: { ok: boolean; message: string }): void => {
      if (settled) return;
      settled = true;
      cancel();
      client.removeAllListeners();
      client.on("error", () => undefined);
      client.end(true);
      resolve(result);
    };
    const cancel = setTimer(
      () => settle({ ok: false, message: lastError ?? "No answer from the broker." }),
      options.connectTimeoutMs + 500,
    );
    client.on("connect", () =>
      settle({ ok: true, message: "Connected: the broker accepted the login." }),
    );
    client.on("error", (err) => {
      lastError = describeError(err);
    });
    client.on("close", () =>
      settle({ ok: false, message: lastError ?? "The broker closed the connection." }),
    );
  });
}
