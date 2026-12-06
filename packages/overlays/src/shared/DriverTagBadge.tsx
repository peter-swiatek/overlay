import type { CSSProperties } from "react";
import type { ResolvedDriverTag } from "./driver-tags";

/** The tag pill after a driver's name: the tag colour with readable text, truncated when tight. */
export function DriverTagBadge({ tag }: { tag: ResolvedDriverTag }) {
  const style: CSSProperties = { background: tag.colour, color: tag.text };
  return (
    <span className="ov-tag-badge" style={style} title={tag.name}>
      {tag.name}
    </span>
  );
}
