import { useMemo, useRef } from "react";
import { CarCount, DataTable, type TableSection } from "@overlay/ui";
import type { OverlayProps } from "../module";
import { useOverlayRuntime } from "../runtime";
import { optionBoolean, optionNumber, optionStrings } from "../settings";
import {
  combineLicenceFields,
  driverColumns,
  fieldsForSim,
  driverRowStyle,
  infoItems,
  InfoStrip,
  readDriverTagsMode,
  readTableOptions,
  useDriverTagLookup,
  TAGGED_ROW,
  withTagColour,
  type DriverRow,
} from "../shared";
import { fitColumnsFor } from "../shared/table-fit";
import { ChProbe, useFittedFields } from "../shared/useFittedFields";
import "./leaderboard.css";
import { leaderboardManifest } from "./manifest";
import { leaderboardView, reuseView, type LeaderboardView } from "./view";

const AFTER_GAP = "ov-lb-after-gap";
/** Rows of cars not out on track (pit road, pit stall, garage, disconnected): name muted, row text dimmed. */
const OFF_TRACK = "ov-lb-off-track";

function sofText(sof: number): string {
  return sof >= 1000 ? `SoF ${(sof / 1000).toFixed(1)}k` : `SoF ${Math.round(sof)}`;
}

export function LeaderboardOverlay({ settings }: OverlayProps) {
  const {
    useTelemetry,
    prefs,
    livePositions,
    combinedLicencePill,
    makeLogos,
    rowTones,
    leaderboardClassStep,
  } = useOverlayRuntime();
  const table = readTableOptions(settings);
  const showAll = optionBoolean(settings, "show-all");
  const iRatingChange = optionBoolean(settings, "irating-change");
  const around = optionNumber(settings, "around");
  const topMyClass = optionNumber(settings, "top-my-class");
  const topOtherClasses = optionNumber(settings, "top-other-classes");
  const sessionHeader = optionBoolean(settings, "session-header");
  const rowLabels = optionBoolean(settings, "row-labels");
  const showDqLimit = optionBoolean(settings, "show-dq-limit");
  const headerIds = optionStrings(settings, "header-fields");
  const tagsMode = readDriverTagsMode(settings);

  const previous = useRef<LeaderboardView | null>(null);
  const { view, header, sim, soloRacing, race } = useTelemetry((frame) => {
    const next = reuseView(
      previous.current,
      leaderboardView(frame, {
        showAll,
        around,
        topMyClass,
        topOtherClasses,
        livePositions,
        classStep: leaderboardClassStep ?? 0,
        gapDecimals: table.gapDecimals,
        lapDecimals: table.lapDecimals,
      }),
    );
    previous.current = next;
    const infoContext = {
      prefs,
      sessionDisplay: table.sessionDisplay,
      showDqLimit,
      lapDecimals: table.lapDecimals,
      now: new Date(),
    };
    return {
      view: next,
      sim: frame?.state.sim ?? null,
      soloRacing: frame?.state.session.teamRacing === false,
      race: frame?.state.session.type === "race",
      header: sessionHeader ? infoItems(frame, headerIds, infoContext) : [],
    };
  }, 5);

  // Outside team events the sim repeats the driver's name as the team name: show the driver only.
  // Unknown (null: LMU, demo data) keeps the chosen display.
  const nameDisplay = soloRacing ? "driver" : table.nameDisplay;

  const fields = useMemo(
    () => combineLicenceFields(fieldsForSim(settings.common.fields, sim), combinedLicencePill),
    [settings.common.fields, sim, combinedLicencePill],
  );
  // Columns for the fit hook: the same ids, chars and floors DataTable gets (grow = driver).
  const fitColumns = useMemo(
    () => fitColumnsFor(leaderboardManifest, settings, combinedLicencePill),
    [settings, combinedLicencePill],
  );
  const fit = useFittedFields(fields, fitColumns, table.widthMode, table.widthScalePct);
  const shown = (id: string): boolean => fit.fields.some((f) => f.id === id && f.visible);
  const inlineFlagBadge = !shown("flag");
  const tagOf = useDriverTagLookup(tagsMode !== "off", sim);
  const badgeTag = tagsMode === "bar-badge" ? tagOf : null;

  const columns = useMemo(
    () =>
      driverColumns({
        prefs,
        nameDisplay,
        nameFormat: table.nameFormat,
        gapDecimals: table.gapDecimals,
        lapDecimals: table.lapDecimals,
        combinedLicencePill,
        gapMode: "standings",
        showIRatingChange: iRatingChange,
        iRatingSize: iRatingChange ? "wide" : "narrow",
        // Outside races the last lap stays readable for a car in the pits.
        pitInLastLap: race,
        inlineFlagBadge,
        // No PIT tag after the name: a car off track has its name greyed out instead.
        inlinePitBadge: false,
        muteOffTrackName: true,
        makeLogos,
        rowTones,
        ...(badgeTag === null ? {} : { driverTag: badgeTag }),
      }),
    [
      badgeTag,
      prefs,
      makeLogos,
      rowTones,
      inlineFlagBadge,
      combinedLicencePill,
      nameDisplay,
      table.nameFormat,
      table.gapDecimals,
      table.lapDecimals,
      iRatingChange,
      race,
    ],
  );
  const gapRows = useMemo(() => new Set(view.afterGap), [view.afterGap]);
  const rowCount = view.sections.reduce((n, s) => n + s.rows.length, 0);

  const common = {
    columns,
    config: fit.fields,
    rowKey: (r: DriverRow) => r.carIdx,
    widthMode: table.widthMode,
    widthScalePct: table.widthScalePct,
    showHeader: rowLabels,
    isOwnRow: (r: DriverRow) => r.isFocus,
    rowClassName: (r: DriverRow) =>
      [
        gapRows.has(r.carIdx) ? AFTER_GAP : "",
        r.outOnTrack ? "" : OFF_TRACK,
        tagOf?.(r) ? TAGGED_ROW : "",
      ]
        .filter(Boolean)
        .join(" ") || undefined,
    rowStyle:
      tagOf === null
        ? driverRowStyle
        : (r: DriverRow) => withTagColour(driverRowStyle(r), tagOf(r)),
    isYellowRow: (r: DriverRow) => r.yellow,
  };
  const sections: TableSection<DriverRow>[] = view.sections.map((s) => ({
    key: s.key,
    label: s.label,
    meta: (
      <>
        <CarCount count={s.total} />
        {s.sof === null ? null : <span>{sofText(s.sof)}</span>}
      </>
    ),
    colour: s.colour,
    rows: s.rows,
  }));

  return (
    <div
      ref={fit.ref}
      className={
        nameDisplay === "team-over-driver"
          ? "panel leaderboard leaderboard--stacked-names"
          : "panel leaderboard"
      }
      data-hidden-columns={fit.hiddenIds.join(" ")}
    >
      <ChProbe />
      <InfoStrip items={header} leftCount={Math.ceil(header.length / 2)} />
      {rowCount === 0 ? (
        <div className="ov-lb-empty">Waiting for standings</div>
      ) : (
        <DataTable<DriverRow> {...common} sections={sections} />
      )}
    </div>
  );
}
