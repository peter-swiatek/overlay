import { describe, expect, it, vi } from "vitest";
import { TelemetryTap, type TapPort, type TelemetryTapDeps } from "./streaming-tap";

class FakePort implements TapPort {
  sent: unknown[] = [];
  closed = false;
  started = false;
  private listener: ((event: { data: unknown }) => void) | undefined;
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
  on(_event: "message", listener: (event: { data: unknown }) => void): this {
    this.listener = listener;
    return this;
  }
  start(): void {
    this.started = true;
  }
  close(): void {
    this.closed = true;
  }
  receive(data: unknown): void {
    this.listener?.({ data });
  }
}

function setup() {
  const timers: (() => void)[] = [];
  const deps: TelemetryTapDeps = {
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    onFrame: vi.fn(),
    setTimer: (fn) => {
      timers.push(fn);
      return () => undefined;
    },
  };
  return { tap: new TelemetryTap(deps), deps, timers };
}

const frame = { seq: 7, status: "live", error: null, state: {}, derived: {} };

describe("TelemetryTap", () => {
  it("subscribes once per rate and resubscribes on a rate change", () => {
    const { tap, deps } = setup();
    tap.open(30);
    tap.open(30);
    tap.open(60);
    expect(deps.subscribe).toHaveBeenCalledTimes(2);
    expect(deps.unsubscribe).toHaveBeenCalledTimes(1);
    tap.close();
    expect(tap.isOpen).toBe(false);
  });

  it("passes frames on and acknowledges each", () => {
    const { tap, deps } = setup();
    tap.open(30);
    const port = new FakePort();
    tap.attach(port);
    expect(port.started).toBe(true);
    port.receive(frame);
    port.receive({ junk: true });
    expect(deps.onFrame).toHaveBeenCalledWith(frame);
    expect(port.sent).toEqual([{ type: "ack", seq: 7 }]);
  });

  it("uses only the newest port and closes ports it does not want", () => {
    const { tap, deps } = setup();
    const unwanted = new FakePort();
    tap.attach(unwanted);
    expect(unwanted.closed).toBe(true);
    tap.open(30);
    const first = new FakePort();
    const second = new FakePort();
    tap.attach(first);
    tap.attach(second);
    expect(first.closed).toBe(true);
    first.receive(frame);
    expect(deps.onFrame).not.toHaveBeenCalled();
    tap.close();
    expect(second.closed).toBe(true);
  });

  it("asks for a track outline and resolves with the reply, or null on timeout", async () => {
    const { tap, timers } = setup();
    expect(await tap.requestOutline("spa")).toBeNull();
    tap.open(30);
    const port = new FakePort();
    tap.attach(port);
    const answer = tap.requestOutline("spa");
    const request = port.sent[0] as { requestId: string; trackKey: string };
    expect(request).toMatchObject({ type: "getTrackOutline", trackKey: "spa" });
    const reply = {
      type: "trackOutline",
      requestId: request.requestId,
      outline: null,
      corners: null,
    };
    port.receive(reply);
    expect(await answer).toEqual(reply);
    const late = tap.requestOutline("monza");
    timers.at(-1)?.();
    expect(await late).toBeNull();
  });
});
