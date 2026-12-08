import { engineerSnapshot, type EngineerSnapshotOptions } from "@overlay/overlays/engineer";
import type { TelemetryFrame } from "@overlay/sim-core/types";
import { StreamHub, type SseResponse } from "./streaming-hub";

/** The Engineer page gets a snapshot at most this often (about 3 a second). */
export const ENGINEER_SNAPSHOT_MS = 333;
/** Engineer pages connected at once. */
export const MAX_ENGINEER_PAGES = 8;
/** Telemetry rate main asks for while only Engineer pages are connected. */
export const ENGINEER_TAP_HZ = 10;

export interface EngineerFeedDeps {
  now(): number;
  options(): EngineerSnapshotOptions;
}

/**
 * The Engineer pages' event streams. Instead of full telemetry frames each page gets a compact
 * snapshot (standings, laps, fuel, tyres, stint), built from the newest frame a few times a second.
 */
export class EngineerFeed {
  readonly hub = new StreamHub(MAX_ENGINEER_PAGES);
  private frame: TelemetryFrame | null = null;
  private lastSent = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: EngineerFeedDeps) {}

  get size(): number {
    return this.hub.size;
  }

  /** A new page: registers it and sends the snapshot now. False at the page cap. */
  open(res: SseResponse): boolean {
    const client = this.hub.add(res, { instanceIds: new Set(), sceneId: null });
    if (!client) return false;
    client.send("engineer", this.json());
    return true;
  }

  onFrame(frame: TelemetryFrame): void {
    this.frame = frame;
    if (this.hub.size === 0) return;
    const now = this.deps.now();
    if (now - this.lastSent < ENGINEER_SNAPSHOT_MS) return;
    this.lastSent = now;
    this.hub.toAll("engineer", this.json());
  }

  /** Sends the snapshot now (a setting the page shows changed). */
  refresh(): void {
    if (this.hub.size === 0) return;
    this.lastSent = this.deps.now();
    this.hub.toAll("engineer", this.json());
  }

  /** Telemetry stopped for these pages: the next snapshot waits for a fresh frame. */
  forgetFrame(): void {
    this.frame = null;
  }

  private json(): string {
    return JSON.stringify(engineerSnapshot(this.frame, this.deps.options()));
  }
}
