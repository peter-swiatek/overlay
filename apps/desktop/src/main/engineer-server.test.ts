import { request, type IncomingMessage } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { EngineerMessageGate, MESSAGE_INTERVAL_MS } from "./engineer-gate";
import { StreamingServer, type StreamingServerDeps } from "./streaming-server";

// The Engineer page on the local server: the page with its token, its stream and the one write.

const servers: StreamingServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const TOKEN = "run-token-123";
const FILES: Record<string, string> = {
  "/r/engineer/index.html":
    '<!doctype html><head><meta name="engineer-token" content=""><title>Engineer</title></head>',
  "/r/overlay/index.html": "<!doctype html><title>Overlay</title>",
};

function setup(opts: { enabled?: boolean } = {}) {
  let now = 50_000;
  let enabled = opts.enabled ?? true;
  const delivered: string[] = [];
  const gate = new EngineerMessageGate({
    token: TOKEN,
    now: () => now,
    enabled: () => enabled,
    deliver: (text) => {
      delivered.push(text);
      return true;
    },
  });
  const deps: StreamingServerDeps = {
    rendererDir: "/r",
    allowedHosts: () => ["localhost", "127.0.0.1"],
    exists: (t) => t.kind === "overlay" && t.id === "relative",
    openStream: () => true,
    trackOutline: async () => null,
    engineer: {
      token: () => TOKEN,
      openStream: (res) => {
        res.write('event: engineer\ndata: {"version":1}\n\n');
        return true;
      },
      message: (req) => gate.handle(req),
    },
    readFile: async (path) => {
      const text = FILES[path.replaceAll("\\", "/")];
      if (text === undefined) throw new Error("ENOENT");
      return Buffer.from(text);
    },
  };
  return {
    deps,
    delivered,
    advance: (ms: number) => {
      now += ms;
    },
    setEnabled: (on: boolean) => {
      enabled = on;
    },
  };
}

async function started(deps: StreamingServerDeps): Promise<number> {
  const server = new StreamingServer(deps);
  servers.push(server);
  await server.start(0, "127.0.0.1");
  return server.address?.port ?? 0;
}

interface Reply {
  status: number;
  headers: IncomingMessage["headers"];
  body: string;
}

function send(
  port: number,
  path: string,
  opts: { host?: string; method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: opts.method ?? "GET",
        headers: { Host: opts.host ?? `localhost:${port}`, ...opts.headers },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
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
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

function post(port: number, text: unknown, patch: Parameters<typeof send>[2] = {}) {
  return send(port, "/engineer/message", {
    method: "POST",
    body: JSON.stringify({ text }),
    ...patch,
    headers: {
      "Content-Type": "application/json",
      "X-Engineer-Token": TOKEN,
      ...patch.headers,
    },
  });
}

describe("Engineer page on the local server", () => {
  it("serves the page with this run's token and no CORS headers", async () => {
    const port = await started(setup().deps);
    const page = await send(port, "/engineer");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["access-control-allow-origin"]).toBeUndefined();
    expect(page.body).toContain(`<meta name="engineer-token" content="${TOKEN}" />`);
    expect((await send(port, "/engineer/")).status).toBe(200);
  });

  it("streams snapshots", async () => {
    const port = await started(setup().deps);
    const events = await send(port, "/engineer/events");
    expect(events.status).toBe(200);
    expect(events.headers["content-type"]).toContain("text/event-stream");
    expect(events.body).toContain("event: engineer");
  });

  it("delivers a message sent with the token", async () => {
    const s = setup();
    const port = await started(s.deps);
    const reply = await post(port, " Box this lap ");
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ ok: true });
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
    expect(s.delivered).toEqual(["Box this lap"]);
  });

  it("refuses a message without the token or with another one", async () => {
    const s = setup();
    const port = await started(s.deps);
    expect((await post(port, "Push", { headers: { "X-Engineer-Token": "" } })).status).toBe(403);
    expect((await post(port, "Push", { headers: { "X-Engineer-Token": "guess" } })).status).toBe(
      403,
    );
    expect(s.delivered).toEqual([]);
  });

  it("refuses a message to a host name that is not ours (DNS rebinding)", async () => {
    const s = setup();
    const port = await started(s.deps);
    const reply = await post(port, "Push", { host: `evil.example:${port}` });
    expect(reply.status).toBe(403);
    expect((await send(port, "/engineer", { host: "evil.example" })).status).toBe(403);
    expect(s.delivered).toEqual([]);
  });

  it("rate-limits to one message per 3 s", async () => {
    const s = setup();
    const port = await started(s.deps);
    expect((await post(port, "one")).status).toBe(200);
    const second = await post(port, "two");
    expect(second.status).toBe(429);
    expect(JSON.parse(second.body)).toEqual({
      ok: false,
      error: "Wait 3 seconds between messages",
    });
    s.advance(MESSAGE_INTERVAL_MS);
    expect((await post(port, "three")).status).toBe(200);
    expect(s.delivered).toEqual(["one", "three"]);
  });

  it("refuses messages longer than 120 characters, and large bodies unread", async () => {
    const s = setup();
    const port = await started(s.deps);
    expect((await post(port, "x".repeat(121))).status).toBe(400);
    expect((await post(port, "x".repeat(5000))).status).toBe(413);
    expect(s.delivered).toEqual([]);
  });

  it("refuses messages while the setting is off", async () => {
    const s = setup({ enabled: false });
    const port = await started(s.deps);
    expect((await post(port, "Push")).status).toBe(403);
    expect(s.delivered).toEqual([]);
  });

  it("takes POST only at the message endpoint, and nothing else writes", async () => {
    const port = await started(setup().deps);
    expect((await send(port, "/engineer/message")).status).toBe(405);
    expect((await send(port, "/engineer", { method: "POST" })).status).toBe(405);
    expect((await send(port, "/overlay/relative", { method: "POST" })).status).toBe(405);
    // A CORS preflight is never granted.
    const preflight = await send(port, "/engineer/message", {
      method: "OPTIONS",
      headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "POST" },
    });
    expect(preflight.status).toBe(405);
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("has no Engineer page when the server is built without one", async () => {
    const deps: StreamingServerDeps = { ...setup().deps };
    delete deps.engineer;
    const port = await started(deps);
    expect((await send(port, "/engineer")).status).toBe(404);
    expect((await send(port, "/engineer/message", { method: "POST" })).status).toBe(405);
  });
});
