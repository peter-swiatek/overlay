import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  ENGINEER_EVENTS_PATH,
  ENGINEER_MESSAGE_PATH,
  ENGINEER_PATH,
  EVENTS_PATH,
  OUTLINE_PATH,
  isInstanceIdShape,
  isSceneIdShape,
  routeOf,
  type BrowserRoute,
} from "../shared/streaming-types";
import {
  ENGINEER_TOKEN_HEADER,
  MAX_MESSAGE_BODY_BYTES,
  type EngineerGateReply,
  type EngineerMessageRequest,
} from "./engineer-gate";
import { isAllowedHost } from "./streaming-net";

/** Open sockets at once, pages and their assets together. */
export const MAX_CONNECTIONS = 128;
const MAX_TRACK_KEY = 200;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
};

/** A page stream request: the overlay or scene it shows. */
export type StreamTarget = Exclude<BrowserRoute, { kind: "none" }>;

export interface StreamingServerDeps {
  /** The built renderer folder (out/renderer): `overlay/index.html` and `assets/`. */
  rendererDir: string;
  /** Host names requests may use right now (see `allowedHostNames`). */
  allowedHosts(): readonly string[];
  /** Whether the overlay instance or scene exists and may be served. */
  exists(target: StreamTarget): boolean;
  /**
   * Starts an event stream on `res` (headers already sent). Returns false when no more streams
   * are allowed; the server then ends the response.
   */
  openStream(target: StreamTarget, res: ServerResponse): boolean;
  /** The track outline reply from the telemetry process, or null. */
  trackOutline(trackKey: string): Promise<unknown>;
  /**
   * The Engineer page: the per-run token written into the page, its snapshot stream (false at the
   * page cap) and the message endpoint. Absent: no Engineer page.
   */
  engineer?: {
    token(): string;
    openStream(res: ServerResponse): boolean;
    message(req: EngineerMessageRequest): EngineerGateReply;
  };
  /** Reads a file; tests can serve from memory. */
  readFile?: (path: string) => Promise<Buffer>;
}

function headerOf(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The request body as text; null when it is larger than `limit` bytes. */
function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return Promise.resolve(null);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: string | null): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        finish(null);
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => finish(null));
    req.on("aborted", () => finish(null));
  });
}

/** Why the server did not start. */
export class ListenError extends Error {
  constructor(
    readonly code: "port-in-use" | "no-access" | "other",
    message: string,
  ) {
    super(message);
  }
}

export function listenErrorOf(err: unknown, port: number): ListenError {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "EADDRINUSE") return new ListenError("port-in-use", `Port ${port} is in use`);
  if (code === "EACCES") {
    return new ListenError("no-access", `Not allowed to use port ${port}`);
  }
  if (code === "EADDRNOTAVAIL") {
    return new ListenError("other", "That network address is not available");
  }
  return new ListenError("other", err instanceof Error ? err.message : String(err));
}

/** The built Engineer page's empty token tag; the server fills it in (see engineer-gate.ts). */
export const ENGINEER_TOKEN_META = /<meta name="engineer-token" content="[^"]*"\s*\/?>/;

