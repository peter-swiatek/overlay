import type { TelemetryFrame } from "@overlay/sim-core/types";
import { driverTagKey } from "@overlay/overlays/driver-tags";
import type { SessionDriver } from "../shared/driver-tags-types";

/** The drivers of a live frame (pace car left out), the player first, then by car number. */
export function sessionDriversOf(frame: TelemetryFrame | null): SessionDriver[] {
  if (frame === null || frame.status !== "live") return [];
  const { sim, cars, playerCarIdx } = frame.state;
  if (sim === null) return [];
  const out: SessionDriver[] = [];
  for (const car of cars) {
    if (car.isPaceCar === true) continue;
    const name = car.driverName?.trim() ?? "";
    if (name === "") continue;
    const driverId = sim === "iracing" ? (car.driverId ?? null) : null;
    const number = car.carNumber?.trim().replace(/^#+/, "").trim() ?? "";
    out.push({
      sim,
      driverId,
      name,
      carNumber: number === "" ? null : number,
      key: driverTagKey(sim, driverId, name),
      isPlayer: car.carIdx === playerCarIdx,
    });
  }
  const num = (d: SessionDriver): number => {
    const n = d.carNumber === null ? NaN : Number(d.carNumber);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
  };
  return out.sort(
    (a, b) =>
      Number(b.isPlayer) - Number(a.isPlayer) || num(a) - num(b) || a.name.localeCompare(b.name),
  );
}

export interface SessionDriversDeps {
  /** Starts main's own telemetry subscription; frames come back through `onFrame`. */
  open(): void;
  close(): void;
  setTimer(fn: () => void, ms: number): () => void;
}

/** How long a list request waits for a first frame. */
export const FIRST_FRAME_WAIT_MS = 1500;
/** The subscription stays open this long after the last request. */
export const IDLE_CLOSE_MS = 60_000;

/**
 * The drivers in the current session for the Driver tags page. Main subscribes to telemetry only
 * while the page asks (at a low rate), and drops the subscription when it has gone quiet.
 */
export class SessionDrivers {
  private latest: SessionDriver[] | null = null;
  private open = false;
  private cancelIdle: (() => void) | null = null;
  private waiters: Array<(drivers: SessionDriver[]) => void> = [];

  constructor(private readonly deps: SessionDriversDeps) {}

  onFrame(frame: TelemetryFrame): void {
    if (!this.open) return;
    this.latest = sessionDriversOf(frame);
    const waiting = this.waiters;
    this.waiters = [];
    for (const settle of waiting) settle(this.latest);
  }

  list(): Promise<SessionDriver[]> {
    this.touch();
    if (this.latest !== null) return Promise.resolve(this.latest);
    return new Promise((resolve) => {
      let done = false;
      const settle = (drivers: SessionDriver[]): void => {
        if (done) return;
        done = true;
        resolve(drivers);
      };
      this.waiters.push(settle);
      this.deps.setTimer(() => settle([]), FIRST_FRAME_WAIT_MS);
    });
  }

  close(): void {
    this.cancelIdle?.();
    this.cancelIdle = null;
    if (!this.open) return;
    this.open = false;
    this.latest = null;
    this.deps.close();
    const waiting = this.waiters;
    this.waiters = [];
    for (const settle of waiting) settle([]);
  }

  private touch(): void {
    if (!this.open) {
      this.open = true;
      this.deps.open();
    }
    this.cancelIdle?.();
    this.cancelIdle = this.deps.setTimer(() => this.close(), IDLE_CLOSE_MS);
  }
}
