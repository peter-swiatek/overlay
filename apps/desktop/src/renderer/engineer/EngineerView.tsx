import { useState, type ReactNode } from "react";
import {
  ENGINEER_MESSAGE_MAX_CHARS,
  ENGINEER_QUICK_PHRASES,
  type EngineerFuel,
  type EngineerLaps,
  type EngineerSnapshot,
  type EngineerStandings,
  type EngineerStandingsRow,
  type EngineerStint,
  type EngineerTyres,
} from "@overlay/overlays/engineer";
import type { DisplayPrefs } from "@overlay/ui/types";
import type { Connection } from "./client";
import {
  NONE,
  airTempText,
  amountText,
  deltaText,
  gapText,
  lapText,
  lapsText,
  pressureText,
  sessionText,
  tempText,
  toFinishText,
  treadText,
  watchingText,
} from "./format";

export type EngineerTab = "race" | "fuel" | "tyres" | "timing";

export const TABS: readonly { id: EngineerTab; label: string }[] = [
  { id: "race", label: "Race" },
  { id: "fuel", label: "Fuel & strategy" },
  { id: "tyres", label: "Tyres" },
  { id: "timing", label: "Timing" },
];

export interface SentMessage {
  key: number;
  text: string;
  state: "sending" | "sent" | "failed";
  error?: string;
  /** Local time it was sent, "14:02:31". */
  time: string;
}

export interface EngineerViewProps {
  snapshot: EngineerSnapshot | null;
  connection: Connection;
  tab: EngineerTab;
  onTab(tab: EngineerTab): void;
  /** The page has the app's token (it was served by the app). */
  canSend: boolean;
  onSend(text: string): void;
  sent: readonly SentMessage[];
}

const CORNER_LABELS = { fl: "FL", fr: "FR", rl: "RL", rr: "RR" } as const;

