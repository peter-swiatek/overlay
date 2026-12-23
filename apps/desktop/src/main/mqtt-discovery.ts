import type { MqttGroupId } from "../shared/mqtt-types";
import { STATUS_OFFLINE, STATUS_ONLINE, STATUS_TOPIC, topicOf } from "./mqtt-topics";

/*
 * Home Assistant MQTT discovery: one retained config message per value under
 * `homeassistant/<component>/<node>/<object>/config`, all on one device named "Sim overlay".
 * An empty retained message removes an entity again. Full standings are left out: one JSON
 * message is too long for a sensor state.
 */

export const DISCOVERY_PREFIX = "homeassistant";
export const DEVICE_NAME = "Sim overlay";

export interface DiscoveryEntity {
  group: MqttGroupId;
  component: "sensor" | "binary_sensor";
  /** The topic after the prefix, e.g. "car/speed"; also gives the object id. */
  topic: string;
  name: string;
  unit?: string;
  deviceClass?: string;
  /** Numbers that move all the time get a state class, so HA keeps statistics. */
  measurement?: boolean;
  icon?: string;
}

const FLAG_NAMES = ["green", "yellow", "blue", "white", "checkered", "black", "red"] as const;

export const DISCOVERY_ENTITIES: readonly DiscoveryEntity[] = [
  {
    group: "session",
    component: "sensor",
    topic: "session/sim",
    name: "Sim",
    icon: "mdi:steering",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/track",
    name: "Track",
    icon: "mdi:map-marker-path",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/track_config",
    name: "Track layout",
    icon: "mdi:map-marker-path",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/type",
    name: "Session type",
    icon: "mdi:flag-checkered",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/name",
    name: "Session name",
    icon: "mdi:flag-checkered",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/time_left",
    name: "Time left",
    unit: "s",
    deviceClass: "duration",
    icon: "mdi:timer-sand",
  },
  {
    group: "session",
    component: "sensor",
    topic: "session/laps_left",
    name: "Laps left",
    icon: "mdi:counter",
  },
  { group: "flags", component: "sensor", topic: "flag", name: "Flag", icon: "mdi:flag" },
  ...FLAG_NAMES.map((f): DiscoveryEntity => ({
    group: "flags",
    component: "binary_sensor",
    topic: `flags/${f}`,
    name: `${f[0]?.toUpperCase() ?? ""}${f.slice(1)} flag`,
    icon: f === "checkered" ? "mdi:flag-checkered" : "mdi:flag",
  })),
  {
    group: "car",
    component: "sensor",
    topic: "car/speed",
    name: "Speed",
    unit: "km/h",
    deviceClass: "speed",
    measurement: true,
  },
  {
    group: "car",
    component: "sensor",
    topic: "car/gear",
    name: "Gear",
    icon: "mdi:car-shift-pattern",
  },
  {
    group: "car",
    component: "sensor",
    topic: "car/rpm",
    name: "RPM",
    unit: "rpm",
    measurement: true,
    icon: "mdi:gauge",
  },
  {
    group: "car",
    component: "sensor",
    topic: "car/shift_light",
    name: "Shift light",
    unit: "%",
    measurement: true,
    icon: "mdi:car-light-high",
  },
  {
    group: "car",
    component: "binary_sensor",
    topic: "car/shift",
    name: "Shift",
    icon: "mdi:car-shift-pattern",
  },
  {
    group: "car",
    component: "binary_sensor",
    topic: "car/pit_limiter",
    name: "Pit limiter",
    icon: "mdi:speedometer-slow",
  },
  {
    group: "race",
    component: "sensor",
    topic: "race/position",
    name: "Position",
    icon: "mdi:podium",
  },
  {
    group: "race",
    component: "sensor",
    topic: "race/class_position",
    name: "Class position",
    icon: "mdi:podium",
  },
  { group: "race", component: "sensor", topic: "race/lap", name: "Lap", icon: "mdi:counter" },
  {
    group: "race",
    component: "sensor",
    topic: "race/last_lap",
    name: "Last lap",
    unit: "s",
    deviceClass: "duration",
    icon: "mdi:timer-outline",
  },
  {
    group: "race",
    component: "sensor",
    topic: "race/best_lap",
    name: "Best lap",
    unit: "s",
    deviceClass: "duration",
    icon: "mdi:timer-star-outline",
  },
  {
    group: "fuel",
    component: "sensor",
    topic: "fuel/level",
    name: "Fuel",
    unit: "L",
    deviceClass: "volume_storage",
    measurement: true,
    icon: "mdi:gas-station",
  },
  {
    group: "fuel",
    component: "sensor",
    topic: "fuel/laps_left",
    name: "Fuel laps left",
    measurement: true,
    icon: "mdi:gas-station",
  },
  {
    group: "fuel",
    component: "sensor",
    topic: "fuel/to_finish",
    name: "Fuel to finish",
    unit: "L",
    deviceClass: "volume_storage",
    measurement: true,
    icon: "mdi:gas-station",
  },
  {
    group: "spotter",
    component: "sensor",
    topic: "spotter",
    name: "Spotter",
    icon: "mdi:car-multiple",
  },
];

/** A topic level safe for HA ids: lowercase letters, digits and underscores. */
export function nodeIdOf(prefix: string): string {
  const id = prefix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return id === "" ? "overlay" : id;
}

export function objectIdOf(topic: string): string {
  return topic.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
}

export function configTopicOf(prefix: string, entity: DiscoveryEntity): string {
  return `${DISCOVERY_PREFIX}/${entity.component}/${nodeIdOf(prefix)}/${objectIdOf(entity.topic)}/config`;
}

/** The retained config message of one entity. */
export function discoveryPayload(prefix: string, entity: DiscoveryEntity): string {
  const node = nodeIdOf(prefix);
  const payload: Record<string, unknown> = {
    name: entity.name,
    unique_id: `${node}_${objectIdOf(entity.topic)}`,
    state_topic: topicOf(prefix, entity.topic),
    availability_topic: topicOf(prefix, STATUS_TOPIC),
    payload_available: STATUS_ONLINE,
    payload_not_available: STATUS_OFFLINE,
    device: {
      identifiers: [node],
      name: DEVICE_NAME,
      model: "Sim racing overlay",
    },
  };
  if (entity.component === "binary_sensor") {
    payload["payload_on"] = "true";
    payload["payload_off"] = "false";
  }
  if (entity.unit !== undefined) payload["unit_of_measurement"] = entity.unit;
  if (entity.deviceClass !== undefined) payload["device_class"] = entity.deviceClass;
  if (entity.measurement === true) payload["state_class"] = "measurement";
  if (entity.icon !== undefined) payload["icon"] = entity.icon;
  return JSON.stringify(payload);
}

export interface DiscoveryMessage {
  topic: string;
  payload: string;
}

/** Config messages that announce the entities of `groups`. */
export function announceMessages(
  prefix: string,
  groups: ReadonlySet<MqttGroupId>,
): DiscoveryMessage[] {
  return DISCOVERY_ENTITIES.filter((e) => groups.has(e.group)).map((e) => ({
    topic: configTopicOf(prefix, e),
    payload: discoveryPayload(prefix, e),
  }));
}

/** Empty retained messages that remove the entities of `groups`. */
export function removeMessages(
  prefix: string,
  groups: ReadonlySet<MqttGroupId>,
): DiscoveryMessage[] {
  return DISCOVERY_ENTITIES.filter((e) => groups.has(e.group)).map((e) => ({
    topic: configTopicOf(prefix, e),
    payload: "",
  }));
}
