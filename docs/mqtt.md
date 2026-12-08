# MQTT

The MQTT page (Settings → MQTT) publishes live race data to an MQTT broker, for smart lights,
Home Assistant, a phone dashboard or your own scripts. It is publish-only: the app subscribes to
nothing, so nothing on the broker can control it.

## Connection

- **Broker**: `mqtt://host[:port]` (default port 1883), `mqtts://` (TLS, 8883), `ws://` or
  `wss://` (MQTT over WebSocket, e.g. `ws://broker:9001/mqtt`). A bare host means `mqtt://`.
- **User / password**: optional. The password is encrypted with the operating system's keychain
  (Electron `safeStorage`) and is never shown again; the page only says whether one is set. Only
  on a PC with no keychain at all is it kept as text in `mqtt.json`, and the page says so.
- **Topic prefix**: default `overlay`. One or more levels (`home/sim`), without `+`, `#`, a
  leading or trailing `/`, empty levels or a leading `$`.
- MQTT 3.1.1, QoS 0. The client connects with a retained last will of `offline` on
  `<prefix>/status`, publishes `online` there once connected, and publishes `offline` before a
  clean disconnect (switching publishing off, or quitting the app). It reconnects with backoff
  (1 s, 2 s, 4 s ... up to 60 s). When the network is slower than the data, messages are dropped
  rather than queued; telemetry never waits for the broker.
- Settings are in `mqtt.json` in the app's user data folder.

## Topics

Each value is plain text on its own topic, under the prefix. Units: km/h, litres, seconds.
A value the current sim does not provide is not published at all.

| Topic                           | Value                                                                                   | Retained |
| ------------------------------- | --------------------------------------------------------------------------------------- | -------- |
| `<prefix>/status`               | `online` / `offline`                                                                    | yes      |
| **Session** (on change)         |                                                                                         |          |
| `<prefix>/session/sim`          | `iracing` / `lmu`                                                                       | yes      |
| `<prefix>/session/track`        | track name                                                                              | yes      |
| `<prefix>/session/track_config` | track layout                                                                            | yes      |
| `<prefix>/session/type`         | `practice` / `qualifying` / `race` / `warmup` / `other`                                 | yes      |
| `<prefix>/session/name`         | the sim's own session name                                                              | yes      |
| `<prefix>/session/time_left`    | seconds left (timed sessions), whole seconds                                            | yes      |
| `<prefix>/session/laps_left`    | laps left (lap-limited sessions)                                                        | yes      |
| **Flags** (on change)           |                                                                                         |          |
| `<prefix>/flag`                 | main flag: `red` / `checkered` / `black` / `yellow` / `blue` / `white` / `green` / `none` | no       |
| `<prefix>/flags/<name>`         | `true` / `false` for green, yellow, blue, white, checkered, black, red                  | no       |
| **My car** (1 to 20 per second) |                                                                                         |          |
| `<prefix>/car/speed`            | km/h, whole                                                                             | no       |
| `<prefix>/car/gear`             | `R`, `N`, `1`, `2` ...                                                                  | no       |
| `<prefix>/car/rpm`              | whole rpm                                                                               | no       |
| `<prefix>/car/shift_light`      | 0 to 100: how far the shift lights are lit (100 = shift point)                          | no       |
| `<prefix>/car/shift`            | `true` at or above the shift point                                                      | no       |
| `<prefix>/car/pit_limiter`      | `true` / `false`                                                                        | no       |
| **Position and laps** (on change) |                                                                                       |          |
| `<prefix>/race/position`        | overall position                                                                        | no       |
| `<prefix>/race/class_position`  | position in class                                                                       | no       |
| `<prefix>/race/lap`             | lap being driven                                                                        | no       |
| `<prefix>/race/last_lap`        | seconds, 3 decimals                                                                     | no       |
| `<prefix>/race/best_lap`        | seconds, 3 decimals                                                                     | no       |
| **Fuel** (on change, 1/s at most) |                                                                                       |          |
| `<prefix>/fuel/level`           | litres in the tank                                                                      | no       |
| `<prefix>/fuel/laps_left`       | laps the fuel lasts at the average use                                                  | no       |
| `<prefix>/fuel/to_finish`       | litres still to add to reach the finish (0 when the tank is enough)                     | no       |
| **Spotter** (on change)         |                                                                                         |          |
| `<prefix>/spotter`              | `clear` / `left` / `right` / `both`                                                     | no       |
| **Full standings** (0.2 to 2 per second) |                                                                                |          |
| `<prefix>/standings`            | one JSON message, see below                                                             | no       |

"On change" groups publish a value only when it changes. "My car" and "Full standings" publish at
most at the chosen rate, again only values that changed, and resend every value every 5 seconds
so a client that subscribes late catches up.

Standings JSON, cars in position order; fields the sim does not give are left out:

```json
{
  "cars": [
    {
      "position": 1,
      "class_position": 1,
      "number": "7",
      "driver": "A Driver",
      "class": "GT3",
      "laps": 12,
      "last_lap": 98.412,
      "best_lap": 97.9,
      "gap": 0,
      "interval": 0,
      "in_pit": false
    },
    { "position": 2, "number": "22", "gap": 1.532, "interval": 1.532, "player": true }
  ]
}
```

`gap` and `interval` are seconds, or a string such as `"1L"` when a car is laps down.

## Home Assistant

With **Home Assistant** on, the app publishes retained discovery configs under
`homeassistant/sensor/<node>/<object>/config` (and `homeassistant/binary_sensor/...` for the flag
booleans, shift and pit limiter) for every group that is on, where `<node>` is the topic prefix
with anything other than letters and digits turned into `_`. All entities belong to one device
named "Sim overlay" and use `<prefix>/status` for availability. Full standings are not announced
(a sensor state is limited to 255 characters).

Turning a group off removes its entities; turning Home Assistant off removes them all (empty
retained messages). Changing the topic prefix removes the old entities and announces new ones.
