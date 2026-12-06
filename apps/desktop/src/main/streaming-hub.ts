import type { StreamEventName } from "../shared/streaming-types";

/** The part of an `http.ServerResponse` a stream writes to. */
export interface SseResponse {
  write(chunk: string): boolean;
  readonly writableLength: number;
  on(event: "drain" | "close", listener: () => void): unknown;
  end(): unknown;
  destroy(): unknown;
}

/** Most browser pages connected at once (OBS opens one per Browser Source). */
export const MAX_STREAM_CLIENTS = 32;
/**
 * A frame is not written while this much is still queued for the client: the newest frame waits
 * for the queue to drain instead (and replaces any older waiting frame).
 */
export const FRAME_HIGH_WATER_BYTES = 256 * 1024;
/** A client with this much queued (a stalled reader) is disconnected; its page reconnects. */
export const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

export function sseMessage(event: StreamEventName, json: string): string {
  return `event: ${event}\ndata: ${json}\n\n`;
}

/** What a page shows: the overlay instances it needs events for, and its scene, if any. */
export interface StreamFilter {
  instanceIds: ReadonlySet<string>;
  sceneId: string | null;
}

/** One connected page. Frames never queue: a slow reader gets the newest frame when it drains. */
export class StreamClient {
  private pendingFrame: string | undefined;
  private waitingForDrain = false;
  closed = false;

  constructor(
    private readonly res: SseResponse,
    public filter: StreamFilter,
    private readonly onClose: (client: StreamClient) => void,
  ) {
    res.on("drain", () => this.onDrain());
    res.on("close", () => this.close());
  }

  /** Settings and the like: rare and small, always sent (in order). */
  send(event: StreamEventName, json: string): void {
    this.write(sseMessage(event, json));
  }

  sendFrame(json: string): void {
    if (this.closed) return;
    if (this.waitingForDrain || this.res.writableLength >= FRAME_HIGH_WATER_BYTES) {
      this.pendingFrame = json;
      this.waitingForDrain = true;
      return;
    }
    this.write(sseMessage("frame", json));
  }

  /** A comment line that keeps idle connections open through proxies and sleepy sockets. */
  ping(): void {
    this.write(": ping\n\n");
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pendingFrame = undefined;
    try {
      this.res.end();
    } catch {
      // Already gone.
    }
    this.onClose(this);
  }

  private write(chunk: string): void {
    if (this.closed) return;
    if (this.res.writableLength > MAX_QUEUED_BYTES) {
      this.res.destroy();
      this.close();
      return;
    }
    if (!this.res.write(chunk)) this.waitingForDrain = true;
  }

  private onDrain(): void {
    this.waitingForDrain = false;
    const frame = this.pendingFrame;
    this.pendingFrame = undefined;
    if (frame !== undefined) this.write(sseMessage("frame", frame));
  }
}

/** Every connected page; fans events out to the pages they concern. */
export class StreamHub {
  private readonly clients = new Set<StreamClient>();
  private readonly demandListeners = new Set<(wanted: boolean) => void>();

  constructor(private readonly maxClients = MAX_STREAM_CLIENTS) {}

  get size(): number {
    return this.clients.size;
  }

  /** Registers a page; undefined when the cap is reached (the caller answers 503). */
  add(res: SseResponse, filter: StreamFilter): StreamClient | undefined {
    if (this.clients.size >= this.maxClients) return undefined;
    const client = new StreamClient(res, filter, (c) => this.remove(c));
    this.clients.add(client);
    if (this.clients.size === 1) this.emitDemand(true);
    return client;
  }

  /** Sends one telemetry frame (already JSON) to every page. */
  frame(json: string): void {
    for (const client of this.clients) client.sendFrame(json);
  }

  toAll(event: StreamEventName, json: string): void {
    for (const client of this.clients) client.send(event, json);
  }

  /** To the pages that show this overlay instance. */
  toInstance(instanceId: string, event: StreamEventName, json: string): void {
    for (const client of this.clients) {
      if (client.filter.instanceIds.has(instanceId)) client.send(event, json);
    }
  }

  /** The pages of one scene. */
  scenePages(sceneId: string): StreamClient[] {
    return [...this.clients].filter((c) => c.filter.sceneId === sceneId);
  }

  pingAll(): void {
    for (const client of this.clients) client.ping();
  }

  closeAll(): void {
    for (const client of [...this.clients]) client.close();
  }

  /** `wanted` is true when the first page connects and false when the last one leaves. */
  onDemand(listener: (wanted: boolean) => void): () => void {
    this.demandListeners.add(listener);
    return () => {
      this.demandListeners.delete(listener);
    };
  }

  private remove(client: StreamClient): void {
    if (!this.clients.delete(client)) return;
    if (this.clients.size === 0) this.emitDemand(false);
  }

  private emitDemand(wanted: boolean): void {
    for (const listener of this.demandListeners) listener(wanted);
  }
}
