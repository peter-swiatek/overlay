import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DRIVER_TAGS,
  type DriverTagsConfig,
  type SessionDriver,
} from "../../../shared/driver-tags-types";
import { DriverTagsForm, type DriverTagsFormProps } from "./DriverTagsForm";
import {
  ALL_TAGS,
  driverGroups,
  manualDriver,
  nextTagColour,
  nextTagName,
  previewCars,
  simsLabel,
  tagOfSessionDriver,
  taggedFromSession,
} from "./model";

const noop = () => undefined;

/** Invented drivers. */
function config(): DriverTagsConfig {
  return {
    ...structuredClone(DEFAULT_DRIVER_TAGS),
    drivers: [
      { sim: "iracing", key: "101", name: "M. Okafor", tagId: "teammate", note: "Endurance team" },
      {
        sim: "iracing",
        key: "202",
        name: "T. Brandt",
        tagId: "careful",
        note: "Late on the brakes",
      },
      { sim: "lmu", key: "t. brandt", name: "T. Brandt", tagId: "careful", note: "" },
      { sim: "lmu", key: "j. kowal", name: "J. Kowal", tagId: "friend", note: "" },
    ],
  };
}

const ada: SessionDriver = {
  sim: "iracing",
  driverId: 101,
  name: "M. Okafor",
  carNumber: "21",
  key: "101",
  isPlayer: false,
};

describe("driver tags page model", () => {
  it("groups one name and tag across sims into one row", () => {
    const groups = driverGroups(config(), "", ALL_TAGS);
    expect(groups.map((g) => [g.name, simsLabel(g.sims), g.note, g.members.length])).toEqual([
      ["J. Kowal", "LMU", "", 1],
      ["M. Okafor", "iRacing", "Endurance team", 1],
      ["T. Brandt", "iRacing · LMU", "Late on the brakes", 2],
    ]);
  });

  it("searches names, notes, tag names and member ids, and filters by tag", () => {
    const names = (search: string, tag = ALL_TAGS) =>
      driverGroups(config(), search, tag).map((g) => g.name);
    expect(names("okaf")).toEqual(["M. Okafor"]);
    expect(names("brakes")).toEqual(["T. Brandt"]);
    expect(names("friend")).toEqual(["J. Kowal"]);
    expect(names("202")).toEqual(["T. Brandt"]);
    expect(names("", "careful")).toEqual(["T. Brandt"]);
  });

  it("knows a session driver's tag and keeps the note when retagging", () => {
    expect(tagOfSessionDriver(config(), ada)?.name).toBe("Teammate");
    expect(taggedFromSession(config(), ada, "rival")).toEqual({
      sim: "iracing",
      key: "101",
      name: "M. Okafor",
      tagId: "rival",
      note: "Endurance team",
    });
  });

  it("builds a driver typed in by hand", () => {
    expect(manualDriver("iracing", " Ada ", "4242", "rival")?.key).toBe("4242");
    expect(manualDriver("iracing", "Ada", "", "rival")?.key).toBe("ada");
    expect(manualDriver("lmu", "Ada  Testova", "99", "rival")?.key).toBe("ada testova");
    expect(manualDriver("iracing", "Ada", "abc", "rival")).toBeNull();
    expect(manualDriver("lmu", " ", "", "rival")).toBeNull();
  });

  it("suggests an unused name and colour for a new tag", () => {
    const tags = config().tags;
    expect(nextTagName(tags)).toBe("New tag");
    expect(nextTagName([...tags, { id: "n", name: "New tag", colour: "#000000" }])).toBe(
      "New tag 2",
    );
    expect(nextTagColour(tags)).toBe("#0d9488");
  });

  it("previews your first tagged drivers around you, else samples", () => {
    expect(previewCars(config()).map((c) => [c.name, c.tagId])).toEqual([
      ["J. Kowal", "friend"],
      ["L. Moreau", null],
      ["You", null],
      ["M. Okafor", "teammate"],
      ["T. Brandt", "careful"],
    ]);
    const empty = previewCars(structuredClone(DEFAULT_DRIVER_TAGS));
    expect(empty.map((c) => c.tagId)).toEqual(["teammate", null, null, "friend", "rival"]);
  });
});

function render(c: DriverTagsConfig, extra: Partial<DriverTagsFormProps> = {}): string {
  return renderToStaticMarkup(
    <DriverTagsForm
      config={c}
      onSaveTag={noop}
      onRemoveTag={noop}
      onSetDriver={noop}
      onRemoveDriver={noop}
      onImport={async () => null}
      onExport={async () => false}
      loadSessionDrivers={async () => []}
      preview={false}
      {...extra}
    />,
  );
}

describe("DriverTagsForm", () => {
  it("shows the tags, the toolbar, the drivers and the caption", () => {
    const html = render(config());
    for (const text of [
      "Teammate",
      "Friend",
      "Rival",
      "Careful",
      "Avoid",
      "+ New tag",
      "Click a tag to rename it, change its colour or delete it.",
      'placeholder="Search drivers"',
      "All tags",
      "+ Tag a driver from this session",
      "Import",
      "Export",
      "M. Okafor",
      "iRacing · LMU",
      'value="Endurance team"',
      'aria-label="Remove T. Brandt"',
      "iRacing drivers are matched by member ID, so a name change keeps the tag. LMU drivers are matched by name.",
    ]) {
      expect(html).toContain(text);
    }
    // Chips carry the tag colour with readable text.
    expect(html).toContain("background:#16a34a;color:#ffffff");
    expect(html.match(/<tr>/g)).toHaveLength(4);
  });

  it("says when nobody is tagged yet", () => {
    expect(render(structuredClone(DEFAULT_DRIVER_TAGS))).toContain("No tagged drivers yet.");
  });

  it("opens the session picker with the tag choice and the add-by-name form", () => {
    const html = render(config(), { initialPicker: true });
    expect(html).toContain('aria-label="Tag a driver from this session"');
    expect(html).toContain("Looking for the session...");
    expect(html).toContain('aria-label="Tag as"');
    expect(html).toContain('placeholder="Member ID (optional)"');
  });

  it("draws the Relative preview with the tag badges", () => {
    const html = render(config(), { preview: true });
    expect(html).toContain("How it looks (Relative)");
    expect(html).toContain('class="ov-tag-badge"');
    expect(html).toContain("ov-row--tagged");
    expect(html).toContain("Teammate");
  });
});
