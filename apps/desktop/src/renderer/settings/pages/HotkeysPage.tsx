import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { HotkeysView } from "../../../shared/hotkeys-types";
import { useAppSettings } from "../controls/useAppSettings";
import { HotkeysForm, type CaptureKind, type HotkeysCapture } from "../hotkeys/HotkeysForm";
import { acceleratorFromEvent } from "../hotkeys/model";
import { overlayEntries } from "../overlays/model";

export function HotkeysPage() {
  const { settings: app } = useAppSettings();
  const [view, setView] = useState<HotkeysView | null>(null);
  const [all, setAll] = useState<Record<string, OverlayInstanceSettings>>({});
  const [capture, setCapture] = useState<HotkeysCapture | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [shown, setShown] = useState(() => document.visibilityState === "visible");
  const api = window.overlayApi.hotkeys;

  useEffect(() => {
    const overlaysApi = window.overlayApi.overlays;
    let alive = true;
    void api.get().then((v) => {
      if (alive) setView(v);
    });
    void overlaysApi.getAll().then((s) => {
      if (alive) setAll(s);
    });
    const offView = api.onChanged(setView);
    const offChanged = overlaysApi.onChanged((id, s) => setAll((prev) => ({ ...prev, [id]: s })));
    const offRemoved = overlaysApi.onRemoved((id) =>
      setAll((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      }),
    );
    return () => {
      alive = false;
      offView();
      offChanged();
      offRemoved();
    };
  }, [api]);

  // Main pauses hotkeys while capturing, and runs the button window while this page is shown.
  useEffect(() => {
    api.setPageState(shown, shown ? (capture?.kind ?? null) : null);
  }, [api, capture, shown]);
  useEffect(() => () => api.setPageState(false, null), [api]);

  const stopCapture = useCallback(() => {
    setCapture(null);
    setHint(null);
  }, []);

  // Leaving the window (tray, another app) ends a capture, so hotkeys never stay paused.
  useEffect(() => {
    const onVisibility = (): void => {
      const visible = document.visibilityState === "visible";
      setShown(visible);
      if (!visible) stopCapture();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", stopCapture);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", stopCapture);
    };
  }, [stopCapture]);

  useEffect(() => {
    if (capture === null) return undefined;
    const { actionId, kind } = capture;
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const result = acceleratorFromEvent(e);
      if (result.kind === "cancel") stopCapture();
      else if (result.kind === "clear") {
        void api.setBinding(actionId, { [kind]: null }).then(setView);
        stopCapture();
      } else if (result.kind === "needs-modifier") setHint("Add Ctrl, Alt or Win to this key");
      else if (result.kind === "key" && kind === "key") {
        void api.setBinding(actionId, { key: result.accelerator }).then(setView);
        stopCapture();
      }
    };
    const offButton =
      kind === "button"
        ? api.onButtonCaptured((button) => {
            void api.setBinding(actionId, { button }).then(setView);
            stopCapture();
          })
        : () => undefined;
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      offButton();
    };
  }, [api, capture, stopCapture]);

  const developer = app?.developer.enabled ?? false;
  const overlays = useMemo(
    () =>
      overlayEntries(OVERLAY_MANIFESTS, all, developer)
        .filter((e) => all[e.id] !== undefined)
        .map((e) => ({ id: e.id, title: e.title })),
    [all, developer],
  );

  if (view === null) return <p className="muted">Loading...</p>;
  return (
    <HotkeysForm
      view={view}
      overlays={overlays}
      capture={capture}
      captureHint={hint}
      onEnabled={(on) => void api.setEnabled(on).then(setView)}
      onCapture={(actionId: string, kind: CaptureKind) => {
        setHint(null);
        setCapture({ actionId, kind });
      }}
      onCancel={stopCapture}
      onClear={(actionId, kind) => void api.setBinding(actionId, { [kind]: null }).then(setView)}
      onAddOverlay={(id) => void api.addOverlay(id).then(setView)}
      onRemoveOverlay={(id) => void api.removeOverlay(id).then(setView)}
    />
  );
}
