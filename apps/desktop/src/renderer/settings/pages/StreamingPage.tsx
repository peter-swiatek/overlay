import { useEffect, useState } from "react";
import type { StreamingView } from "../../../shared/streaming-types";
import { ENGINEER_MESSAGE_OVERLAY_ID } from "@overlay/overlays/engineer";
import { StreamingForm } from "../streaming/StreamingForm";

/** Streaming (OBS): browser-source links, the server switch and the stream scenes. */
export function StreamingPage() {
  const [view, setView] = useState<StreamingView | null>(null);
  const api = window.overlayApi.streaming;

  useEffect(() => {
    let alive = true;
    void api.get().then((v) => {
      if (alive) setView(v);
    });
    const off = api.onChanged(setView);
    return () => {
      alive = false;
      off();
    };
  }, [api]);

  if (view === null) return <p className="muted">Loading...</p>;
  return (
    <StreamingForm
      view={view}
      onEnabled={(on) => void api.setEnabled(on).then(setView)}
      onPort={(port) => void api.setPort(port).then(setView)}
      onAllowLan={(on) => void api.setAllowLan(on).then(setView)}
      onAddScene={() => void api.addScene().then(setView)}
      onRenameScene={(id, name) => void api.renameScene(id, name).then(setView)}
      onRemoveScene={(id) => void api.removeScene(id).then(setView)}
      onSceneSize={(id, w, h) => void api.setSceneSize(id, w, h).then(setView)}
      onSceneFollow={(id, on) => void api.setSceneFollow(id, on).then(setView)}
      onSceneItems={(id, items) => void api.setSceneItems(id, items).then(setView)}
      onEngineerMessages={(on) => void api.setEngineerMessages(on).then(setView)}
      onEngineerOverlay={(on) =>
        // The main process pushes the new view once the overlay setting has changed.
        void window.overlayApi.overlays.update(ENGINEER_MESSAGE_OVERLAY_ID, { enabled: on })
      }
    />
  );
}
