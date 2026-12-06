import { useEffect, useState } from "react";
import {
  MAX_BROKER_URL,
  MAX_PASSWORD,
  MAX_TOPIC_PREFIX,
  MAX_USERNAME,
  MQTT_GROUPS,
  checkTopicPrefix,
  parseBrokerUrl,
  rateLabel,
  type MqttGroupId,
  type MqttGroupSettings,
  type MqttTestResult,
  type MqttView,
} from "../../../shared/mqtt-types";
import { Button, Select, Toggle } from "../controls";
import { passwordNote, prefixExample, statusLine } from "./model";
import "./mqtt.css";

export interface MqttFormProps {
  view: MqttView;
  onEnabled(on: boolean): void;
  onUrl(url: string): void;
  onUsername(name: string): void;
  onPassword(password: string): void;
  onTopicPrefix(prefix: string): void;
  onDiscovery(on: boolean): void;
  onGroup(id: MqttGroupId, patch: Partial<MqttGroupSettings>): void;
  onTest(url: string): Promise<MqttTestResult>;
  /** The result of a Test press (tests pass one to render it). */
  initialTest?: MqttTestResult | null;
}

/** A text field that reports on Enter or when it loses focus; Escape puts the value back. */
function DraftText({
  value,
  label,
  className,
  placeholder,
  maxLength,
  type = "text",
  onDraft,
  onCommit,
}: {
  value: string;
  label: string;
  className: string;
  placeholder?: string;
  maxLength: number;
  type?: "text" | "password";
  onDraft?(text: string): void;
  onCommit(text: string): void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className={`mq-input ${className}`}
      type={type}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => {
        setDraft(e.target.value);
        onDraft?.(e.target.value);
      }}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onCommit(draft);
        if (e.key === "Escape") {
          setDraft(value);
          onDraft?.(value);
        }
      }}
    />
  );
}

