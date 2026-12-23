import type { TelemetryFrame } from "@overlay/sim-core/types";
import {
  MQTT_GROUPS,
  checkTopicPrefix,
  parseBrokerUrl,
  type BrokerAddress,
  type MqttConfig,
  type MqttGroupId,
  type MqttStatus,
  type MqttTestResult,
  type MqttView,
} from "../shared/mqtt-types";
import {
  CONNECT_TIMEOUT_MS,
  KEEPALIVE_S,
  MqttConnection,
  testConnection,
  type ClientFactory,
  type ConnectOptions,
  type ConnectionState,
} from "./mqtt-connection";
import { announceMessages, removeMessages, type DiscoveryMessage } from "./mqtt-discovery";
import type { MqttStore } from "./mqtt-store";
import { GroupThrottle } from "./mqtt-throttle";
import { STATUS_OFFLINE, STATUS_ONLINE, STATUS_TOPIC, groupValues, topicOf } from "./mqtt-topics";
import type { TelemetryTap } from "./streaming-tap";

/** How often the page's messages/min figure is refreshed while connected. */
export const RATE_PUSH_MS = 5000;
/** The tap's rate: enough for every on-change group; faster for a fast car rate or the spotter. */
export const BASE_TAP_HZ = 10;
export const FAST_TAP_HZ = 20;

/** Messages sent over the last minute, in one-second buckets. */
export class MessageCounter {
  private readonly buckets = new Array<number>(60).fill(0);
  private second: number | null = null;

  add(nowMs: number, n = 1): void {
    this.advance(nowMs);
    const i = Math.floor(nowMs / 1000) % 60;
    this.buckets[i] = (this.buckets[i] ?? 0) + n;
  }

  perMinute(nowMs: number): number {
    this.advance(nowMs);
    return this.buckets.reduce((a, b) => a + b, 0);
  }

  reset(): void {
    this.buckets.fill(0);
    this.second = null;
  }

  private advance(nowMs: number): void {
    const now = Math.floor(nowMs / 1000);
    if (this.second === null) {
      this.second = now;
      return;
    }
    const gap = Math.min(60, now - this.second);
    for (let s = 1; s <= gap; s++) this.buckets[(this.second + s) % 60] = 0;
    if (now > this.second) this.second = now;
  }
}

/** Groups announced to Home Assistant (standings have no sensor). */
function discoveryGroups(config: MqttConfig): Set<MqttGroupId> {
  if (!config.discovery) return new Set();
  return new Set(MQTT_GROUPS.filter((g) => config.groups[g.id].enabled).map((g) => g.id));
}

const ALL_GROUPS: ReadonlySet<MqttGroupId> = new Set(MQTT_GROUPS.map((g) => g.id));

/** The telemetry rate the publisher needs for these settings; null when nothing is published. */
export function tapRateFor(config: MqttConfig): number | null {
  const on = MQTT_GROUPS.filter((g) => config.groups[g.id].enabled);
  if (on.length === 0) return null;
  let rate = BASE_TAP_HZ;
  if (config.groups.spotter.enabled) rate = FAST_TAP_HZ;
  if (config.groups.car.enabled) rate = Math.max(rate, config.groups.car.rateHz ?? BASE_TAP_HZ);
  return rate;
}

export interface MqttServiceDeps {
  store: Pick<MqttStore, "load" | "onChange" | "password" | "passwordState">;
  tap: Pick<TelemetryTap, "open" | "close">;
  createClient: ClientFactory;
  clientId(): string;
  onViewChange(view: MqttView): void;
  now(): number;
  setTimer(fn: () => void, ms: number): () => void;
  setRepeating(fn: () => void, ms: number): () => void;
}

interface Applied {
  key: string;
  broker: BrokerAddress;
  prefix: string;
  connection: MqttConnection;
}

/**
 * Publishes live race data to the broker the MQTT page names. Telemetry is tapped only while
 * publishing is on, the broker is connected and at least one group is on.
 */
export class MqttService {
  private applied: Applied | undefined;
  private connState: ConnectionState | undefined;
  private readonly throttles = new Map<MqttGroupId, GroupThrottle>();
  private readonly counter = new MessageCounter();
  private announced = new Set<MqttGroupId>();
  /** Discovery was switched off while no broker was connected: clear it on the next connect. */
  private removeDiscoveryOnConnect = false;
  private lastDiscovery: boolean | undefined;
  private readonly groupOn = new Map<MqttGroupId, boolean>();
  private cancelRatePush: (() => void) | undefined;
  private lastPushedRate = -1;
  private disposed = false;