function baseHeaders(): Record<string, string> {
  // Same-origin only: no CORS headers on anything, so no other site can read a reply or send
  // the Engineer message request (its custom header needs a preflight we never grant).
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

function sendText(res: ServerResponse, status: number, text: string, extra = {}): void {
  res.writeHead(status, {
    ...baseHeaders(),
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(text);
}

const INDEX_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Overlay browser sources</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#1d2330;background:#fff}</style></head>
<body><h1>Overlay browser sources</h1><p>Copy a link from the Streaming page in the app and add it to OBS as a Browser Source.</p></body></html>`;

/**
 * The read-only HTTP server behind the browser sources. Serves the overlay page and its assets,
 * an event stream per page and the track outline. Nothing it serves changes any setting.
 */
export class StreamingServer {
  private server: Server | undefined;
  private listening: { port: number; host: string } | undefined;

  constructor(private readonly deps: StreamingServerDeps) {}

  /** The port actually bound (useful after binding port 0), or undefined while stopped. */
  get address(): { port: number; host: string } | undefined {
    return this.listening;
  }

  get isRunning(): boolean {
    return this.listening !== undefined;
  }

  /** Listens on `host:port`; rejects with a ListenError. Stops any previous server first. */
  async start(port: number, host: string): Promise<void> {
    await this.stop();
    const server = createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
        console.error("[streaming] request failed", err);
        if (!res.headersSent) sendText(res, 500, "Server error");
        else res.destroy();
      });
    });
    server.maxConnections = MAX_CONNECTIONS;
    server.keepAliveTimeout = 5000;
    // Event streams are long-lived: no request timeout for them.
    server.requestTimeout = 0;
    server.headersTimeout = 10_000;
    await new Promise<void>((resolve, reject) => {
      const onError = (err: unknown): void => {
        server.off("listening", onListening);
        reject(listenErrorOf(err, port));
      };
      const onListening = (): void => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen({ port, host, exclusive: true });
    });
    server.on("error", (err) => console.error("[streaming] server error", err));
    const address = server.address();
    const bound = typeof address === "object" && address !== null ? address.port : port;
    this.server = server;
    this.listening = { port: bound, host };
  }

  /** Closes every connection (streams too) and stops listening. */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.listening = undefined;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const port = this.listening?.port ?? 0;
    if (!isAllowedHost(req.headers.host, port, this.deps.allowedHosts())) {
      sendText(res, 403, "Forbidden host");
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    // The one write: a message to the driver from the Engineer page.
    if (path === ENGINEER_MESSAGE_PATH && this.deps.engineer) {
      if (req.method !== "POST") {
        sendText(res, 405, "POST only", { Allow: "POST" });
        return;
      }
      await this.engineerMessage(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Read-only", { Allow: "GET, HEAD" });
      return;
    }

    if (path === "/") {
      this.sendBody(req, res, 200, "text/html; charset=utf-8", Buffer.from(INDEX_HTML), false);
      return;
    }
    if (path === "/favicon.ico") {
      res.writeHead(204, { ...baseHeaders(), "Cache-Control": "public, max-age=86400" });
      res.end();
      return;
    }
    if (path === EVENTS_PATH) {
      this.openStream(url, res);
      return;
    }
    if ((path === ENGINEER_PATH || path === `${ENGINEER_PATH}/`) && this.deps.engineer) {
      const html = await this.read(join(this.deps.rendererDir, "engineer", "index.html"));
      if (html === undefined) {
        sendText(res, 500, "The Engineer page is missing from this build");
        return;
      }
      const page = html
        .toString("utf8")
        .replace(
          ENGINEER_TOKEN_META,
          `<meta name="engineer-token" content="${this.deps.engineer.token()}" />`,
        );
      this.sendBody(req, res, 200, "text/html; charset=utf-8", Buffer.from(page), false);
      return;
    }
    if (path === ENGINEER_EVENTS_PATH && this.deps.engineer) {
      this.startEvents(res);
      if (!this.deps.engineer.openStream(res)) res.end(": too many Engineer pages\n\n");
      return;
    }
    if (path === OUTLINE_PATH) {
      const key = url.searchParams.get("key");
      if (key === null || key.length === 0 || key.length > MAX_TRACK_KEY) {
        sendText(res, 400, "Bad track key");
        return;
      }
      const reply = await this.deps.trackOutline(key);
      this.sendBody(req, res, 200, "application/json", Buffer.from(JSON.stringify(reply)), false);
      return;
    }
    if (path.startsWith("/assets/")) {
      await this.sendAsset(req, res, path.slice("/assets/".length));
      return;
    }
    const route = routeOf(path);
    if (route.kind !== "none" && this.deps.exists(route)) {
      const html = await this.read(join(this.deps.rendererDir, "overlay", "index.html"));
      if (html === undefined) sendText(res, 500, "The overlay page is missing from this build");
      else this.sendBody(req, res, 200, "text/html; charset=utf-8", html, false);
      return;
    }
    sendText(res, 404, "Not found");
  }

  private openStream(url: URL, res: ServerResponse): void {
    const overlay = url.searchParams.get("overlay");
    const scene = url.searchParams.get("scene");
    let target: StreamTarget | undefined;
    if (overlay !== null && isInstanceIdShape(overlay)) target = { kind: "overlay", id: overlay };
    else if (scene !== null && isSceneIdShape(scene)) target = { kind: "scene", id: scene };
    if (target === undefined || !this.deps.exists(target)) {
      sendText(res, 404, "Not found");
      return;
    }
    this.startEvents(res);
    if (!this.deps.openStream(target, res)) {
      res.end(": too many browser sources\n\n");
    }
  }

  /** Sends the event stream headers. */
  private startEvents(res: ServerResponse): void {
    res.writeHead(200, {
      ...baseHeaders(),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.socket?.setNoDelay(true);
    // Reconnect quickly after the app restarts the server.
    res.write("retry: 2000\n\n");
  }

  private async engineerMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const engineer = this.deps.engineer;
    if (!engineer) return;
    const body = await readBody(req, MAX_MESSAGE_BODY_BYTES);
    const reply: EngineerGateReply =
      body === null
        ? { status: 413, body: { ok: false, error: "Message too long" } }
        : engineer.message({
            token: headerOf(req, ENGINEER_TOKEN_HEADER),
            contentType: headerOf(req, "content-type"),
            body,
          });
    const json = Buffer.from(JSON.stringify(reply.body));
    res.writeHead(reply.status, {
      ...baseHeaders(),
      "Content-Type": "application/json",
      "Content-Length": String(json.length),
      "Cache-Control": "no-store",
      // The body may be left unread (too big): do not reuse the connection.
      ...(body === null ? { Connection: "close" } : {}),
    });
    res.end(json);
  }

  private async sendAsset(req: IncomingMessage, res: ServerResponse, name: string): Promise<void> {
    // Built asset names only: no folders, no dot files, nothing that leaves the folder.
    const type = CONTENT_TYPES[extname(name).toLowerCase()];
    if (!/^[\w][\w.-]*$/.test(name) || name.includes("..") || type === undefined) {
      sendText(res, 404, "Not found");
      return;
    }
    const body = await this.read(join(this.deps.rendererDir, "assets", name));
    if (body === undefined) sendText(res, 404, "Not found");
    else this.sendBody(req, res, 200, type, body, true);
  }

  private sendBody(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    type: string,
    body: Buffer,
    immutable: boolean,
  ): void {
    res.writeHead(status, {
      ...baseHeaders(),
      "Content-Type": type,
      "Content-Length": String(body.length),
      // Asset names carry a content hash; pages and data are always fetched fresh.
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  private async read(path: string): Promise<Buffer | undefined> {
    try {
      return await (this.deps.readFile ?? readFile)(path);
    } catch {
      return undefined;
    }
  }
}