function Panel({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`en-card${className ? ` ${className}` : ""}`} aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** A panel's "no data" line: the dash and why. */
function NoData({ note }: { note: string }) {
  return (
    <p className="en-none">
      <b>{NONE}</b> <span className="en-mut">{note}</span>
    </p>
  );
}

function Kv({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <span>{label}</span>
      <b className={tone}>{value}</b>
    </div>
  );
}

function rowClass(r: EngineerStandingsRow): string | undefined {
  const c: string[] = [];
  if (r.isWatched) c.push("me");
  // Red: lapping the watched car. Blue: being lapped by it.
  if (r.lapStatus === "ahead") c.push("lap-ahead");
  if (r.lapStatus === "behind") c.push("lap-behind");
  return c.length === 0 ? undefined : c.join(" ");
}

function StandingsTable({
  standings,
  all,
}: {
  standings: EngineerStandings;
  /** Every car with more columns (the Timing tab). */
  all: boolean;
}) {
  const rows = all ? standings.allRows : standings.rows;
  return (
    <div className="en-scroll">
      <table className="en-table">
        <thead>
          <tr>
            <th>P</th>
            <th>#</th>
            <th>Driver</th>
            {all && standings.multiClass && <th>Class</th>}
            <th className="num">Gap</th>
            <th className="num">Int</th>
            <th className="num">Last</th>
            {all && <th className="num">Best</th>}
            {all && <th className="num">Stint</th>}
            <th className="num">Pits</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.carIdx} className={rowClass(r)}>
              <td>{(all ? r.overallPosition : r.position) ?? NONE}</td>
              <td>{r.carNumber ?? NONE}</td>
              <td className="en-name">
                {r.driverName ?? NONE}
                {r.onPitRoad && <span className="en-tag">PIT</span>}
              </td>
              {all && standings.multiClass && (
                <td>
                  <span
                    className="en-class"
                    style={r.classColour ? { borderColor: r.classColour } : undefined}
                  >
                    {r.className ?? NONE}
                  </span>
                </td>
              )}
              <td className="num">{gapText(r.gap)}</td>
              <td className="num">{gapText(r.interval)}</td>
              <td className="num">{lapText(r.lastLapS)}</td>
              {all && (
                <td className={r.classBest ? "num en-best" : "num"}>{lapText(r.bestLapS)}</td>
              )}
              {all && <td className="num">{r.stintLaps ?? NONE}</td>}
              <td className="num">{r.pitStops ?? NONE}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function deltaTone(delta: number | null, best: boolean, valid: boolean): string | undefined {
  if (best) return "g";
  if (!valid || delta === null) return "en-mut";
  if (delta <= 0.3) return "g";
  return delta <= 1 ? "y" : "r";
}

function LapsTable({
  laps,
  count,
  unit,
  prefs,
  temps,
}: {
  laps: EngineerLaps;
  count: number;
  unit: "fuel" | "energy";
  prefs: DisplayPrefs;
  temps: boolean;
}) {
  const rows = laps.rows.slice(0, count);
  const fuel = unit === "fuel" && laps.rows.some((r) => r.fuelUsedL !== null);
  if (rows.length === 0) return <NoData note="No completed laps yet" />;
  return (
    <div className="en-scroll">
      <table className="en-table en-laps">
        <thead>
          <tr>
            <th>Lap</th>
            <th className="num">Time</th>
            <th className="num">Δ best</th>
            {fuel && <th className="num">Fuel used</th>}
            {laps.hasIncidents && <th className="num">Inc</th>}
            {temps && <th className="num">Track</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.lapNumber} className={r.valid ? undefined : "en-invalid"}>
              <td>
                {r.lapNumber}
                {r.pit && <span className="en-tag">PIT</span>}
              </td>
              <td className="num">{lapText(r.lapTimeS)}</td>
              <td className={`num ${deltaTone(r.deltaToBestS, r.best, r.valid) ?? ""}`}>
                {r.best ? "best" : deltaText(r.deltaToBestS)}
              </td>
              {fuel && <td className="num">{amountText(r.fuelUsedL, "fuel", prefs, 2)}</td>}
              {laps.hasIncidents && <td className="num">{r.incidents ? `${r.incidents}x` : ""}</td>}
              {temps && <td className="num">{airTempText(r.trackTempC, prefs)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function pitWindowText(f: EngineerFuel): string {
  const w = f.pitWindow;
  if (w === null) return NONE;
  if (f.stopsLeft === 0) return "No stop needed";
  if (!w.feasible) return `Lap ${w.end} (short)`;
  return w.start === w.end ? `Lap ${w.start}` : `Lap ${w.start}–${w.end}`;
}

function FuelPanel({
  fuel,
  prefs,
  detail,
  note,
}: {
  fuel: EngineerFuel | null;
  prefs: DisplayPrefs;
  detail: boolean;
  note: string;
}) {
  const title = fuel?.unit === "energy" ? "Fuel (virtual energy)" : "Fuel";
  if (fuel === null) {
    return (
      <Panel title="Fuel">
        <NoData note={note} />
      </Panel>
    );
  }
  const u = fuel.unit;
  const short = fuel.toFinish !== null && fuel.toFinish > 0;
  return (
    <Panel title={title} className={detail ? "en-wide" : undefined}>
      <div className="en-kv">
        <Kv label="In tank" value={amountText(fuel.current, u, prefs)} />
        <Kv label="Laps left" value={lapsText(fuel.lapsLeft)} />
        <Kv label="Avg per lap" value={amountText(fuel.avgPerLap, u, prefs, 2)} />
        <Kv
          label="To finish"
          value={toFinishText(fuel.toFinish, u, prefs)}
          tone={short ? "y" : "g"}
        />
        <Kv label="Pit window" value={pitWindowText(fuel)} />
        <Kv label="Stops left" value={fuel.stopsLeft === null ? NONE : String(fuel.stopsLeft)} />
        {detail && <Kv label="Last lap" value={amountText(fuel.lastLap, u, prefs, 2)} />}
        {detail && <Kv label="Laps to go" value={lapsText(fuel.lapsToGo)} />}
        {detail && <Kv label="Laps per tank" value={lapsText(fuel.lapsPerTank)} />}
        {detail && <Kv label="Tank" value={amountText(fuel.capacity, u, prefs)} />}
      </div>
      {fuel.validLapCount < 2 && (
        <p className="en-mut en-note">Estimates settle after 2 clean laps.</p>
      )}
      {detail && fuel.history.length > 0 && (
        <div className="en-history" aria-label="Use per lap">
          {fuel.history.map((h) => (
            <div key={h.lapNumber}>
              <span>L{h.lapNumber}</span>
              <b>{amountText(h.used, u, prefs, 2)}</b>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function TyresPanel({
  tyres,
  prefs,
  detail,
  note,
}: {
  tyres: EngineerTyres | null;
  prefs: DisplayPrefs;
  detail: boolean;
  note: string;
}) {
  if (tyres === null) {
    return (
      <Panel title="Tyres">
        <NoData note={note} />
      </Panel>
    );
  }
  const compound = tyres.corners.fl.compound;
  return (
    <Panel title="Tyres" className={detail ? "en-wide" : undefined}>
      <div className="en-tyres">
        {(["fl", "fr", "rl", "rr"] as const).map((id) => {
          const c = tyres.corners[id];
          const t = c.temps;
          const mid = t.middle ?? t.inner ?? t.outer;
          return (
            <div className="en-tyre" key={id}>
              {CORNER_LABELS[id]}
              {tyres.hasTemps && <b>{tempText(mid, prefs)}</b>}
              {detail && tyres.hasTemps && (
                <span className="en-mut en-temps">
                  {tempText(t.inner, prefs)} · {tempText(t.middle, prefs)} ·{" "}
                  {tempText(t.outer, prefs)}
                </span>
              )}
              {tyres.hasWear && <span className="en-mut">wear {treadText(c.tread)}</span>}
              {detail && c.pressureKpa !== null && (
                <span className="en-mut">{pressureText(c.pressureKpa, prefs)}</span>
              )}
              {detail && c.brakeC !== null && (
                <span className="en-mut">brake {tempText(c.brakeC, prefs)}</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="en-mut en-note">
        {[
          compound ? `${compound}` : null,
          tyres.lapsOnSet !== null ? `${tyres.lapsOnSet} laps on the set` : null,
        ]
          .filter((p) => p !== null)
          .join(" · ")}
        {tyres.updatesInPitsOnly && (
          <>
            {compound || tyres.lapsOnSet !== null ? <br /> : null}
            iRacing updates tyre temperatures and wear only when the car pits.
          </>
        )}
      </p>
      {detail && tyres.hasTemps && (
        <p className="en-mut en-note">Temperatures read inner · middle · outer.</p>
      )}
    </Panel>
  );
}

function StintPanel({ stint, prefs }: { stint: EngineerStint | null; prefs: DisplayPrefs }) {
  if (stint === null) {
    return (
      <Panel title="Stint">
        <NoData note="Waiting for the sim" />
      </Panel>
    );
  }
  const inc =
    stint.incidents === null
      ? null
      : `${stint.incidents}x${stint.incidentLimit !== null ? ` / ${stint.incidentLimit}` : ""}`;
  return (
    <Panel title="Stint">
      <div className="en-kv">
        <Kv label="Stint laps" value={stint.laps === null ? NONE : String(stint.laps)} />
        <Kv label="Stint avg" value={lapText(stint.avgLapS)} />
        {inc !== null && <Kv label="Incidents" value={inc} />}
        <Kv label="Track temp" value={airTempText(stint.trackTempC, prefs)} />
        {stint.airTempC !== null && (
          <Kv label="Air temp" value={airTempText(stint.airTempC, prefs)} />
        )}
      </div>
    </Panel>
  );
}

function MessagePanel({
  snapshot,
  canSend,
  onSend,
  sent,
}: Pick<EngineerViewProps, "canSend" | "onSend" | "sent"> & { snapshot: EngineerSnapshot | null }) {
  const [text, setText] = useState("");
  const enabled = snapshot?.messages.enabled ?? true;
  const trimmed = text.trim();
  const usable = enabled && canSend;
  const submit = (value: string): void => {
    const t = value.trim();
    if (!usable || t.length === 0 || t.length > ENGINEER_MESSAGE_MAX_CHARS) return;
    onSend(t);
    if (value === text) setText("");
  };
  return (
    <Panel title="Message to driver">
      <p className="en-mut">Shown on the driver&apos;s screen for 8 s</p>
      {!enabled && (
        <p className="en-warn">
          Messages to the driver are turned off in the app (Streaming page).
        </p>
      )}
      {enabled && !canSend && (
        <p className="en-warn">Open this page from the link in the app to send messages.</p>
      )}
      {enabled && snapshot !== null && !snapshot.messages.overlayOn && (
        <p className="en-warn">
          The driver&apos;s Engineer message overlay is off, so messages won&apos;t show.
        </p>
      )}
      <form
        className="en-msg"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input
          aria-label="Message to driver"
          value={text}
          maxLength={ENGINEER_MESSAGE_MAX_CHARS}
          placeholder="Box next lap, 4 tyres"
          disabled={!usable}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="en-btn" disabled={!usable || trimmed.length === 0}>
          Send
        </button>
      </form>
      <p className="en-quick">
        <span className="en-mut">Quick:</span>
        {ENGINEER_QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            className="en-link"
            disabled={!usable}
            onClick={() => submit(phrase)}
          >
            {phrase}
          </button>
        ))}
      </p>
      {sent.length > 0 && (
        <ul className="en-log" aria-label="Sent messages">
          {sent.map((m) => (
            <li key={m.key} data-state={m.state}>
              <span className="en-mut">{m.time}</span> {m.text}{" "}
              <span className="en-state">
                {m.state === "sending" ? "Sending…" : m.state === "sent" ? "Sent" : "Failed"}
              </span>
              {m.error && <span className="en-mut en-err"> {m.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function statusPill(snapshot: EngineerSnapshot | null, connection: Connection) {
  if (connection === "lost") return <span className="en-pill en-pill-off">● Offline</span>;
  if (snapshot === null) return <span className="en-pill en-pill-wait">● Connecting</span>;
  if (snapshot.status === "live") return <span className="en-pill">● Live</span>;
  return <span className="en-pill en-pill-wait">● {snapshot.notice ?? "Waiting"}</span>;
}

function fuelNote(s: EngineerSnapshot): string {
  return s.watching?.isPlayer === true
    ? "Appears once the car has run a lap"
    : "Only for the car driven on this PC";
}

function tyreNote(s: EngineerSnapshot): string {
  return s.sim === "iracing"
    ? "iRacing has sent no tyre data yet; it updates when the car pits"
    : "The sim gives no tyre data";
}

/** The Engineer screen, drawn from one snapshot. */
export function EngineerView(props: EngineerViewProps) {
  const { snapshot: s, connection, tab, onTab } = props;
  const live = s !== null && s.status === "live";
  const prefs = s?.prefs ?? { units: "metric", speedInMph: false, timeFormat: "24h" };
  const unit = s?.fuel?.unit ?? "fuel";
  const message = (
    <MessagePanel snapshot={s} canSend={props.canSend} onSend={props.onSend} sent={props.sent} />
  );

  let body: ReactNode;
  if (!live) {
    body = (
      <div className="en-grid en-grid-one">
        <Panel title="Waiting">
          <p className="en-big-note">
            {connection === "lost"
              ? "Can't reach the app. Is it running, with browser sources on?"
              : (s?.notice ?? "Connecting to the app…")}
          </p>
        </Panel>
        {message}
      </div>
    );
  } else {
    const standings =
      s.standings === null ? (
        <NoData note="No standings yet" />
      ) : (
        <StandingsTable standings={s.standings} all={tab === "timing"} />
      );
    const laps = (count: number, temps = false) =>
      s.laps === null ? (
        <NoData note="No lap history for this car yet" />
      ) : (
        <LapsTable laps={s.laps} count={count} unit={unit} prefs={prefs} temps={temps} />
      );
    const classTitle =
      tab === "timing"
        ? "Standings"
        : s.standings?.className
          ? `Class standings (${s.standings.className})`
          : "Standings";
    const fuel = (detail: boolean) => (
      <FuelPanel fuel={s.fuel} prefs={prefs} detail={detail} note={fuelNote(s)} />
    );
    const tyres = (detail: boolean) => (
      <TyresPanel tyres={s.tyres} prefs={prefs} detail={detail} note={tyreNote(s)} />
    );
    const stint = <StintPanel stint={s.stint} prefs={prefs} />;
    // Columns stack their panels, so a long table never stretches a panel beside it.
    if (tab === "race") {
      body = (
        <div className="en-grid">
          <div className="en-col en-col-main">
            <section className="en-card" aria-label={classTitle}>
              <h3>{classTitle}</h3>
              {standings}
              <h3 className="en-sub">Last laps</h3>
              {laps(5)}
            </section>
          </div>
          <div className="en-col">
            {fuel(false)}
            {stint}
          </div>
          <div className="en-col">
            {tyres(false)}
            {message}
          </div>
        </div>
      );
    } else if (tab === "fuel") {
      body = (
        <div className="en-grid en-grid-two">
          <div className="en-col en-col-main">
            {fuel(true)}
            {message}
          </div>
          <div className="en-col">
            {stint}
            <Panel title="Laps">{laps(12)}</Panel>
          </div>
        </div>
      );
    } else if (tab === "tyres") {
      body = (
        <div className="en-grid en-grid-two">
          <div className="en-col en-col-main">{tyres(true)}</div>
          <div className="en-col">
            {stint}
            {message}
          </div>
        </div>
      );
    } else {
      body = (
        <div className="en-grid en-grid-two">
          <div className="en-col en-col-main">
            <section className="en-card" aria-label={classTitle}>
              <h3>{classTitle}</h3>
              {standings}
            </section>
          </div>
          <div className="en-col">
            <Panel title="Laps">{laps(20, true)}</Panel>
            {message}
          </div>
        </div>
      );
    }
  }

  return (
    <div className="en-page">
      <header className="en-bar">
        <b className="en-title">Engineer</b>
        {statusPill(s, connection)}
        {live && s.watching !== null && (
          <span className="en-watch">
            Watching: <b>{watchingText(s.watching)}</b>
          </span>
        )}
        <nav className="en-tabs" aria-label="Views">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={t.id === tab ? "on" : undefined}
              aria-pressed={t.id === tab}
              onClick={() => onTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <span className="en-spacer" />
        {live && s.session !== null && <span className="en-session">{sessionText(s.session)}</span>}
      </header>
      <main>{body}</main>
    </div>
  );
}
