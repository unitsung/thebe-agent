import { expect, it } from "vitest";
import { availableTemplates } from "../admin/pages/extensions/skill-templates.ts";

it("offers only the four distributable templates with matching skill names", () => {
  const templates = availableTemplates([]);
  expect(templates.map((t) => t.name).sort()).toEqual([
    "library-lookup",
    "media-acquire",
    "navidrome-recommend",
    "photo-find",
  ]);
  for (const template of templates) {
    expect(
      template.content.startsWith(
        "---\nname: " + template.name + "\ndescription: "
      )
    ).toBe(true);
  }
});

it("leaves existing local instructions untouched, including disabled skills", () => {
  const [lookup, ...others] = availableTemplates([]);
  expect(availableTemplates(others)).toEqual([lookup]);
  expect(availableTemplates(availableTemplates([]))).toHaveLength(0);
});
