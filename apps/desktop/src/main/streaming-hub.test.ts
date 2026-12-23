import { describe, expect, it, vi } from "vitest";
import {
  FRAME_HIGH_WATER_BYTES,
  MAX_QUEUED_BYTES,
  StreamHub,
  sseMessage,
  type SseResponse,
} from "./streaming-hub";

class FakeResponse implements SseResponse {
  written: string[] = [];
  writableLength = 0;
  full = false;
  ended = false;
  destroyed = false;
  private readonly handlers = new Map<string, (() => void)[]>();

  write(chunk: string): boolean {
    this.written.push(chunk);
    return !this.full;
  }
  on(event: "drain" | "close", listener: () => void): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), listener]);
    return this;
  }
  end(): void {
    this.ended = true;
  }
  destroy(): void {
    this.destroyed = true;
  }
  fire(event: "drain" | "close"): void {
    for (const h of this.handlers.get(event) ?? []) h();
  }
  frames(): string[] {
    return this.written.filter((w) => w.startsWith("event: frame"));
  }
}

const filter = (ids: string[], sceneId: string | null = null) => ({
  instanceIds: new Set(ids),
  sceneId,
});

describe("StreamHub", () => {
  it("formats server-sent events", () => {
    expect(sseMessage("frame", '{"seq":1}')).toBe('event: frame\ndata: {"seq":1}\n\n');
  });

  it("caps the number of pages and reports demand", () => {
    const hub = new StreamHub(2);
    const demand = vi.fn();
    hub.onDemand(demand);
    const a = hub.add(new FakeResponse(), filter(["relative"]));
    const b = hub.add(new FakeResponse(), filter(["inputs"]));
    expect(hub.add(new FakeResponse(), filter([]))).toBeUndefined();
    expect(demand.mock.calls).toEqual([[true]]);
    a?.close();
    b?.close();
    expect(demand.mock.calls).toEqual([[true], [false]]);
    expect(hub.size).toBe(0);
  });

  it("sends settings only to the pages that show the overlay", () => {
    const hub = new StreamHub();
    const relative = new FakeResponse();
    const inputs = new FakeResponse();
    hub.add(relative, filter(["relative"]));
    hub.add(inputs, filter(["inputs"]));
    hub.toInstance("relative", "overlay", "{}");
    hub.toAll("theme", "{}");
    expect(relative.written).toEqual([
      "event: overlay\ndata: {}\n\n",
      "event: theme\ndata: {}\n\n",
    ]);
    expect(inputs.written).toEqual(["event: theme\ndata: {}\n\n"]);
  });

  it("holds only the newest frame for a slow page and sends it when it drains", () => {
    const hub = new StreamHub();
    const slow = new FakeResponse();
    const fast = new FakeResponse();
    hub.add(slow, filter([]));
    hub.add(fast, filter([]));
    slow.full = true;
    hub.frame('{"seq":1}');
    slow.full = false;
    slow.writableLength = FRAME_HIGH_WATER_BYTES;
    hub.frame('{"seq":2}');
    hub.frame('{"seq":3}');
    expect(fast.frames()).toHaveLength(3);
    expect(slow.frames()).toEqual(['event: frame\ndata: {"seq":1}\n\n']);
    slow.writableLength = 0;
    slow.fire("drain");
    expect(slow.frames()).toEqual([
      'event: frame\ndata: {"seq":1}\n\n',
      'event: frame\ndata: {"seq":3}\n\n',
    ]);
    hub.frame('{"seq":4}');
    expect(slow.frames()).toHaveLength(3);
  });

  it("drops a page whose queue never drains", () => {
    const hub = new StreamHub();
    const stuck = new FakeResponse();
    hub.add(stuck, filter(["relative"]));
    stuck.writableLength = MAX_QUEUED_BYTES + 1;
    hub.toAll("app", "{}");
    expect(stuck.destroyed).toBe(true);
    expect(hub.size).toBe(0);
  });

  it("forgets a page that disconnects", () => {
    const hub = new StreamHub();
    const res = new FakeResponse();
    hub.add(res, filter([], "stream"));
    expect(hub.scenePages("stream")).toHaveLength(1);
    res.fire("close");
    expect(hub.size).toBe(0);
    hub.closeAll();
  });
});
