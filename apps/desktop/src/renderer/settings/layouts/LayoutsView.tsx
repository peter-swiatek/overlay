import { useEffect, useRef, useState } from "react";
import type { SimName } from "@overlay/sim-core/types";
import {
  CAR_TYPES,
  CAR_TYPE_LABELS,
  LAYOUT_SESSION_TYPES,
  MAX_CAR_NAME,
  MAX_LAYOUT_NAME,
  SESSION_TYPE_LABELS,
  SIM_LABELS,
  defaultSeriesName,
  type LayoutMatch,
  type LayoutSeries,
  type LayoutView,
  type LayoutsState,
} from "../../../shared/layout-types";
import { Button, Segmented, Toggle } from "../controls";
import {
  addCar,
  contextLabels,
  contextSummary,
  countOn,
  hasCar,
  layoutSections,
  matchForContext,
  matchSummary,
  overlaysForGame,
  toggleIn,
  type GroupOverlay,
} from "./model";
import "./layouts.css";

export interface LayoutActions {
  activate(id: string): void;
  /** A new layout with `match` as its conditions (none when left out). */
  create(match?: Partial<LayoutMatch>): void;
  duplicate(id: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  setMatch(id: string, patch: Partial<LayoutMatch>): void;
  setAutoSwitch(on: boolean): void;
  setEnabled(id: string, instanceId: string, on: boolean): void;
  /** Shows one layout's overlays unlocked so its positions can be edited on their own. */
  editBegin(id: string): void;
  /** Ends editing: `keep` false puts the layout back as it was. */
  editEnd(keep: boolean): void;
}

type GameChoice = "any" | SimName;

const GAME_OPTIONS: { value: GameChoice; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "iracing", label: SIM_LABELS.iracing },
  { value: "lmu", label: SIM_LABELS.lmu },
];

function Chips<T extends string>({
  label,
  values,
  selected,
  labels,
  onToggle,
}: {
  label: string;
  values: readonly T[];
  selected: readonly T[];
  labels: Readonly<Record<T, string>>;
  onToggle(value: T): void;
}) {
  return (
    <div className="grp-chips" role="group" aria-label={label}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          className="grp-chip"
          aria-pressed={selected.includes(v)}
          onClick={() => onToggle(v)}
        >
          {labels[v]}
        </button>
      ))}
    </div>
  );
}

/** One condition row: the label and its hint on the left, the control on the right. */
function CondRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="lay-row">
      <div className="lay-row-label">
        {label}
        <small>{hint}</small>
      </div>
      <div className="lay-row-control">{children}</div>
    </div>
  );
}

/**
 * A list of names (car classes, cars, tracks): tags with a remove button, "Add current ..." for
 * the value the sim reports now, and a box to type one.
 */
function NameList({
  label,
  noun,
  names,
  current,
  onChange,
}: {
  label: string;
  /** "class", "car", "track": used in the button and box labels. */
  noun: string;
  names: readonly string[];
  current: string | null;
  onChange(next: string[]): void;
}) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState("");
  const commit = (): void => {
    if (draft.trim() !== "") onChange(addCar(names, draft));
    setDraft("");
    setTyping(false);
  };
  const canAddCurrent = current !== null && !hasCar(names, current);
  return (
    <div className="lay-tags" role="group" aria-label={label}>
      {names.length === 0 && <span className="lay-any">Any</span>}
      {names.map((name) => (
        <span key={name} className="lay-tag">
          {name}
          <button
            type="button"
            className="lay-tag-remove"
            aria-label={`Remove ${name}`}
            onClick={() => onChange(names.filter((n) => n !== name))}
          >
            ×
          </button>
        </span>
      ))}
      {canAddCurrent && (
        <button
          type="button"
          className="lay-link"
          title={current ?? undefined}
          onClick={() => onChange(addCar(names, current))}
        >
          + Add current {noun}
        </button>
      )}
      {typing ? (
        <input
          type="text"
          className="grp-input lay-type"
          aria-label={`${noun[0]?.toUpperCase()}${noun.slice(1)} name`}
          placeholder={`${noun[0]?.toUpperCase()}${noun.slice(1)} name as the sim shows it`}
          maxLength={MAX_CAR_NAME}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") {
              setDraft("");
              setTyping(false);
            }
          }}
        />
      ) : (
        <button type="button" className="lay-link lay-link-quiet" onClick={() => setTyping(true)}>
          Type a {noun}…
        </button>
      )}
    </div>
  );
}

