import { describe, expect, it } from "vitest";
import {
  EngineerMessageGate,
  MESSAGE_INTERVAL_MS,
  newEngineerToken,
  type EngineerMessageRequest,
} from "./engineer-gate";

const TOKEN = "t0ken-abc";

function setup(patch: { enabled?: boolean; full?: boolean } = {}) {
  let now = 10_000;
  let enabled = patch.enabled ?? true;
  const delivered: string[] = [];
  const gate = new EngineerMessageGate({
    token: TOKEN,
    now: () => now,
    enabled: () => enabled,
    deliver: (text) => {
      if (patch.full) return false;
      delivered.push(text);
      return true;
    },
  });
  return {
    gate,
    delivered,
    advance: (ms: number) => {
      now += ms;
    },
    setEnabled: (on: boolean) => {
      enabled = on;
    },
  };
}

function req(text: unknown, patch: Partial<EngineerMessageRequest> = {}): EngineerMessageRequest {
  return {
    token: TOKEN,
    contentType: "application/json",
    body: JSON.stringify({ text }),
    ...patch,
  };
}

describe("EngineerMessageGate", () => {
  it("delivers a trimmed message", () => {
    const { gate, delivered } = setup();
    expect(gate.handle(req("  Box this lap \n"))).toEqual({ status: 200, body: { ok: true } });
    expect(delivered).toEqual(["Box this lap"]);
  });

  it("needs this run's token", () => {
    const { gate, delivered } = setup();
    expect(gate.handle(req("Push", { token: undefined })).status).toBe(403);
    expect(gate.handle(req("Push", { token: "wrong" })).status).toBe(403);
    expect(gate.handle(req("Push", { token: `${TOKEN}x` })).status).toBe(403);
    expect(delivered).toEqual([]);
  });

  it("refuses messages while the setting is off", () => {
    const { gate, delivered, setEnabled } = setup({ enabled: false });
    const reply = gate.handle(req("Push"));
    expect(reply.status).toBe(403);
    expect(reply.body).toEqual({ ok: false, error: "Messages to the driver are turned off" });
    setEnabled(true);
    expect(gate.handle(req("Push")).status).toBe(200);
    expect(delivered).toEqual(["Push"]);
  });

  it("takes 1 to 120 characters", () => {
    const { gate, delivered, advance } = setup();
    expect(gate.handle(req("")).status).toBe(400);
    expect(gate.handle(req("    ")).status).toBe(400);
    expect(gate.handle(req("x".repeat(121))).status).toBe(400);
    expect(gate.handle(req(42)).status).toBe(400);
    expect(gate.handle(req("x".repeat(120))).status).toBe(200);
    advance(MESSAGE_INTERVAL_MS);
    expect(gate.handle(req("x")).status).toBe(200);
    expect(delivered.map((t) => t.length)).toEqual([120, 1]);
  });

  it("needs a JSON body", () => {
    const { gate } = setup();
    expect(gate.handle(req("Push", { contentType: "text/plain" })).status).toBe(415);
    expect(gate.handle(req("Push", { contentType: undefined })).status).toBe(415);
    expect(gate.handle(req("Push", { body: "{nope" })).status).toBe(400);
    expect(
      gate.handle(req("Push", { contentType: "application/json; charset=utf-8" })).status,
    ).toBe(200);
  });

  it("takes one message per 3 s", () => {
    const { gate, delivered, advance } = setup();
    expect(gate.handle(req("one")).status).toBe(200);
    advance(MESSAGE_INTERVAL_MS - 1);
    const reply = gate.handle(req("two"));
    expect(reply.status).toBe(429);
    advance(1);
    expect(gate.handle(req("three")).status).toBe(200);
    expect(delivered).toEqual(["one", "three"]);
  });

  it("does not count refused messages against the rate limit", () => {
    const { gate, advance } = setup();
    expect(gate.handle(req("")).status).toBe(400);
    expect(gate.handle(req("ok")).status).toBe(200);
    advance(MESSAGE_INTERVAL_MS);
    expect(gate.handle(req("ok again")).status).toBe(200);
  });

  it("says so when the driver's queue is full", () => {
    const { gate } = setup({ full: true });
    expect(gate.handle(req("Push")).status).toBe(503);
  });

  it("makes a new random token each run", () => {
    const a = newEngineerToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(newEngineerToken()).not.toBe(a);
  });
});
