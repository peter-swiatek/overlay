import {
  CarNumberBadge,
  ClassBadge,
  FlagBadge,
  IRatingPill,
  LicencePill,
  PositionDelta,
  type FlagBadgeKind,
  type TableColumn,
} from "@overlay/ui";
import {
  formatDelta,
  formatGap,
  formatLapTime,
  formatNameDisplay,
  formatPercent,
  stackedNames,
} from "@overlay/ui/format";
import type { Decimals, DisplayPrefs, NameDisplay, NameFormat } from "@overlay/ui/types";
import type { CSSProperties, ReactNode } from "react";
import {
  DRIVER_FIELDS,
  DRIVER_FIELD_IDS,
  SHORT_LABEL,
  COMBINED_LICENCE_LABEL,
  COMBINED_SR_CHARS,
  IRATING_CHARS,
  labelChars,
  columnFloorChars,
  type DriverFieldId,
  type IRatingSize,
} from "./fields";
import { DriverTagBadge } from "./DriverTagBadge";
import type { ResolvedDriverTag } from "./driver-tags";
import { DARK_ROWS, type RowTones } from "./make-logos";
import { MakeBadge, NationalityFlag } from "./MakeBadge";
import type { DriverRow } from "./rows";
import "./driver-table.css";

export interface DriverColumnContext {
  prefs: DisplayPrefs;
  nameDisplay: NameDisplay;
  nameFormat: NameFormat;
  gapDecimals: Decimals;
  lapDecimals: Decimals;
  /**
   * runtime.combinedLicencePill: the iRating column becomes "SR/IR", one iRating pill filled in
   * the licence colour. The caller hides the separate SR column (combineLicenceFields).
   */
  combinedLicencePill: boolean;
  /** "standings": gap = gap to the class leader with formatGap; "relative": gap = relativeGapS with formatDelta. */
  gapMode: "standings" | "relative";
  /** "relative" only: show the gap as + for cars ahead and - for cars behind (Relative overlay). */
  aheadPositive?: boolean;
  /** Show the projected change in the iRating pill. Default true. */
  showIRatingChange?: boolean;
  /** iRating pill size: "auto" (content-sized, default), or a fixed "narrow" / "wide" width. */
  iRatingSize?: IRatingSize;
  /** Car number look: the angled class-colour plate (default) or the compact chip (Battle Box). */
  carNumberStyle?: "plate" | "chip";
  /** Driver cell shows the flag badge after the name (pass true while the Flag column is not shown). Default false. */
  inlineFlagBadge?: boolean;
  /** Driver cell shows PIT after the name while on pit road (pass true while the Pit lane column is not shown). Default false. */
  inlinePitBadge?: boolean;
  /** Last lap cell reads "IN PIT" (muted) while the car is on pit road. Default false. */
  pitInLastLap?: boolean;
  /** runtime.makeLogos: the user's own manufacturer logos by make id. */
  makeLogos?: Readonly<Record<string, string>>;
  /** runtime.rowTones: picks the logo variant per row. Default dark rows. */
  rowTones?: RowTones;
  /** Driver name in the muted text colour while the car is not out on track (row.outOnTrack). Default false. */
  muteOffTrackName?: boolean;
  /**
   * The driver tag badge after the name (in the name column, truncating with it): the row's tag,
   * or null for none. Absent: no badges.
   */
  driverTag?: (row: DriverRow) => ResolvedDriverTag | null;
}

const NONE = "--";

function count(value: number | null): string {
  return value === null ? NONE : String(value);
}

/** Colour by the sign of the already rounded value: gain, loss, or muted for zero. */
function deltaStyle(value: number | null): CSSProperties | undefined {
  if (value === null) return undefined;
  if (value < 0) return { color: "var(--ov-locked-gain)" };
  if (value > 0) return { color: "var(--ov-locked-loss)" };
  return { color: "var(--ov-text-muted)" };
}

function lapCell(value: number | null, decimals: Decimals, fastest = false): ReactNode {
  const text = formatLapTime(value, decimals);
  return fastest && value !== null ? (
    <span style={{ color: "var(--ov-locked-fastest)" }}>{text}</span>
  ) : (
    text
  );
}

export { columnFloorChars };

