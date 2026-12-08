import { TWITCH_CHAT_OVERLAY_ID } from "@overlay/overlays/twitch-chat";
import { WEBVIEW_OVERLAY_ID } from "@overlay/overlays/webview";
import { describe, expect, it } from "vitest";
import {
  NOT_STREAMED_OVERLAYS,
  isStreamedOverlay,
  isValidPort,
  overlayPath,
  routeOf,
  scenePath,
  serverUrl,
} from "./streaming-types";

describe("streaming URLs", () => {
  it("builds the links the page shows", () => {
    expect(serverUrl("localhost", 7300, overlayPath("relative"))).toBe(
      "http://localhost:7300/overlay/relative",
    );
    expect(serverUrl("192.168.1.20", 7300, scenePath("stream"))).toBe(
      "http://192.168.1.20:7300/scene/stream",
    );
    expect(serverUrl("::1", 80)).toBe("http://[::1]:80");
  });

  it("reads the route back from a path", () => {
    expect(routeOf("/overlay/relative")).toEqual({ kind: "overlay", id: "relative" });
    expect(routeOf("/overlay/relative:2/")).toEqual({ kind: "overlay", id: "relative:2" });
    expect(routeOf("/overlay/relative%3A2")).toEqual({ kind: "overlay", id: "relative:2" });
    expect(routeOf("/scene/scene-2")).toEqual({ kind: "scene", id: "scene-2" });
    expect(routeOf("/scene/Bad")).toEqual({ kind: "none" });
    expect(routeOf("/overlay/%E0%A4%A")).toEqual({ kind: "none" });
    expect(routeOf("/overlay/../x")).toEqual({ kind: "none" });
    expect(routeOf("/")).toEqual({ kind: "none" });
  });

  it("checks ports", () => {
    expect(isValidPort(7300)).toBe(true);
    expect(isValidPort(1024)).toBe(true);
    expect(isValidPort(65535)).toBe(true);
    expect(isValidPort(1023)).toBe(false);
    expect(isValidPort(65536)).toBe(false);
    expect(isValidPort(7300.5)).toBe(false);
    expect(isValidPort("7300")).toBe(false);
  });

  it("leaves out Twitch Chat and the Webview", () => {
    expect(NOT_STREAMED_OVERLAYS).toEqual([TWITCH_CHAT_OVERLAY_ID, WEBVIEW_OVERLAY_ID]);
    expect(isStreamedOverlay("relative")).toBe(true);
    expect(isStreamedOverlay(WEBVIEW_OVERLAY_ID)).toBe(false);
  });
});
