import { request, type IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ListenError,
  StreamingServer,
  listenErrorOf,
  type StreamingServerDeps,
} from "./streaming-server";

const servers: StreamingServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const FILES: Record<string, string> = {
  "/r/overlay/index.html": "<!doctype html><title>Overlay</title>",
  "/r/assets/overlay-abc.js": "console.log(1)",
  "/r/assets/font-1.woff2": "woff",
};

function deps(patch: Partial<StreamingServerDeps> = {}): StreamingServerDeps {
  return {
    rendererDir: "/r",
    allowedHosts: () => ["localhost", "127.0.0.1"],
    exists: (t) => (t.kind === "overlay" ? t.id === "relative" : t.id === "stream"),
    openStream: (_target, res) => {
      res.write("event: snapshot\ndata: {}\n\n");
      return true;
    },
    trackOutline: async (key) => ({ type: "trackOutline", requestId: null, key }),
    readFile: async (path) => {
      const text = FILES[path.replaceAll("\\", "/")];
      if (text === undefined) throw new Error("ENOENT");
      return Buffer.from(text);
    },
    ...patch,
  };
}

async function started(d = deps()): Promise<{ server: StreamingServer; port: number }> {
  const server = new StreamingServer(d);
  servers.push(server);
  await server.start(0, "127.0.0.1");
  return { server, port: server.address?.port ?? 0 };
}

interface Reply {
  status: number;
  headers: IncomingMessage["headers"];
  body: string;
}

function get(
  port: number,
  path: string,
  opts: { host?: string; method?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: opts.method ?? "GET",
        headers: { Host: opts.host ?? `localhost:${port}` },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          // Event streams never end: stop after the first event.
          const isStream = res.headers["content-type"]?.startsWith("text/event-stream") === true;
          if (isStream && body.includes("event:")) {
            res.destroy();
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
          }
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("StreamingServer", () => {
  it("starts on a free port, serves the overlay page and stops", async () => {
    const { server, port } = await started();
    expect(port).toBeGreaterThan(0);
    expect(server.isRunning).toBe(true);
    const page = await get(port, "/overlay/relative");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["access-control-allow-origin"]).toBeUndefined();
    expect(page.body).toContain("<title>Overlay</title>");
    expect((await get(port, "/scene/stream")).status).toBe(200);
    await server.stop();
    expect(server.isRunning).toBe(false);
    await expect(get(port, "/")).rejects.toThrow();
  });

  it("reports a port in use", async () => {
    const { port } = await started();
    const second = new StreamingServer(deps());
    servers.push(second);
    const error = await second.start(port, "127.0.0.1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ListenError);
    expect((error as ListenError).code).toBe("port-in-use");
    expect(second.isRunning).toBe(false);
  });

  it("restarts on another port", async () => {
    const { server, port } = await started();
    await server.start(0, "127.0.0.1");
    const next = server.address?.port ?? 0;
    expect((await get(next, "/")).status).toBe(200);
    if (next !== port) await expect(get(port, "/")).rejects.toThrow();
  });

  it("rejects foreign Host headers (DNS rebinding)", async () => {
    const { port } = await started();
    expect((await get(port, "/overlay/relative", { host: `evil.example:${port}` })).status).toBe(
      403,
    );
    expect((await get(port, "/overlay/relative", { host: "localhost:1" })).status).toBe(403);
  });

  it("is read-only", async () => {
    const { port } = await started();
    const reply = await get(port, "/overlay/relative", { method: "POST" });
    expect(reply.status).toBe(405);
    expect(reply.headers["allow"]).toBe("GET, HEAD");
    const head = await get(port, "/overlay/relative", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("serves built assets with their type, and nothing outside the folder", async () => {
    const { port } = await started();
    const js = await get(port, "/assets/overlay-abc.js");
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toContain("text/javascript");
    expect(js.headers["cache-control"]).toContain("immutable");
    expect((await get(port, "/assets/font-1.woff2")).headers["content-type"]).toBe("font/woff2");
    expect((await get(port, "/assets/missing.js")).status).toBe(404);
    expect((await get(port, "/assets/..%2Foverlay%2Findex.html")).status).toBe(404);
    expect((await get(port, "/assets/.hidden.js")).status).toBe(404);
    expect((await get(port, "/assets/x.exe")).status).toBe(404);
  });

  it("404s unknown overlays and scenes", async () => {
    const { port } = await started();
    expect((await get(port, "/overlay/fuel")).status).toBe(404);
    expect((await get(port, "/scene/other")).status).toBe(404);
    expect((await get(port, "/nothing")).status).toBe(404);
    expect((await get(port, "/favicon.ico")).status).toBe(204);
    expect((await get(port, "/events?overlay=fuel")).status).toBe(404);
  });

  it("opens an event stream for a known overlay", async () => {
    const openStream = vi.fn<StreamingServerDeps["openStream"]>((_t, res) => {
      res.write("event: snapshot\ndata: {}\n\n");
      return true;
    });
    const { port } = await started(deps({ openStream }));
    const reply = await get(port, "/events?overlay=relative");
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toContain("text/event-stream");
    expect(reply.body).toContain("retry: 2000");
    expect(reply.body).toContain("event: snapshot");
    expect(openStream.mock.calls[0]?.[0]).toEqual({ kind: "overlay", id: "relative" });
  });

  it("ends the stream when no more pages are allowed", async () => {
    const { port } = await started(deps({ openStream: () => false }));
    const reply = await get(port, "/events?scene=stream");
    expect(reply.body).toContain("too many browser sources");
  });

  it("answers track outline requests", async () => {
    const { port } = await started();
    const reply = await get(port, "/track-outline?key=spa");
    expect(JSON.parse(reply.body)).toEqual({ type: "trackOutline", requestId: null, key: "spa" });
    expect((await get(port, "/track-outline")).status).toBe(400);
  });
});

describe("listenErrorOf", () => {
  it("names the common failures", () => {
    expect(listenErrorOf({ code: "EADDRINUSE" }, 7300).message).toBe("Port 7300 is in use");
    expect(listenErrorOf({ code: "EACCES" }, 7300).code).toBe("no-access");
    expect(listenErrorOf(new Error("boom"), 7300)).toMatchObject({
      code: "other",
      message: "boom",
    });
  });
});
