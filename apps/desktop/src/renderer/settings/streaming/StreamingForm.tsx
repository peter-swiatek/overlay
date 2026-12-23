import { useEffect, useState } from "react";
import {
  ENGINEER_PATH,
  scenePath,
  serverUrl,
  type ResolvedPlacement,
  type ScenePlacement,
  type StreamScene,
  type StreamingView,
} from "../../../shared/streaming-types";
import { Button, Toggle } from "../controls";
import { SceneEditor } from "./SceneEditor";
import {
  LOCAL_HOST,
  canvasScale,
  linkPort,
  overlayUrl,
  parsePortDraft,
  parseSizeDraft,
  singleOverlayRows,
  statusLine,
} from "./model";
import "./streaming.css";

/** The scene preview's largest size (CSS px). */
const PREVIEW_MAX = { width: 384, height: 216 } as const;

export interface StreamingFormProps {
  view: StreamingView;
  onEnabled(on: boolean): void;
  onPort(port: number): void;
  onAllowLan(on: boolean): void;
  onAddScene(): void;
  onRenameScene(id: string, name: string): void;
  onRemoveScene(id: string): void;
  onSceneSize(id: string, width: number, height: number): void;
  onSceneFollow(id: string, on: boolean): void;
  onSceneItems(id: string, items: ScenePlacement[]): void;
  /** The Engineer page's messages to the driver on or off. */
  onEngineerMessages(on: boolean): void;
  /** The Engineer message overlay on or off. */
  onEngineerOverlay(on: boolean): void;
  /** Puts text on the clipboard; tests pass their own. */
  copy?(text: string): Promise<void>;
  /** The scene being arranged (tests open the editor with it). */
  initialEditing?: string | null;
  /** Show every overlay in the table at first. */
  initialShowAll?: boolean;
}

function defaultCopy(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}

/** A read-only link with a Copy button. */
function UrlField({
  url,
  label,
  copy,
}: {
  url: string;
  label: string;
  copy(text: string): Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="st-url-field">
      <input
        className="st-url"
        readOnly
        value={url}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        onClick={() =>
          void copy(url).then(
            () => setCopied(true),
            () => undefined,
          )
        }
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </span>
  );
}

/** A number field that reports on Enter or when it loses focus. */
function DraftInput({
  value,
  label,
  className,
  onCommit,
}: {
  value: number;
  label: string;
  className: string;
  onCommit(text: string): void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      className={`st-input ${className}`}
      inputMode="numeric"
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onCommit(draft);
        if (e.key === "Escape") setDraft(String(value));
      }}
    />
  );
}

function ScenePreview({
  scene,
  items,
  titles,
}: {
  scene: StreamScene;
  items: readonly ResolvedPlacement[];
  titles: ReadonlyMap<string, string>;
}) {
  const scale = canvasScale(scene, PREVIEW_MAX.width, PREVIEW_MAX.height);
  return (
    <div
      className="st-canvas"
      style={{ width: scene.width * scale, height: scene.height * scale }}
      aria-label={`${scene.name} preview`}
      role="img"
    >
      {items.map((item) => (
        <div
          key={item.instanceId}
          className="st-box st-box-preview"
          style={{
            left: item.x * scale,
            top: item.y * scale,
            width: item.w * scale,
            height: item.h * scale,
          }}
        >
          <span className="st-box-title">{titles.get(item.instanceId) ?? item.instanceId}</span>
        </div>
      ))}
      {items.length === 0 && (
        <p className="st-canvas-empty">
          {scene.followLayout
            ? "No overlays on screen"
            : "Empty: arrange the scene to add overlays"}
        </p>
      )}
    </div>
  );
}

