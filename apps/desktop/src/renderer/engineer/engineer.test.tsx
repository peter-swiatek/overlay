import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { engineerSnapshot, type EngineerSnapshot } from "@overlay/overlays/engineer";
import { engineerFixtureFrame } from "@overlay/overlays/engineer-testing";
import { pageToken, sendMessage, TOKEN_HEADER } from "./client";
import { EngineerView, type EngineerTab, type EngineerViewProps } from "./EngineerView";
import { gapText, lapText, sessionText, toFinishText, watchingText } from "./format";

const OPTS = {
  livePositions: true,
  safetyMarginLaps: 1,
  messages: { enabled: true, overlayOn: true },
};

function fixture(sim: "iracing" | "lmu" = "iracing"): EngineerSnapshot {
  return engineerSnapshot(engineerFixtureFrame({ sim }), OPTS);
}

function render(patch: Partial<EngineerViewProps> = {}): string {
  return renderToStaticMarkup(
    <EngineerView
      snapshot={fixture()}
      connection="open"
      tab="race"
      onTab={() => undefined}
      canSend
      onSend={() => undefined}
      sent={[]}
      {...patch}
    />,
  );
}

describe("Engineer page", () => {
  it("draws the Race tab from a snapshot: every panel of the mock", () => {
    const html = render();
    expect(html).toContain("● Live");
    expect(html).toContain("Watching: <b>Max Example (car 15, GT3)</b>");
    expect(html).toContain("Daytona · Race · Lap 34 / ~62 · 1:12:40 left");
    for (const title of [
      "Class standings (GT3)",
      "Last laps",
      "Fuel",
      "Tyres",
      "Stint",
      "Message to driver",
    ]) {
      expect(html).toContain(title);
    }
    // Lap times with 3 decimals, car numbers without "#".
    expect(html).toContain("1:47.998");
    expect(html).not.toMatch(/#\d/);
    expect(html).toContain('<tr class="me">');
    // Lapped colours: the last GT3 car is lapped by the player.
    expect(html).toContain('class="lap-behind"');
    expect(html).toContain("+0.104");
    expect(html).toContain(">best<");
    expect(html).toContain("1x");
    expect(html).toContain("41.6 L");
    expect(html).toContain("Lap 40–48");
    expect(html).toContain("4x / 25");
    expect(html).toContain("31.4°");
    expect(html).toContain("iRacing updates tyre temperatures and wear only when the car pits.");
    for (const phrase of ["Box this lap", "Push", "Save fuel", "Car behind faster"]) {
      expect(html).toContain(phrase);
    }
  });

  it("never colours gaps by how close they are", () => {
    const html = render();
    expect(html).toMatch(/<td class="num">\+2\.3<\/td>/);
  });

  it.each<EngineerTab>(["fuel", "tyres", "timing"])("draws the %s tab", (tab) => {
    const html = render({ tab });
    expect(html).toContain('aria-pressed="true"');
    if (tab === "fuel") expect(html).toContain("Laps per tank");
    if (tab === "tyres") expect(html).toContain("inner · middle · outer");
    if (tab === "timing") {
      expect(html).toContain("LMP2");
      // The LMP2 leader has lapped the player: red.
      expect(html).toContain('class="lap-ahead"');
    }
  });

  it("shows only what the sim gives (LMU: no incidents, no pit-only tyre note)", () => {
    const html = render({ snapshot: fixture("lmu") });
    expect(html).not.toContain("Incidents");
    expect(html).not.toContain(">Inc<");
    expect(html).not.toContain("only when the car pits");
  });

  it("puts a dash and a note in a panel without data", () => {
    const s = fixture();
    const html = render({ snapshot: { ...s, fuel: null, tyres: null } });
    expect(html).toContain("Appears once the car has run a lap");
    expect(html).toContain("iRacing has sent no tyre data yet");
    expect(html).toContain("<b>—</b>");
  });

  it("waits for the sim, and says when the app can't be reached", () => {
    const waiting = engineerSnapshot(null, OPTS);
    expect(render({ snapshot: waiting })).toContain("Waiting for the sim");
    const lost = render({ snapshot: waiting, connection: "lost" });
    expect(lost).toContain("● Offline");
    expect(lost).toContain("Can&#x27;t reach the app");
  });

  it("logs sent and failed messages", () => {
    const html = render({
      sent: [
        { key: 2, text: "Push", state: "failed", error: "Wait 3 seconds", time: "14:02:31" },
        { key: 1, text: "Box this lap", state: "sent", time: "14:02:29" },
      ],
    });
    expect(html).toContain('data-state="failed"');
    expect(html).toContain("Failed");
    expect(html).toContain("Wait 3 seconds");
    expect(html).toContain('data-state="sent"');
  });

  it("explains why messages can't be sent", () => {
    const s = fixture();
    expect(render({ snapshot: { ...s, messages: { enabled: false, overlayOn: true } } })).toContain(
      "turned off in the app",
    );
    expect(render({ snapshot: { ...s, messages: { enabled: true, overlayOn: false } } })).toContain(
      "Engineer message overlay is off",
    );
    expect(render({ canSend: false })).toContain("Open this page from the link in the app");
  });
});

describe("Engineer page client", () => {
  it("reads the token the app wrote into the page", () => {
    const doc = {
      querySelector: (sel: string) =>
        sel === 'meta[name="engineer-token"]' ? { getAttribute: () => "abc" } : null,
    } as unknown as Document;
    expect(pageToken(doc)).toBe("abc");
    expect(pageToken({ querySelector: () => null } as unknown as Document)).toBe("");
  });

  it("posts the message with the token, and reports a refusal", async () => {
    const post = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    expect(await sendMessage("Push", "abc", post as unknown as typeof fetch)).toEqual({ ok: true });
    const [path, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/engineer/message");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)[TOKEN_HEADER]).toBe("abc");
    expect(JSON.parse(init.body as string)).toEqual({ text: "Push" });
    const refused = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: false, error: "Wait 3 seconds" }), { status: 429 }),
    );
    expect(await sendMessage("Push", "abc", refused as unknown as typeof fetch)).toEqual({
      ok: false,
      error: "Wait 3 seconds",
    });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect((await sendMessage("Push", "abc", down as unknown as typeof fetch)).ok).toBe(false);
  });

  it("formats like the overlays: 3-decimal laps, gaps without colour, no #", () => {
    expect(lapText(107.998)).toBe("1:47.998");
    expect(lapText(null)).toBe("—");
    expect(gapText(null)).toBe("—");
    expect(gapText({ laps: 1, seconds: 3 })).toBe("+1 L");
    expect(
      toFinishText(-3, "fuel", { units: "metric", speedInMph: false, timeFormat: "24h" }),
    ).toBe("3.0 L spare");
    expect(
      watchingText({
        carIdx: 1,
        driverName: "Max",
        carNumber: "15",
        className: null,
        classColour: null,
        isPlayer: true,
      }),
    ).toBe("Max (car 15)");
    expect(
      sessionText({
        trackName: null,
        sessionLabel: "Race",
        lap: 3,
        lapsTotal: 20,
        lapsEstimate: null,
        timeRemainingS: null,
      }),
    ).toBe("Race · Lap 3 / 20");
  });
});
