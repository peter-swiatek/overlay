import { useEffect, useState, type CSSProperties } from "react";
import { moduleById, parseInstanceId } from "@overlay/overlays";
import type { ResolvedPlacement, ResolvedScene } from "../../../shared/streaming-types";
import { OverlayHost } from "../OverlayHost";
import type { BrowserBridge } from "./bridge";

/** Scale that fits the scene into the viewport (1 when the Browser Source has the scene's size). */
export function sceneFit(
  scene: Pick<ResolvedScene, "width" | "height">,
  vw: number,
  vh: number,
): number {
  if (vw <= 0 || vh <= 0) return 1;
  return Math.min(vw / scene.width, vh / scene.height);
}

/** Where one overlay goes: laid out at its own size, then scaled into its box. */
export function placementStyle(item: ResolvedPlacement): CSSProperties {
  const scale = item.scale > 0 ? item.scale : 1;
  return {
    position: "absolute",
    left: item.x,
    top: item.y,
    width: item.w / scale,
    height: item.h / scale,
    transform: scale === 1 ? undefined : `scale(${scale})`,
    transformOrigin: "0 0",
    overflow: "hidden",
  };
}

function useViewport(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = (): void => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** A whole stream scene: every placed overlay on one transparent page. */
export function SceneApp({ bridge }: { bridge: BrowserBridge }) {
  const [scene, setScene] = useState<ResolvedScene | null>(bridge.scene);
  const viewport = useViewport();
  useEffect(() => bridge.onScene(setScene), [bridge]);
  if (scene === null) return null;
  const fit = sceneFit(scene, viewport.width, viewport.height);
  const stage: CSSProperties = {
    position: "relative",
    width: scene.width,
    height: scene.height,
    transform: fit === 1 ? undefined : `scale(${fit})`,
    transformOrigin: "0 0",
  };
  return (
    <div className="ov-scene" style={stage}>
      {scene.items.map((item) => {
        const ref = parseInstanceId(item.instanceId);
        const module = ref === null ? undefined : moduleById(ref.overlayId);
        if (!module) return null;
        return (
          <div key={item.instanceId} className="ov-scene-item" style={placementStyle(item)}>
            <OverlayHost module={module} instanceId={item.instanceId} />
          </div>
        );
      })}
    </div>
  );
}
