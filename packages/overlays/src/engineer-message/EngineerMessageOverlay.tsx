import type { ComponentType } from "react";
import type { OverlayProps } from "../module";
import { useOverlayRuntime } from "../runtime";
import type { EngineerMessage } from "../engineer/message";
import "./engineer-message.css";

/** Shown while editing (and in the settings preview) so the box can be placed. */
export const SAMPLE_ENGINEER_MESSAGE: EngineerMessage = { id: 0, text: "Box this lap" };

function useNoMessage(): EngineerMessage | null {
  return null;
}

/**
 * The race engineer's message, from the Engineer screen. The host keeps the queue (8 s each) and
 * passes the message showing now; with none the overlay draws nothing, so the window stays
 * invisible (it is click-through outside edit mode like every overlay).
 */
export const EngineerMessageOverlay: ComponentType<OverlayProps> = () => {
  const runtime = useOverlayRuntime();
  const useMessage = runtime.useEngineerMessage ?? useNoMessage;
  const live = useMessage();
  const sample = runtime.useEngineerMessage === undefined || runtime.editing;
  const message = live ?? (sample ? SAMPLE_ENGINEER_MESSAGE : null);
  if (message === null) return null;
  return (
    <div className="panel ov-em" data-sample={live === null || undefined} role="status">
      <span className="ov-em-label">Engineer</span>
      <span className="ov-em-text" key={message.id}>
        {message.text}
      </span>
    </div>
  );
};
