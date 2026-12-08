import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { engineerFixtureFrame } from "@overlay/overlays/engineer-testing";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import { ENGINEER_SNAPSHOT_MS, EngineerFeed, MAX_ENGINEER_PAGES } from "./engineer-feed";
import { defaultBounds } from "./layout";

class FakeRes {
  written: string[] = [];
  writableLength = 0;
  write(chunk: string): boolean {
    this.written.push(chunk);
    return true;
  }
  on(): this {
    return this;
  }
  end(): void {}
  destroy(): void {}
  snapshots(): { status: string; watching: unknown }[] {
    return this.written
      .filter((w) => w.startsWith("event: engineer\n"))
      .map(
        (w) =>
          JSON.parse(w.split("\ndata: ")[1] ?? "null") as { status: string; watching: unknown },
      );
  }
}

function setup() {
  let now = 1000;
  const feed = new EngineerFeed({
    now: () => now,
    options: () => ({
      livePositions: true,
      safetyMarginLaps: 1,
      messages: { enabled: true, overlayOn: true },
    }),
  });
  return {
    feed,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const res = (r: FakeRes) => r as unknown as ServerResponse;

describe("EngineerFeed", () => {
  it("sends a new page the snapshot at once, waiting until the first frame", () => {
    const { feed } = setup();
    const page = new FakeRes();
    expect(feed.open(res(page))).toBe(true);
    expect(page.snapshots()).toEqual([
      expect.objectContaining({ status: "waiting", watching: null }),
    ]);
  });

  it("sends at most about 3 snapshots a second, not every frame", () => {
    const { feed, advance } = setup();
    const page = new FakeRes();
    feed.open(res(page));
    const frame = engineerFixtureFrame();
    for (let i = 0; i < 60; i++) {
      feed.onFrame(frame);
      advance(1000 / 60);
    }
    // One second of 60 Hz frames: the open snapshot plus 3.
    expect(page.snapshots().length).toBeLessThanOrEqual(1 + Math.ceil(1000 / ENGINEER_SNAPSHOT_MS));
    expect(page.snapshots().at(-1)).toMatchObject({ status: "live" });
    // Compact: far smaller than the frame itself.
    const last = page.written.at(-1) ?? "";
    expect(last.length).toBeLessThan(JSON.stringify(frame).length);
  });

  it("refreshes on demand and caps the pages", () => {
    const { feed } = setup();
    const pages = Array.from({ length: MAX_ENGINEER_PAGES }, () => new FakeRes());
    for (const p of pages) expect(feed.open(res(p))).toBe(true);
    expect(feed.open(res(new FakeRes()))).toBe(false);
    feed.refresh();
    expect(pages[0]?.snapshots()).toHaveLength(2);
  });
});

describe("Engineer message overlay placement", () => {
  it("starts top centre on any screen", () => {
    const m = OVERLAY_MANIFESTS.find((x) => x.id === "engineer-message")!;
    const wide = defaultBounds(m, 100, { x: 0, y: 0, width: 2560, height: 1400 });
    expect(wide.x + wide.width / 2).toBe(1280);
    expect(wide.y).toBe(m.defaultPosition.y);
    const second = defaultBounds(m, 100, { x: 1920, y: 0, width: 1920, height: 1040 });
    expect(second.x + second.width / 2).toBe(1920 + 960);
  });
});