/** One series tag; its name can be changed (the sim reports only a number). */
function SeriesTag({
  series,
  onRename,
  onRemove,
}: {
  series: LayoutSeries;
  onRename(name: string): void;
  onRemove(): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft !== null && draft.trim() !== "" && draft.trim() !== series.name)
      onRename(draft.trim());
    setDraft(null);
  };
  return (
    <span className="lay-tag" title={`iRacing ${defaultSeriesName(series.key).toLowerCase()}`}>
      {draft === null ? (
        <button
          type="button"
          className="lay-tag-name"
          aria-label={`Rename ${series.name}`}
          onClick={() => setDraft(series.name)}
        >
          {series.name}
        </button>
      ) : (
        <input
          type="text"
          className="lay-tag-input"
          aria-label="Series name"
          maxLength={MAX_CAR_NAME}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") setDraft(null);
          }}
        />
      )}
      <button
        type="button"
        className="lay-tag-remove"
        aria-label={`Remove ${series.name}`}
        onClick={onRemove}
      >
        ×
      </button>
    </span>
  );
}

function SeriesList({
  series,
  currentKey,
  onChange,
}: {
  series: readonly LayoutSeries[];
  currentKey: string | null;
  onChange(next: LayoutSeries[]): void;
}) {
  const canAdd = currentKey !== null && !series.some((s) => s.key === currentKey);
  return (
    <div className="lay-tags" role="group" aria-label="Series">
      {series.length === 0 && <span className="lay-any">Any</span>}
      {series.map((s) => (
        <SeriesTag
          key={s.key}
          series={s}
          onRename={(name) => onChange(series.map((x) => (x.key === s.key ? { ...x, name } : x)))}
          onRemove={() => onChange(series.filter((x) => x.key !== s.key))}
        />
      ))}
      {canAdd && (
        <button
          type="button"
          className="lay-link"
          onClick={() =>
            onChange([...series, { key: currentKey, name: defaultSeriesName(currentKey) }])
          }
        >
          + Add current series
        </button>
      )}
      {series.length === 0 && !canAdd && (
        <span className="lay-hint">Join a session in the series to add it.</span>
      )}
    </div>
  );
}

