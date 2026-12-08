import { describe, expect, it } from "vitest";
import { MAX_SCENE_ITEMS, MIN_PLACEMENT_SIZE } from "../../../shared/streaming-types";
import {
  addItem,
  canvasScale,
  linkPort,
  moveItem,
  overlayUrl,
  parsePortDraft,
  parseSizeDraft,
  removeItem,
  resizeItem,
  singleOverlayRows,
  statusLine,
} from "./model";

const scene = { width: 1920, height: 1080 };
const box = { instanceId: "relative", x: 100, y: 100, w: 400, h: 200 };

describe("status and port", () => {
  it("says what the server is doing", () => {
    expect(statusLine({ state: "off" })).toEqual({ text: "Off", tone: "idle" });
    expect(statusLine({ state: "running", port: 7300 })).toEqual({
      text: "Running at http://localhost:7300",
      tone: "ok",
    });
    expect(statusLine({ state: "error", port: 7300, code: "port-in-use", message: "x" }).text).toBe(
      "Port 7300 is in use by another app. Pick another port.",
    );
    expect(statusLine({ state: "error", port: 1, code: "other", message: "boom" }).text).toBe(
      "Couldn't start: boom",
    );
  });

  it("validates the port field", () => {
    expect(parsePortDraft(" 8080 ")).toEqual({ ok: true, port: 8080 });
    for (const bad of ["80", "70000", "abc", "", "1e4", "-1"]) {
      expect(parsePortDraft(bad)).toEqual({ ok: false, error: "Use a port from 1024 to 65535" });
    }
    expect(parseSizeDraft("1280")).toBe(1280);
    expect(parseSizeDraft("12.5")).toBeNull();
  });

  it("links to the running port, else the saved one", () => {
    const config = { port: 7300 } as never;
    expect(linkPort({ config, status: { state: "running", port: 7301 } })).toBe(7301);
    expect(linkPort({ config, status: { state: "off" } })).toBe(7300);
    expect(overlayUrl(7300, "relative:2")).toBe("http://localhost:7300/overlay/relative:2");
  });

  it("shows the first scene's overlays unless all are asked for", () => {
    const overlays = ["relative", "inputs", "fuel"].map((id) => ({
      instanceId: id,
      title: id,
      width: 1,
      height: 1,
    }));
    expect(singleOverlayRows(overlays, ["fuel", "relative"], false)).toEqual({
      rows: [overlays[0], overlays[2]],
      filtered: true,
    });
    expect(singleOverlayRows(overlays, ["fuel"], true).rows).toHaveLength(3);
    expect(singleOverlayRows(overlays, [], false)).toEqual({ rows: overlays, filtered: false });
  });
});

describe("scene editor model", () => {
  it("fits the canvas", () => {
    expect(canvasScale(scene, 384, 216)).toBe(0.2);
    expect(canvasScale({ width: 1080, height: 1920 }, 384, 216)).toBeCloseTo(0.1125);
  });

  it("moves a box, kept inside the scene", () => {
    expect(moveItem(box, 50.4, -20.6, scene)).toMatchObject({ x: 150, y: 79 });
    expect(moveItem(box, -500, -500, scene)).toMatchObject({ x: 0, y: 0 });
    expect(moveItem(box, 5000, 5000, scene)).toMatchObject({ x: 1520, y: 880 });
  });

  it("resizes from any handle, keeping the opposite edges and the minimum size", () => {
    expect(resizeItem(box, "se", 100, 50, scene)).toMatchObject({ x: 100, y: 100, w: 500, h: 250 });
    expect(resizeItem(box, "nw", -50, -50, scene)).toMatchObject({ x: 50, y: 50, w: 450, h: 250 });
    expect(resizeItem(box, "w", 1000, 0, scene)).toMatchObject({
      x: 500 - MIN_PLACEMENT_SIZE,
      w: MIN_PLACEMENT_SIZE,
    });
    expect(resizeItem(box, "n", 0, -500, scene)).toMatchObject({ y: 0, h: 300 });
    expect(resizeItem(box, "e", 5000, 0, scene)).toMatchObject({ x: 100, w: 1820 });
    expect(resizeItem(box, "s", 0, -1000, scene)).toMatchObject({ h: MIN_PLACEMENT_SIZE });
  });

  it("adds an overlay once, at its size, shrunk to fit and cascaded", () => {
    const one = addItem([], { instanceId: "relative", width: 400, height: 300 }, scene);
    expect(one).toEqual([{ instanceId: "relative", x: 32, y: 32, w: 400, h: 300 }]);
    expect(addItem(one, { instanceId: "relative", width: 1, height: 1 }, scene)).toEqual(one);
    const two = addItem(one, { instanceId: "map", width: 3840, height: 2160 }, scene);
    expect(two[1]).toEqual({ instanceId: "map", x: 0, y: 0, w: 1920, h: 1080 });
    expect(removeItem(two, "relative").map((i) => i.instanceId)).toEqual(["map"]);
    const full = Array.from({ length: MAX_SCENE_ITEMS }, (_, i) => ({
      ...box,
      instanceId: `o${i}`,
    }));
    expect(addItem(full, { instanceId: "x", width: 10, height: 10 }, scene)).toHaveLength(
      MAX_SCENE_ITEMS,
    );
  });
});
