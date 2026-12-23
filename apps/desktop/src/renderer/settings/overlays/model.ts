import type {
  OverlayFieldDef,
  OverlayInstanceSettings,
  OverlayManifest,
  SettingField,
  SettingUnit,
} from "@overlay/overlays/contract";
import {
  instancesOf,
  instanceTitle,
  isAddedInstance,
  nextInstanceId,
} from "@overlay/overlays/instances";
import { defaultInstanceSettings, sanitizeOptionValue } from "@overlay/overlays/settings";
import type { SimName } from "@overlay/sim-core/types";
import type { DisplayPrefs, FieldConfig } from "@overlay/ui/types";
import type { TelemetryEvent, TelemetrySourceChoice } from "../../../shared/telemetry-types";
import { displayDecimals, displayFactor, roundTo } from "./units";

export const FALLBACK_COLOUR = "#ffc400";
export const OPTIONS_SECTION = "Options";

type AllSettings = Readonly<Record<string, OverlayInstanceSettings>>;

/** Settings for an overlay instance (instance 1 by default), defaults for a missing entry. */
export function settingsOf(
  manifest: OverlayManifest,
  all: AllSettings,
  id: string = manifest.id,
): OverlayInstanceSettings {
  return all[id] ?? defaultInstanceSettings(manifest);
}

/** One row of the overlay list: an instance of an overlay. */
export interface OverlayEntry {
  /** Instance id: the manifest id for instance 1, "<manifest id>:<n>" for added ones. */
  id: string;
  manifest: OverlayManifest;
  /** The user's name, or the overlay title plus the number from instance 2 ("Relative 2"). */
  title: string;
  /** An added instance (instance 2 or later), which the user can remove. */
  added: boolean;
}

/** Every instance of every listed overlay: each overlay's instances in order, after it. */
export function overlayEntries(
  manifests: readonly OverlayManifest[],
  all: AllSettings,
  developerEnabled: boolean,
): OverlayEntry[] {
  const entries: OverlayEntry[] = [];
  const ids = Object.keys(all);
  for (const m of manifests) {
    if (m.dev && !developerEnabled) continue;
    const instances = instancesOf(m.id, ids);
    if (!instances.includes(m.id)) instances.unshift(m.id);
    for (const id of instances) {
      const title = instanceTitle(m, id, all[id]?.name);
      entries.push({ id, manifest: m, title, added: isAddedInstance(id) });
    }
  }
  return entries;
}

export function listOverlays(
  manifests: readonly OverlayManifest[],
  all: AllSettings,
  developerEnabled: boolean,
): { active: OverlayEntry[]; available: OverlayEntry[] } {
  const active: OverlayEntry[] = [];
  const available: OverlayEntry[] = [];
  for (const e of overlayEntries(manifests, all, developerEnabled)) {
    (settingsOf(e.manifest, all, e.id).enabled ? active : available).push(e);
  }
  // Available overlays are easier to find in alphabetical order ("Relative 2" after "Relative").
  available.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  return { active, available };
}

/** Whether another instance of the overlay can be added (it has fewer than the most allowed). */
export function canAddInstance(manifest: OverlayManifest, all: AllSettings): boolean {
  return nextInstanceId(manifest.id, Object.keys(all)) !== null;
}

export interface PanelSection {
  title: string;
  fields: SettingField[];
}

export const HEADER_FOOTER_SECTION = "Header and footer";
export const HEADER_SECTION = "Header";

type MultiSettingField = Extract<SettingField, { kind: "multi" }>;

/** The header and footer pickers (every `multi` setting), in manifest order. */
export function multiFields(manifest: OverlayManifest): MultiSettingField[] {
  return manifest.settings.filter((f): f is MultiSettingField => f.kind === "multi");
}

/** Title of the multi-settings section: "Header" when the overlay has no footer picker. */
export function headerSectionTitle(manifest: OverlayManifest): string {
  return multiFields(manifest).some((f) => f.key.includes("footer"))
    ? HEADER_FOOTER_SECTION
    : HEADER_SECTION;
}

/**
 * Manifest sections in order of first appearance; fields without a section go last under
 * "Options". `multi` settings are left out: the panel shows them in "Header and footer".
 */
export function panelSections(manifest: OverlayManifest): PanelSection[] {
  const named = new Map<string, SettingField[]>();
  const loose: SettingField[] = [];
  for (const f of manifest.settings) {
    if (f.kind === "multi") continue;
    if (f.section === undefined) {
      loose.push(f);
      continue;
    }
    const list = named.get(f.section) ?? [];
    list.push(f);
    named.set(f.section, list);
  }
  const sections = [...named].map(([title, fields]) => ({ title, fields }));
  if (loose.length > 0) sections.push({ title: OPTIONS_SECTION, fields: loose });
  return sections;
}

export const SIM_LABELS: Readonly<Record<SimName, string>> = { iracing: "iRacing", lmu: "LMU" };

