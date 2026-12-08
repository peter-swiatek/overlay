import { describe, expect, it } from "vitest";
import {
  DEVICE_NAME,
  DISCOVERY_ENTITIES,
  announceMessages,
  configTopicOf,
  discoveryPayload,
  nodeIdOf,
  removeMessages,
} from "./mqtt-discovery";

describe("Home Assistant discovery", () => {
  it("names the node after the prefix", () => {
    expect(nodeIdOf("overlay")).toBe("overlay");
    expect(nodeIdOf("Home/Sim-Rig")).toBe("home_sim_rig");
    expect(nodeIdOf("___")).toBe("overlay");
  });

  it("puts each entity under homeassistant/<component>/<node>/<object>/config", () => {
    const speed = DISCOVERY_ENTITIES.find((e) => e.topic === "car/speed")!;
    const limiter = DISCOVERY_ENTITIES.find((e) => e.topic === "car/pit_limiter")!;
    expect(configTopicOf("overlay", speed)).toBe("homeassistant/sensor/overlay/car_speed/config");
    expect(configTopicOf("home/sim", limiter)).toBe(
      "homeassistant/binary_sensor/home_sim/car_pit_limiter/config",
    );
  });

  it("builds a sensor config with the state topic, unit, availability and device", () => {
    const speed = DISCOVERY_ENTITIES.find((e) => e.topic === "car/speed")!;
    expect(JSON.parse(discoveryPayload("overlay", speed))).toEqual({
      name: "Speed",
      unique_id: "overlay_car_speed",
      state_topic: "overlay/car/speed",
      availability_topic: "overlay/status",
      payload_available: "online",
      payload_not_available: "offline",
      device: { identifiers: ["overlay"], name: DEVICE_NAME, model: "Sim racing overlay" },
      unit_of_measurement: "km/h",
      device_class: "speed",
      state_class: "measurement",
    });
  });

  it("builds binary sensors with true / false payloads", () => {
    const blue = DISCOVERY_ENTITIES.find((e) => e.topic === "flags/blue")!;
    const config = JSON.parse(discoveryPayload("overlay", blue)) as Record<string, unknown>;
    expect(blue.component).toBe("binary_sensor");
    expect(config).toMatchObject({
      name: "Blue flag",
      state_topic: "overlay/flags/blue",
      payload_on: "true",
      payload_off: "false",
    });
  });

  it("announces only the groups asked for, and removes them with empty payloads", () => {
    const on = announceMessages("overlay", new Set(["fuel", "spotter"]));
    expect(on.map((m) => m.topic)).toEqual([
      "homeassistant/sensor/overlay/fuel_level/config",
      "homeassistant/sensor/overlay/fuel_laps_left/config",
      "homeassistant/sensor/overlay/fuel_to_finish/config",
      "homeassistant/sensor/overlay/spotter/config",
    ]);
    const off = removeMessages("overlay", new Set(["fuel", "spotter"]));
    expect(off.map((m) => m.topic)).toEqual(on.map((m) => m.topic));
    expect(off.every((m) => m.payload === "")).toBe(true);
    expect(announceMessages("overlay", new Set(["standings"]))).toEqual([]);
  });

  it("gives every entity a unique config topic", () => {
    const topics = DISCOVERY_ENTITIES.map((e) => configTopicOf("overlay", e));
    expect(new Set(topics).size).toBe(topics.length);
  });
});
