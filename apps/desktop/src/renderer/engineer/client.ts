import type { EngineerSnapshot } from "@overlay/overlays/engineer";
import { ENGINEER_EVENTS_PATH, ENGINEER_MESSAGE_PATH } from "../../shared/streaming-types";

/** The header that carries the page's token back with a message (see main/engineer-gate.ts). */
export const TOKEN_HEADER = "X-Engineer-Token";

/** The per-run token the app wrote into this page; "" when the page was not served by the app. */
export function pageToken(doc: Pick<Document, "querySelector">): string {
  return doc.querySelector('meta[name="engineer-token"]')?.getAttribute("content") ?? "";
}

export type SendResult = { ok: true } | { ok: false; error: string };

/** Posts a message to the driver; never throws. */
export async function sendMessage(
  text: string,
  token: string,
  post: typeof fetch = fetch,
): Promise<SendResult> {
  try {
    const res = await post(ENGINEER_MESSAGE_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify({ text }),
      cache: "no-store",
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return {
      ok: false,
      error: typeof body?.error === "string" ? body.error : `Not sent (${res.status})`,
    };
  } catch {
    return { ok: false, error: "Not sent: the app can't be reached" };
  }
}

export type Connection = "connecting" | "open" | "lost";

/** Follows the snapshot stream; EventSource reconnects on its own. Returns a stop function. */
export function followSnapshots(
  onSnapshot: (snapshot: EngineerSnapshot) => void,
  onConnection: (state: Connection) => void,
): () => void {
  const source = new EventSource(ENGINEER_EVENTS_PATH);
  source.addEventListener("open", () => onConnection("open"));
  source.addEventListener("error", () => onConnection("lost"));
  source.addEventListener("engineer", (event) => {
    try {
      const data = JSON.parse((event as MessageEvent<string>).data) as EngineerSnapshot;
      if (typeof data === "object" && data !== null && data.version === 1) onSnapshot(data);
    } catch {
      // A malformed event is dropped.
    }
  });
  return () => source.close();
}
