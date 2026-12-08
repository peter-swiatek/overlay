import { fixtureFrame } from "@overlay/overlays/fixtures";
import { describe, expect, it, vi } from "vitest";
import {
  FIRST_FRAME_WAIT_MS,
  IDLE_CLOSE_MS,
  SessionDrivers,
  sessionDriversOf,
} from "./driver-tags-session";

function frame(sim: "iracing" | "lmu" = "iracing") {
  return fixtureFrame({
    sim,
    playerCarIdx: 2,
    cars: [
      { carIdx: 0, driverName: "Ada Testova", carNumber: "#22", driverId: 101 },
      { carIdx: 1, driverName: "Pace", carNumber: "0", isPaceCar: true },
      { carIdx: 2, driverName: "Max Example", carNumber: "7", driverId: 5 },
      { carIdx: 3, driverName: "  Clara Fictional ", carNumber: null, driverId: null },
      { carIdx: 4, driverName: "", carNumber: "9" },
    ],
  });
}

describe("sessionDriversOf", () => {
  it("lists the drivers with their keys, the player first, numbers without #", () => {
    expect(sessionDriversOf(frame())).toEqual([
      {
        sim: "iracing",
        driverId: 5,
        name: "Max Example",
        carNumber: "7",
        key: "5",
        isPlayer: true,
      },
      {
        sim: "iracing",
        driverId: 101,
        name: "Ada Testova",
        carNumber: "22",
        key: "101",
        isPlayer: false,
      },
      {
        sim: "iracing",
        driverId: null,
        name: "Clara Fictional",
        carNumber: null,
        key: "clara fictional",
        isPlayer: false,
      },
    ]);
  });

  it("keys LMU drivers by name, and gives nothing without a live frame", () => {
    expect(sessionDriversOf(frame("lmu")).map((d) => d.key)).toEqual([
      "max example",
      "ada testova",
      "clara fictional",
    ]);
    expect(sessionDriversOf(null)).toEqual([]);
    expect(sessionDriversOf({ ...frame(), status: "waiting" })).toEqual([]);
  });
});

function setup() {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const deps = {
    open: vi.fn(),
    close: vi.fn(),
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
  };
  const fire = (ms: number): void => {
    for (const t of timers.filter((x) => x.live && x.ms === ms)) {
      t.live = false;
      t.fn();
    }
  };
  return { drivers: new SessionDrivers(deps), deps, fire };
}

describe("SessionDrivers", () => {
  it("subscribes on the first request and answers with the next frame", async () => {
    const { drivers, deps } = setup();
    const pending = drivers.list();
    expect(deps.open).toHaveBeenCalledTimes(1);
    drivers.onFrame(frame());
    expect((await pending).map((d) => d.name)).toEqual([
      "Max Example",
      "Ada Testova",
      "Clara Fictional",
    ]);
    expect(await drivers.list()).toHaveLength(3);
    expect(deps.open).toHaveBeenCalledTimes(1);
  });

  it("answers an empty list when no frame comes, and closes when idle", async () => {
    const { drivers, deps, fire } = setup();
    const pending = drivers.list();
    fire(FIRST_FRAME_WAIT_MS);
    expect(await pending).toEqual([]);
    fire(IDLE_CLOSE_MS);
    expect(deps.close).toHaveBeenCalledTimes(1);
    // Frames after the close are ignored; the next request subscribes again.
    drivers.onFrame(frame());
    void drivers.list();
    expect(deps.open).toHaveBeenCalledTimes(2);
  });
});
