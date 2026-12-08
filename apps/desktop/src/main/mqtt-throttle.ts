import type { MqttGroupInfo, MqttGroupSettings } from "../shared/mqtt-types";
import type { TopicValue } from "./mqtt-topics";

/**
 * Rate groups (My car, Full standings) send every value again this often even when it has not
 * changed, so a client that subscribes late still gets the gear the car is sitting in.
 */
export const RATE_REFRESH_MS = 5000;

/**
 * Frames arrive on the telemetry tap's own clock, so a gate opens a little early (at 75 % of the
 * interval) rather than skipping a whole frame for a few milliseconds of jitter.
 */
const GATE_SLACK = 0.75;

/** At most one pass per `intervalMs` (0 = every time). */
export class RateGate {
  private last: number | null = null;

  constructor(public intervalMs: number) {}

  ready(nowMs: number): boolean {
    if (this.last !== null && nowMs - this.last < this.intervalMs * GATE_SLACK) return false;
    this.last = nowMs;
    return true;
  }

  reset(): void {
    this.last = null;
  }
}

/** Passes a topic's value only when it differs from the last one passed (or when forced). */
export class ChangeFilter {
  private readonly last = new Map<string, string>();

  filter(values: readonly TopicValue[], force = false): TopicValue[] {
    const out: TopicValue[] = [];
    for (const v of values) {
      if (!force && this.last.get(v.topic) === v.value) continue;
      this.last.set(v.topic, v.value);
      out.push(v);
    }
    return out;
  }

  /** Forgets a topic, so its next value goes out (a dropped message is sent again). */
  forget(topic: string): void {
    this.last.delete(topic);
  }

  reset(): void {
    this.last.clear();
  }
}

/** The interval between passes for a group: its rate, or its minimum interval. */
export function groupIntervalMs(info: MqttGroupInfo, settings: MqttGroupSettings): number {
  if (info.mode === "rate") {
    const rate = settings.rateHz ?? info.defaults.rateHz ?? 1;
    return 1000 / rate;
  }
  return info.minIntervalMs ?? 0;
}

/**
 * One group's throttle: the rate (or minimum interval) gate, then only the values that changed.
 * Rate groups resend everything every RATE_REFRESH_MS.
 */
export class GroupThrottle {
  private readonly gate: RateGate;
  private readonly changes = new ChangeFilter();
  private lastRefresh: number | null = null;

  constructor(
    private readonly info: MqttGroupInfo,
    settings: MqttGroupSettings,
  ) {
    this.gate = new RateGate(groupIntervalMs(info, settings));
  }

  setSettings(settings: MqttGroupSettings): void {
    this.gate.intervalMs = groupIntervalMs(this.info, settings);
  }

  /** Whether this frame is one to look at (the gate is open). */
  ready(nowMs: number): boolean {
    return this.gate.ready(nowMs);
  }

  /** The values to send now, out of all of the group's values in this frame. */
  pick(values: readonly TopicValue[], nowMs: number): TopicValue[] {
    let force = false;
    if (this.info.mode === "rate") {
      force = this.lastRefresh === null || nowMs - this.lastRefresh >= RATE_REFRESH_MS;
      if (force) this.lastRefresh = nowMs;
    }
    return this.changes.filter(values, force);
  }

  /** A message could not be sent: it goes out with the next frame. */
  forget(topic: string): void {
    this.changes.forget(topic);
  }

  /** After a (re)connect everything is new to the broker. */
  reset(): void {
    this.gate.reset();
    this.changes.reset();
    this.lastRefresh = null;
  }
}