type Align = "left" | "center" | "right";

interface Layout {
  align?: Align;
  grow?: boolean;
}

/** Character counts and floors live on DRIVER_FIELDS (fields.ts); this is only the cell alignment. */
const LAYOUT: Record<DriverFieldId, Layout> = {
  position: { align: "center" },
  "overall-position": { align: "center" },
  "car-number": { align: "center" },
  make: { align: "center" },
  nationality: { align: "center" },
  "car-class": { align: "center" },
  driver: { align: "left", grow: true },
  licence: { align: "center" },
  irating: { align: "center" },
  gap: { align: "right" },
  interval: { align: "right" },
  "last-lap": { align: "right" },
  "best-lap": { align: "right" },
  "avg-lap": { align: "right" },
  "last-lap-delta": { align: "right" },
  "best-lap-delta": { align: "right" },
  lap: { align: "center" },
  "pit-lane": { align: "center" },
  "pit-stall": { align: "center" },
  "last-pitted": { align: "center" },
  "stint-lap": { align: "center" },
  "prev-stint": { align: "center" },
  "pos-change": { align: "center" },
  energy: { align: "right" },
  p2p: { align: "center" },
  flag: { align: "center" },
};

/** Extra body-cell classes: the position cell and the car number carry the class colour. */
const CELL_CLASS: Partial<Record<DriverFieldId, string>> = {
  position: "ov-cell--pos",
  "car-number": "ov-cell--pos-fade",
};

