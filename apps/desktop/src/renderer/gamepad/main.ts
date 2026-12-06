import { ButtonEdges } from "./edges";

/**
 * The button window's page: polls the Gamepad API about every 30 ms and tells main about each
 * button press and about devices coming and going. Wheels and button boxes show up here only
 * after their first button press (a Chromium privacy rule).
 *
 * NOTE: polling while the sim has focus relies on this window staying shown and unthrottled;
 * verify background input on Windows with a real wheel and button box.
 */
const POLL_MS = 30;

const edges = new ButtonEdges();
const api = window.overlayApi.gamepad;
const report = (deviceId: string, button: number): void => api.reportButton(deviceId, button);

function poll(): void {
  edges.scan(navigator.getGamepads(), report);
  const devices = edges.takeDevices();
  if (devices !== null) api.reportDevices(devices);
}

// The first report (possibly empty) tells main the window is running.
api.reportDevices([]);
setInterval(poll, POLL_MS);
