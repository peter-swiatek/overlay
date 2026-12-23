import { useCallback, useEffect, useState } from "react";
import type { DriverTagsConfig } from "../../../shared/driver-tags-types";
import { DriverTagsForm } from "../driver-tags/DriverTagsForm";

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Driver tags: the user's tags and tagged drivers; the overlays show them. */
export function DriverTagsPage() {
  const [config, setConfig] = useState<DriverTagsConfig | null>(null);
  const api = window.overlayApi.driverTags;

  useEffect(() => {
    let alive = true;
    void api.get().then((c) => {
      if (alive) setConfig(c);
    });
    const off = api.onChanged(setConfig);
    return () => {
      alive = false;
      off();
    };
  }, [api]);
  const loadSessionDrivers = useCallback(() => api.sessionDrivers(), [api]);

  if (config === null) return <p className="muted">Loading...</p>;
  return (
    <DriverTagsForm
      config={config}
      onSaveTag={(tag) => void api.saveTag(tag).then(setConfig)}
      onRemoveTag={(id) => void api.removeTag(id).then(setConfig)}
      onSetDriver={(driver) => void api.setDriver(driver).then(setConfig)}
      onRemoveDriver={(d) => void api.removeDriver(d.sim, d.key).then(setConfig)}
      onImport={() =>
        api.importFile().then((result) => {
          if (result === null) return null;
          setConfig(result.config);
          return `Imported ${plural(result.drivers, "driver")} and ${plural(result.tags, "tag")}.`;
        })
      }
      onExport={() => api.exportFile()}
      loadSessionDrivers={loadSessionDrivers}
    />
  );
}