/** The MQTT page itself, separate from the IPC so it renders with a fake view. */
export function MqttForm(props: MqttFormProps) {
  const { view } = props;
  const { config } = view;
  const line = statusLine(view.status);
  const [urlDraft, setUrlDraft] = useState(config.url);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [prefixError, setPrefixError] = useState<string | null>(null);
  const [test, setTest] = useState<MqttTestResult | "testing" | null>(props.initialTest ?? null);
  // The password field is write-only: it starts empty and is cleared once sent.
  const [passwordKey, setPasswordKey] = useState(0);
  useEffect(() => setUrlDraft(config.url), [config.url]);

  const commitUrl = (text: string): void => {
    if (text.trim() === config.url) {
      setUrlError(null);
      return;
    }
    const parsed = parseBrokerUrl(text);
    if (!parsed.ok) {
      setUrlError(parsed.error);
      return;
    }
    setUrlError(null);
    props.onUrl(text.trim());
  };

  const runTest = (): void => {
    const parsed = parseBrokerUrl(urlDraft);
    if (!parsed.ok) {
      setUrlError(parsed.error);
      return;
    }
    setTest("testing");
    void props
      .onTest(urlDraft.trim())
      .then(setTest, (err: unknown) => setTest({ ok: false, message: String(err) }));
  };

  return (
    <div className="mq-page">
      <p className="muted mq-intro">
        Publish live race data to an MQTT broker, for smart lights, Home Assistant, a phone
        dashboard or your own scripts. Read-only: nothing on the broker can control the app.
      </p>
      <div className="mq-form">
        <span className="mq-label">Publishing on</span>
        <span className="mq-field">
          <Toggle label="Publishing on" checked={config.enabled} onChange={props.onEnabled} />
          <span className="mq-status" data-tone={line.tone} role="status">
            {line.tone !== "idle" && <span aria-hidden="true">● </span>}
            {line.text}
          </span>
        </span>

        <span className="mq-label">Broker</span>
        <span className="mq-field">
          <DraftText
            value={config.url}
            label="Broker"
            className="mq-url"
            placeholder="mqtt://192.168.1.20:1883"
            maxLength={MAX_BROKER_URL}
            onDraft={setUrlDraft}
            onCommit={commitUrl}
          />
          <Button onClick={runTest} disabled={test === "testing"}>
            {test === "testing" ? "Testing…" : "Test"}
          </Button>
          {test !== null && test !== "testing" && (
            <span className="mq-test" data-tone={test.ok ? "ok" : "error"} role="status">
              {test.message}
            </span>
          )}
        </span>
        {urlError && <span className="mq-error mq-span">{urlError}</span>}

        <span className="mq-label">User / password</span>
        <span className="mq-field">
          <DraftText
            value={config.username}
            label="User"
            className="mq-short"
            placeholder="user"
            maxLength={MAX_USERNAME}
            onCommit={(text) => {
              if (text.trim() !== config.username) props.onUsername(text.trim());
            }}
          />
          <DraftText
            key={passwordKey}
            value=""
            type="password"
            label="Password"
            className="mq-short"
            placeholder={view.password === "none" ? "password" : "••••••••"}
            maxLength={MAX_PASSWORD}
            onCommit={(text) => {
              if (text === "") return;
              props.onPassword(text);
              setPasswordKey((k) => k + 1);
            }}
          />
          <span className="muted mq-hint">{passwordNote(view.password)}</span>
          {view.password !== "none" && (
            <button type="button" className="mq-link" onClick={() => props.onPassword("")}>
              Clear
            </button>
          )}
        </span>

        <span className="mq-label">Topic prefix</span>
        <span className="mq-field">
          <DraftText
            value={config.topicPrefix}
            label="Topic prefix"
            className="mq-short"
            maxLength={MAX_TOPIC_PREFIX}
            onCommit={(text) => {
              const check = checkTopicPrefix(text);
              if (!check.ok) {
                setPrefixError(check.error);
                return;
              }
              setPrefixError(null);
              if (check.prefix !== config.topicPrefix) props.onTopicPrefix(check.prefix);
            }}
          />
          <span className="muted mq-hint">{prefixExample(config.topicPrefix)}</span>
        </span>
        {prefixError && <span className="mq-error mq-span">{prefixError}</span>}

        <span className="mq-label">Home Assistant</span>
        <span className="mq-field">
          <Toggle
            label="Home Assistant discovery"
            checked={config.discovery}
            onChange={props.onDiscovery}
          />
          <span className="muted mq-hint">Announce sensors automatically (discovery)</span>
        </span>
      </div>

      <h3 className="mq-section">What to publish</h3>
      <table className="mq-table">
        <tbody>
          {MQTT_GROUPS.map((g) => {
            const settings = config.groups[g.id];
            return (
              <tr key={g.id}>
                <td className="mq-col-name">
                  {g.label}
                  <small className="muted">{g.help}</small>
                </td>
                <td className="mq-col-topic">
                  {config.topicPrefix}/{g.topicHint}
                </td>
                <td className="mq-col-on">
                  <Toggle
                    label={g.label}
                    checked={settings.enabled}
                    onChange={(on) => props.onGroup(g.id, { enabled: on })}
                  />
                </td>
                <td className="mq-col-rate">
                  {g.mode === "rate" && g.rates ? (
                    <Select
                      label={`${g.label} rate`}
                      value={String(settings.rateHz ?? g.defaults.rateHz)}
                      options={g.rates.map((r) => ({ value: String(r), label: rateLabel(r) }))}
                      onChange={(v) => props.onGroup(g.id, { rateHz: Number(v) })}
                    />
                  ) : (
                    <span className="muted">{g.timing}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mq-note">
        Values are plain text (numbers, words), with one JSON message for full standings. A retained
        "online/offline" status is kept on {config.topicPrefix}/status.
      </p>
    </div>
  );
}
