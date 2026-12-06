import type { Theme, ThemeState, Typography } from "@overlay/theme/types";
import { ThemeScope } from "./ThemeScope";
import "./appearance.css";

const SWATCHES = [
  ["backgroundTint", "--ov-bg"],
  ["row", "--ov-row"],
  ["accent", "--ov-accent"],
  ["ownRow", "--ov-own-row"],
] as const;

function ThemeCard({
  theme,
  typography,
  active,
  custom,
  onSelect,
  onPeek,
}: {
  theme: Theme;
  /** The global typography, so a card shows the theme as the overlays would. */
  typography: Typography;
  active: boolean;
  custom: boolean;
  onSelect(id: string): void;
  onPeek?(id: string | null): void;
}) {
  return (
    <ThemeScope theme={theme} typography={typography} className="ap-card-scope">
      <button
        type="button"
        className="ap-card"
        aria-pressed={active}
        onClick={() => onSelect(theme.id)}
        onMouseEnter={() => onPeek?.(theme.id)}
        onMouseLeave={() => onPeek?.(null)}
        onFocus={() => onPeek?.(theme.id)}
        onBlur={() => onPeek?.(null)}
      >
        <span className="ap-card-head">
          <span className="ap-card-name">{theme.name}</span>
          {custom && <span className="ap-tag">Custom</span>}
          {active && <span className="ap-active">Active</span>}
        </span>
        <span className="ap-swatches">
          {SWATCHES.map(([key, variable]) => (
            <span key={key} className="ap-swatch" data-token={key}>
              <span style={{ background: `var(${variable})` }} />
            </span>
          ))}
        </span>
      </button>
    </ThemeScope>
  );
}

/** Presets first, then custom themes in stored order. */
export function ThemeGallery({
  state,
  onSelect,
  onPeek,
}: {
  state: ThemeState;
  onSelect(id: string): void;
  /** The theme under the pointer or focus, or null when it leaves. */
  onPeek?(id: string | null): void;
}) {
  return (
    <div className="ap-gallery">
      {state.presets.map((t) => (
        <ThemeCard
          key={t.id}
          theme={t}
          typography={state.typography}
          active={t.id === state.activeId}
          custom={false}
          onSelect={onSelect}
          onPeek={onPeek}
        />
      ))}
      {state.custom.map((t) => (
        <ThemeCard
          key={t.id}
          theme={t}
          typography={state.typography}
          active={t.id === state.activeId}
          custom
          onSelect={onSelect}
          onPeek={onPeek}
        />
      ))}
    </div>
  );
}
