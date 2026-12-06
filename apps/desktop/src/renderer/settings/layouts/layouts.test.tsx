import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OVERLAY_MANIFESTS } from "@overlay/overlays/manifests";
import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import {
  EMPTY_SIM_CONTEXT,
  type LayoutMatch,
  type LayoutView,
  type LayoutsState,
  type SimContext,
} from "../../../shared/layout-types";
import { EditBar, LayoutsView, type LayoutActions } from "./LayoutsView";
import {
  addCar,
  contextLabels,
  contextSummary,
  countOn,
  groupOverlays,
  hasCar,
  layoutSections,
  matchForContext,
  matchSummary,
  overlaysForGame,
  toggleIn,
  type GroupOverlay,
} from "./model";

const noop = () => undefined;
const actions: LayoutActions = {
  activate: noop,
  create: noop,
  duplicate: noop,
  rename: noop,
  remove: noop,
  setMatch: noop,
  setAutoSwitch: noop,
  setEnabled: noop,
  editBegin: noop,
  editEnd: noop,
};
const m = (patch: Partial<LayoutMatch> = {}): LayoutMatch => ({
  game: null,
  series: [],
  sessions: [],
  carTypes: [],
  classes: [],
  cars: [],
  tracks: [],
  ...patch,
});
const OVERLAYS: GroupOverlay[] = [
  { id: "relative", title: "Relative", sims: ["iracing", "lmu"] },
  { id: "relative:2", title: "Relative 2", sims: ["iracing", "lmu"] },
  { id: "compact-hud", title: "Compact HUD", sims: ["iracing"] },
  { id: "car-status", title: "Car Status", sims: ["lmu"] },
];
const group = (patch: Partial<LayoutView> & { id: string }): LayoutView => ({
  name: patch.id,
  isDefault: false,
  match: m(),
  enabled: {},
  ...patch,
});
const context = (c: Partial<SimContext> = {}): SimContext => ({
  sim: "iracing",
  seriesKey: "series:447",
  carName: "Dallara F3",
  carClass: "F3",
  trackName: "Spa",
  carType: "formula",
  sessionType: "race",
  testData: false,
  ...c,
});
const state = (patch: Partial<LayoutsState> = {}): LayoutsState => ({
  layouts: [
    group({
      id: "layout-1",
      name: "iRacing formula",
      match: m({
        game: "iracing",
        series: [{ key: "series:447", name: "Formula Sprint Series" }],
        sessions: ["race"],
        carTypes: ["formula"],
        cars: ["Dallara F3"],
      }),
      enabled: { relative: true, "compact-hud": true, "car-status": true },
    }),
    group({
      id: "layout-2",
      name: "Le Mans Ultimate",
      match: m({ game: "lmu", classes: ["Hypercar"] }),
      enabled: { "car-status": true },
    }),
    group({ id: "default", name: "Everything else", isDefault: true, enabled: { relative: true } }),
  ],
  activeId: "layout-1",
  autoSwitch: true,
  context: context(),
  editingId: null,
  ...patch,
});
const render = (s: LayoutsState) =>
  renderToStaticMarkup(<LayoutsView state={s} overlays={OVERLAYS} actions={actions} />);
/** The markup of one group's card. */
const card = (html: string, name: string): string => {
  const cards = html.split('<li class="ctl-section grp-card"').slice(1);
  return cards.find((c) => c.includes(`value="${name}"`) || c.includes(`>${name}</h3>`)) ?? "";
};

