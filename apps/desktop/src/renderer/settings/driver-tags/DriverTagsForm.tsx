import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { SimName } from "@overlay/sim-core/types";
import { readableTextColour } from "@overlay/overlays/driver-tags";
import {
  MAX_NOTE,
  MAX_TAG_NAME,
  SIM_LABEL,
  TAG_PALETTE,
  type DriverTag,
  type DriverTagsConfig,
  type SessionDriver,
  type TaggedDriver,
} from "../../../shared/driver-tags-types";
import { Button } from "../controls";
import {
  ALL_TAGS,
  driverGroups,
  manualDriver,
  nextTagColour,
  nextTagName,
  simsLabel,
  tagCounts,
  tagOfSessionDriver,
  taggedFromSession,
  validTagDraft,
  type DriverGroup,
} from "./model";
import { TagPreview } from "./TagPreview";
import "./driver-tags.css";

export interface DriverTagsFormProps {
  config: DriverTagsConfig;
  onSaveTag(tag: { id?: string; name: string; colour: string }): void;
  onRemoveTag(id: string): void;
  onSetDriver(driver: TaggedDriver): void;
  onRemoveDriver(driver: TaggedDriver): void;
  /** Resolves with a line to show (how much was imported), or null when cancelled. */
  onImport(): Promise<string | null>;
  onExport(): Promise<boolean>;
  loadSessionDrivers(): Promise<SessionDriver[]>;
  /** Draws the Relative preview (tests leave it out). */
  preview?: boolean;
  /** Opens the session picker at first (tests). */
  initialPicker?: boolean;
}

function chipStyle(colour: string): CSSProperties {
  return { background: colour, color: readableTextColour(colour) };
}

export function TagChip({ tag }: { tag: Pick<DriverTag, "name" | "colour"> }) {
  return (
    <span className="dt-chip" style={chipStyle(tag.colour)}>
      {tag.name}
    </span>
  );
}

interface TagDraft {
  id?: string;
  name: string;
  colour: string;
}

