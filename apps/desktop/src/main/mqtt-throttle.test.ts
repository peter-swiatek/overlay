import { describe, expect, it } from "vitest";
import { groupInfo } from "../shared/mqtt-types";
import {
  ChangeFilter,
  GroupThrottle,
  RATE_REFRESH_MS,
  RateGate,
  groupIntervalMs,
} from "./mqtt-throttle";
import type { TopicValue } from "./mqtt-topics";

const v = (topic: string, value: string): TopicValue => ({ topic, value, retain: false });

describe("ChangeFilter", () => {
  it("passes a value only when it changed", () => {
    const f = new ChangeFilter();
    expect(f.filter([v("a", "1"), v("b", "x")])).toHaveLength(2);
    expect(f.filter([v("a", "1"), v("b", "x")])).toEqual([]);
    expect(f.filter([v("a", "2"), v("b", "x")])).toEqual([v("a", "2")]);
    expect(f.filter([v("a", "2")], true)).toEqual([v("a", "2")]);
  });

  it("sends a forgotten topic again, and everything after a reset", () => {
    const f = new ChangeFilter();
    f.filter([v("a", "1"), v("b", "2")]);
    f.forget("a");
    expect(f.filter([v("a", "1"), v("b", "2")])).toEqual([v("a", "1")]);
    f.reset();
    expect(f.filter([v("a", "1"), v("b", "2")])).toHaveLength(2);
  });
});

describe("RateGate", () => {
  it("opens at most once per interval, allowing for frame jitter", () => {
    const g = new RateGate(100);
    expect(g.ready(0)).toBe(true);
    expect(g.ready(50)).toBe(false);
    expect(g.ready(98)).toBe(true);
    expect(g.ready(150)).toBe(false);
    expect(g.ready(200)).toBe(true);
  });

  it("is always open with no interval", () => {
    const g = new RateGate(0);
    expect([g.ready(0), g.ready(0), g.ready(1)]).toEqual([true, true, true]);
  });
});

describe("GroupThrottle", () => {
  it("uses the rate of rate groups and the minimum interval of change groups", () => {
    expect(groupIntervalMs(groupInfo("car"), { enabled: true, rateHz: 10 })).toBe(100);
    expect(groupIntervalMs(groupInfo("standings"), { enabled: true, rateHz: 0.2 })).toBe(5000);
    expect(groupIntervalMs(groupInfo("fuel"), { enabled: true })).toBe(1000);
    expect(groupIntervalMs(groupInfo("flags"), { enabled: true })).toBe(0);
  });

  it("throttles fuel to once a second and only sends changes", () => {
    const t = new GroupThrottle(groupInfo("fuel"), { enabled: true });
    const at = (ms: number, value: string): TopicValue[] | null =>
      t.ready(ms) ? t.pick([v("fuel/level", value)], ms) : null;
    expect(at(0, "50")).toEqual([v("fuel/level", "50")]);
    expect(at(100, "49.9")).toBeNull();
    expect(at(1000, "49.8")).toEqual([v("fuel/level", "49.8")]);
    expect(at(2000, "49.8")).toEqual([]);
  });

  it("sends a rate group's changes at its rate and refreshes everything every few seconds", () => {
    const t = new GroupThrottle(groupInfo("car"), { enabled: true, rateHz: 10 });
    const sent: string[] = [];
    for (let ms = 0; ms <= RATE_REFRESH_MS; ms += 50) {
      if (!t.ready(ms)) continue;
      const speed = ms < 1000 ? String(ms) : "1000";
      for (const out of t.pick([v("car/speed", speed), v("car/gear", "3")], ms)) {
        sent.push(`${ms}:${out.topic}`);
      }
    }
    const speeds = sent.filter((s) => s.endsWith("speed"));
    const gears = sent.filter((s) => s.endsWith("gear"));
    // 10 per second while it changes (0..950 ms), then the refresh at 5 s.
    expect(speeds).toHaveLength(11 + 1);
    expect(gears).toEqual(["0:car/gear", `${RATE_REFRESH_MS}:car/gear`]);
  });

  it("follows a new rate", () => {
    const t = new GroupThrottle(groupInfo("car"), { enabled: true, rateHz: 1 });
    expect(t.ready(0)).toBe(true);
    expect(t.ready(500)).toBe(false);
    t.setSettings({ enabled: true, rateHz: 20 });
    expect(t.ready(550)).toBe(true);
  });
});