/** One TableColumn per DriverFieldId, in DRIVER_FIELD_IDS order. Callers pass them all to DataTable; FieldConfig picks and orders. */
export function driverColumns(ctx: DriverColumnContext): TableColumn<DriverRow>[] {
  const tones = ctx.rowTones ?? DARK_ROWS;
  const renderers: Record<DriverFieldId, (row: DriverRow) => ReactNode> = {
    position: (r) => count(r.position),
    "overall-position": (r) => count(r.overallPosition),
    "car-number": (r) => (
      <CarNumberBadge carNumber={r.carNumber} variant={ctx.carNumberStyle ?? "plate"} />
    ),
    make: (r) => (
      <MakeBadge make={r.make} tone={r.isFocus ? tones.own : tones.row} overrides={ctx.makeLogos} />
    ),
    nationality: (r) => <NationalityFlag code={r.nationality} />,
    "car-class": (r) =>
      r.className === null ? NONE : <ClassBadge name={r.className} colour={r.classColour} />,
    driver: (r) => {
      const muted = ctx.muteOffTrackName === true && !r.outOnTrack;
      let badge: FlagBadgeKind | null = null;
      if (ctx.inlineFlagBadge === true && r.badge !== null) badge = r.badge;
      else if (ctx.inlinePitBadge === true && r.onPitRoad) badge = "pit";
      const tag = ctx.driverTag?.(r) ?? null;
      const tagBadge = tag === null ? null : <DriverTagBadge tag={tag} />;
      if (ctx.nameDisplay === "team-over-driver") {
        const { top, bottom } = stackedNames(r.driverName, r.teamName, ctx.nameFormat);
        return (
          <>
            <span className={muted ? "ov-name-stack ov-name--off-track" : "ov-name-stack"}>
              <span className="ov-cell-text ov-name-stack__top">{top === "" ? NONE : top}</span>
              {bottom === "" ? null : (
                <span className="ov-cell-text ov-name-stack__bottom">{bottom}</span>
              )}
            </span>
            {tagBadge}
            {badge === null ? null : <FlagBadge kind={badge} />}
          </>
        );
      }
      const name = formatNameDisplay(r.driverName, r.teamName, ctx.nameDisplay, ctx.nameFormat);
      const text = name === "" ? NONE : name;
      if (badge === null && tagBadge === null && !muted) return text;
      return (
        <>
          <span className={muted ? "ov-cell-text ov-name--off-track" : "ov-cell-text"}>{text}</span>
          {tagBadge}
          {badge === null ? null : <FlagBadge kind={badge} />}
        </>
      );
    },
    licence: (r) => <LicencePill licence={r.licence} />,
    irating: (r) => (
      <IRatingPill
        iRating={r.iRating}
        licence={r.licence}
        tinted={ctx.combinedLicencePill}
        change={ctx.showIRatingChange === false ? null : r.iRatingChange}
        size={ctx.iRatingSize ?? "auto"}
      />
    ),
    gap: (r) =>
      ctx.gapMode === "relative"
        ? formatDelta(
            ctx.aheadPositive === true && r.relativeGapS !== null && r.relativeGapS !== 0
              ? -r.relativeGapS
              : r.relativeGapS,
            ctx.gapDecimals,
          )
        : formatGap(r.gapToClassLeader, ctx.gapDecimals),
    interval: (r) => formatGap(r.interval, ctx.gapDecimals),
    "last-lap": (r) =>
      ctx.pitInLastLap === true && r.onPitRoad ? (
        <span style={{ color: "var(--ov-text-muted)" }}>IN PIT</span>
      ) : (
        lapCell(r.lastLapS, ctx.lapDecimals)
      ),
    "best-lap": (r) => lapCell(r.bestLapS, ctx.lapDecimals, r.fastest),
    "avg-lap": (r) => lapCell(r.avgLapS, ctx.lapDecimals),
    "last-lap-delta": (r) => (
      <span style={deltaStyle(r.lastLapDeltaS)}>
        {formatDelta(r.lastLapDeltaS, ctx.gapDecimals)}
      </span>
    ),
    "best-lap-delta": (r) => (
      <span style={deltaStyle(r.bestLapDeltaS)}>
        {formatDelta(r.bestLapDeltaS, ctx.gapDecimals)}
      </span>
    ),
    lap: (r) => count(r.lap),
    "pit-lane": (r) => (r.onPitRoad ? "PIT" : ""),
    "pit-stall": (r) => (r.inPitStall ? "STALL" : ""),
    "last-pitted": (r) => (r.lastPitLap === null ? NONE : `L${r.lastPitLap}`),
    "stint-lap": (r) => count(r.stintLaps),
    "prev-stint": (r) => count(r.prevStintLaps),
    "pos-change": (r) => <PositionDelta delta={r.positionsGained} />,
    energy: (r) => formatPercent(r.energyFraction),
    p2p: (r) =>
      r.p2pActive ? (
        <span style={{ color: "var(--ov-accent)", fontWeight: 700 }}>{count(r.p2pCount)}</span>
      ) : (
        count(r.p2pCount)
      ),
    flag: (r) => (r.badge === null ? "" : <FlagBadge kind={r.badge} />),
  };
  const size = ctx.iRatingSize ?? "auto";
  const fixedIRating = size !== "auto";
  const minCharsFor = (id: DriverFieldId): number | undefined => {
    const floor = fixedIRating && id === "irating" ? IRATING_CHARS[size] : columnFloorChars(id);
    return ctx.combinedLicencePill && id === "irating"
      ? Math.max(
          fixedIRating ? IRATING_CHARS[size] + COMBINED_SR_CHARS : (floor ?? 0),
          labelChars(COMBINED_LICENCE_LABEL),
        )
      : floor;
  };
  return DRIVER_FIELD_IDS.map((id) => {
    const field = DRIVER_FIELDS.find((f) => f.id === id);
    const layout = LAYOUT[id];
    return {
      id,
      label: ctx.combinedLicencePill && id === "irating" ? COMBINED_LICENCE_LABEL : SHORT_LABEL[id],
      align: layout.align,
      grow: layout.grow,
      cellClassName: CELL_CLASS[id],
      chars:
        (fixedIRating && id === "irating" ? IRATING_CHARS[size] : (field?.chars ?? 6)) +
        // The combined tag also carries the safety rating ("4.99") on the licence colour.
        (ctx.combinedLicencePill && id === "irating" ? COMBINED_SR_CHARS : 0),
      minChars: minCharsFor(id),
      dropPriority: field?.dropPriority,
      defaultWidthPct: field?.defaultWidthPct ?? 8,
      render: renderers[id],
    };
  });
}

/** Row style for DataTable.rowStyle: { "--class-color": row.classColour } when known. */
export function driverRowStyle(row: DriverRow): CSSProperties | undefined {
  return row.classColour === null
    ? undefined
    : ({ "--class-color": row.classColour } as CSSProperties);
}
