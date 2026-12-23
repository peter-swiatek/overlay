import { EventEmitter } from "node:events";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_MAX_MS,
  MAX_BACKLOG_BYTES,
  MqttConnection,
  backoffMs,
  createMqttClient,
  describeError,
  testConnection,
  type ClientLike,
  type ConnectOptions,
  type ConnectionState,
} from "./mqtt-connection";

// --- a fake broker: a local TCP server that parses MQTT 3.1.1 packets ------------------------

interface ConnectPacket {
  type: "connect";
  protocol: string;
  level: number;
  clean: boolean;
  keepalive: number;
  clientId: string;
  will?: { topic: string; payload: string; retain: boolean; qos: number };
  username?: string;
  password?: string;
}
interface PublishPacket {
  type: "publish";
  topic: string;
  payload: string;
  retain: boolean;
  qos: number;
}
type Packet = ConnectPacket | PublishPacket | { type: "pingreq" | "disconnect" | "other" };

function readString(buf: Buffer, at: number): [string, number] {
  const len = buf.readUInt16BE(at);
  return [buf.subarray(at + 2, at + 2 + len).toString("utf8"), at + 2 + len];
}

/** Splits a byte stream into packets; returns the leftover bytes. */
function parsePackets(buf: Buffer, out: Packet[]): Buffer {
  let at = 0;
  while (at < buf.length) {
    let len = 0;
    let mult = 1;
    let i = at + 1;
    let byte: number;
    do {
      if (i >= buf.length) return buf.subarray(at);
      byte = buf[i++] as number;
      len += (byte & 0x7f) * mult;
      mult *= 128;
    } while (byte & 0x80);
    if (i + len > buf.length) return buf.subarray(at);
    const first = buf[at] as number;
    const body = buf.subarray(i, i + len);
    out.push(decode(first, body));
    at = i + len;
  }
  return Buffer.alloc(0);
}

function decode(first: number, body: Buffer): Packet {
  const type = first >> 4;
  if (type === 1) {
    let at = 0;
    const [protocol, a1] = readString(body, at);
    at = a1;
    const level = body[at++] as number;
    const flags = body[at++] as number;
    const keepalive = body.readUInt16BE(at);
    at += 2;
    const [clientId, a2] = readString(body, at);
    at = a2;
    const packet: ConnectPacket = {
      type: "connect",
      protocol,
      level,
      clean: (flags & 0x02) !== 0,
      keepalive,
      clientId,
    };
    if (flags & 0x04) {
      const [topic, a3] = readString(body, at);
      const [payload, a4] = readString(body, a3);
      at = a4;
      packet.will = { topic, payload, retain: (flags & 0x20) !== 0, qos: (flags >> 3) & 3 };
    }
    if (flags & 0x80) {
      const [username, a5] = readString(body, at);
      at = a5;
      packet.username = username;
    }
    if (flags & 0x40) packet.password = readString(body, at)[0];
    return packet;
  }
  if (type === 3) {
    const qos = (first >> 1) & 3;
    const [topic, at] = readString(body, 0);
    return {
      type: "publish",
      topic,
      payload: body.subarray(qos > 0 ? at + 2 : at).toString("utf8"),
      retain: (first & 1) === 1,
      qos,
    };
  }
  if (type === 12) return { type: "pingreq" };
  if (type === 14) return { type: "disconnect" };
  return { type: "other" };
}

class FakeBroker {
  readonly packets: Packet[] = [];
  readonly sockets = new Set<Socket>();
  /** CONNACK return code: 0 accepted, 4 bad user name or password, 5 not authorised. */
  returnCode = 0;
  private readonly server: Server;
  private waiters: (() => void)[] = [];

