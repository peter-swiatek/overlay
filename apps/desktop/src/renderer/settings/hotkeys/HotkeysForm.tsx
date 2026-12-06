import { useState } from "react";
import {
  toggleOverlayAction,
  type HotkeyBinding,
  type HotkeysView,
} from "../../../shared/hotkeys-types";
import { Button, Section, Toggle } from "../controls";
import {
  ACTION_INFO,
  OTHER_GROUP,
  OVERLAY_GROUP,
  actionLabel,
  findConflicts,
  formatAccelerator,
  formatButton,
  type Conflict,
} from "./model";
import "./hotkeys.css";

export type CaptureKind = "key" | "button";

export interface HotkeysCapture {
  actionId: string;
  kind: CaptureKind;
}

export interface HotkeysFormProps {
  view: HotkeysView;
  /** Overlay instances that can get a "show / hide" row, with their titles. */
  overlays: { id: string; title: string }[];
  capture: HotkeysCapture | null;
  /** A note shown under the cell being captured ("Add Ctrl, Alt or Win"). */
  captureHint?: string | null;
  onEnabled(on: boolean): void;
  onCapture(actionId: string, kind: CaptureKind): void;
  onCancel(): void;
  onClear(actionId: string, kind: CaptureKind): void;
  onAddOverlay(instanceId: string): void;
  onRemoveOverlay(instanceId: string): void;
}

const FAILED_TEXT = "Couldn't register, another app may be using it";

