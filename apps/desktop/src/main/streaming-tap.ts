import type { TelemetryFrame } from "@overlay/sim-core/types";
import type {
  TelemetryAck,
  TrackOutlineReply,
  TrackOutlineRequest,
} from "../shared/telemetry-types";

/** The part of an Electron `MessagePortMain` the tap uses. */
export interface TapPort {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}

export interface TelemetryTapDeps {
  /** Asks the telemetry manager for a port at `rateHz`; it arrives through `attach`. */
  subscribe(rateHz: number): void;
  /** Forgets the subscription, so the next `subscribe` brokers a fresh port. */
  unsubscribe(): void;
  onFrame(frame: TelemetryFrame): void;
  setTimer(fn: () => void, ms: number): () => void;
}

export const TAP_OUTLINE_TIMEOUT_MS = 5000;

function isFrameLike(data: unknown): data is TelemetryFrame {
  if (typeof data !== "object" || data === null) return false;
  const f = data as { seq?: unknown; status?: unknown; state?: unknown };
  return typeof f.seq === "number" && typeof f.status === "string" && typeof f.state === "object";
}

function isOutlineReply(data: unknown): data is TrackOutlineReply {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { type?: unknown }).type === "trackOutline"
  );
}

/**
 * Main's own telemetry subscription, for the browser sources: frames arrive on a port from the
 * telemetry process like an overlay window's. Every frame is acknowledged as soon as it is passed
 * on, so the publisher never holds frames back for us; slow pages are throttled by the hub.
 */
export class TelemetryTap {
  private port: TapPort | undefined;
  private rateHz: number | null = null;
  private nextRequest = 1;
  private readonly pending = new Map<string, (reply: TrackOutlineReply | null) => void>();

  constructor(private readonly deps: TelemetryTapDeps) {}

  get isOpen(): boolean {
    return this.rateHz !== null;
  }

  /** Starts (or changes the rate of) the subscription. */
  open(rateHz: number): void {
    if (this.rateHz === rateHz) return;
    if (this.rateHz !== null) this.close();
    this.rateHz = rateHz;
    this.deps.subscribe(rateHz);
  }

  close(): void {
    if (this.rateHz === null) return;
    this.rateHz = null;
    this.deps.unsubscribe();
    this.port?.close();
    this.port = undefined;
    for (const settle of this.pending.values()) settle(null);
    this.pending.clear();
  }

  /** A port from the telemetry manager (also after the telemetry process restarts). */
  attach(port: TapPort): void {
    if (this.rateHz === null) {
      port.close();
      return;
    }
    const old = this.port;
    this.port = port;
    port.on("message", (event) => this.onMessage(port, event.data));
    port.start();
    old?.close();
  }

  /** Asks the telemetry process for the outline of `trackKey`; null without a reply. */
  requestOutline(trackKey: string): Promise<TrackOutlineReply | null> {
    const port = this.port;
    if (port === undefined) return Promise.resolve(null);
    const requestId = `stream-${this.nextRequest++}`;
    return new Promise((resolve) => {
      const cancel = this.deps.setTimer(() => {
        this.pending.delete(requestId);
        resolve(null);
      }, TAP_OUTLINE_TIMEOUT_MS);
      this.pending.set(requestId, (reply) => {
        cancel();
        resolve(reply);
      });
      const request: TrackOutlineRequest = { type: "getTrackOutline", requestId, trackKey };
      port.postMessage(request);
    });
  }

  private onMessage(from: TapPort, data: unknown): void {
    if (from !== this.port) return;
    if (isOutlineReply(data)) {
      const id = typeof data.requestId === "string" ? data.requestId : "";
      const settle = this.pending.get(id);
      this.pending.delete(id);
      settle?.(data);
      return;
    }
    if (!isFrameLike(data)) return;
    try {
      this.deps.onFrame(data);
    } finally {
      const ack: TelemetryAck = { type: "ack", seq: data.seq };
      from.postMessage(ack);
    }
  }
}
