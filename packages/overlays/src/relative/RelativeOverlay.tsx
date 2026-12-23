import type { SimName } from "@overlay/sim-core/types";
import { DataTable } from "@overlay/ui";
import type { CSSProperties } from "react";
import { useMemo, useRef } from "react";
import type { OverlayProps } from "../module";
import { useOverlayRuntime } from "../runtime";
import { optionBoolean, optionNumber, optionStrings } from "../settings";
import {
  InfoStrip,
  driverColumns,
  driverRowStyle,
  fieldsForSim,
  combineLicenceFields,
  infoItems,
  readDriverTagsMode,
  readTableOptions,
  useDriverTagLookup,
  withTagClass,
  withTagColour,
  type DriverRow,
  type InfoItem,
} from "../shared";
import { ChProbe, useFittedFields } from "../shared/useFittedFields";
import "./relative.css";
import { relativeView, type RelativeRow, type RelativeView } from "./view";

interface Selected {
  view: RelativeView;
  header: InfoItem[];
  footer: InfoItem[];
  sim: SimName | null;
  soloRacing: boolean;
}

export function RelativeOverlay({ settings }: OverlayProps) {
  const runtime = useOverlayRuntime();
  const table = readTableOptions(settings);
  const showHeader = optionBoolean(settings, "weather-header");
  const showFooter = optionBoolean(settings, "session-footer");
  const flagBorder = optionBoolean(settings, "flag-border");
  const rowLabels = optionBoolean(settings, "row-labels");
  const showDqLimit = optionBoolean(settings, "show-dq-limit");
  const headerIds = showHeader ? optionStrings(settings, "header-fields") : [];
  const footerIds = showFooter ? optionStrings(settings, "footer-fields") : [];
  const ahead = optionNumber(settings, "drivers-ahead");
  const behind = optionNumber(settings, "drivers-behind");
  const hideInPits = optionBoolean(settings, "hide-in-pits");
  const lapColours = optionBoolean(settings, "lap-colours");
  const iRatingChange = optionBoolean(settings, "irating-change");
  const tagsMode = readDriverTagsMode(settings);
  const previous = useRef<readonly RelativeRow[]>([]);

  const { prefs, livePositions, combinedLicencePill, makeLogos, rowTones } = runtime;
  const { gapDecimals, lapDecimals, sessionDisplay } = table;

  const selected = runtime.useTelemetry<Selected>((frame) => {
    const view = relativeView(
      frame,
      {
        ahead,
        behind,
        hideInPits,
        lapColours,
        livePositions,
        gapDecimals,
        lapDecimals,
        headerIds,
        footerIds,
      },
      previous.current,
    );
    previous.current = view.rows;
    const ctx = { prefs, sessionDisplay, showDqLimit, now: new Date() };
    return {
      view,
      sim: frame?.state.sim ?? null,
      soloRacing: frame?.state.session.teamRacing === false,
      header: infoItems(frame, headerIds, ctx),
      footer: infoItems(frame, footerIds, ctx),
    };
  }, 10);
  const { view, sim, soloRacing } = selected;
  const tagOf = useDriverTagLookup(tagsMode !== "off", sim);
  const badgeTag = tagsMode === "bar-badge" ? tagOf : null;
  // Outside team events the driver name only, like the Leaderboard; unknown (null) keeps the setting.
  const nameDisplay = soloRacing ? "driver" : table.nameDisplay;
  const fields = useMemo(
    () => combineLicenceFields(fieldsForSim(settings.common.fields, sim), combinedLicencePill),
    [settings.common.fields, sim, combinedLicencePill],
  );

  const columns = useMemo(() => {
    const base = driverColumns({
      prefs,
      nameDisplay,
      nameFormat: table.nameFormat,
      gapDecimals,
      lapDecimals,
      combinedLicencePill,
      gapMode: "relative",
      // Cars ahead read +, cars behind -.
      aheadPositive: true,
      showIRatingChange: iRatingChange,
      iRatingSize: iRatingChange ? "wide" : "narrow",
      // Nothing after the name: flags have the Flag column, pit road the muted name colour (and
      // the optional Pit lane column).
      inlineFlagBadge: false,
      inlinePitBadge: false,
      pitInLastLap: false,
      makeLogos,
      rowTones,
      ...(badgeTag === null ? {} : { driverTag: badgeTag }),
    });
    // The status colour goes on the driver name and the Rel gap only (see relative.css).
    const tag = <C extends { cellClassName?: string }>(column: C, cell: string): C => ({
      ...column,
      cellClassName: column.cellClassName ? `${column.cellClassName} ${cell}` : cell,
    });
    return base.map((column) => {
      if (column.id === "gap") return { ...tag(column, "ov-rel-gap"), label: "Rel" };
      if (column.id === "driver") return tag(column, "ov-rel-name");
      return column;
    });
  }, [
    prefs,
    nameDisplay,
    table.nameFormat,
    gapDecimals,
    lapDecimals,
    combinedLicencePill,
    iRatingChange,
    makeLogos,
    rowTones,
    badgeTag,
  ]);

  const fit = useFittedFields(fields, columns, table.widthMode, table.widthScalePct);

  const style: CSSProperties | undefined =
    flagBorder && view.flagColour !== null
      ? { boxShadow: `inset 0 0 0 3px ${view.flagColour}` }
      : undefined;

  return (
    <div
      className="ov-rel"
      style={style}
      ref={fit.ref}
      data-hidden-columns={fit.hiddenIds.join(" ")}
    >
      <ChProbe />
      {showHeader ? <InfoStrip items={selected.header} /> : null}
      {view.rows.length === 0 ? (
        <div className="ov-rel-empty">No cars nearby</div>
      ) : (
        <DataTable
          columns={columns}
          config={fit.fields}
          rows={view.rows}
          rowKey={(r) => r.carIdx}
          widthMode={table.widthMode}
          widthScalePct={table.widthScalePct}
          showHeader={rowLabels}
          isOwnRow={(r) => r.isFocus}
          rowStyle={
            tagOf === null ? driverRowStyle : (r) => withTagColour(driverRowStyle(r), tagOf(r))
          }
          rowClassName={
            tagOf === null ? statusRowClass : (r) => withTagClass(statusRowClass(r), tagOf(r))
          }
          isYellowRow={(r) => r.yellow}
        />
      )}
      {showFooter ? <InfoStrip variant="footer" items={selected.footer} /> : null}
    </div>
  );
}

function statusRowClass(row: DriverRow): string | undefined {
  const status = (row as RelativeRow).status;
  return status === null || status === undefined ? undefined : `ov-rel-status--${status}`;
}
