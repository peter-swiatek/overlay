import { THEME_WEIGHTS } from "@overlay/theme";
import type { ActiveTheme, Theme, ThemeState, ThemeWeight, Typography } from "@overlay/theme/types";
import { IRatingPill, LicencePill } from "@overlay/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FontPicker } from "../appearance/FontPicker";
import { WEIGHT_LABELS, fontWeightNote } from "../appearance/fonts";
import { NewTheme } from "../appearance/NewTheme";
import { LockedColours } from "../appearance/LockedColours";
import { ThemeEditorEntry } from "../appearance/editor";
import { ThemeGallery } from "../appearance/ThemeGallery";
import { ThemeScope } from "../appearance/ThemeScope";
import { ThemeShowcase } from "../appearance/ThemeShowcase";
import {
  activeTheme,
  applyActiveChanged,
  createThemeWriter,
  isPreset,
  type ThemeWriter,
} from "../appearance/model";
import { Row, Section, Segmented, Toggle } from "../controls";
import { useAppSettings } from "../controls/useAppSettings";

type WeightKey = `${ThemeWeight}`;

export interface AppearanceFormProps {
  state: ThemeState;
  combinePills: boolean;
  error: string | null;
  onSelect(id: string): void;
  /** Changes the global typography, whichever theme is active. */
  onTypography(patch: Partial<Typography>): void;
  onCreate(name: string): void;
  onCombinePills(next: boolean): void;
  onState(next: ThemeState): void;
  /** Shared with the colour editor; omitted in tests. */
  writer?: ThemeWriter;
  /** Draws a real overlay in the given theme; omitted in tests. */
  renderPreview?(theme: ActiveTheme, label: string): ReactNode;
}

/** The page itself, separate from the IPC wiring so it renders with fake data. */
export function AppearanceForm(props: AppearanceFormProps) {
  const { state, combinePills, error } = props;
  const theme: Theme = activeTheme(state);
  const preset = isPreset(state, theme.id);
  const { typography } = state;
  const settleRef = useRef<(() => Promise<unknown>) | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const peeked = [...state.presets, ...state.custom].find((t) => t.id === peekId) ?? null;
  const shown = peeked ?? theme;
  const label =
    shown.id === theme.id ? `${shown.name} (active)` : `${shown.name}: click to use this theme`;
  return (
    <>
      <Section title="Theme">
        <div className="ap-theme-layout">
          <ThemeGallery
            state={state}
            onPeek={setPeekId}
            onSelect={(id) => {
              // A pending colour edit is saved to the theme it was made on first.
              const settled = settleRef.current?.() ?? Promise.resolve();
              void settled.then(() => props.onSelect(id));
            }}
          />
          {props.renderPreview && (
            <div className="ap-theme-preview">
              {props.renderPreview({ theme: shown, typography }, label)}
            </div>
          )}
        </div>
        <div className="ap-actions">
          <NewTheme base={theme} preset={preset} onCreate={props.onCreate} />
          <ThemeEditorEntry
            state={state}
            onState={props.onState}
            writer={props.writer}
            settleRef={settleRef}
          />
        </div>
      </Section>
      <Section
        title="Typography"
        description="Applies to every overlay, whichever theme is active, built-in or your own."
      >
        <Row label="Overlay font">
          <FontPicker
            label="Overlay font"
            value={typography.font}
            weight={typography.weight}
            onChange={(font) => props.onTypography({ font })}
          />
        </Row>
        <Row label="Weight" help={fontWeightNote(typography.font)}>
          <Segmented<WeightKey>
            label="Weight"
            value={String(typography.weight) as WeightKey}
            options={THEME_WEIGHTS.map((w) => ({
              value: String(w) as WeightKey,
              label: WEIGHT_LABELS[w],
            }))}
            onChange={(next) => props.onTypography({ weight: Number(next) as ThemeWeight })}
          />
        </Row>
        <Row
          label="Compact mode"
          help="Tighter rows and less space between columns in every overlay. Text stays the same size."
        >
          <Toggle
            label="Compact mode"
            checked={typography.compact}
            onChange={(compact) => props.onTypography({ compact })}
          />
        </Row>
        {error && <p className="note ap-error">{error}</p>}
      </Section>
      <Section title="Pills">
        <Row
          label="Combine safety & iRating"
          help="One SR/IR column in place of the SR and iR columns: the iRating pill filled in the licence colour."
        >
          <Toggle
            label="Combine safety & iRating"
            checked={combinePills}
            onChange={props.onCombinePills}
          />
        </Row>
        <ThemeScope theme={theme} typography={typography} className="ap-pill-sample">
          {combinePills ? null : <LicencePill licence="A 3.41" />}
          <IRatingPill iRating={2412} licence="A 3.41" tinted={combinePills} />
        </ThemeScope>
      </Section>
      <LockedColours />
    </>
  );
}

export function AppearancePage() {
  const { settings, update } = useAppSettings();
  const [state, setState] = useState<ThemeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<ThemeState | null>(null);
  const writer = useMemo(() => createThemeWriter(window.overlayApi.theme), []);

  const accept = (next: ThemeState) => {
    latest.current = next;
    setState(next);
  };

  useEffect(() => {
    const api = window.overlayApi.theme;
    let alive = true;
    void api.getState().then((s) => {
      if (alive) accept(s);
    });
    const off = api.onChanged((active) => {
      if (latest.current) accept(applyActiveChanged(latest.current, active));
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (!state || !settings) return <p className="muted">Loading...</p>;

  const fail = (e: unknown) => {
    setError(e instanceof Error ? e.message : "Could not save the theme");
    // Resync with what main really has, so a half-done write is not repeated.
    void window.overlayApi.theme.getState().then(accept, () => undefined);
  };
  return (
    <AppearanceForm
      state={state}
      combinePills={settings.appearance.combinedLicencePill}
      error={error}
      onState={accept}
      writer={writer}
      onSelect={(id) => {
        setError(null);
        writer.select(id).then(accept, fail);
      }}
      onCreate={(name) => {
        setError(null);
        writer.create(latest.current ?? state, name).then(accept, fail);
      }}
      onTypography={(patch) => {
        setError(null);
        window.overlayApi.theme.setTypography(patch).then(accept, fail);
      }}
      onCombinePills={(combinedLicencePill) => update({ appearance: { combinedLicencePill } })}
      renderPreview={(active, label) => <ThemeShowcase theme={active} label={label} />}
    />
  );
}
