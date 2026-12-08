import {
  EVENTS_PATH,
  OUTLINE_PATH,
  STREAM_EVENT_NAMES,
  type BrowserRoute,
} from "../../../shared/streaming-types";
import type { TrackOutlineReply } from "../../../shared/telemetry-types";
import { BrowserBridge } from "./bridge";

/** True when the page runs without the Electron preload (a browser source). */
export function isBrowserSource(): boolean {
  return (window as { overlayApi?: unknown }).overlayApi === undefined;
}

/** The reply the telemetry client expects, from what the server's outline endpoint returned. */
export function outlineReplyFor(requestId: number | string, body: unknown): TrackOutlineReply {
  const reply = (
    typeof body === "object" && body !== null ? body : {}
  ) as Partial<TrackOutlineReply>;
  return {
    type: "trackOutline",
    requestId,
    outline: reply.outline ?? null,
    corners: reply.corners ?? null,
  };
}

/** The stream URL for a page. */
export function eventsUrl(route: Exclude<BrowserRoute, { kind: "none" }>): string {
  return `${EVENTS_PATH}?${route.kind}=${encodeURIComponent(route.id)}`;
}

/**
 * Gives a browser-source page its `window.overlayApi`, fed by the server's event stream.
 * Telemetry reaches the page's telemetry client the same way it does in an overlay window: as
 * frames on a MessagePort announced with a `telemetry-port` window message.
 */
export function installBrowserBridge(
  route: Exclude<BrowserRoute, { kind: "none" }>,
): BrowserBridge {
  const bridge = new BrowserBridge({
    startTelemetry: () => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data as { type?: unknown; requestId?: unknown; trackKey?: unknown };
        // Acks need no answer here: main acknowledges frames itself and throttles each page.
        if (data?.type !== "getTrackOutline" || typeof data.trackKey !== "string") return;
        const requestId =
          typeof data.requestId === "number" || typeof data.requestId === "string"
            ? data.requestId
            : 0;
        void fetch(`${OUTLINE_PATH}?key=${encodeURIComponent(data.trackKey)}`)
          .then((res) => (res.ok ? (res.json() as Promise<unknown>) : null))
          .catch(() => null)
          .then((body) => port1.postMessage(outlineReplyFor(requestId, body)));
      };
      bridge.onFrame((frame) => port1.postMessage(frame));
      window.postMessage({ type: "telemetry-port" }, window.location.origin, [port2]);
    },
  });
  window.overlayApi = bridge.api();
  // EventSource reconnects by itself (the server asks for 2 s) and then gets a fresh snapshot.
  const source = new EventSource(eventsUrl(route));
  for (const name of STREAM_EVENT_NAMES) {
    source.addEventListener(name, (event) =>
      bridge.handle(name, (event as MessageEvent<string>).data),
    );
  }
  return bridge;
}
