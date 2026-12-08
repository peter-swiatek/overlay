import { brokerLabel, type MqttPasswordState, type MqttStatus } from "../../../shared/mqtt-types";

export type StatusTone = "ok" | "idle" | "busy" | "error";

/** The status line next to the "Publishing on" switch. */
export function statusLine(status: MqttStatus): { text: string; tone: StatusTone } {
  switch (status.state) {
    case "off":
      return { text: "Off", tone: "idle" };
    case "idle":
      return { text: status.message, tone: "idle" };
    case "connecting":
      return { text: `Connecting to ${brokerLabel(status)}…`, tone: "busy" };
    case "connected":
      return {
        text: `Connected to ${brokerLabel(status)} · ${status.messagesPerMin} messages/min`,
        tone: "ok",
      };
    case "error":
      return {
        text:
          status.retryInS === null
            ? `${brokerLabel(status)}: ${status.message}`
            : `${brokerLabel(status)}: ${status.message} Retrying in ${status.retryInS} s.`,
        tone: "error",
      };
  }
}

/** The note after the password field. */
export function passwordNote(state: MqttPasswordState): string {
  switch (state) {
    case "none":
      return "no password set";
    case "encrypted":
      return "set, stored encrypted";
    case "plain":
      return "set (this PC can't encrypt it)";
  }
}

/** The example after the prefix field. */
export function prefixExample(prefix: string): string {
  return `e.g. ${prefix}/car/speed`;
}
