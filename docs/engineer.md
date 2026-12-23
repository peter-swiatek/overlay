# Engineer screen

The Engineer screen is a live dashboard for a race engineer or a teammate, opened in any browser
on the local network: class standings, last laps, fuel, tyres and the stint, plus a box to send
the driver a short message. This is the local version; an online version comes later.

## Where it lives

- It is served by the same local HTTP server as the OBS browser sources (Streaming page), at
  `http://<this PC>:<port>/engineer` (port 7300 by default). The server must be on ("Browser
  sources on").
- An engineer is normally on another PC or a tablet, so "Allow other PCs on my network" must be on
  too. The Streaming page's **Engineer screen** section shows the links for this PC and for each
  network address, with Copy buttons, and offers to turn the network switch on.
- The page is its own renderer entry (`src/renderer/engineer`), built by electron-vite. It never
  opens in an app window.

## Data

- `GET /engineer/events` is a server-sent event stream. Each `engineer` event carries an
  `EngineerSnapshot` (`packages/overlays/src/engineer`): about 3 a second, never full telemetry
  frames. Main builds it from its own telemetry subscription (at 10 Hz while only Engineer pages
  are connected), using the calculators and view selectors the overlays use (standings and gaps,
  the Fuel, Lap Times and Tyres views, the incident log).
- Only real data: a panel is null when the current sim does not give what it needs, and the page
  shows "—" with a short note. Fuel and tyres are only for the car driven on the PC. Incident
  points come from iRacing only (LMU has none, so the incident column and value are left out),
  and iRacing only refreshes tyre temperatures and wear when the car pits; the page says so.
- At most 8 Engineer pages at once.

## Messages to the driver

`POST /engineer/message` is the only request the server accepts that changes anything.

- Body: JSON `{ "text": "..." }`, `Content-Type: application/json`, at most 2 KB. The text is
  1 to 120 characters once whitespace is folded and trimmed.
- One message per 3 seconds, from all pages together (`429` otherwise).
- Refused (`403`) while the Streaming page's "Messages from the engineer" switch is off. The
  switch is on by default and is stored as `engineerMessages` in `streaming.json`.
- The message is queued for the **Engineer message** overlay: each one shows for 8 seconds, then
  the next, at most 4 waiting (`503` when full). The overlay is a normal overlay: top centre by
  default, moved and resized in edit mode, saved in the layouts, and it can be added to a stream
  scene. With no message it draws nothing and, like every overlay, is click-through.

### Why random sites cannot post

- **Per-run token.** When the app starts it makes a random 192-bit token. The server writes it into
  the Engineer page it serves (`<meta name="engineer-token">`), and the page sends it back in the
  `X-Engineer-Token` header. Requests without it, or with another one, get `403`. A page on any
  other site cannot read our page (the server sends no CORS headers), so it never learns the
  token, and a cross-site request with a custom header needs a CORS preflight that the server
  never grants (`OPTIONS` gets `405`). The token changes each time the app starts, so an old page
  must be reloaded.
- **Host check.** Like every request to the server, the `Host` header must name this PC: a
  loopback name, or with "Allow other PCs" on, one of its network addresses or its host name.
  This stops DNS rebinding, where another site points its own name at this PC.
- Anyone on the network who can open the Engineer page can send messages; turn the switch off
  (or the network switch) when that is not wanted.