describe("layouts model", () => {
  it("sums up when each group is used", () => {
    const [formula, lmu, fallback] = state().layouts;
    expect(matchSummary(formula!)).toBe("Formula Sprint Series · Formula cars · Dallara F3 · Race");
    expect(matchSummary(lmu!)).toBe("Hypercar class · all sessions");
    expect(matchSummary(fallback!)).toBe("When no other layout matches");
  });

  it("lists every instance with its title in manifest order, developer overlays only with tools on", () => {
    const settings = {
      "data-frames:2": { name: "" },
      relative: { name: "" },
      "data-frames": { name: "Fuel tile" },
    } as unknown as Record<string, OverlayInstanceSettings>;
    const list = groupOverlays(OVERLAY_MANIFESTS, settings, false);
    const relativeAt = list.findIndex((o) => o.id === "relative");
    const framesAt = list.findIndex((o) => o.id === "data-frames");
    expect(list.find((o) => o.id === "data-frames")?.title).toBe("Fuel tile");
    expect(list[framesAt + 1]?.id).toBe("data-frames:2");
    expect(relativeAt).toBeGreaterThanOrEqual(0);
    const dev = OVERLAY_MANIFESTS.find((m) => m.dev === true);
    if (dev) {
      const withDev = { ...settings, [dev.id]: { name: "" } } as typeof settings;
      expect(groupOverlays(OVERLAY_MANIFESTS, withDev, false).some((o) => o.id === dev.id)).toBe(
        false,
      );
      expect(groupOverlays(OVERLAY_MANIFESTS, withDev, true).some((o) => o.id === dev.id)).toBe(
        true,
      );
    }
  });

  it("offers each overlay only in groups for its games", () => {
    expect(overlaysForGame(OVERLAYS, null)).toHaveLength(4);
    expect(overlaysForGame(OVERLAYS, "iracing").map((o) => o.id)).not.toContain("car-status");
    expect(overlaysForGame(OVERLAYS, "lmu").map((o) => o.id)).not.toContain("compact-hud");
    expect(countOn(overlaysForGame(OVERLAYS, "lmu"), { "compact-hud": true, relative: true })).toBe(
      1,
    );
  });

  it("words the current session, test data included", () => {
    const layouts = state().layouts;
    expect(contextLabels(context(), layouts)).toEqual({
      game: "iRacing",
      series: "Formula Sprint Series",
      car: "Dallara F3",
      carClass: "F3",
      carType: "Formula",
      session: "Race",
      track: "Spa",
    });
    expect(contextLabels(context({ seriesKey: "series:9" })).series).toBe("Series 9");
    expect(contextLabels(context({ seriesKey: null })).series).toBe("None");
    expect(contextLabels(EMPTY_SIM_CONTEXT)).toMatchObject({
      game: "Not connected",
      series: null,
      car: "Unknown",
      session: "Unknown",
      track: "Unknown",
    });
    expect(
      contextLabels({ ...EMPTY_SIM_CONTEXT, testData: true, sessionType: "other" }),
    ).toMatchObject({ game: "Test data", session: "Testing" });
    expect(contextLabels(context({ testData: true })).game).toBe("Test data (iRacing)");
    expect(contextLabels(context({ sim: "lmu", carType: null })).carType).toBe(
      "Not used in Le Mans Ultimate",
    );
  });

  it("lists layouts by game, any-game layouts and the fallback last", () => {
    const layouts = [...state().layouts, group({ id: "layout-9", name: "Any", match: m() })];
    expect(layoutSections(layouts).map((x) => [x.title, x.layouts.map((l) => l.id)])).toEqual([
      ["iRacing", ["layout-1"]],
      ["Le Mans Ultimate", ["layout-2"]],
      ["Any game", ["layout-9", "default"]],
    ]);
  });

  it("makes a layout for the current session from the game, series (or class) and session", () => {
    expect(matchForContext(context())).toEqual({
      game: "iracing",
      series: [{ key: "series:447", name: "Series 447" }],
      sessions: ["race"],
    });
    expect(matchForContext(context({ sim: "lmu", seriesKey: null, carClass: "LMGT3" }))).toEqual({
      game: "lmu",
      classes: ["LMGT3"],
      sessions: ["race"],
    });
    expect(matchForContext(EMPTY_SIM_CONTEXT)).toBeNull();
    expect(contextSummary(context(), state().layouts)).toBe(
      "iRacing · Formula Sprint Series · Race",
    );
  });

  it("toggles in canonical order and adds cars once", () => {
    expect(toggleIn(["race"], "practice", ["practice", "qualifying", "race"])).toEqual([
      "practice",
      "race",
    ]);
    expect(toggleIn(["race"], "race", ["practice", "race"])).toEqual([]);
    expect(addCar(["A"], " a ")).toEqual(["A"]);
    expect(addCar(["A"], " B ")).toEqual(["A", "B"]);
    expect(hasCar(["Porsche 963"], "porsche 963")).toBe(true);
  });
});

