import { useEffect, useState } from "react";
import type { MqttView } from "../../../shared/mqtt-types";
import { MqttForm } from "../mqtt/MqttForm";

/** MQTT: publish live race data to a broker. */
export function MqttPage() {
  const [view, setView] = useState<MqttView | null>(null);
  const api = window.overlayApi.mqtt;

  useEffect(() => {
    let alive = true;
    void api.get().then((v) => {
      if (alive) setView(v);
    });
    const off = api.onChanged(setView);
    return () => {
      alive = false;
      off();
    };
  }, [api]);

  if (view === null) return <p className="muted">Loading...</p>;
  return (
    <MqttForm
      view={view}
      onEnabled={(on) => void api.setEnabled(on).then(setView)}
      onUrl={(url) => void api.setUrl(url).then(setView)}
      onUsername={(name) => void api.setUsername(name).then(setView)}
      onPassword={(password) => void api.setPassword(password).then(setView)}
      onTopicPrefix={(prefix) => void api.setTopicPrefix(prefix).then(setView)}
      onDiscovery={(on) => void api.setDiscovery(on).then(setView)}
      onGroup={(id, patch) => void api.setGroup(id, patch).then(setView)}
      onTest={(url) => api.test(url)}
    />
  );
}
