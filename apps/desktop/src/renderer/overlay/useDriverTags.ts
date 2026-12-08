import { useEffect, useState } from "react";
import { EMPTY_DRIVER_TAG_MAP, type DriverTagMap } from "@overlay/overlays/driver-tags";

/** The driver tag lookup from main (Driver tags page); follows changes. */
export function useDriverTags(): DriverTagMap {
  const [map, setMap] = useState<DriverTagMap>(EMPTY_DRIVER_TAG_MAP);
  useEffect(() => {
    const api = window.overlayApi.driverTags;
    let pushed = false;
    let cancelled = false;
    api
      .getMap()
      .then((initial) => {
        if (!cancelled && !pushed) setMap(initial);
      })
      .catch((err: unknown) => console.error("Could not load the driver tags", err));
    const off = api.onMapChanged((next) => {
      pushed = true;
      setMap(next);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);
  return map;
}