describe("LayoutsView", () => {
  it("shows the current session with series and track, the layout in use and the switch", () => {
    const html = render(state());
    expect(html).toContain("Make as many layouts as you like.");
    for (const text of [">Series<", "Formula Sprint Series", ">Track<", ">Spa<", ">Class<"]) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/Using <em>iRacing formula<\/em>/);
    expect(html).toMatch(/aria-label="Switch layouts automatically" checked=""/);
    expect(render(state({ autoSwitch: false }))).not.toMatch(
      /aria-label="Switch layouts automatically" checked=""/,
    );
  });

  it("lists layouts under their game and shows only the picked one, the active one by default", () => {
    const html = render(state());
    expect(html).toMatch(/aria-label="iRacing layouts"/);
    expect(html).toMatch(/aria-label="Le Mans Ultimate layouts"/);
    expect(html).toMatch(/aria-label="Any game layouts"/);
    expect(html.indexOf("Everything else")).toBeGreaterThan(html.indexOf("Le Mans Ultimate"));
    expect(html.match(/>Use this layout when</g)).toHaveLength(2);
    expect(html.match(/>Overlays in this layout/g)).toHaveLength(3);
    expect(html).toContain("+ New layout");
    expect(html.match(/aria-label="Layout name"/g)).toHaveLength(2);
    expect(html.match(/aria-label="Delete /g)).toHaveLength(2);
    expect(html.match(/<li class="ctl-section grp-card"[^>]*hidden=""/g)).toHaveLength(2);
    expect(card(html, "iRacing formula")).toContain("On screen now");
    expect(card(html, "Everything else")).toContain("Used when no other layout matches.");
  });

  it("shows the conditions of an iRacing layout", () => {
    const html = card(render(state()), "iRacing formula");
    expect(html).toMatch(/aria-pressed="true"[^>]*>iRacing</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Race</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Testing</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Formula</);
    expect(html).toContain('aria-label="Rename Formula Sprint Series"');
    expect(html).toContain('aria-label="Remove Dallara F3"');
    // The current series and car are listed already; class and track can be added.
    expect(html).not.toContain("+ Add current series");
    expect(html).not.toContain("+ Add current car");
    expect(html).toContain("+ Add current class");
    expect(html).toContain("+ Add current track");
  });

  it("has no series or car types for a Le Mans Ultimate layout, nor current values from iRacing", () => {
    const html = card(render(state()), "Le Mans Ultimate");
    expect(html).toContain(">Session type<");
    expect(html).not.toContain(">Series<");
    expect(html).not.toContain(">Car type<");
    expect(html).toContain('aria-label="Remove Hypercar"');
    expect(html).not.toContain("+ Add current");
  });

  it("lists only the overlays the layout's game offers, with this layout's on/off", () => {
    const html = render(state());
    const formula = card(html, "iRacing formula");
    expect(formula).toContain("Compact HUD");
    expect(formula).not.toContain("Car Status");
    expect(formula).toContain("2 of 3 on");
    const lmu = card(html, "Le Mans Ultimate");
    expect(lmu).toContain("Car Status");
    expect(lmu).not.toContain("Compact HUD");
    expect(lmu).toContain("1 of 3 on");
    const fallback = card(html, "Everything else");
    expect(fallback).toContain("Relative 2");
    expect(fallback).toContain("1 of 4 on");
  });

  it("offers Use now and Edit positions on every layout", () => {
    const html = render(state());
    expect(html.match(/disabled="">Use now</g)).toHaveLength(1);
    expect(html.match(/>Use now</g)).toHaveLength(3);
    expect(html.match(/>✥ Edit positions</g)).toHaveLength(3);
  });

  it("shows the edit bar and marks the layout while its positions are edited", () => {
    const s = state({ activeId: "layout-2", editingId: "layout-2" });
    const html = render(s);
    expect(html).toContain("Editing positions of “Le Mans Ultimate”");
    expect(html).toContain("Automatic switching is paused.");
    expect(html).toMatch(/>Editing</);
    expect(card(html, "Le Mans Ultimate")).toContain("only this layout changes");
    expect(renderToStaticMarkup(<EditBar state={state()} actions={actions} />)).toBe("");
  });
});