  constructor(private readonly deps: MqttServiceDeps) {
    for (const g of MQTT_GROUPS) {
      this.throttles.set(g.id, new GroupThrottle(g, deps.store.load().groups[g.id]));
    }
  }

  /** Starts following the settings; call once. */
  start(): void {
    this.lastDiscovery = this.deps.store.load().discovery;
    this.deps.store.onChange(() => this.reconcile());
    this.cancelRatePush = this.deps.setRepeating(() => this.pushRate(), RATE_PUSH_MS);
    this.reconcile();
  }

  /** True while a broker connection (or attempt) is open, so quitting should wait for `dispose`. */
  get isActive(): boolean {
    return this.applied !== undefined;
  }

  view(): MqttView {
    return {
      config: this.deps.store.load(),
      password: this.deps.store.passwordState(),
      status: this.status(),
    };
  }

  /** Publishes "offline", disconnects and stops (switch-off is `reconcile`; this is app quit). */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.cancelRatePush?.();
    this.deps.tap.close();
    const applied = this.applied;
    this.applied = undefined;
    await applied?.connection.stop();
  }

  /** The Test button: one connection attempt with `url` (or the stored one) and the stored login. */
  test(url: unknown): Promise<MqttTestResult> {
    const config = this.deps.store.load();
    const parsed = parseBrokerUrl(typeof url === "string" ? url : config.url);
    if (!parsed.ok) return Promise.resolve({ ok: false, message: parsed.error });
    const prefix = checkTopicPrefix(config.topicPrefix);
    return testConnection(
      this.connectOptions(parsed.broker, prefix.ok ? prefix.prefix : "overlay", config),
      this.deps.createClient,
      this.deps.setTimer,
    );
  }

  // --- settings ----------------------------------------------------------------------------

  /** Connects, reconnects or disconnects to match the settings, and updates the groups. */
  reconcile(): void {
    if (this.disposed) return;
    const config = this.deps.store.load();
    for (const g of MQTT_GROUPS) {
      const settings = config.groups[g.id];
      const throttle = this.throttles.get(g.id);
      throttle?.setSettings(settings);
      // A group turned back on sends all its values again.
      if (settings.enabled && this.groupOn.get(g.id) === false) throttle?.reset();
      this.groupOn.set(g.id, settings.enabled);
    }
    const parsed = parseBrokerUrl(config.url);
    const prefix = checkTopicPrefix(config.topicPrefix);
    const want =
      config.enabled && parsed.ok && prefix.ok
        ? {
            broker: parsed.broker,
            prefix: prefix.prefix,
            key: JSON.stringify([
              parsed.broker.url,
              config.username,
              this.deps.store.password(),
              prefix.prefix,
            ]),
          }
        : undefined;
    const discoveryTurnedOff = this.lastDiscovery === true && !config.discovery;
    this.lastDiscovery = config.discovery;

    if (this.applied && want?.key !== this.applied.key) {
      const old = this.applied;
      this.applied = undefined;
      this.connState = undefined;
      this.deps.tap.close();
      // A new prefix means a new HA node: take the old node's entities away first.
      if (old.connection.isConnected && this.announced.size > 0 && want?.prefix !== old.prefix) {
        this.sendDiscovery(old, removeMessages(old.prefix, ALL_GROUPS));
      }
      this.announced = new Set();
      void old.connection.stop();
    }
    if (!this.applied && want) {
      const options = this.connectOptions(want.broker, want.prefix, config);
      const applied: Applied = {
        ...want,
        connection: new MqttConnection(options, {
          createClient: this.deps.createClient,
          setTimer: this.deps.setTimer,
          onState: (state) => {
            if (this.applied !== applied) return;
            this.connState = state;
            if (state.state !== "connected") {
              this.deps.tap.close();
              this.announced = new Set();
            }
            this.pushView();
          },
          onConnected: () => {
            if (this.applied === applied) this.onConnected(applied);
          },
        }),
      };
      this.applied = applied;
      this.connState = { state: "connecting", attempt: 1 };
      applied.connection.start();
    } else if (this.applied?.connection.isConnected) {
      if (discoveryTurnedOff) {
        this.sendDiscovery(this.applied, removeMessages(this.applied.prefix, ALL_GROUPS));
        this.announced = new Set();
      }
      this.syncDiscovery(this.applied, config);
      this.syncTap(config);
    } else if (discoveryTurnedOff) {
      this.removeDiscoveryOnConnect = true;
    }
    if (config.discovery) this.removeDiscoveryOnConnect = false;
    this.pushView();
  }

  private connectOptions(
    broker: BrokerAddress,
    prefix: string,
    config: MqttConfig,
  ): ConnectOptions {
    return {
      url: broker.url,
      username: config.username,
      password: this.deps.store.password(),
      clientId: this.deps.clientId(),
      will: { topic: topicOf(prefix, STATUS_TOPIC), payload: STATUS_OFFLINE, retain: true },
      keepaliveS: KEEPALIVE_S,
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
    };
  }

  private onConnected(applied: Applied): void {
    const config = this.deps.store.load();
    for (const t of this.throttles.values()) t.reset();
    this.counter.reset();
    if (applied.connection.publish(topicOf(applied.prefix, STATUS_TOPIC), STATUS_ONLINE, true)) {
      this.counter.add(this.deps.now());
    }
    this.announced = new Set();
    if (this.removeDiscoveryOnConnect && !config.discovery) {
      this.sendDiscovery(applied, removeMessages(applied.prefix, ALL_GROUPS));
      this.removeDiscoveryOnConnect = false;
    }
    this.syncDiscovery(applied, config);
    this.syncTap(config);
  }

  /** Announces newly wanted groups and removes ones no longer wanted. */
  private syncDiscovery(applied: Applied, config: MqttConfig): void {
    const want = discoveryGroups(config);
    const add = new Set([...want].filter((g) => !this.announced.has(g)));
    const drop = new Set([...this.announced].filter((g) => !want.has(g)));
    if (drop.size > 0) this.sendDiscovery(applied, removeMessages(applied.prefix, drop));
    if (add.size > 0) this.sendDiscovery(applied, announceMessages(applied.prefix, add));
    this.announced = want;
  }

  private sendDiscovery(applied: Applied, messages: readonly DiscoveryMessage[]): void {
    for (const m of messages) {
      if (applied.connection.publish(m.topic, m.payload, true)) this.counter.add(this.deps.now());
    }
  }

  private syncTap(config: MqttConfig): void {
    const rate = tapRateFor(config);
    if (rate === null) this.deps.tap.close();
    else this.deps.tap.open(rate);
  }

  // --- telemetry ---------------------------------------------------------------------------

  /** A frame from the tap: publishes what is due. Never waits on the network. */
  onFrame(frame: TelemetryFrame): void {
    const applied = this.applied;
    if (!applied || !applied.connection.isConnected || frame.status !== "live") return;
    const config = this.deps.store.load();
    const now = this.deps.now();
    for (const g of MQTT_GROUPS) {
      if (!config.groups[g.id].enabled) continue;
      const throttle = this.throttles.get(g.id);
      if (!throttle || !throttle.ready(now)) continue;
      for (const v of throttle.pick(groupValues(g.id, frame), now)) {
        if (applied.connection.publish(topicOf(applied.prefix, v.topic), v.value, v.retain)) {
          this.counter.add(now);
        } else {
          // Dropped (socket backed up): send it again with a later frame.
          throttle.forget(v.topic);
        }
      }
    }
  }

  // --- the page ----------------------------------------------------------------------------

  private status(): MqttStatus {
    const config = this.deps.store.load();
    if (!config.enabled) return { state: "off" };
    const applied = this.applied;
    if (!applied) {
      const parsed = parseBrokerUrl(config.url);
      if (!parsed.ok) return { state: "idle", message: "Enter the broker's address to publish." };
      return { state: "idle", message: "Check the topic prefix." };
    }
    const { host, port } = applied.broker;
    const s = this.connState;
    if (s?.state === "connected") {
      return {
        state: "connected",
        host,
        port,
        messagesPerMin: this.counter.perMinute(this.deps.now()),
      };
    }
    if (s?.state === "waiting") {
      return {
        state: "error",
        host,
        port,
        message: s.message,
        retryInS: Math.round(s.retryInMs / 1000),
      };
    }
    return { state: "connecting", host, port };
  }

  private pushRate(): void {
    if (this.connState?.state !== "connected") return;
    const rate = this.counter.perMinute(this.deps.now());
    if (rate !== this.lastPushedRate) this.pushView();
  }

  private pushView(): void {
    if (this.disposed) return;
    const view = this.view();
    this.lastPushedRate = view.status.state === "connected" ? view.status.messagesPerMin : -1;
    this.deps.onViewChange(view);
  }
}