function SceneCard(
  props: StreamingFormProps & {
    scene: StreamScene;
    port: number;
    titles: ReadonlyMap<string, string>;
    isLast: boolean;
    canRemove: boolean;
    copy(text: string): Promise<void>;
    onArrange(): void;
  },
) {
  const { scene, view, port, titles, isLast, canRemove, copy } = props;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(scene.name);
  const url = serverUrl(LOCAL_HOST, port, scenePath(scene.id));
  const finishRename = (): void => {
    setRenaming(false);
    if (name.trim() !== "" && name !== scene.name) props.onRenameScene(scene.id, name);
    else setName(scene.name);
  };
  return (
    <div className="st-card" role="group" aria-label={scene.name}>
      <ScenePreview scene={scene} items={view.previews[scene.id] ?? []} titles={titles} />
      <div className="st-card-body">
        <div className="st-card-head">
          {renaming ? (
            <input
              className="st-input st-name"
              aria-label="Scene name"
              value={name}
              maxLength={40}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={finishRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") finishRename();
                if (e.key === "Escape") {
                  setName(scene.name);
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <b>{scene.name}</b>
          )}{" "}
          <span className="muted st-size-label">
            {scene.width} × {scene.height}
          </span>
          <span className="st-spacer" />
          {!renaming && (
            <button type="button" className="st-link" onClick={() => setRenaming(true)}>
              Rename
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              className="st-link st-danger"
              onClick={() => props.onRemoveScene(scene.id)}
            >
              Delete
            </button>
          )}
        </div>
        <p className="muted st-card-help">
          {scene.followLayout
            ? "Shows the overlays of the layout you're driving with, where they are on your main screen. It changes when your layout does."
            : "One Browser Source with every overlay placed for the stream. Arrange it here; it's separate from your in-sim layouts."}
        </p>
        <UrlField url={url} label={`${scene.name} link`} copy={copy} />
        <div className="st-card-actions">
          <Button variant="primary" disabled={scene.followLayout} onClick={props.onArrange}>
            Arrange scene
          </Button>
          {isLast && <Button onClick={props.onAddScene}>+ New scene</Button>}
          <span className="st-size-fields">
            Size
            <DraftInput
              value={scene.width}
              label="Scene width"
              className="st-size"
              onCommit={(text) => {
                const w = parseSizeDraft(text);
                if (w !== null && w !== scene.width) props.onSceneSize(scene.id, w, scene.height);
              }}
            />
            ×
            <DraftInput
              value={scene.height}
              label="Scene height"
              className="st-size"
              onCommit={(text) => {
                const h = parseSizeDraft(text);
                if (h !== null && h !== scene.height) props.onSceneSize(scene.id, scene.width, h);
              }}
            />
          </span>
        </div>
        <label className="st-follow">
          Follow my in-sim layout instead
          <Toggle
            label="Follow my in-sim layout instead"
            checked={scene.followLayout}
            onChange={(on) => props.onSceneFollow(scene.id, on)}
          />
        </label>
      </div>
    </div>
  );
}

/** The Engineer screen: its links, the network hint and the message switches. */
function EngineerSection({
  view,
  port,
  copy,
  onAllowLan,
  onEngineerMessages,
  onEngineerOverlay,
}: {
  view: StreamingView;
  port: number;
  copy(text: string): Promise<void>;
  onAllowLan(on: boolean): void;
  onEngineerMessages(on: boolean): void;
  onEngineerOverlay(on: boolean): void;
}) {
  const { config } = view;
  return (
    <div className="st-engineer">
      <p className="muted st-card-help">
        A live dashboard for your race engineer or a teammate, in any browser: class standings, last
        laps, fuel, tyres and your stint. It only shows what the sim gives. It can send you short
        messages, shown on your screen for 8 seconds.
      </p>
      {!config.enabled && (
        <p className="st-hint">Turn on browser sources above to open the Engineer screen.</p>
      )}
      <div className="st-engineer-links">
        <span className="muted">On this PC:</span>
        <UrlField
          url={serverUrl(LOCAL_HOST, port, ENGINEER_PATH)}
          label="Engineer link"
          copy={copy}
        />
      </div>
      {config.allowLan ? (
        view.lanAddresses.length > 0 && (
          <div className="st-engineer-links">
            <span className="muted">On another PC, tablet or phone on your network:</span>
            {view.lanAddresses.map((address) => (
              <UrlField
                key={address}
                url={serverUrl(address, port, ENGINEER_PATH)}
                label={`Engineer network link ${address}`}
                copy={copy}
              />
            ))}
          </div>
        )
      ) : (
        <p className="st-hint">
          Your engineer is usually on another PC or a tablet. Turn on &quot;Allow other PCs on my
          network&quot; to get a link that works there.{" "}
          <Button onClick={() => onAllowLan(true)}>Allow other PCs</Button>
        </p>
      )}
      <label className="st-follow">
        Messages from the engineer
        <Toggle
          label="Messages from the engineer"
          checked={config.engineerMessages}
          onChange={onEngineerMessages}
        />
      </label>
      {config.engineerMessages && (
        <label className="st-follow">
          Show messages on my screen (Engineer message overlay)
          <Toggle
            label="Show messages on my screen"
            checked={view.engineerOverlayOn}
            onChange={onEngineerOverlay}
          />
        </label>
      )}
      <p className="muted st-card-help">
        Messages show top centre. Move the Engineer message overlay in edit mode like any other
        overlay; it stays invisible while there is no message. Only the Engineer page opened from
        this app can send them, and the link changes each time the app starts.
      </p>
    </div>
  );
}

/** The Streaming page itself, separate from the IPC so it renders with a fake view. */
export function StreamingForm(props: StreamingFormProps) {
  const { view, onEnabled, onPort, onAllowLan } = props;
  const { config, status } = view;
  const copy = props.copy ?? defaultCopy;
  const [portError, setPortError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(props.initialEditing ?? null);
  const [showAll, setShowAll] = useState(props.initialShowAll ?? false);
  const port = linkPort(view);
  const line = statusLine(status);
  const titles = new Map(view.overlays.map((o) => [o.instanceId, o.title]));
  const first = config.scenes[0];
  const firstIds = first ? (view.previews[first.id] ?? []).map((i) => i.instanceId) : [];
  const { rows, filtered } = singleOverlayRows(view.overlays, firstIds, showAll);
  const editingScene = config.scenes.find((s) => s.id === editing);

  return (
    <div className="st-page">
      <p className="muted st-intro">
        Add overlays to OBS or any streaming app as a Browser Source. They update live from the sim,
        with a transparent background, and don't have to match what you see in the sim.
      </p>
      <div className="st-server">
        <label className="st-inline">
          Browser sources on
          <Toggle label="Browser sources on" checked={config.enabled} onChange={onEnabled} />
        </label>
        <label className="st-inline">
          Port
          <DraftInput
            value={config.port}
            label="Port"
            className="st-port"
            onCommit={(text) => {
              const parsed = parsePortDraft(text);
              if (!parsed.ok) {
                setPortError(parsed.error);
                return;
              }
              setPortError(null);
              if (parsed.port !== config.port) onPort(parsed.port);
            }}
          />
        </label>
        <span className="st-status" data-tone={line.tone} role="status">
          {line.tone !== "idle" && <span aria-hidden="true">● </span>}
          {line.text}
        </span>
        <label className="st-inline">
          Allow other PCs on my network
          <Toggle
            label="Allow other PCs on my network"
            checked={config.allowLan}
            onChange={onAllowLan}
          />
        </label>
      </div>
      {portError && <p className="st-error">{portError}</p>}
      {config.allowLan && (
        <div className="st-lan">
          {view.lanAddresses.length === 0 ? (
            <span className="muted">No network address found. Is this PC connected?</span>
          ) : (
            <>
              <span className="muted">
                On another PC, use this PC's address instead of localhost:
              </span>
              {view.lanAddresses.map((address) => (
                <UrlField
                  key={address}
                  url={serverUrl(address, port)}
                  label={`Network link ${address}`}
                  copy={copy}
                />
              ))}
            </>
          )}
        </div>
      )}

      <h3 className="st-section">Engineer screen</h3>
      <EngineerSection
        view={view}
        port={port}
        copy={copy}
        onAllowLan={onAllowLan}
        onEngineerMessages={props.onEngineerMessages}
        onEngineerOverlay={props.onEngineerOverlay}
      />

      <h3 className="st-section">Whole scene</h3>
      {editingScene ? (
        <SceneEditor
          scene={editingScene}
          overlays={view.overlays}
          onCancel={() => setEditing(null)}
          onSave={(items) => {
            props.onSceneItems(editingScene.id, items);
            setEditing(null);
          }}
        />
      ) : (
        config.scenes.map((scene, i) => (
          <SceneCard
            key={scene.id}
            {...props}
            scene={scene}
            port={port}
            titles={titles}
            isLast={i === config.scenes.length - 1}
            canRemove={config.scenes.length > 1}
            copy={copy}
            onArrange={() => setEditing(scene.id)}
          />
        ))
      )}

      <h3 className="st-section">Single overlays</h3>
      <table className="st-table">
        <tbody>
          {rows.map((o) => (
            <tr key={o.instanceId}>
              <td className="st-col-name">{o.title}</td>
              <td className="st-col-url">
                <UrlField
                  url={overlayUrl(port, o.instanceId)}
                  label={`${o.title} link`}
                  copy={copy}
                />
              </td>
              <td className="st-col-size muted">
                {o.width} × {o.height}
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={3} className="st-table-foot">
              {filtered ? (
                <>
                  <span className="muted">
                    Every overlay has a link. Showing the {rows.length} on your{" "}
                    {first?.name.toLowerCase() ?? "scene"}.{" "}
                  </span>
                  <Button onClick={() => setShowAll(true)}>Show all {view.overlays.length}</Button>
                </>
              ) : showAll && firstIds.length > 0 ? (
                <Button onClick={() => setShowAll(false)}>Show only the scene's overlays</Button>
              ) : (
                <span className="muted">Every overlay has a link.</span>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="st-note">
        In OBS: Sources → + → Browser, paste the link, and set the width and height shown. Overlays
        use your theme and each overlay's own settings. Twitch Chat and the Webview aren't offered
        here, since OBS has its own.
      </p>
    </div>
  );
}