  constructor() {
    this.server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      socket.on("error", () => undefined);
      let rest: Buffer = Buffer.alloc(0);
      socket.on("data", (data) => {
        const got: Packet[] = [];
        rest = parsePackets(Buffer.concat([rest, data]), got);
        for (const p of got) {
          this.packets.push(p);
          if (p.type === "connect") socket.write(Buffer.from([0x20, 0x02, 0x00, this.returnCode]));
          if (p.type === "pingreq") socket.write(Buffer.from([0xd0, 0x00]));
        }
        for (const wake of this.waiters.splice(0)) wake();
      });
    });
  }

  listen(): Promise<number> {
    return new Promise((resolve) => {
      this.server.listen(0, "127.0.0.1", () =>
        resolve((this.server.address() as AddressInfo).port),
      );
    });
  }

  /** Waits until a packet matching `test` has arrived. */
  async waitFor(test: (p: Packet) => boolean, timeoutMs = 3000): Promise<Packet> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.packets.find(test);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error("timed out waiting for a packet");
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  dropClients(): void {
    for (const s of this.sockets) s.destroy();
  }

  close(): Promise<void> {
    this.dropClients();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

const brokers: FakeBroker[] = [];
afterEach(async () => {
  for (const b of brokers.splice(0)) await b.close();
});

async function broker(): Promise<{ broker: FakeBroker; port: number }> {
  const b = new FakeBroker();
  brokers.push(b);
  return { broker: b, port: await b.listen() };
}

function options(port: number, patch: Partial<ConnectOptions> = {}): ConnectOptions {
  return {
    url: `mqtt://127.0.0.1:${port}`,
    username: "overlay",
    password: "s3cret",
    clientId: "overlay-test",
    will: { topic: "overlay/status", payload: "offline", retain: true },
    keepaliveS: 30,
    connectTimeoutMs: 2000,
    ...patch,
  };
}

const realTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, Math.min(ms, 20));
  return () => clearTimeout(t);
};

describe("MqttConnection with a fake broker", () => {
  it("connects with the will and login, publishes online, and stops with offline first", async () => {
    const { broker: b, port } = await broker();
    const states: ConnectionState["state"][] = [];
    const connected = vi.fn();
    const conn = new MqttConnection(options(port), {
      createClient: createMqttClient,
      setTimer: realTimer,
      onState: (s) => states.push(s.state),
      onConnected: () => {
        connected();
        conn.publish("overlay/status", "online", true);
      },
    });
    conn.start();
    const connect = (await b.waitFor((p) => p.type === "connect")) as ConnectPacket;
    expect(connect).toEqual({
      type: "connect",
      protocol: "MQTT",
      level: 4,
      clean: true,
      keepalive: 30,
      clientId: "overlay-test",
      will: { topic: "overlay/status", payload: "offline", retain: true, qos: 0 },
      username: "overlay",
      password: "s3cret",
    });
    await b.waitFor((p) => p.type === "publish" && p.payload === "online");
    expect(connected).toHaveBeenCalledTimes(1);
    expect(conn.isConnected).toBe(true);
    expect(conn.publish("overlay/car/speed", "182")).toBe(true);
    const speed = await b.waitFor((p) => p.type === "publish" && p.topic === "overlay/car/speed");
    expect(speed).toEqual({
      type: "publish",
      topic: "overlay/car/speed",
      payload: "182",
      retain: false,
      qos: 0,
    });
    await conn.stop();
    await b.waitFor((p) => p.type === "disconnect");
    const tail = b.packets.slice(-2);
    expect(tail).toEqual([
      { type: "publish", topic: "overlay/status", payload: "offline", retain: true, qos: 0 },
      { type: "disconnect" },
    ]);
    expect(states).toEqual(["connecting", "connected"]);
    expect(conn.publish("overlay/car/speed", "1")).toBe(false);
  });

  it("leaves out the login when there is none", async () => {
    const { broker: b, port } = await broker();
    const conn = new MqttConnection(options(port, { username: "", password: "" }), {
      createClient: createMqttClient,
      setTimer: realTimer,
      onState: () => undefined,
      onConnected: () => undefined,
    });
    conn.start();
    const connect = (await b.waitFor((p) => p.type === "connect")) as ConnectPacket;
    expect(connect.username).toBeUndefined();
    expect(connect.password).toBeUndefined();
    await conn.stop();
  });

  it("reports a refused login and retries", async () => {
    const { broker: b, port } = await broker();
    b.returnCode = 5;
    const states: ConnectionState[] = [];
    const conn = new MqttConnection(options(port), {
      createClient: createMqttClient,
      setTimer: realTimer,
      onState: (s) => states.push(s),
      onConnected: () => undefined,
    });
    conn.start();
    await vi.waitFor(() => expect(states.some((s) => s.state === "waiting")).toBe(true));
    const waiting = states.find((s) => s.state === "waiting");
    expect(waiting).toMatchObject({ message: "Not authorised: check the user and password." });
    await vi.waitFor(() =>
      expect(b.packets.filter((p) => p.type === "connect").length).toBeGreaterThan(1),
    );
    await conn.stop();
  });

  it("reconnects after the broker drops the connection", async () => {
    const { broker: b, port } = await broker();
    const onConnected = vi.fn();
    const conn = new MqttConnection(options(port), {
      createClient: createMqttClient,
      setTimer: realTimer,
      onState: () => undefined,
      onConnected,
    });
    conn.start();
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    b.dropClients();
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(2));
    expect(b.packets.filter((p) => p.type === "connect")).toHaveLength(2);
    await conn.stop();
  });

  it("tests a broker without publishing", async () => {
    const { broker: b, port } = await broker();
    const ok = await testConnection(options(port), createMqttClient, realTimer);
    expect(ok.ok).toBe(true);
    expect(b.packets.some((p) => p.type === "publish")).toBe(false);
    b.returnCode = 4;
    const bad = await testConnection(options(port), createMqttClient, (fn, ms) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    });
    expect(bad).toEqual({ ok: false, message: "Not authorised: check the user and password." });
  });

  it("tells when nothing listens on the port", async () => {
    const { broker: b, port } = await broker();
    await b.close();
    brokers.splice(0);
    const result = await testConnection(options(port), createMqttClient, (fn, ms) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    });
    expect(result).toEqual({
      ok: false,
      message: "The broker refused the connection. Is it running?",
    });
  });
});

