import { describe, expect, it } from "vitest";
import type { EngineerMessage } from "@overlay/overlays/engineer";
import { ENGINEER_QUEUE_MAX, EngineerMessageQueue } from "./engineer-queue";

/** A queue on a fake clock: `tick(ms)` fires the timers that are due. */
function setup() {
  let now = 0;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const shown: (EngineerMessage | null)[] = [];
  const queue = new EngineerMessageQueue({
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
    onChange: (m) => shown.push(m),
  });
  const tick = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      now = due.at;
      due.fn();
    }
    now = end;
  };
  return { queue, shown, tick };
}

describe("EngineerMessageQueue", () => {
  it("shows a message for 8 s, then nothing", () => {
    const { queue, shown, tick } = setup();
    const m = queue.push("Box this lap");
    expect(m).toEqual({ id: 1, text: "Box this lap" });
    expect(queue.current).toEqual(m);
    tick(7999);
    expect(queue.current).toEqual(m);
    tick(1);
    expect(queue.current).toBeNull();
    expect(shown).toEqual([m, null]);
  });

  it("shows queued messages one after another, 8 s each, in order", () => {
    const { queue, shown, tick } = setup();
    queue.push("Push");
    queue.push("Save fuel");
    tick(3000);
    queue.push("Box this lap");
    expect(queue.pending).toBe(2);
    tick(5000);
    expect(queue.current?.text).toBe("Save fuel");
    tick(8000);
    expect(queue.current?.text).toBe("Box this lap");
    tick(8000);
    expect(queue.current).toBeNull();
    expect(shown.map((m) => m?.text ?? null)).toEqual(["Push", "Save fuel", "Box this lap", null]);
  });

  it("gives every message a new id, even a repeated text", () => {
    const { queue } = setup();
    const a = queue.push("Push");
    const b = queue.push("Push");
    expect(b?.id).toBeGreaterThan(a?.id ?? 0);
  });

  it("refuses a message when the queue is full", () => {
    const { queue } = setup();
    queue.push("showing");
    for (let i = 0; i < ENGINEER_QUEUE_MAX; i++) expect(queue.push(`wait ${i}`)).not.toBeNull();
    expect(queue.push("one too many")).toBeNull();
    expect(queue.pending).toBe(ENGINEER_QUEUE_MAX);
  });

  it("clears everything", () => {
    const { queue, shown, tick } = setup();
    queue.push("a");
    queue.push("b");
    queue.clear();
    expect(queue.current).toBeNull();
    expect(queue.pending).toBe(0);
    tick(20_000);
    expect(shown.map((m) => m?.text ?? null)).toEqual(["a", null]);
  });
});