function UseWhen({
  layout,
  state,
  actions,
}: {
  layout: LayoutView;
  state: LayoutsState;
  actions: LayoutActions;
}) {
  const { match, id } = layout;
  const set = (patch: Partial<LayoutMatch>): void => actions.setMatch(id, patch);
  const ctx = state.context;
  // "Add current ..." offers only what the sim reports for this layout's game.
  const sameGame = match.game === null || ctx.sim === match.game;
  const iracing = match.game !== "lmu";
  return (
    <div className="grp-block">
      <h3 className="grp-block-title">Use this layout when</h3>
      <CondRow label="Game" hint="">
        <Segmented
          label="Game"
          value={match.game ?? "any"}
          options={GAME_OPTIONS}
          onChange={(game) => set({ game: game === "any" ? null : game })}
        />
      </CondRow>
      {iracing && (
        <CondRow
          label="Series"
          hint={match.game === null ? "iRacing only. Empty: any series" : "Empty: any series"}
        >
          <SeriesList
            series={match.series}
            currentKey={ctx.sim === "iracing" ? ctx.seriesKey : null}
            onChange={(series) => set({ series })}
          />
        </CondRow>
      )}
      <CondRow label="Session type" hint="None on: all sessions">
        <Chips
          label="Session type"
          values={LAYOUT_SESSION_TYPES}
          selected={match.sessions}
          labels={SESSION_TYPE_LABELS}
          onToggle={(s) => set({ sessions: toggleIn(match.sessions, s, LAYOUT_SESSION_TYPES) })}
        />
      </CondRow>
      {iracing && (
        <CondRow
          label="Car type"
          hint={match.game === null ? "iRacing only. None on: any car" : "None on: any car"}
        >
          <Chips
            label="Car type"
            values={CAR_TYPES}
            selected={match.carTypes}
            labels={CAR_TYPE_LABELS}
            onToggle={(t) => set({ carTypes: toggleIn(match.carTypes, t, CAR_TYPES) })}
          />
        </CondRow>
      )}
      <CondRow label="Car class" hint="Empty: any class">
        <NameList
          label="Car class"
          noun="class"
          names={match.classes}
          current={sameGame ? ctx.carClass : null}
          onChange={(classes) => set({ classes })}
        />
      </CondRow>
      <CondRow label="Specific cars" hint="Optional">
        <NameList
          label="Specific cars"
          noun="car"
          names={match.cars}
          current={sameGame ? ctx.carName : null}
          onChange={(cars) => set({ cars })}
        />
      </CondRow>
      <CondRow label="Track" hint="Optional">
        <NameList
          label="Track"
          noun="track"
          names={match.tracks}
          current={sameGame ? ctx.trackName : null}
          onChange={(tracks) => set({ tracks })}
        />
      </CondRow>
    </div>
  );
}

function LayoutOverlays({
  layout,
  overlays,
  actions,
}: {
  layout: LayoutView;
  overlays: readonly GroupOverlay[];
  actions: LayoutActions;
}) {
  const offered = overlaysForGame(overlays, layout.match.game);
  return (
    <div className="grp-block">
      <h3 className="grp-block-title">
        Overlays in this layout{" "}
        <small className="muted">
          {countOn(offered, layout.enabled)} of {offered.length} on
        </small>
      </h3>
      <div className="grp-overlays" role="group" aria-label={`Overlays in ${layout.name}`}>
        {offered.map((o) => (
          <label key={o.id} className="grp-check">
            <input
              type="checkbox"
              checked={layout.enabled[o.id] === true}
              onChange={(e) => actions.setEnabled(layout.id, o.id, e.target.checked)}
            />
            {o.title}
          </label>
        ))}
      </div>
    </div>
  );
}