/** Rename, recolour or delete a tag; or name a new one. */
function TagEditor({
  draft,
  count,
  onChange,
  onSave,
  onDelete,
  onCancel,
}: {
  draft: TagDraft;
  count: number;
  onChange(draft: TagDraft): void;
  onSave(): void;
  onDelete(): void;
  onCancel(): void;
}) {
  const [confirming, setConfirming] = useState(false);
  const isNew = draft.id === undefined;
  return (
    <div className="dt-editor" role="group" aria-label={isNew ? "New tag" : `Edit ${draft.name}`}>
      <div className="dt-editor-row">
        <input
          className="dt-input dt-editor-name"
          aria-label="Tag name"
          value={draft.name}
          maxLength={MAX_TAG_NAME}
          autoFocus
          onChange={(e) => onChange({ ...draft, name: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && validTagDraft(draft.name, draft.colour)) onSave();
            if (e.key === "Escape") onCancel();
          }}
        />
        <TagChip tag={{ name: draft.name.trim() || "Tag", colour: draft.colour }} />
      </div>
      <div className="dt-swatches" role="radiogroup" aria-label="Tag colour">
        {TAG_PALETTE.map((p) => (
          <button
            key={p.colour}
            type="button"
            role="radio"
            aria-checked={draft.colour.toLowerCase() === p.colour}
            aria-label={p.label}
            title={p.label}
            className="dt-swatch"
            style={{ background: p.colour }}
            onClick={() => onChange({ ...draft, colour: p.colour })}
          />
        ))}
        <label className="dt-custom" title="Custom colour">
          <input
            type="color"
            aria-label="Custom colour"
            value={draft.colour}
            onChange={(e) => onChange({ ...draft, colour: e.currentTarget.value })}
          />
          Custom
        </label>
      </div>
      <div className="dt-editor-row">
        <Button
          variant="primary"
          disabled={!validTagDraft(draft.name, draft.colour)}
          onClick={onSave}
        >
          {isNew ? "Add tag" : "Save"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
        <span className="dt-spacer" />
        {!isNew &&
          (confirming ? (
            <>
              <span className="dt-warn">
                {count === 0
                  ? "Delete this tag?"
                  : `Delete this tag and untag ${count} driver${count === 1 ? "" : "s"}?`}
              </span>
              <Button variant="danger" onClick={onDelete}>
                Delete
              </Button>
              <Button onClick={() => setConfirming(false)}>Keep</Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Delete tag
            </Button>
          ))}
      </div>
    </div>
  );
}

/** A tag picker drawn as the tag's chip. */
function TagSelect({
  tags,
  value,
  label,
  onChange,
}: {
  tags: readonly DriverTag[];
  value: string;
  label: string;
  onChange(id: string): void;
}) {
  const tag = tags.find((t) => t.id === value);
  return (
    <select
      className="dt-tag-select"
      aria-label={label}
      value={value}
      style={tag ? chipStyle(tag.colour) : undefined}
      onChange={(e) => onChange(e.currentTarget.value)}
    >
      {tags.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
}

/** The note cell: saved on blur or Enter. */
function NoteInput({
  value,
  label,
  onSave,
}: {
  value: string;
  label: string;
  onSave(v: string): void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (): void => {
    if (draft.trim() !== value) onSave(draft.trim());
  };
  return (
    <input
      className="dt-note"
      aria-label={label}
      placeholder="Add a note"
      value={draft}
      maxLength={MAX_NOTE}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(value);
      }}
    />
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6 1.5h4l.5 1H14v1.5H2V2.5h3.5zM3.2 5h9.6l-.7 9.1a1 1 0 0 1-1 .9H4.9a1 1 0 0 1-1-.9zM6 6.5v6.5h1.2V6.5zm2.8 0v6.5H10V6.5z"
      />
    </svg>
  );
}

/** "+ Tag a driver from this session": the session's drivers, and a driver typed in by hand. */
function SessionPicker({
  config,
  load,
  onTag,
  onClose,
}: {
  config: DriverTagsConfig;
  load(): Promise<SessionDriver[]>;
  onTag(driver: TaggedDriver): void;
  onClose(): void;
}) {
  const [drivers, setDrivers] = useState<SessionDriver[] | null>(null);
  const [tagId, setTagId] = useState(config.tags[0]?.id ?? "");
  const [filter, setFilter] = useState("");
  const [sim, setSim] = useState<SimName>("iracing");
  const [name, setName] = useState("");
  const [memberId, setMemberId] = useState("");

  useEffect(() => {
    let alive = true;
    void load().then(
      (list) => {
        if (alive) setDrivers(list);
      },
      () => {
        if (alive) setDrivers([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [load]);
  useEffect(() => {
    if (!config.tags.some((t) => t.id === tagId)) setTagId(config.tags[0]?.id ?? "");
  }, [config.tags, tagId]);

  const shown = (drivers ?? []).filter(
    (d) => filter.trim() === "" || d.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const manual = manualDriver(sim, name, memberId, tagId);

  return (
    <div className="dt-picker" role="dialog" aria-label="Tag a driver from this session">
      <div className="dt-picker-head">
        <strong>Tag a driver from this session</strong>
        <span className="dt-spacer" />
        <label className="dt-inline">
          Tag as
          {config.tags.length > 0 ? (
            <TagSelect tags={config.tags} value={tagId} label="Tag as" onChange={setTagId} />
          ) : (
            <span className="muted">Add a tag first</span>
          )}
        </label>
        <Button onClick={onClose}>Done</Button>
      </div>
      {drivers === null ? (
        <p className="muted">Looking for the session...</p>
      ) : drivers.length === 0 ? (
        <p className="muted">
          No session running. Join a session in iRacing or LMU, or add a driver by name below.
        </p>
      ) : (
        <>
          <input
            className="dt-input dt-picker-filter"
            placeholder="Filter drivers"
            aria-label="Filter session drivers"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
          />
          <ul className="dt-picker-list">
            {shown.map((d) => {
              const current = tagOfSessionDriver(config, d);
              return (
                <li key={`${d.sim}:${d.key}`} className="dt-picker-item">
                  <span className="dt-num">{d.carNumber ?? "--"}</span>
                  <span className="dt-picker-name">
                    {d.name}
                    {d.isPlayer && <span className="muted"> (you)</span>}
                  </span>
                  {current && <TagChip tag={current} />}
                  <Button
                    disabled={tagId === "" || current?.id === tagId}
                    onClick={() => onTag(taggedFromSession(config, d, tagId))}
                  >
                    {current ? "Retag" : "Tag"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="dt-manual">
        <span className="muted">Add by name:</span>
        <select
          className="dt-input"
          aria-label="Sim"
          value={sim}
          onChange={(e) => setSim(e.currentTarget.value === "lmu" ? "lmu" : "iracing")}
        >
          <option value="iracing">{SIM_LABEL.iracing}</option>
          <option value="lmu">{SIM_LABEL.lmu}</option>
        </select>
        <input
          className="dt-input"
          aria-label="Driver name"
          placeholder="Driver name"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        {sim === "iracing" && (
          <input
            className="dt-input dt-member"
            aria-label="Member ID"
            placeholder="Member ID (optional)"
            inputMode="numeric"
            value={memberId}
            onChange={(e) => setMemberId(e.currentTarget.value)}
          />
        )}
        <Button
          disabled={manual === null}
          onClick={() => {
            if (manual === null) return;
            onTag(manual);
            setName("");
            setMemberId("");
          }}
        >
          Add
        </Button>
      </div>
    </div>
  );
}

/** The Driver tags page: the tags, the tagged drivers and a preview. */
export function DriverTagsForm(props: DriverTagsFormProps) {
  const { config } = props;
  const [draft, setDraft] = useState<TagDraft | null>(null);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState(ALL_TAGS);
  const [picker, setPicker] = useState(props.initialPicker ?? false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const counts = useMemo(() => tagCounts(config), [config]);
  const groups = useMemo(
    () => driverGroups(config, search, tagFilter),
    [config, search, tagFilter],
  );
  useEffect(() => {
    if (tagFilter !== ALL_TAGS && !config.tags.some((t) => t.id === tagFilter)) {
      setTagFilter(ALL_TAGS);
    }
  }, [config.tags, tagFilter]);

  const editGroup = (group: DriverGroup, patch: Partial<TaggedDriver>): void => {
    for (const m of group.members) props.onSetDriver({ ...m, ...patch });
  };
  const report = (p: Promise<string | null>): void => {
    p.then(
      (text) => setMessage(text === null ? null : { text, error: false }),
      (err: unknown) =>
        setMessage({
          text:
            err instanceof Error
              ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
              : "Import failed.",
          error: true,
        }),
    );
  };

  return (
    <div className="dt-page">
      <p className="muted dt-intro">
        Tag drivers you race with so you can spot them on track. Tags show as a coloured bar and
        badge in Relative, Leaderboard and Battle Box, and as a marker on the track maps.
      </p>

      <h3 className="dt-section">Tags</h3>
      <div className="dt-chips">
        {config.tags.map((t) => (
          <button
            key={t.id}
            type="button"
            className="dt-chip dt-chip--button"
            style={chipStyle(t.colour)}
            aria-pressed={draft?.id === t.id}
            title={`${counts.get(t.id) ?? 0} driver${counts.get(t.id) === 1 ? "" : "s"}`}
            onClick={() => setDraft({ id: t.id, name: t.name, colour: t.colour })}
          >
            {t.name}
          </button>
        ))}
        <Button
          onClick={() =>
            setDraft({ name: nextTagName(config.tags), colour: nextTagColour(config.tags) })
          }
        >
          + New tag
        </Button>
        <span className="muted dt-hint">
          Click a tag to rename it, change its colour or delete it.
        </span>
      </div>
      {draft && (
        <TagEditor
          key={draft.id ?? "new"}
          draft={draft}
          count={draft.id === undefined ? 0 : (counts.get(draft.id) ?? 0)}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => {
            props.onSaveTag({ ...draft, name: draft.name.trim() });
            setDraft(null);
          }}
          onDelete={() => {
            if (draft.id !== undefined) props.onRemoveTag(draft.id);
            setDraft(null);
          }}
        />
      )}

      <h3 className="dt-section">Tagged drivers</h3>
      <div className="dt-toolbar">
        <input
          className="dt-input dt-search"
          type="search"
          placeholder="Search drivers"
          aria-label="Search drivers"
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        <select
          className="dt-input"
          aria-label="Filter by tag"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.currentTarget.value)}
        >
          <option value={ALL_TAGS}>All tags</option>
          {config.tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="dt-spacer" />
        <Button expanded={picker} onClick={() => setPicker((p) => !p)}>
          + Tag a driver from this session
        </Button>
        <Button onClick={() => report(props.onImport())}>Import</Button>
        <Button
          onClick={() =>
            report(props.onExport().then((saved) => (saved ? "Driver tags exported." : null)))
          }
        >
          Export
        </Button>
      </div>
      {message && (
        <p className={message.error ? "dt-message dt-message--error" : "dt-message"} role="status">
          {message.text}
        </p>
      )}
      {picker && (
        <SessionPicker
          config={config}
          load={props.loadSessionDrivers}
          onTag={props.onSetDriver}
          onClose={() => setPicker(false)}
        />
      )}

      <table className="dt-table">
        <thead>
          <tr>
            <th>Driver</th>
            <th>Sim</th>
            <th>Tag</th>
            <th>Note</th>
            <th aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.id}>
              <td
                className="dt-name"
                title={g.members
                  .map((m) =>
                    m.sim === "iracing" && /^\d+$/.test(m.key) ? `Member ID ${m.key}` : m.name,
                  )
                  .join(", ")}
              >
                {g.name}
              </td>
              <td className="dt-sims">{simsLabel(g.sims)}</td>
              <td>
                <TagSelect
                  tags={config.tags}
                  value={g.tagId}
                  label={`Tag of ${g.name}`}
                  onChange={(tagId) => editGroup(g, { tagId })}
                />
              </td>
              <td>
                <NoteInput
                  value={g.note}
                  label={`Note on ${g.name}`}
                  onSave={(note) => editGroup(g, { note })}
                />
              </td>
              <td>
                <button
                  type="button"
                  className="dt-trash"
                  aria-label={`Remove ${g.name}`}
                  title="Remove"
                  onClick={() => {
                    for (const m of g.members) props.onRemoveDriver(m);
                  }}
                >
                  <TrashIcon />
                </button>
              </td>
            </tr>
          ))}
          {groups.length === 0 && (
            <tr>
              <td colSpan={5} className="muted dt-empty">
                {config.drivers.length === 0
                  ? "No tagged drivers yet. Tag someone from your current session."
                  : "No drivers match."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="dt-caption">
        iRacing drivers are matched by member ID, so a name change keeps the tag. LMU drivers are
        matched by name.
      </p>

      {props.preview !== false && (
        <>
          <h3 className="dt-section">How it looks (Relative)</h3>
          <TagPreview config={config} />
          <p className="dt-caption">
            Each overlay has a &quot;Driver tags&quot; option: bar + badge, bar only, or off. Names
            and gaps keep their car status colours.
          </p>
        </>
      )}
    </div>
  );
}
