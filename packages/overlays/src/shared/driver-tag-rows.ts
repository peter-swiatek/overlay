import type { SimName } from "@overlay/sim-core/types";
import type { CSSProperties } from "react";
import { useMemo } from "react";
import { useOverlayRuntime } from "../runtime";
import { resolveDriverTag, type ResolvedDriverTag } from "./driver-tags";

/** Row class of a tagged row: the 4 px bar in the tag colour at the row's left edge. */
export const TAGGED_ROW = "ov-row--tagged";

/** What a row needs for its tag. */
export interface TaggableRow {
  driverId: number | null;
  driverName: string | null;
}

export type DriverTagLookup = (row: TaggableRow) => ResolvedDriverTag | null;

/**
 * The tag of each row from the runtime's tag map, for the cars of `sim`; null when `on` is
 * false or there are no tags, so a table without tags renders exactly as before.
 */
export function useDriverTagLookup(on: boolean, sim: SimName | null): DriverTagLookup | null {
  const { driverTags } = useOverlayRuntime();
  return useMemo(() => {
    if (!on || driverTags === undefined || Object.keys(driverTags.tags).length === 0) return null;
    return (row: TaggableRow) => resolveDriverTag(driverTags, sim, row.driverId, row.driverName);
  }, [on, driverTags, sim]);
}

/** Adds the tag colour (as --ov-tag-colour) to a row style; unchanged for an untagged row. */
export function withTagColour(
  style: CSSProperties | undefined,
  tag: ResolvedDriverTag | null,
): CSSProperties | undefined {
  if (tag === null) return style;
  return { ...style, "--ov-tag-colour": tag.colour } as CSSProperties;
}

/** Joins row classes, adding TAGGED_ROW for a tagged row; undefined when there are none. */
export function withTagClass(
  className: string | undefined,
  tag: ResolvedDriverTag | null,
): string | undefined {
  if (tag === null) return className;
  return className ? `${className} ${TAGGED_ROW}` : TAGGED_ROW;
}
