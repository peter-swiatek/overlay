import { describe, expect, it } from "vitest";
import {
  allowedHostNames,
  bindHost,
  followLayoutPlacements,
  isAllowedHost,
  lanAddresses,
} from "./streaming-net";

describe("bindHost", () => {
  it("binds loopback only unless other PCs are allowed", () => {
    expect(bindHost(false)).toBe("127.0.0.1");
    expect(bindHost(true)).toBe("0.0.0.0");
  });
});

describe("lanAddresses", () => {
  it("lists non-internal IPv4 addresses once, sorted", () => {
    expect(
      lanAddresses({
        lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
        eth0: [
          { family: "IPv4", internal: false, address: "192.168.1.20" },
          { family: "IPv6", internal: false, address: "fe80::1" },
        ],
        wifi: [
          { family: "IPv4", internal: false, address: "10.0.0.5" },
          { family: "IPv4", internal: false, address: "192.168.1.20" },
          { family: "IPv4", internal: false, address: "169.254.3.3" },
        ],
        none: undefined,
      }),
    ).toEqual(["10.0.0.5", "192.168.1.20"]);
  });
});

describe("isAllowedHost", () => {
  const local = allowedHostNames(false, ["192.168.1.20"]);
  const lan = allowedHostNames(true, ["192.168.1.20"]);

  it("accepts our names on our port", () => {
    expect(isAllowedHost("localhost:7300", 7300, local)).toBe(true);
    expect(isAllowedHost("LOCALHOST:7300", 7300, local)).toBe(true);
    expect(isAllowedHost("127.0.0.1:7300", 7300, local)).toBe(true);
    expect(isAllowedHost("[::1]:7300", 7300, local)).toBe(true);
    expect(isAllowedHost("localhost", 7300, local)).toBe(true);
    expect(isAllowedHost("192.168.1.20:7300", 7300, lan)).toBe(true);
  });

  it("rejects other names (DNS rebinding), other ports and junk", () => {
    expect(isAllowedHost(undefined, 7300, local)).toBe(false);
    expect(isAllowedHost("", 7300, local)).toBe(false);
    expect(isAllowedHost("evil.example:7300", 7300, local)).toBe(false);
    expect(isAllowedHost("localhost.evil.example:7300", 7300, local)).toBe(false);
    expect(isAllowedHost("localhost:7301", 7300, local)).toBe(false);
    expect(isAllowedHost("192.168.1.20:7300", 7300, local)).toBe(false);
    expect(isAllowedHost("localhost:7300:1", 7300, local)).toBe(false);
    expect(isAllowedHost("user@localhost:7300", 7300, local)).toBe(false);
  });
});

describe("followLayoutPlacements", () => {
  const display = { x: 0, y: 0, width: 2560, height: 1440 };
  const scene = { width: 1920, height: 1080 };

  it("maps window bounds from the primary display onto the scene", () => {
    const items = followLayoutPlacements(
      [
        { instanceId: "relative", bounds: { x: 100, y: 200, width: 400, height: 200 } },
        { instanceId: "inputs", bounds: { x: 2160, y: 1240, width: 400, height: 200 } },
      ],
      display,
      scene,
    );
    expect(items).toEqual([
      { instanceId: "relative", x: 75, y: 150, w: 300, h: 150, scale: 0.75 },
      { instanceId: "inputs", x: 1620, y: 930, w: 300, h: 150, scale: 0.75 },
    ]);
  });

  it("is measured from the display's own origin and leaves out windows on other screens", () => {
    const offset = { x: -1920, y: 0, width: 1920, height: 1080 };
    const items = followLayoutPlacements(
      [
        { instanceId: "relative", bounds: { x: -1820, y: 10, width: 300, height: 100 } },
        { instanceId: "inputs", bounds: { x: 100, y: 10, width: 300, height: 100 } },
      ],
      offset,
      scene,
    );
    expect(items).toEqual([{ instanceId: "relative", x: 100, y: 10, w: 300, h: 100, scale: 1 }]);
  });

  it("keeps the content's aspect when the scene's differs from the display's", () => {
    const [item] = followLayoutPlacements(
      [{ instanceId: "relative", bounds: { x: 0, y: 0, width: 200, height: 100 } }],
      { x: 0, y: 0, width: 1920, height: 1080 },
      { width: 1920, height: 540 },
    );
    expect(item).toMatchObject({ w: 100, h: 50, scale: 0.5 });
  });

  it("gives nothing for an empty display", () => {
    expect(followLayoutPlacements([], { x: 0, y: 0, width: 0, height: 0 }, scene)).toEqual([]);
  });
});
