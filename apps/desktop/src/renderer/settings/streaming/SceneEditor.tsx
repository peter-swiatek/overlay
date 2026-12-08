import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type {
  ScenePlacement,
  StreamScene,
  StreamingOverlay,
} from "../../../shared/streaming-types";
import { Button } from "../controls";
import {
  RESIZE_HANDLES,
  addItem,
  canvasScale,
  moveItem,
  removeItem,
  replaceItem,
  resizeItem,
  type ResizeHandle,
} from "./model";

/** The editor canvas's largest size (CSS px). */
export const EDITOR_MAX = { width: 760, height: 428 } as const;

interface Drag {
  instanceId: string;
  handle: ResizeHandle | "move";
  startX: number;
  startY: number;
  start: ScenePlacement;
}

export interface SceneEditorProps {
  scene: StreamScene;
  overlays: readonly StreamingOverlay[];
  onSave(items: ScenePlacement[]): void;
  onCancel(): void;
}

/** "Arrange scene": drag, resize, add and remove overlays on a scaled, see-through canvas. */
export function SceneEditor({ scene, overlays, onSave, onCancel }: SceneEditorProps) {
  const [items, setItems] = useState<ScenePlacement[]>(() => scene.items.map((i) => ({ ...i })));
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const scale = canvasScale(scene, EDITOR_MAX.width, EDITOR_MAX.height);
  const titles = new Map(overlays.map((o) => [o.instanceId, o.title]));
  const addable = overlays.filter((o) => !items.some((i) => i.instanceId === o.instanceId));

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const d = drag.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / scale;
      const dy = (e.clientY - d.startY) / scale;
      const next =
        d.handle === "move"
          ? moveItem(d.start, dx, dy, scene)
          : resizeItem(d.start, d.handle, dx, dy, scene);
      setItems((prev) => replaceItem(prev, next));
    };
    const onUp = (): void => {
      drag.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [scale, scene]);

  const begin = (e: ReactPointerEvent, item: ScenePlacement, handle: Drag["handle"]): void => {
    e.preventDefault();
    e.stopPropagation();
    setSelected(item.instanceId);
    drag.current = {
      instanceId: item.instanceId,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      start: item,
    };
  };

  const nudge = (item: ScenePlacement, key: string, big: boolean): boolean => {
    const step = big ? 10 : 1;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = delta[key];
    if (!d) return false;
    setItems((prev) => replaceItem(prev, moveItem(item, d[0], d[1], scene)));
    return true;
  };

  return (
    <div className="st-editor" role="dialog" aria-label={`Arrange ${scene.name}`}>
      <div className="st-editor-bar">
        <b>Arrange {scene.name}</b>
        <span className="muted">
          {scene.width} × {scene.height}
        </span>
        <span className="st-spacer" />
        <select
          className="ctl-select"
          aria-label="Add overlay"
          value=""
          disabled={addable.length === 0}
          onChange={(e) => {
            const overlay = overlays.find((o) => o.instanceId === e.target.value);
            if (!overlay) return;
            setItems((prev) => addItem(prev, overlay, scene));
            setSelected(overlay.instanceId);
          }}
        >
          <option value="">+ Add overlay…</option>
          {addable.map((o) => (
            <option key={o.instanceId} value={o.instanceId}>
              {o.title}
            </option>
          ))}
        </select>
      </div>
      <div
        className="st-canvas st-canvas-edit"
        style={{ width: scene.width * scale, height: scene.height * scale }}
        onPointerDown={() => setSelected(null)}
      >
        {items.map((item) => {
          const title = titles.get(item.instanceId) ?? item.instanceId;
          const isSelected = selected === item.instanceId;
          return (
            <div
              key={item.instanceId}
              className="st-box"
              data-selected={isSelected}
              role="button"
              tabIndex={0}
              aria-label={`${title}, ${item.w} × ${item.h} at ${item.x}, ${item.y}`}
              style={{
                left: item.x * scale,
                top: item.y * scale,
                width: item.w * scale,
                height: item.h * scale,
              }}
              onPointerDown={(e) => begin(e, item, "move")}
              onFocus={() => setSelected(item.instanceId)}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") {
                  setItems((prev) => removeItem(prev, item.instanceId));
                  e.preventDefault();
                } else if (nudge(item, e.key, e.shiftKey)) e.preventDefault();
              }}
            >
              <span className="st-box-title">{title}</span>
              {isSelected && (
                <>
                  <span className="st-box-size">
                    {item.w} × {item.h}
                  </span>
                  <button
                    type="button"
                    className="st-box-remove"
                    aria-label={`Remove ${title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      setItems((prev) => removeItem(prev, item.instanceId));
                      setSelected(null);
                    }}
                  >
                    ×
                  </button>
                  {RESIZE_HANDLES.map((h) => (
                    <span
                      key={h}
                      className="st-handle"
                      data-handle={h}
                      onPointerDown={(e) => begin(e, item, h)}
                    />
                  ))}
                </>
              )}
            </div>
          );
        })}
        {items.length === 0 && (
          <p className="st-canvas-empty">Add overlays to the scene with “+ Add overlay”.</p>
        )}
      </div>
      <div className="st-editor-actions">
        <span className="muted">
          Drag to move, drag the corners to resize. Arrow keys nudge; Delete removes.
        </span>
        <span className="st-spacer" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={() => onSave(items)}>
          Save
        </Button>
      </div>
    </div>
  );
}
