import { describe, expect, it } from "vitest";
import { ButtonEdges, type PadLike } from "./edges";

function pad(id: string, pressed: number[], count = 4): PadLike {
  return {
    id,
    buttons: Array.from({ length: count }, (_, i) => ({ pressed: pressed.includes(i) })),
  };
}

function scan(edges: ButtonEdges, pads: (PadLike | null)[]): [string, number][] {
  const presses: [string, number][] = [];
  edges.scan(pads, (id, b) => presses.push([id, b]));
  return presses;
}

describe("ButtonEdges", () => {
  it("reports a press once, on the rising edge", () => {
    const edges = new ButtonEdges();
    expect(scan(edges, [pad("wheel", [])])).toEqual([]);
    expect(scan(edges, [pad("wheel", [2])])).toEqual([["wheel", 2]]);
    expect(scan(edges, [pad("wheel", [2])])).toEqual([]);
    expect(scan(edges, [pad("wheel", [])])).toEqual([]);
    expect(scan(edges, [pad("wheel", [2, 3])])).toEqual([
      ["wheel", 2],
      ["wheel", 3],
    ]);
  });

  it("does not count a button already held when the device appears", () => {
    const edges = new ButtonEdges();
    expect(scan(edges, [null, pad("box", [1])])).toEqual([]);
    expect(scan(edges, [null, pad("box", [1])])).toEqual([]);
  });

  it("keys presses by device id when devices move between slots", () => {
    const edges = new ButtonEdges();
    scan(edges, [pad("wheel", []), pad("box", [])]);
    // The wheel moved to slot 1: its new slot starts fresh, so no false press.
    expect(scan(edges, [pad("box", []), pad("wheel", [0])])).toEqual([]);
    expect(scan(edges, [pad("box", [3]), pad("wheel", [])])).toEqual([["box", 3]]);
  });

  it("reports the device list only when it changed", () => {
    const edges = new ButtonEdges();
    expect(edges.takeDevices()).toBeNull();
    scan(edges, [pad("wheel", []), null]);
    expect(edges.takeDevices()).toEqual(["wheel"]);
    scan(edges, [pad("wheel", [1]), null]);
    expect(edges.takeDevices()).toBeNull();
    scan(edges, [pad("wheel", []), pad("box", [])]);
    expect(edges.takeDevices()).toEqual(["wheel", "box"]);
    scan(edges, [null, pad("box", [])]);
    expect(edges.takeDevices()).toEqual(["box"]);
  });
});
