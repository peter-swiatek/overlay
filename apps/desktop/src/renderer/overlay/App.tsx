import { moduleById, parseInstanceId } from "@overlay/overlays";
import { OverlayHost } from "./OverlayHost";

let warnedId: string | null | undefined;

/** `id`: the instance to show; an overlay window passes none and reads it from `?id=`. */
export function App({ id: given }: { id?: string } = {}) {
  // An instance id: the manifest id, or "<manifest id>:<n>" for an added instance.
  const id = given ?? new URLSearchParams(window.location.search).get("id");
  const ref = id === null ? null : parseInstanceId(id);
  const module = ref === null ? undefined : moduleById(ref.overlayId);
  if (!module || id === null) {
    if (warnedId !== id) {
      warnedId = id;
      console.error(`Unknown overlay id "${id ?? ""}"; nothing to render`);
    }
    return null;
  }
  return <OverlayHost module={module} instanceId={id} />;
}
