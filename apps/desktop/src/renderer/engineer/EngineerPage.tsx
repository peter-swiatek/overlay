import { useCallback, useEffect, useRef, useState } from "react";
import type { EngineerSnapshot } from "@overlay/overlays/engineer";
import { followSnapshots, sendMessage, type Connection } from "./client";
import { EngineerView, TABS, type EngineerTab, type SentMessage } from "./EngineerView";

/** Messages kept in the page's log. */
export const SENT_LOG_MAX = 6;
/** No snapshot for this long: the page says it lost the app. */
const STALE_MS = 5000;
const TAB_KEY = "engineer.tab";

function storedTab(): EngineerTab {
  try {
    const value = localStorage.getItem(TAB_KEY);
    return TABS.some((t) => t.id === value) ? (value as EngineerTab) : "race";
  } catch {
    return "race";
  }
}

/** Local time of a sent message, in the app's 24 h or 12 h format. */
function clock(date: Date, twelveHour: boolean): string {
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: twelveHour,
  });
}

/** The live Engineer page: follows the app's snapshot stream and sends messages to the driver. */
export function EngineerPage({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<EngineerSnapshot | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [tab, setTab] = useState<EngineerTab>(storedTab);
  const [sent, setSent] = useState<SentMessage[]>([]);
  const lastEvent = useRef(Date.now());
  const nextKey = useRef(1);

  useEffect(
    () =>
      followSnapshots((next) => {
        lastEvent.current = Date.now();
        setSnapshot(next);
        setConnection("open");
      }, setConnection),
    [],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      if (Date.now() - lastEvent.current > STALE_MS) setConnection("lost");
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.title = snapshot?.watching?.driverName
      ? `Engineer · ${snapshot.watching.driverName}`
      : "Engineer";
  }, [snapshot?.watching?.driverName]);

  const onTab = useCallback((next: EngineerTab) => {
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // Not remembered; fine.
    }
  }, []);

  const twelveHour = snapshot?.prefs.timeFormat === "12h";
  const onSend = useCallback(
    (text: string) => {
      const key = nextKey.current++;
      const entry: SentMessage = {
        key,
        text,
        state: "sending",
        time: clock(new Date(), twelveHour),
      };
      setSent((list) => [entry, ...list].slice(0, SENT_LOG_MAX));
      void sendMessage(text, token).then((result) =>
        setSent((list) =>
          list.map((m) =>
            m.key !== key
              ? m
              : result.ok
                ? { ...m, state: "sent" }
                : { ...m, state: "failed", error: result.error },
          ),
        ),
      );
    },
    [token, twelveHour],
  );

  return (
    <EngineerView
      snapshot={snapshot}
      connection={connection}
      tab={tab}
      onTab={onTab}
      canSend={token !== ""}
      onSend={onSend}
      sent={sent}
    />
  );
}