/** The Hotkeys page itself, separate from the IPC hooks so it renders with a fake view. */
export function HotkeysForm(props: HotkeysFormProps) {
  const { view, overlays, onEnabled, onAddOverlay } = props;
  const { config, devices } = view;
  const [adding, setAdding] = useState(false);
  const titles: Record<string, string> = {};
  for (const o of overlays) titles[o.id] = o.title;
  const toggleIds = config.overlayToggles.map(toggleOverlayAction);
  const order = [...OVERLAY_GROUP, ...toggleIds, ...OTHER_GROUP];
  const conflicts = findConflicts(config.bindings, order);
  const addable = overlays.filter((o) => !config.overlayToggles.includes(o.id));

  const row = (actionId: string, label: string, help?: string, removable?: string) => (
    <ActionRow
      key={actionId}
      {...props}
      actionId={actionId}
      label={label}
      help={help}
      binding={config.bindings[actionId]}
      conflict={conflicts[actionId]}
      conflictLabel={(id) => actionLabel(id, titles)}
      failed={view.failedKeys.includes(actionId)}
      removable={removable}
    />
  );

  return (
    <div className="hk-page">
      <p className="muted hk-intro">
        Bind keyboard keys or wheel and button-box buttons to actions. They work while the sim has
        focus. Click a binding, then press the key or button. Each action can have one keyboard and
        one wheel binding.
      </p>
      <div className="hk-status">
        <label className="hk-enabled">
          Hotkeys enabled
          <Toggle label="Hotkeys enabled" checked={config.enabled} onChange={onEnabled} />
        </label>
        <span className="muted hk-devices">
          {devices.length === 0 ? (
            "No wheel or button box detected yet. Press a button on it to wake it up."
          ) : (
            <>
              Wheel and button boxes:{" "}
              {devices.map((d, i) => (
                <span key={d.id}>
                  {i > 0 && ", "}
                  <b>{d.name}</b>
                </span>
              ))}{" "}
              detected
            </>
          )}
        </span>
      </div>

      <Section title="Overlays">
        {OVERLAY_GROUP.map((id) => row(id, ACTION_INFO[id].label, ACTION_INFO[id].help))}
      </Section>

      <Section title="Show / hide one overlay">
        {config.overlayToggles.map((id) =>
          row(toggleOverlayAction(id), titles[id] ?? id, undefined, id),
        )}
        <div className="hk-add">
          {adding ? (
            <>
              <select
                className="ctl-select"
                aria-label="Overlay to add"
                value=""
                onChange={(e) => {
                  if (e.target.value === "") return;
                  onAddOverlay(e.target.value);
                  setAdding(false);
                }}
              >
                <option value="">Choose an overlay…</option>
                {addable.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
            </>
          ) : (
            <Button
              variant="primary"
              disabled={addable.length === 0}
              onClick={() => setAdding(true)}
            >
              + Add overlay
            </Button>
          )}
        </div>
      </Section>

      <Section title="Other">
        {OTHER_GROUP.map((id) => row(id, ACTION_INFO[id].label, ACTION_INFO[id].help))}
      </Section>

      <p className="hk-note">
        Ctrl + Shift + F10 stays the default for lock / unlock. Hotkeys are shared by every layout.
        A wheel or button box shows up after its first button press.
      </p>
    </div>
  );
}

function ActionRow(
  props: HotkeysFormProps & {
    actionId: string;
    label: string;
    help?: string;
    binding: HotkeyBinding | undefined;
    conflict: Conflict | undefined;
    conflictLabel(actionId: string): string;
    failed: boolean;
    /** The overlay instance id of a removable "show / hide one overlay" row. */
    removable?: string;
  },
) {
  const { actionId, label, help, binding, conflict, capture, onCancel, removable } = props;
  const capturingHere = capture?.actionId === actionId;
  const cell = (kind: CaptureKind) => {
    const other = kind === "key" ? conflict?.key : conflict?.button;
    return (
      <div className="hk-cell-wrap">
        <BindingCell {...props} kind={kind} />
        {capturingHere && capture?.kind === kind && props.captureHint && (
          <div className="hk-hint">{props.captureHint}</div>
        )}
        {other !== undefined && (
          <div className="hk-warn">⚠ Also used by "{props.conflictLabel(other)}"</div>
        )}
        {kind === "key" && props.failed && binding?.key !== undefined && (
          <div className="hk-warn">{FAILED_TEXT}</div>
        )}
      </div>
    );
  };
  return (
    <div className="hk-row" role="group" aria-label={label}>
      <div className="hk-label">
        <span>{label}</span>
        {help && <small className="muted">{help}</small>}
      </div>
      {cell("key")}
      {cell("button")}
      <div className="hk-extra">
        {capturingHere ? (
          <Button onClick={onCancel}>Cancel</Button>
        ) : removable !== undefined ? (
          <button
            type="button"
            className="hk-remove"
            aria-label={`Remove ${label}`}
            title="Remove"
            onClick={() => props.onRemoveOverlay(removable)}
          >
            <TrashIcon />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function BindingCell(props: {
  actionId: string;
  label: string;
  kind: CaptureKind;
  binding: HotkeyBinding | undefined;
  capture: HotkeysCapture | null;
  onCapture(actionId: string, kind: CaptureKind): void;
  onClear(actionId: string, kind: CaptureKind): void;
}) {
  const { actionId, label, kind, binding, capture, onCapture, onClear } = props;
  const noun = kind === "key" ? "key" : "wheel button";
  if (capture?.actionId === actionId && capture.kind === kind) {
    return (
      <button type="button" className="hk-cell" data-state="capturing" aria-live="polite">
        {kind === "key" ? "Press keys…" : "Press a wheel button…"}
      </button>
    );
  }
  const text =
    kind === "key"
      ? binding?.key !== undefined
        ? formatAccelerator(binding.key)
        : null
      : binding?.button !== undefined
        ? formatButton(binding.button)
        : null;
  if (text === null) {
    return (
      <button
        type="button"
        className="hk-cell"
        data-state="empty"
        aria-label={`Set ${noun} for ${label}`}
        onClick={() => onCapture(actionId, kind)}
      >
        {kind === "key" ? "+ Key" : "+ Wheel button"}
      </button>
    );
  }
  return (
    <span className="hk-bound">
      <button
        type="button"
        className="hk-cell"
        data-state="bound"
        aria-label={`Change ${noun} for ${label}: ${text}`}
        onClick={() => onCapture(actionId, kind)}
      >
        <span className="hk-icon" aria-hidden="true">
          {kind === "key" ? "⌨" : "🎮"}
        </span>
        {text}
      </button>
      <button
        type="button"
        className="hk-clear"
        aria-label={`Clear ${noun} for ${label}`}
        title="Clear"
        onClick={() => onClear(actionId, kind)}
      >
        ×
      </button>
    </span>
  );
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M6 1h4a1 1 0 0 1 1 1v1h3v1.5H2V3h3V2a1 1 0 0 1 1-1Zm1 2h2v-.5H7V3ZM3.5 6h9l-.7 8.1A1 1 0 0 1 10.8 15H5.2a1 1 0 0 1-1-.9L3.5 6Z" />
    </svg>
  );
}