// --- the connection logic with a scripted client ------------------------------------------

class FakeClient extends EventEmitter implements ClientLike {
  connected = false;
  stream = { writableLength: 0 };
  readonly published: { topic: string; payload: string; retain: boolean }[] = [];
  ended: boolean[] = [];

  publish(
    topic: string,
    payload: string,
    opts: { qos: 0; retain: boolean },
    callback?: (err?: Error) => void,
  ): this {
    this.published.push({ topic, payload, retain: opts.retain });
    callback?.();
    return this;
  }

  end(force?: boolean, callback?: () => void): this {
    this.ended.push(force === true);
    this.connected = false;
    callback?.();
    return this;
  }

  accept(): void {
    this.connected = true;
    this.emit("connect");
  }

  fail(err: Error): void {
    this.emit("error", err);
    this.emit("close");
  }
}

function scripted() {
  const clients: FakeClient[] = [];
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const states: ConnectionState[] = [];
  const conn = new MqttConnection(options(1883), {
    createClient: () => {
      const c = new FakeClient();
      clients.push(c);
      return c;
    },
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => {
        t.cancelled = true;
      };
    },
    onState: (s) => states.push(s),
    onConnected: () => undefined,
  });
  return { conn, clients, timers, states };
}

describe("MqttConnection logic", () => {
  it("backs off 1 s, 2 s, 4 s ... up to a minute", () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffMs(20)).toBe(BACKOFF_MAX_MS);
    const { conn, clients, timers, states } = scripted();
    conn.start();
    clients[0]!.fail(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    expect(states.at(-1)).toEqual({
      state: "waiting",
      message: "The broker refused the connection. Is it running?",
      retryInMs: 1000,
    });
    timers.at(-1)!.fn();
    clients[1]!.fail(new Error("x"));
    expect(timers.at(-1)!.ms).toBe(2000);
    timers.at(-1)!.fn();
    clients[2]!.accept();
    clients[2]!.connected = false;
    clients[2]!.emit("close");
    // A successful connect starts the backoff over.
    expect(timers.at(-1)!.ms).toBe(1000);
  });

  it("drops messages while the socket is backed up instead of queueing them", () => {
    const { conn, clients } = scripted();
    expect(conn.publish("a", "1")).toBe(false);
    conn.start();
    clients[0]!.accept();
    expect(conn.publish("a", "1")).toBe(true);
    clients[0]!.stream.writableLength = MAX_BACKLOG_BYTES + 1;
    expect(conn.publish("a", "2")).toBe(false);
    clients[0]!.stream.writableLength = 0;
    expect(conn.publish("a", "3")).toBe(true);
    expect(clients[0]!.published.map((p) => p.payload)).toEqual(["1", "3"]);
  });

  it("stops retrying when stopped, and ends an unconnected client at once", async () => {
    const { conn, clients, timers } = scripted();
    conn.start();
    clients[0]!.fail(new Error("x"));
    await conn.stop();
    expect(timers.find((t) => t.ms === 1000)?.cancelled).toBe(true);
    conn.start();
    await conn.stop();
    expect(clients[1]!.ended).toEqual([true]);
    expect(clients[1]!.published).toEqual([]);
  });

  it("describes common errors in words", () => {
    expect(describeError({ code: "ENOTFOUND", message: "getaddrinfo" })).toBe(
      "Broker not found. Check the address.",
    );
    expect(describeError(new Error("Connection refused: Bad username or password"))).toBe(
      "Not authorised: check the user and password.",
    );
    expect(describeError(new Error("something odd"))).toBe("something odd");
  });
});
