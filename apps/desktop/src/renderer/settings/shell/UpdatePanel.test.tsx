import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UpdateView } from "../../../shared/types";
import { UpdateBox, updateStatusText } from "./UpdatePanel";

const noop = () => undefined;
const view = (state: UpdateView["state"], enabled = true): UpdateView => ({
  enabled,
  state,
  allowPrerelease: false,
});
const box = (v: UpdateView | null) =>
  renderToStaticMarkup(
    <UpdateBox version="1.2.3" view={v} onCheck={noop} onRestart={noop} onPrerelease={noop} />,
  );

describe("UpdateBox", () => {
  it("offers a check button with the version", () => {
    const html = box(view({ kind: "idle" }));
    expect(html).toContain("Version 1.2.3");
    expect(html).toMatch(/<button[^>]*>Check for updates</);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Check for updates/);
    expect(html).toContain("Include test builds");
  });

  it("disables the check in local builds", () => {
    const html = box(view({ kind: "idle" }, false));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Check for updates/);
    expect(html).not.toContain("Include test builds");
  });

  it("offers a restart once an update is downloaded", () => {
    const html = box(view({ kind: "downloaded", version: "1.3.0" }));
    expect(html).toContain("Restart to update");
    expect(html).toContain("v1.3.0 is ready to install");
  });

  it("describes every state", () => {
    expect(updateStatusText(view({ kind: "checking" }))).toBe("Checking...");
    expect(updateStatusText(view({ kind: "up-to-date" }))).toBe("You're up to date");
    expect(updateStatusText(view({ kind: "error", message: "x" }))).toBe("Update check failed");
  });
});
