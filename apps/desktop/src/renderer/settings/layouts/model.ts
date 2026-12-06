import type { OverlayInstanceSettings, OverlayManifest } from "@overlay/overlays/contract";
import { instanceNumber, instanceTitle, manifestForInstance } from "@overlay/overlays/instances";
import type { SimName } from "@overlay/sim-core/types";
import {
  CAR_TYPE_LABELS,
  SESSION_TYPE_LABELS,
  SIM_LABELS,
  defaultSeriesName,
  offeredForGame,
  type LayoutMatch,
  type LayoutView,
  type SimContext,
} from "../../../shared/layout-types";

/** One overlay window a group can switch on: an overlay or one of its extra copies. */
export interface GroupOverlay {
  /** Instance id ("relative", "relative:2"). */
  id: string;
  title: string;
  sims: readonly SimName[];
}

/**
 * Every overlay instance with its title, in manifest order then by copy number. Developer-only
 * overlays are listed only while developer tools are on.
 */
export function groupOverlays(
  manifests: readonly OverlayManifest[],
  settings: Record<string, OverlayInstanceSettings>,
  developerEnabled: boolean,
): GroupOverlay[] {
  const order = (id: string): number =>
    manifests.findIndex((m) => m.id === manifestForInstance(id, manifests)?.id);
  return Object.entries(settings)
    .flatMap(([id, s]): GroupOverlay[] => {
      const manifest = manifestForInstance(id, manifests);
      if (!manifest || (manifest.dev === true && !developerEnabled)) return [];
      return [{ id, title: instanceTitle(manifest, id, s.name), sims: manifest.sims }];
    })
    .sort((a, b) => order(a.id) - order(b.id) || instanceNumber(a.id) - instanceNumber(b.id));
}

/** The overlays a group for `game` offers (each overlay's own list of sims decides). */
export function overlaysForGame(
  overlays: readonly GroupOverlay[],
  game: SimName | null,
): GroupOverlay[] {
  return overlays.filter((o) => offeredForGame(o.sims, game));
}

/** How many of the offered overlays are on in a group. */
export function countOn(
  offered: readonly GroupOverlay[],
  enabled: Record<string, boolean>,
): number {
  return offered.filter((o) => enabled[o.id] === true).length;
}

/** The name a series key goes by: the name given in any layout, else "Series <id>". */
export function seriesName(key: string, layouts: readonly LayoutView[]): string {
  for (const l of layouts) {
    const found = l.match.series.find((s) => s.key === key);
    if (found) return found.name;
  }
  return defaultSeriesName(key);
}

/** The current context in words, for the top of the page. */
export function contextLabels(
  context: SimContext,
  layouts: readonly LayoutView[] = [],
): {
  game: string;
  series: string | null;
  car: string;
  carClass: string | null;
  carType: string;
  session: string;
  track: string;
} {
  const sim = context.sim === null ? null : SIM_LABELS[context.sim];
  let game = sim ?? "Not connected";
  if (context.testData) game = sim === null ? "Test data" : `Test data (${sim})`;
  return {
    game,
    // Le Mans Ultimate has no series; iRacing hosted and test sessions have none either.
    series:
      context.sim === "iracing"
        ? context.seriesKey === null
          ? "None"
          : seriesName(context.seriesKey, layouts)
        : null,
    car: context.carName ?? "Unknown",
    carClass: context.carClass,
    carType:
      context.carType !== null
        ? CAR_TYPE_LABELS[context.carType]
        : context.sim === "lmu"
          ? "Not used in Le Mans Ultimate"
          : "Unknown",
    session: context.sessionType === null ? "Unknown" : SESSION_TYPE_LABELS[context.sessionType],
    track: context.trackName ?? "Unknown",
  };
}

