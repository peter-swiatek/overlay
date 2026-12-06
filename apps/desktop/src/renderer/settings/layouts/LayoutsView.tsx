import { useState } from "react";
import type { SimName } from "@overlay/sim-core/types";
import {
  CAR_TYPES,
  CAR_TYPE_LABELS,
  LAYOUT_SESSION_TYPES,
  MAX_CAR_NAME,
  MAX_LAYOUT_NAME,
  SESSION_TYPE_LABELS,
  SIM_LABELS,
  type LayoutMatch,
  type LayoutView,
  type LayoutsState,
} from "../../../shared/layout-types";
import { Button, Row, Segmented, Toggle } from "../controls";
import {
  addCar,
  contextLabels,
  countOn,
  hasCar,
  matchSummary,
  overlaysForGame,
  toggleIn,
  type GroupOverlay,
} from "./model";
import "./layouts.css";

export interface LayoutActions {
  activate(id: string): void;
  create(): void;
  duplicate(id: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  setMatch(id: string, patch: Partial<LayoutMatch>): void;
  setAutoSwitch(on: boolean): void;
  setEnabled(id: string, instanceId: string, on: boolean): void;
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

function SpecificCars({
  group,
  currentCar,
  actions,
}: {
  group: LayoutView;
  currentCar: string | null;
  actions: LayoutActions;
}) {
  const [draft, setDraft] = useState("");
  const cars = group.match.cars;
  const setCars = (next: string[]): void => actions.setMatch(group.id, { cars: next });
  const addDraft = (): void => {
    if (draft.trim() === "") return;
    setCars(addCar(cars, draft));
    setDraft("");
  };
  const canAddCurrent = currentCar !== null && !hasCar(cars, currentCar);
  return (
    <details className="grp-cars">
      <summary>
        Specific cars{cars.length > 0 ? ` (${cars.length})` : ""}
        <small className="muted"> Optional. A listed car counts more than anything else.</small>
      </summary>
      {cars.length > 0 && (
        <ul className="grp-car-list" aria-label="Specific cars">
          {cars.map((car) => (
            <li key={car}>
              <span>{car}</span>
              <button
                type="button"
                className="grp-car-remove"
                aria-label={`Remove ${car}`}
                onClick={() => setCars(cars.filter((c) => c !== car))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grp-car-add">
        <input
          type="text"
          className="grp-input"
          aria-label="Car name"
          placeholder="Car name as the sim shows it"
          maxLength={MAX_CAR_NAME}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") addDraft();
          }}
        />
        <Button disabled={draft.trim() === ""} onClick={addDraft}>
          Add
        </Button>
        <Button
          disabled={!canAddCurrent}
          onClick={() => {
            if (currentCar !== null) setCars(addCar(cars, currentCar));
          }}
        >
          Add current car
        </Button>
      </div>
    </details>
  );
}

function ActiveWhen({
  group,
  currentCar,
  actions,
}: {
  group: LayoutView;
  currentCar: string | null;
  actions: LayoutActions;
}) {
  const { match, id } = group;
  const set = (patch: Partial<LayoutMatch>): void => actions.setMatch(id, patch);
  return (
    <div className="grp-block">
      <h3 className="grp-block-title">Active when</h3>
      <Row label="Game">
        <Segmented
          label="Game"
          value={match.game ?? "any"}
          options={GAME_OPTIONS}
          onChange={(game) => set({ game: game === "any" ? null : game })}
        />
      </Row>
      <Row label="Sessions" help="None on: all sessions.">
        <Chips
          label="Sessions"
          values={LAYOUT_SESSION_TYPES}
          selected={match.sessions}
          labels={SESSION_TYPE_LABELS}
          onToggle={(s) => set({ sessions: toggleIn(match.sessions, s, LAYOUT_SESSION_TYPES) })}
        />
      </Row>
      {match.game !== "lmu" && (
        <Row label="Car type" help="iRacing only. None on: any car.">
          <Chips
            label="Car type"
            values={CAR_TYPES}
            selected={match.carTypes}
            labels={CAR_TYPE_LABELS}
            onToggle={(t) => set({ carTypes: toggleIn(match.carTypes, t, CAR_TYPES) })}
          />
        </Row>
      )}
      <SpecificCars group={group} currentCar={currentCar} actions={actions} />
    </div>
  );
}

function GroupOverlays({
  group,
  overlays,
  actions,
}: {
  group: LayoutView;
  overlays: readonly GroupOverlay[];
  actions: LayoutActions;
}) {
  const offered = overlaysForGame(overlays, group.match.game);
  return (
    <div className="grp-block">
      <h3 className="grp-block-title">
        Overlays in this group{" "}
        <small className="muted">
          {countOn(offered, group.enabled)} of {offered.length} on
        </small>
      </h3>
      <div className="grp-overlays" role="group" aria-label={`Overlays in ${group.name}`}>
        {offered.map((o) => (
          <label key={o.id} className="grp-check">
            <input
              type="checkbox"
              checked={group.enabled[o.id] === true}
              onChange={(e) => actions.setEnabled(group.id, o.id, e.target.checked)}
            />
            {o.title}
          </label>
        ))}
      </div>
    </div>
  );
}

function GroupName({ group, actions }: { group: LayoutView; actions: LayoutActions }) {
  // Typed text as is; the stored name is trimmed when it is committed.
  const [draft, setDraft] = useState<string | null>(null);
  if (group.isDefault) return <h3 className="grp-name">{group.name}</h3>;
  const commit = (): void => {
    if (draft !== null && draft.trim() !== "" && draft.trim() !== group.name) {
      actions.rename(group.id, draft);
    }
    setDraft(null);
  };
  return (
    <input
      type="text"
      className="grp-input grp-name-input"
      aria-label="Group name"
      maxLength={MAX_LAYOUT_NAME}
      value={draft ?? group.name}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function GroupCard({
  group,
  active,
  shown,
  overlays,
  currentCar,
  actions,
}: {
  group: LayoutView;
  active: boolean;
  /** Only the group picked in the list is shown; the others stay rendered but hidden. */
  shown: boolean;
  overlays: readonly GroupOverlay[];
  currentCar: string | null;
  actions: LayoutActions;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <li className="ctl-section grp-card" data-active={active || undefined} hidden={!shown}>
      <div className="grp-head">
        <GroupName group={group} actions={actions} />
        {active ? (
          <span className="grp-active">Active now</span>
        ) : (
          <span className="grp-inactive">Not active</span>
        )}
        <span className="grp-actions">
          <Button
            variant={active ? "secondary" : "primary"}
            disabled={active}
            onClick={() => actions.activate(group.id)}
          >
            Activate
          </Button>
          <Button onClick={() => actions.duplicate(group.id)}>Duplicate</Button>
          {!group.isDefault && (
            <button
              type="button"
              className="grp-delete"
              aria-label={`Delete ${group.name}`}
              title="Delete group"
              onClick={() => setConfirmingDelete(true)}
            >
              <TrashIcon />
            </button>
          )}
        </span>
      </div>
      {confirmingDelete && (
        <div className="grp-confirm">
          <span>{`Delete ${group.name}? Its positions and overlay choices are lost.`}</span>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmingDelete(false);
              actions.remove(group.id);
            }}
          >
            Delete
          </Button>
          <Button onClick={() => setConfirmingDelete(false)}>Cancel</Button>
        </div>
      )}
      {group.isDefault ? (
        <p className="muted grp-fallback">Used when no other group matches.</p>
      ) : (
        <ActiveWhen group={group} currentCar={currentCar} actions={actions} />
      )}
      <GroupOverlays group={group} overlays={overlays} actions={actions} />
    </li>
  );
}

/** The Overlay groups page itself, separate from the IPC hooks so it renders with a fake state. */
export function LayoutsView({
  state,
  overlays,
  actions,
}: {
  state: LayoutsState;
  /** Every overlay instance the groups can switch on. */
  overlays: readonly GroupOverlay[];
  actions: LayoutActions;
}) {
  const now = contextLabels(state.context);
  const [picked, setPicked] = useState<string | null>(null);
  const selectedId = state.layouts.some((g) => g.id === picked) ? picked : state.activeId;
  return (
    <>
      <p className="muted grp-intro">
        Groups switch automatically by game, session and car type. Positions and which overlays are
        on are kept per group; overlay settings are shared.
      </p>
      <section className="ctl-section grp-now" aria-label="Current session">
        <h2>Current session</h2>
        <dl className="grp-now-facts">
          <div>
            <dt>Game</dt>
            <dd>{now.game}</dd>
          </div>
          <div>
            <dt>Car</dt>
            <dd>{now.car}</dd>
          </div>
          <div>
            <dt>Car type</dt>
            <dd>{now.carType}</dd>
          </div>
          <div>
            <dt>Session</dt>
            <dd>{now.session}</dd>
          </div>
        </dl>
        <label className="grp-now-auto">
          <span>
            Switch groups automatically
            <small className="muted">
              A group you pick by hand stays until the game, car or session changes.
            </small>
          </span>
          <Toggle
            label="Switch groups automatically"
            checked={state.autoSwitch}
            onChange={(on) => actions.setAutoSwitch(on)}
          />
        </label>
      </section>
      <div className="grp-page">
        <aside className="grp-side">
          <ul className="grp-nav" aria-label="Groups">
            {state.layouts.map((g) => {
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
                      {g.id === state.activeId && <em className="grp-nav-now">Now</em>}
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
          <Button onClick={actions.create}>+ New group</Button>
          <small className="muted grp-new-note">Starts as a copy of the active group.</small>
        </aside>
        <ul className="grp-list">
          {state.layouts.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              active={group.id === state.activeId}
              shown={group.id === selectedId}
              overlays={overlays}
              currentCar={state.context.carName}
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
