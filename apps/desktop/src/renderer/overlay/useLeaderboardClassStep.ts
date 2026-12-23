import { useEffect, useState } from "react";

/**
 * The step of the "Cycle Leaderboard class" hotkey (0 = the overlay's own options). Only a
 * Leaderboard window follows it (`follow`); other overlays always get 0.
 */
export function useLeaderboardClassStep(follow: boolean): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!follow) return undefined;
    const api = window.overlayApi.leaderboardClass;
    let alive = true;
    void api.get().then((s) => {
      if (alive) setStep(s);
    });
    const off = api.onChanged(setStep);
    return () => {
      alive = false;
      off();
    };
  }, [follow]);
  return follow ? step : 0;
}