function LayoutName({ layout, actions }: { layout: LayoutView; actions: LayoutActions }) {
  // Typed text as is; the stored name is trimmed when it is committed.
  const [draft, setDraft] = useState<string | null>(null);
  if (layout.isDefault) return <h3 className="grp-name">{layout.name}</h3>;
  const commit = (): void => {
    if (draft !== null && draft.trim() !== "" && draft.trim() !== layout.name) {
      actions.rename(layout.id, draft);
    }
    setDraft(null);
  };
  return (
    <input
      type="text"
      className="grp-input grp-name-input"
      aria-label="Layout name"
      maxLength={MAX_LAYOUT_NAME}
      value={draft ?? layout.name}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

/** Where the layout stands: on screen now, being edited, or not used for this session. */
function LayoutStatus({ layout, state }: { layout: LayoutView; state: LayoutsState }) {
  if (state.editingId === layout.id) {
    return (
      <p className="lay-status lay-status-edit">
        ✥ Its overlays are on screen at their saved positions, unlocked. Drag and resize them; only
        this layout changes. Done brings back the layout for the current session.
      </p>
    );
  }
  if (layout.id === state.activeId) {
    return <p className="lay-status lay-status-on">✓ On screen now</p>;
  }
  return null;
}

function LayoutCard({
  layout,
  state,
  shown,
  overlays,
  actions,
}: {
  layout: LayoutView;
  state: LayoutsState;
  /** Only the layout picked in the list is shown; the others stay rendered but hidden. */
  shown: boolean;
  overlays: readonly GroupOverlay[];
  actions: LayoutActions;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const active = layout.id === state.activeId;
  const editing = state.editingId === layout.id;
  return (
    <li className="ctl-section grp-card" data-active={active || undefined} hidden={!shown}>
      <div className="grp-head">
        <LayoutName layout={layout} actions={actions} />
        <span className="grp-actions">
          <Button
            variant={active ? "secondary" : "primary"}
            disabled={active}
            onClick={() => actions.activate(layout.id)}
          >
            Use now
          </Button>
          <Button
            disabled={editing}
            title="Show this layout's overlays and move or resize them. Only this layout changes."
            onClick={() => actions.editBegin(layout.id)}
          >
            ✥ Edit positions
          </Button>
          <Button onClick={() => actions.duplicate(layout.id)}>Duplicate</Button>
          {!layout.isDefault && (
            <button
              type="button"
              className="grp-delete"
              aria-label={`Delete ${layout.name}`}
              title="Delete layout"
              onClick={() => setConfirmingDelete(true)}
            >
              <TrashIcon />
            </button>
          )}
        </span>
      </div>
      {confirmingDelete && (
        <div className="grp-confirm">
          <span>{`Delete ${layout.name}? Its positions and overlay choices are lost.`}</span>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmingDelete(false);
              actions.remove(layout.id);
            }}
          >
            Delete
          </Button>
          <Button onClick={() => setConfirmingDelete(false)}>Cancel</Button>
        </div>
      )}
      <LayoutStatus layout={layout} state={state} />
      {layout.isDefault ? (
        <p className="muted grp-fallback">Used when no other layout matches.</p>
      ) : (
        <UseWhen layout={layout} state={state} actions={actions} />
      )}
      <LayoutOverlays layout={layout} overlays={overlays} actions={actions} />
    </li>
  );
}

/** The "+ New layout" button and its menu. */
function NewLayoutMenu({
  state,
  selected,
  actions,
}: {
  state: LayoutsState;
  selected: LayoutView | undefined;
  actions: LayoutActions;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const forNow = matchForContext(state.context);
  const pick = (act: () => void): void => {
    setOpen(false);
    act();
  };
  return (
    <div className="lay-new" ref={ref}>
      <Button variant="primary" expanded={open} onClick={() => setOpen((o) => !o)}>
        + New layout
      </Button>
      {open && (
        <div className="lay-menu" role="menu" aria-label="New layout">
          {forNow && (
            <>
              <button
                type="button"
                role="menuitem"
                className="lay-menu-hl"
                onClick={() => pick(() => actions.create(forNow))}
              >
                For the current session
                <small>{contextSummary(state.context, state.layouts)}</small>
              </button>
              <hr />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => pick(() => actions.create({ game: "iracing" }))}
          >
            New iRacing layout
            <small>Starts from the overlays on screen now</small>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => pick(() => actions.create({ game: "lmu" }))}
          >
            New Le Mans Ultimate layout
            <small>Starts from the overlays on screen now</small>
          </button>
          <button type="button" role="menuitem" onClick={() => pick(() => actions.create())}>
            New layout for any game
          </button>
          {selected && (
            <>
              <hr />
              <button
                type="button"
                role="menuitem"
                onClick={() => pick(() => actions.duplicate(selected.id))}
              >
                {`Duplicate "${selected.name}"`}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The bar shown while one layout's positions are being edited. */
export function EditBar({ state, actions }: { state: LayoutsState; actions: LayoutActions }) {
  const layout = state.layouts.find((l) => l.id === state.editingId);
  if (!layout) return null;
  return (
    <div className="lay-editbar" role="status">
      <strong>✥ Editing positions of “{layout.name}”</strong>
      <span>
        Drag and resize the overlays on screen. Only this layout changes. Automatic switching is
        paused.
      </span>
      <span className="lay-editbar-actions">
        <Button onClick={() => actions.editEnd(false)}>Cancel</Button>
        <Button variant="primary" onClick={() => actions.editEnd(true)}>
          Done
        </Button>
      </span>
    </div>
  );
}

/** The Layouts page itself, separate from the IPC hooks so it renders with a fake state. */
export function LayoutsView({
  state,
  overlays,
  actions,
}: {
  state: LayoutsState;
  /** Every overlay instance the layouts can switch on. */
  overlays: readonly GroupOverlay[];
  actions: LayoutActions;
}) {
  const now = contextLabels(state.context, state.layouts);
  const [picked, setPicked] = useState<string | null>(null);
  const preferred = picked ?? state.editingId;
  const selectedId = state.layouts.some((g) => g.id === preferred) ? preferred : state.activeId;
  const selected = state.layouts.find((l) => l.id === selectedId);
  const active = state.layouts.find((l) => l.id === state.activeId);
  const facts: [string, string][] = [["Game", now.game]];
  if (now.series !== null) facts.push(["Series", now.series]);
  facts.push(["Car", now.car]);
  if (now.carClass !== null) facts.push(["Class", now.carClass]);
  facts.push(["Session", now.session], ["Track", now.track]);
  return (
    <>
      <EditBar state={state} actions={actions} />
      <p className="muted grp-intro">
        Make as many layouts as you like. Each one remembers which overlays are on and where they
        sit; overlay settings are shared. The best-matching layout switches in automatically.
      </p>
      <section className="ctl-section grp-now" aria-label="Current session">
        <dl className="grp-now-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="grp-now-auto">
          {active && (
            <span className="lay-using">
              Using <em>{active.name}</em>
            </span>
          )}
          <label>
            <span>Switch automatically</span>
            <Toggle
              label="Switch layouts automatically"
              checked={state.autoSwitch}
              onChange={(on) => actions.setAutoSwitch(on)}
            />
          </label>
        </div>
      </section>
      <div className="grp-page">
        <aside className="grp-side">
          {layoutSections(state.layouts).map((section) => (
            <div key={section.key} className="lay-section">
              <h3 className="lay-section-title">
                {section.title} <span className="lay-count">{section.layouts.length}</span>
              </h3>
              <ul className="grp-nav" aria-label={`${section.title} layouts`}>
                {section.layouts.map((g) => {
                  const on = countOn(overlaysForGame(overlays, g.match.game), g.enabled);
                  return (
                    <li key={g.id}>
                      <button
                        type="button"
                        aria-current={g.id === selectedId ? "true" : undefined}
                        data-active={g.id === state.activeId || undefined}
                        onClick={() => setPicked(g.id)}
                      >
                        <span className="grp-nav-name">
                          <span className="grp-nav-dot" aria-hidden="true" />
                          {g.name}
                          {g.id === state.editingId ? (
                            <em className="grp-nav-now lay-nav-edit">Editing</em>
                          ) : (
                            g.id === state.activeId && <em className="grp-nav-now">Now</em>
                          )}
                        </span>
                        <small className="grp-nav-sum">{matchSummary(g)}</small>
                        <small className="grp-nav-sum">
                          {on} overlay{on === 1 ? "" : "s"}
                        </small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <NewLayoutMenu state={state} selected={selected} actions={actions} />
        </aside>
        <ul className="grp-list">
          {state.layouts.map((layout) => (
            <LayoutCard
              key={layout.id}
              layout={layout}
              state={state}
              shown={layout.id === selectedId}
              overlays={overlays}
              actions={actions}
            />
          ))}
        </ul>
      </div>
    </>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M6 2h4M2.5 4h11M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4M6.5 6.5v5M9.5 6.5v5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