/** The sim the page greys things for; null means nothing is greyed. */
export type SimContext = SimName | null;

/** Undefined `sims` means every sim; a null sim (Auto, nothing connected) allows everything. */
export function isAvailableIn(sims: readonly SimName[] | undefined, sim: SimContext): boolean {
  return sims === undefined || sim === null || sims.includes(sim);
}

export function simBadge(sims: readonly SimName[]): string {
  return `${sims.map((s) => SIM_LABELS[s] ?? s).join(" / ")} only`;
}

/** Disabled state and badge for anything that has a `sims` list. */
export function simState(
  sims: readonly SimName[] | undefined,
  sim: SimContext,
): { disabled: boolean; badge: string | undefined } {
  if (sims === undefined || isAvailableIn(sims, sim)) return { disabled: false, badge: undefined };
  return { disabled: true, badge: simBadge(sims) };
}

/**
 * The sim to grey for. A picked game wins; with Auto it is the connected sim, and with nothing
 * connected (or Mock/Replay, which stand in for either sim) it is null, so nothing is greyed.
 */
export function simForGame(
  choice: TelemetrySourceChoice,
  event: Pick<TelemetryEvent, "status" | "source"> | null,
): SimContext {
  if (choice === "iracing" || choice === "lmu") return choice;
  if (choice !== "auto" || event === null || event.status !== "live") return null;
  return event.source === "iracing" || event.source === "lmu" ? event.source : null;
}

/** Selects with this few options render as a segmented control. */
export const SEGMENTED_MAX_OPTIONS = 3;

/** Segmented controls have no per-option state, so sim-limited options keep the dropdown. */
export function isSegmentedSelect(field: Extract<SettingField, { kind: "select" }>): boolean {
  return (
    field.options.length <= SEGMENTED_MAX_OPTIONS &&
    field.options.every((o) => o.sims === undefined)
  );
}

/** "3 of 5" for a limited picker, "3 picked" otherwise. */
export function pickCounter(count: number, max?: number): string {
  return max === undefined ? `${count} picked` : `${count} of ${max}`;
}

/** Moves the pick at `from` to position `to` (drag and drop); keeps at most `max`. */
export function reorderPick(
  values: readonly string[],
  from: number,
  to: number,
  max?: number,
): string[] {
  return movePick(values, from, to - from, max);
}

export function toDisplay(
  unit: SettingUnit | undefined,
  value: number,
  prefs: DisplayPrefs,
  step?: number,
): number {
  const decimals = step === undefined ? 1 : displayDecimals(unit, step, prefs);
  return roundTo(value * displayFactor(unit, prefs), decimals);
}

/**
 * Shown value -> stored value, snapped to the field's step. When the snap gives back `current`
 * although the user moved the shown value, move one stored step that way so small steps still move.
 */
export function fromDisplay(
  unit: SettingUnit | undefined,
  shown: number,
  prefs: DisplayPrefs,
  field: Extract<SettingField, { kind: "number" }>,
  current: number,
): number {
  const snapped = sanitizeOptionValue(field, shown / displayFactor(unit, prefs));
  if (typeof snapped === "number" && snapped !== current) return snapped;
  const shownNow = toDisplay(unit, current, prefs, field.step);
  if (shown === shownNow) return current;
  const moved = sanitizeOptionValue(field, current + (shown > shownNow ? field.step : -field.step));
  return typeof moved === "number" ? moved : current;
}

/** Appends `value` unless it is already picked or the list is full. */
export function addPick(values: readonly string[], value: string, max?: number): string[] {
  if (values.includes(value)) return [...values];
  if (max !== undefined && values.length >= max) return [...values];
  return [...values, value];
}

export function removePick(values: readonly string[], value: string): string[] {
  return values.filter((v) => v !== value);
}

export function movePick(
  values: readonly string[],
  index: number,
  delta: number,
  max?: number,
): string[] {
  const list = [...values];
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  const [item] = list.splice(index, 1);
  if (item === undefined) return list;
  list.splice(to, 0, item);
  return max === undefined ? list : list.slice(0, max);
}

export function moveField(fields: readonly FieldConfig[], from: number, to: number): FieldConfig[] {
  const list = fields.map((f) => ({ ...f }));
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list;
  const [item] = list.splice(from, 1);
  if (item) list.splice(to, 0, item);
  return list;
}

export function setFieldPatch(
  fields: readonly FieldConfig[],
  id: string,
  change: Partial<Pick<FieldConfig, "visible" | "widthPct">>,
): FieldConfig[] {
  return fields.map((f) => (f.id === id ? { ...f, ...change } : { ...f }));
}

export function fieldDef(manifest: OverlayManifest, id: string): OverlayFieldDef | undefined {
  return manifest.fields.find((f) => f.id === id);
}

/** Width shown in a column's slider. */
export function shownWidthPct(config: FieldConfig, def: OverlayFieldDef | undefined): number {
  return config.widthPct ?? def?.defaultWidthPct ?? 10;
}
