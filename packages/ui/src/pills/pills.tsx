import type { CSSProperties } from "react";
import { formatIRating, parseLicence } from "../format/licence";
import { readableTextColour } from "./colour";
import { HELMET_PATH } from "./helmet";
import "./pills.css";

export function LicencePill({ licence }: { licence: string | null }): JSX.Element {
  const { licenceClass, safetyRating } = parseLicence(licence);
  if (licenceClass === null) return <span className="ov-pill ov-pill--plain">--</span>;
  const cls = licenceClass === "P" ? "pro" : licenceClass.toLowerCase();
  const sr = safetyRating === null ? null : safetyRating.toFixed(2);
  return (
    <span
      className={`ov-pill ov-pill--lic-${cls}`}
      aria-label={`Licence ${licenceClass}${sr === null ? "" : ` ${sr}`}`}
    >
      <span className="ov-lic-ltr">{licenceClass}</span>
      {sr !== null && <span className="ov-lic-num">{sr}</span>}
    </span>
  );
}

export type IRatingPillSize = "auto" | "narrow" | "wide";

export function IRatingPill({
  iRating,
  licence,
  tinted,
  change,
  size = "auto",
}: {
  iRating: number | null;
  licence?: string | null;
  tinted: boolean;
  /** Signed projected/actual change; null, 0 or non-finite shows no delta. */
  change?: number | null;
  /**
   * "auto": the pill grows with its content. "narrow": fixed width for the widest value, no change
   * block. "wide": fixed width for the value plus an arrow and three digits; the change block has
   * a fixed width and is right-justified, so the pill never resizes with the change.
   */
  size?: IRatingPillSize;
}): JSX.Element {
  const { licenceClass, safetyRating } = parseLicence(licence ?? null);
  const rounded = change === null || change === undefined ? 0 : Math.round(change);
  const showDelta = Number.isFinite(rounded) && rounded !== 0;
  const chip = (
    <span className={`ov-pill ov-pill--ir${size === "auto" ? "" : ` ov-pill--ir-${size}`}`}>
      <span className="ov-ir-val">{formatIRating(iRating)}</span>
      {size === "wide" ? (
        <span
          className={`ov-ir-delta ov-ir-delta--fixed${showDelta ? ` ov-ir-delta--${rounded > 0 ? "up" : "down"}` : ""}`}
        >
          {showDelta && (
            <>
              <span className="ov-ir-tri">{rounded > 0 ? "\u25B2" : "\u25BC"}</span>
              {Math.abs(rounded)}
            </>
          )}
        </span>
      ) : (
        size === "auto" &&
        showDelta && (
          <span className={`ov-ir-delta ov-ir-delta--${rounded > 0 ? "up" : "down"}`}>
            <span className="ov-ir-tri">{rounded > 0 ? "\u25B2" : "\u25BC"}</span>
            {Math.abs(rounded)}
          </span>
        )
      )}
    </span>
  );
  if (!tinted || licenceClass === null) return chip;
  // Combined SR/IR: the safety rating on the licence colour, joined to the iRating tag.
  const tone = licenceClass === "P" ? "pro" : licenceClass.toLowerCase();
  const sr = safetyRating === null ? licenceClass : safetyRating.toFixed(2);
  return (
    <span
      className={`ov-pill-pair ov-pill--ir-tinted ov-tone--${tone}`}
      aria-label={`Licence ${licenceClass} ${sr}`}
    >
      <span className="ov-pair-sr">{sr}</span>
      {chip}
    </span>
  );
}

export function CarCount({ count }: { count: number }): JSX.Element {
  return (
    <span className="ov-car-count" aria-label={`${count} ${count === 1 ? "car" : "cars"}`}>
      <svg className="ov-helmet" viewBox="0 0 362 376" aria-hidden="true" focusable="false">
        <path fillRule="evenodd" d={HELMET_PATH} />
      </svg>
      {count}
    </span>
  );
}

export type FlagBadgeKind = "yel" | "off" | "pit" | "dsq" | "blk" | "dmg";

const FLAG_LABELS: Record<FlagBadgeKind, string> = {
  yel: "YEL",
  off: "OFF",
  pit: "PIT",
  dsq: "DSQ",
  blk: "BLK",
  dmg: "DMG",
};

export function FlagBadge({ kind }: { kind: FlagBadgeKind }): JSX.Element {
  return <span className={`ov-badge-flag ov-badge-flag--${kind}`}>{FLAG_LABELS[kind]}</span>;
}

/**
 * Car number. "chip": dark chip with a class-coloured left border. "plate" (Leaderboard, Relative):
 * class-coloured bar, dark plate angled off on the right at the class header's slant, the number in
 * the class colour in Chakra Petch bold italic, whatever font the user picked.
 */
export function CarNumberBadge({
  carNumber,
  variant = "chip",
}: {
  carNumber: string | null;
  variant?: "chip" | "plate";
}): JSX.Element {
  const text = carNumber === null ? "--" : carNumber;
  if (variant === "chip") return <span className="ov-car-num">{text}</span>;
  return (
    <span className="ov-car-plate">
      {text.length > 2 ? <span className="ov-car-plate__num--long">{text}</span> : text}
    </span>
  );
}

export function ClassBadge({ name, colour }: { name: string; colour: string | null }): JSX.Element {
  const style: CSSProperties | undefined = colour
    ? { background: colour, color: readableTextColour(colour) }
    : undefined;
  return (
    <span className={`ov-pill ov-pill--class${style ? "" : " ov-pill--plain"}`} style={style}>
      {name}
    </span>
  );
}

export function PositionDelta({ delta }: { delta: number | null }): JSX.Element {
  if (delta === null || delta === 0 || !Number.isFinite(delta)) {
    return <span className="ov-delta ov-delta--none">–</span>;
  }
  const gained = delta > 0;
  return (
    <span className={`ov-delta ${gained ? "ov-delta--gain" : "ov-delta--loss"}`}>
      {gained ? "▲" : "▼"}
      {Math.abs(delta)}
    </span>
  );
}
