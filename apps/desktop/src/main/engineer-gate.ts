import { randomBytes, timingSafeEqual } from "node:crypto";
import { cleanMessageText, ENGINEER_MESSAGE_MAX_CHARS } from "@overlay/overlays/engineer";

/*
 * POST /engineer/message: the only request the local server accepts that changes anything. It
 * puts a short message on the driver's screen. Checks, in order (the server has already checked
 * the Host header, which stops DNS rebinding):
 *  1. The per-run token. The server writes a random token into the Engineer page it serves; the
 *     page sends it back in the X-Engineer-Token header. A page on another site cannot read our
 *     page (no CORS headers) and so never learns the token, and a cross-site request with a
 *     custom header needs a CORS preflight the server never grants. The token changes every time
 *     the app starts.
 *  2. The Streaming page's "Messages to the driver" switch.
 *  3. A JSON body `{ "text": "..." }`, 1-120 characters once trimmed.
 *  4. One message per 3 s, whoever sends it.
 *  5. Room in the driver's queue.
 */

export const ENGINEER_TOKEN_HEADER = "x-engineer-token";
/** At most one message per this long, from every Engineer page together. */
export const MESSAGE_INTERVAL_MS = 3000;
/** Bodies larger than this are refused unread. */
export const MAX_MESSAGE_BODY_BYTES = 2048;

/** A fresh random token for this run of the app (URL and header safe). */
export function newEngineerToken(): string {
  return randomBytes(24).toString("base64url");
}

export interface EngineerGateDeps {
  token: string;
  now(): number;
  /** The "Messages to the driver" switch. */
  enabled(): boolean;
  /** Queues the message; false when the queue is full. */
  deliver(text: string): boolean;
}

export interface EngineerMessageRequest {
  /** The X-Engineer-Token header. */
  token: string | undefined;
  contentType: string | undefined;
  body: string;
}

export type EngineerGateReply =
  { status: 200; body: { ok: true } } | { status: number; body: { ok: false; error: string } };

function fail(status: number, error: string): EngineerGateReply {
  return { status, body: { ok: false, error } };
}

function sameToken(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class EngineerMessageGate {
  private lastAccepted = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: EngineerGateDeps) {}

  handle(req: EngineerMessageRequest): EngineerGateReply {
    if (!sameToken(req.token, this.deps.token)) {
      return fail(403, "Reload the Engineer page: its link is from an earlier run of the app");
    }
    if (!this.deps.enabled()) return fail(403, "Messages to the driver are turned off");
    const type = (req.contentType ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return fail(415, "Send JSON");
    let parsed: unknown;
    try {
      parsed = JSON.parse(req.body) as unknown;
    } catch {
      return fail(400, "Send JSON");
    }
    const raw =
      typeof parsed === "object" && parsed !== null ? (parsed as { text?: unknown }).text : null;
    const text = cleanMessageText(raw);
    if (text === null) {
      return fail(400, `A message is 1 to ${ENGINEER_MESSAGE_MAX_CHARS} characters`);
    }
    const now = this.deps.now();
    if (now - this.lastAccepted < MESSAGE_INTERVAL_MS) {
      return fail(429, "Wait 3 seconds between messages");
    }
    if (!this.deps.deliver(text)) return fail(503, "Too many messages are waiting to show");
    this.lastAccepted = now;
    return { status: 200, body: { ok: true } };
  }
}
