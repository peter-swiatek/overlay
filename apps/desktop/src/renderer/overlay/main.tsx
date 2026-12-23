import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { routeOf } from "../../shared/streaming-types";
import { App } from "./App";
import { SceneApp } from "./browser/SceneApp";
import { installBrowserBridge, isBrowserSource } from "./browser/install";
import "./overlay.css";

/** An overlay window (Electron, with the preload), or a browser source served by main. */
function content(): ReactNode {
  if (!isBrowserSource()) return <App />;
  const route = routeOf(window.location.pathname);
  if (route.kind === "none") return null;
  const bridge = installBrowserBridge(route);
  return route.kind === "scene" ? <SceneApp bridge={bridge} /> : <App id={route.id} />;
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<StrictMode>{content()}</StrictMode>);
}
