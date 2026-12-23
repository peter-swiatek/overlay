import { useEffect, useState } from "react";
import type { UpdateView } from "../../../shared/types";

/** The rail's update box: the version, a check button, and restart once an update is ready. */
export function UpdatePanel({ version }: { version: string | undefined }) {
  const [view, setView] = useState<UpdateView | null>(null);
  useEffect(() => {
    const api = window.overlayApi.updates;
    let alive = true;
    void api.get().then((v) => {
      if (alive) setView(v);
    });
    const off = api.onChanged(setView);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return (
    <UpdateBox
      version={version}
      view={view}
      onCheck={() => void window.overlayApi.updates.check().then(setView)}
      onRestart={() => void window.overlayApi.updates.restartToUpdate()}
      onPrerelease={(on) => void window.overlayApi.updates.setAllowPrerelease(on).then(setView)}
    />
  );
}

/** One line on where the update check is. */
export function updateStatusText(view: UpdateView | null): string {
  if (!view) return "";
  if (!view.enabled) return "Updates are off in local builds";
  const s = view.state;
  switch (s.kind) {
    case "idle":
      return "Checks every 6 hours";
    case "checking":
      return "Checking...";
    case "up-to-date":
      return "You're up to date";
    case "available":
      return `Downloading v${s.version}...`;
    case "downloaded":
      return `v${s.version} is ready to install`;
    case "error":
      return "Update check failed";
  }
}

export function UpdateBox({
  version,
  view,
  onCheck,
  onRestart,
  onPrerelease,
}: {
  version: string | undefined;
  view: UpdateView | null;
  onCheck(): void;
  onRestart(): void;
  onPrerelease(on: boolean): void;
}) {
  const kind = view?.state.kind ?? "idle";
  const busy = kind === "checking" || kind === "available";
  const ready = kind === "downloaded";
  return (
    <div className="rail-update" data-state={kind}>
      <div className="rail-update-head">
        <span className="rail-update-version">Version {version ?? "..."}</span>
        {ready && <span className="rail-update-dot" aria-hidden="true" />}
      </div>
      <small className="rail-update-status" role="status">
        {updateStatusText(view)}
      </small>
      {ready ? (
        <button type="button" className="rail-update-btn" data-primary="" onClick={onRestart}>
          Restart to update
        </button>
      ) : (
        <button
          type="button"
          className="rail-update-btn"
          disabled={!view?.enabled || busy}
          onClick={onCheck}
        >
          {busy ? "Checking..." : "Check for updates"}
        </button>
      )}
      {view?.enabled && (
        <label className="rail-update-pre">
          <input
            type="checkbox"
            checked={view.allowPrerelease}
            onChange={(e) => onPrerelease(e.target.checked)}
          />
          Include test builds
        </label>
      )}
    </div>
  );
}
