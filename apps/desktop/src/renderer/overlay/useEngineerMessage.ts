import { useEffect, useState } from "react";
import type { EngineerMessage } from "@overlay/overlays/engineer";

/** The race engineer's message showing now: read on mount, then each change main pushes. */
export function useEngineerMessage(): EngineerMessage | null {
  const [message, setMessage] = useState<EngineerMessage | null>(null);
  useEffect(() => {
    const api = window.overlayApi.engineerMessage;
    let alive = true;
    // A push that arrives first wins over the slower initial read.
    let pushed = false;
    void api
      .get()
      .then((m) => {
        if (alive && !pushed) setMessage(m);
      })
      .catch(() => undefined);
    const off = api.onChanged((m) => {
      pushed = true;
      setMessage(m);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  return message;
}