/** The list sections: layouts for iRacing, for Le Mans Ultimate, then any game (fallback last). */
export function layoutSections(
  layouts: readonly LayoutView[],
): { key: string; title: string; layouts: LayoutView[] }[] {
  const sections = [
    {
      key: "iracing",
      title: SIM_LABELS.iracing,
      layouts: layouts.filter((l) => l.match.game === "iracing"),
    },
    { key: "lmu", title: SIM_LABELS.lmu, layouts: layouts.filter((l) => l.match.game === "lmu") },
    {
      key: "any",
      title: "Any game",
      layouts: [
        ...layouts.filter((l) => l.match.game === null && !l.isDefault),
        ...layouts.filter((l) => l.isDefault),
      ],
    },
  ];
  return sections.filter((s) => s.layouts.length > 0);
}

/** The conditions a layout made "for the current session" gets: game, series and session type. */
export function matchForContext(context: SimContext): Partial<LayoutMatch> | null {
  if (context.sim === null) return null;
  const match: Partial<LayoutMatch> = { game: context.sim };
  if (context.sim === "iracing" && context.seriesKey !== null) {
    match.series = [{ key: context.seriesKey, name: defaultSeriesName(context.seriesKey) }];
  } else if (context.carClass !== null) {
    // No series (Le Mans Ultimate, hosted sessions): the car class says what is being raced.
    match.classes = [context.carClass];
  }
  if (context.sessionType !== null) match.sessions = [context.sessionType];
  return match;
}

/** One line describing the current session, for the "New layout" menu. */
export function contextSummary(context: SimContext, layouts: readonly LayoutView[]): string {
  if (context.sim === null) return "No session";
  const parts: string[] = [SIM_LABELS[context.sim]];
  if (context.sim === "iracing" && context.seriesKey !== null) {
    parts.push(seriesName(context.seriesKey, layouts));
  } else if (context.carClass !== null) parts.push(context.carClass);
  if (context.sessionType !== null) parts.push(SESSION_TYPE_LABELS[context.sessionType]);
  return parts.join(" · ");
}

/** Adds or removes `value` from a list, keeping the canonical order of `all`. */
export function toggleIn<T extends string>(list: readonly T[], value: T, all: readonly T[]): T[] {
  const on = !list.includes(value);
  return all.filter((v) => (v === value ? on : list.includes(v)));
}

/** True when the list already holds the car (case and surrounding spaces ignored). */
export function hasCar(cars: readonly string[], name: string): boolean {
  const wanted = name.trim().toLowerCase();
  return cars.some((c) => c.trim().toLowerCase() === wanted);
}

/** The list with `name` added at the end; unchanged for an empty name or one already there. */
export function addCar(cars: readonly string[], name: string): string[] {
  const trimmed = name.trim();
  if (trimmed === "" || hasCar(cars, trimmed)) return [...cars];
  return [...cars, trimmed];
}

/** One line on when a layout is used, for the layout list (the game is the list section). */
export function matchSummary(layout: LayoutView): string {
  if (layout.isDefault) return "When no other layout matches";
  const m = layout.match;
  const parts: string[] = [];
  const list = (names: readonly string[], one: string, many: string): string =>
    names.length === 1 ? `${names[0]}${one}` : `${names.length} ${many}`;
  if (m.series.length > 0)
    parts.push(
      list(
        m.series.map((x) => x.name),
        "",
        "series",
      ),
    );
  if (m.classes.length > 0) parts.push(list(m.classes, " class", "classes"));
  if (m.carTypes.length > 0) {
    parts.push(`${m.carTypes.map((t) => CAR_TYPE_LABELS[t]).join(", ")} cars`);
  }
  if (m.cars.length > 0) parts.push(list(m.cars, "", "cars"));
  if (m.tracks.length > 0) parts.push(list(m.tracks, "", "tracks"));
  parts.push(
    m.sessions.length === 0
      ? "all sessions"
      : m.sessions.map((s) => SESSION_TYPE_LABELS[s]).join(", "),
  );
  return parts.join(" · ");
}
